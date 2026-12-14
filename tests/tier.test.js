"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {Archive,Miss}=require("../prooftrace/web/archive.js");
const {Tier}=require("../prooftrace/web/tier.js");
const {Flow}=require("../prooftrace/web/stream.js");

function fixture(){
  const archive=new Archive({enabled:false});
  const r={archive,nodes:new Map(),order:[],inferences:[],inputs:[],edgeCount:0,header:{type:"start"}};
  const t=r.tier=new Tier(r),wire=[],choices=[];
  function commit(e){
    wire.push(e);archive.add(e);t.total++;
    if((wire.length-1)%4096===0&&wire.length>1)r.flow?.checkpoint(wire.length-1);
  }
  commit(r.header);
  function node(id,parents=[]){
    const e={type:"node",id,parents,rule:"join",role:parents.length?"derived":"input",at_ms:t.total};
    const {node:n}=r.storage.node(r,e,t.total);
    r.order.push(n);r.nodes.set(id,n);r.edgeCount=n.edges;
    (parents.length?r.inferences:r.inputs).push(n);
    if(r.flow)assert.ok(r.flow.append(n));
    commit(e);
  }
  function choose(id){
    const e={type:"select",step:choices.length+1,id,at_ms:t.total};
    if(e.step%41===3){e.formula="∀x";e.forced=true;e.queue={size:e.step,rank:1};}
    t.prepare(e);t.choose(e,r.nodes.get(id),t.total);
    r.flow?.select(r.nodes.get(id),t.total);
    choices.push({...e,pos:t.total});
    commit(e);
  }
  return {r,t,wire,choices,node,choose};
}

test("late and duplicate parents, activation boundary and repeated selections",()=>{
  const {r,t,wire,node,choose,choices}=fixture();
  node("a",["b","b"]);node("b");choose("b");node("c",["a","b"]);choose("a");
  for(let i=0;i<9400;i++)choose(i%5?"b":"a");
  t.finish();
  assert.deepEqual(r.order[0].parents,["b"]);
  assert.deepEqual(r.children.get("b").map(n=>n.id),["a","c"]);
  assert.deepEqual(r.children.get("b",r.choices[0].childHead).map(n=>n.id),["a"]);
  const byId=new Map();
  for(const row of choices){
    byId.set(row.id,row.step);
    assert.equal(t.latest("b",row.pos).step,byId.get("b"));
    assert.equal(t.latest("a",row.pos)?.step,byId.get("a"));
    assert.equal(t.position(row.step),row.pos);
    assert.deepEqual(t.event(row.pos).toJSON(),wire[row.pos]);
  }
  assert.deepEqual([...r.forced].map(e=>e.step),choices.filter(e=>e.forced).map(e=>e.step));
});

test("cold graph and selection pages restore exact historical projections and release pins",async()=>{
  const {r,t,wire,node,choose}=fixture();
  r.flow=new Flow(r);
  const snapshots=new Map();
  for(let i=0;i<6400;i++){
    node(String(i),i?[String(i>>1),String(i-1)]:[]);
    if(i%3===1)choose(String(i));
    if(i%97===0)choose(String(Math.floor(i/5)));
    if(i%509===20){
      const {plot:p}=r.flow;
      snapshots.set(wire.length-1,[p.edges.slice(),p.count.slice(),p.picks.slice()]);
    }
  }
  t.finish();
  const pages=[...t.pages,...t.graph.blocks];
  const disk=new Map(pages.map(p=>[p.key,p.data]));
  t.pool.limit=2;t.pool.waiting=[];
  for(const p of pages){p.data=null;t.pool.evicted+=p.rows;}
  r.archive.db={transaction(){
    const tx={objectStore:()=>({get:k=>({result:structuredClone(disk.get(k))})})};
    queueMicrotask(()=>tx.oncomplete());return tx;
  }};
  assert.throws(()=>r.choices[0].forced,Miss);
  for(const [pos,expected] of [...snapshots].reverse()){
    const {plot:p}=await r.archive.task(()=>r.flow.seek(pos));
    assert.deepEqual([p.edges,p.count,p.picks],expected);
    assert.ok(t.pool.hot.size<=2&&pages.every(p=>!p.inUse));
  }
  assert.ok(t.pool.reads>2);
  t.pool.limit=0;t.pool.trim();
  disk.delete("s0");
  await assert.rejects(r.archive.task(()=>r.choices[0].id),/damaged/);
  assert.equal(t.pages[0].inUse,0);
});

test("compacted profile bins preserve exact prefix totals, peaks and ranges",()=>{
  const {r,t,node,choose}=fixture();
  node("x");
  for(let i=0;i<33013;i++){
    if(i%3===0)node(String(i),["x"]);
    choose("x");
  }
  t.finish();
  assert.ok(t.stats.blocks.length<=4096);
  const n=32917;
  const rows=t.stats.series(n,t.position(n));
  for(const metric of ["newInferences","size","gap","elapsed_ms","parents"]){
    let step=13;
    for(const b of rows.bins(metric,step,n,52)){
      assert.equal(b.from,step);
      let total=0,peak=null,count=0;
      for(;step<=b.to;step++){
        const v=rows[step-1][metric];
        if(!Number.isFinite(v))continue;
        total+=v;count++;
        if(peak===null||v>peak)peak=v;
      }
      assert.equal(b.total,total);assert.equal(b.samples,count);assert.equal(b.peak,peak);
    }
    assert.equal(step,n+1);
  }
});
