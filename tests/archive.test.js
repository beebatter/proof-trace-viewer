"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {Archive,Miss}=require("../prooftrace/web/archive.js");
const {Storage,Successors,Flow}=require("../prooftrace/web/stream.js");

// Deterministic transaction boundaries. Real browser transactions, denied
// storage and quota errors are exercised separately by tools/storage_check.py.
function memoryDB(t){
  const data=new Map(), prior=globalThis.indexedDB;
  const db={close(){},transaction(){
    const tx={objectStore:()=>({
      add(value,key){data.set(key,structuredClone(value));},
      get(key){return {result:structuredClone(data.get(key))};}
    })};
    queueMicrotask(()=>tx.oncomplete());
    return tx;
  }};
  globalThis.indexedDB={open(){
    const req={result:db};queueMicrotask(()=>req.onsuccess());return req;
  },deleteDatabase(){data.clear();}};
  t.after(()=>{if(prior)globalThis.indexedDB=prior;else delete globalThis.indexedDB;});
  return data;
}

test("bounded pages, coalesced cold reads, cancellation and lossless export",async t=>{
  const data=memoryDB(t),a=new Archive({threshold:260,maxPages:1});
  const rows=Array.from({length:842},(_,i)=>({type:"node",id:String(i),
    formula:i===11?"∃𝜔".repeat(37000):"∀x",parents:["α","α"],"x-origin":[1,{i}]}));
  for(const row of rows)a.add(row);
  assert.equal(a.saved,0);
  await a.pressure(true);
  assert.equal(a.saved,rows.length);
  assert.equal(a.cache.size,1);
  assert.throws(()=>a.read(0),Miss);
  const read=()=>a.task(()=>a.read(0));
  const [first,second]=await Promise.all([read(),read()]);
  assert.deepEqual(first,rows[0]);assert.deepEqual(second,first);assert.equal(a.reads,1);
  let valid=true;
  const interrupted=a.task(()=>a.read(11),()=>valid);valid=false;
  assert.equal(await interrupted,undefined);
  const result=[];
  for await(const row of a.records())result.push(row);
  assert.deepEqual(result,rows);assert.equal(a.cache.size,1);
  data.delete(a.pages[1].first);
  await assert.rejects(a.task(()=>a.read(11)),/incomplete/);
  a.close();assert.equal(a.pages.length,0);
});

function graph(){
  const archive=new Archive({enabled:false}),store=new Storage(archive);
  const r={nodes:new Map(),children:new Successors(store),log:[{}],order:[],edgeCount:0};
  const flow=new Flow(r);
  archive.add(r.log[0]);
  function append(e){
    const pos=r.log.length;
    archive.add(e);
    if(e.type==="node"){
      const {node}=store.node(r,e,pos);
      r.nodes.set(node.id,node);r.order.push(node);r.children.append(node);
      r.edgeCount=node.edges;r.log.push(node);
      if(r.flow&&!flow.append(node))throw Error("Unexpected forward reference");
    }else{
      r.log.push(store.choice(r,e,pos));flow.select(r.nodes.get(e.id),pos);
    }
    if(pos%4096===0)flow.checkpoint(pos);
    return r.log[pos];
  }
  return {r,flow,archive,append};
}
function row(i,parents=[]){
  return {type:"node",id:String(i),parents,formula:"p("+i+")",role:parents.length?"derived":"input"};
}
test("flat edges resolve late parents, deduplicate topology and preserve wire variants",()=>{
  const {r,append,archive}=graph(),e=row(1,["0","0"]),child=append(e);
  assert.deepEqual(r.children.get("0"),[child]);
  append(row(0));
  for(let i=2;i<=600;i++){
    append(row(i,["0",String(i-1)]));
    if(i===160)assert.equal(r.children.get("0").length,160);
  }
  assert.equal(r.children.get("0").length,600);
  assert.deepEqual(child.parents,["0"]);
  assert.deepEqual(child.toJSON(),e);
  assert.equal(r.edgeCount,1199);
  const variant={type:"select",id:"0",step:2,formula:"q",queue:{size:2,"x-data":["a"]}};
  append({type:"select",id:"0",step:1});
  const last=append(variant);archive.seal();
  assert.deepEqual(last.toJSON(),variant);assert.equal(last.formula,"q");
  assert.equal(r.nodes.get("0").formula,"p(0)");
});
test("sparse checkpoints restore exact prefixes across depth and selection changes",()=>{
  const {r,flow,append:write}=graph();r.flow=flow;
  const snapshots=new Map();
  function append(event){
    write(event);
    const pos=r.log.length-1;
    if([21,4085,4096,4100,8192,9002].includes(pos))
      snapshots.set(pos,structuredClone({...flow.plot}));
  }
  for(let i=0;i<8200;i++){
    append(row(i,i?[String(i-1)]:[]));
    if(i%6===0)append({type:"select",id:String(i),step:i/6+1});
  }
  assert.equal(snapshots.size,6);
  for(const pos of [8192,4100,9002,4096,4085,21,8192]){
    const h=flow.seek(pos);
    assert.deepEqual({...h.plot},snapshots.get(pos));
  }
});

test("closed timeline intervals match a fresh prefix including repeated choices",()=>{
  const {prefix}=require("../prooftrace/web/profile.js");
  const base={header:{},order:[{id:"a",pos:1,parents:[],ordinal:0,at_ms:0},
    {id:"b",pos:3,parents:["a"],ordinal:1,at_ms:2}],
    choices:[{id:"a",step:1,pos:2,at_ms:1},{id:"a",step:2,pos:4,at_ms:4,forced:true},
      {id:"b",step:3,pos:5,at_ms:5}],log:Array(6)};
  base.inferences=base.order.slice(1);base.nodes=new Map(base.order.map(n=>[n.id,n]));
  const run={...base,archive:{}};
  const json=value=>JSON.parse(JSON.stringify(value));
  for(const pos of [5,2,3,4,5]){
    assert.deepEqual(json(prefix(run,pos)),json(prefix({...base},pos)));
  }
});

test("closing a trace interrupts an export instead of succeeding with a prefix",async()=>{
  const a=new Archive({enabled:false});
  for(let i=0;i<512;i++)a.add(row(i));
  const events=a.records();
  for(let i=0;i<256;i++)assert.equal((await events.next()).value.id,String(i));
  a.close();
  await assert.rejects(events.next(),/closed/);
});
test("page consumers keep an oversize working set resident only while processing",async t=>{
  memoryDB(t);
  const a=new Archive({threshold:1,maxPages:1});
  for(let i=0;i<1100;i++)a.add(row(i));
  await a.pressure(true);
  const positions=[0,256,512,768];
  const ids=await a.withPages(positions,()=>positions.map(i=>a.read(i).id));
  assert.deepEqual(ids,positions.map(String));
  assert.equal(a.cache.size,1);
  await assert.rejects(a.withPages(positions,()=>{throw Error("stop");}),/stop/);
  assert.equal(a.cache.size,1);assert(a.pages.every(p=>!p.inUse));a.close();
});
