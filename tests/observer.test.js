"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {readFileSync}=require("node:fs");
const vm=require("node:vm");
const {Archive}=require("../prooftrace/web/archive.js");
const {Tier}=require("../prooftrace/web/tier.js");
const {Storage}=require("../prooftrace/web/stream.js");
const {create}=require("../prooftrace/web/observer.js");
const settled=()=>new Promise(resolve=>setImmediate(resolve));

function fixture(tiered, separate=false, proof=false){
  const archive=new Archive({enabled:false});
  const run={archive,log:[],choices:[],nodes:new Map(),order:[],edgeCount:0,inferences:[]};
  if(tiered)run.tier=new Tier(run);
  else run.storage=new Storage(archive);
  const header={type:"start",schema:"prooftrace/v1",problem:"Θ",prover:"P",
    selection:proof?"none":"activation",mode:proof?"proof":"search"};
  if(separate)header["x-order"]="separate";
  const source={type:"node",id:"a",formula:"p(X)",role:"derived",rule:"resolve",
    parents:["b","b"],at_ms:1};
  const first={type:"select",id:"a",step:1,formula:"p(χ)",at_ms:2,forced:false,
    queue:{name:"Q",size:3,rank:1,score:0,"x-private":[1]}};
  const later={type:"node",id:"b",formula:"future(a)",role:"input",rule:"axiom",parents:[]};
  const second={type:"select",id:"a",step:2,reason:"again"};
  const events=proof?[header,source,later]:separate?[header,source,later,first,second]:
    [header,source,first,later,second];
  events.push({type:"finish",status:"unknown"});
  for(const event of events){
    const pos=run.log.length;
    let item=event;
    if(event.type==="start")run.header=event;
    if(event.type==="node"){
      const {node}=run.storage.node(run,event,pos);
      run.nodes.set(node.id,node);run.order.push(node);run.edgeCount=node.edges;item=node;
    }
    if(event.type==="select"){
      if(tiered)run.tier.choose(event,run.nodes.get(event.id),pos);
      else{item=run.storage.choice(run,event,pos);run.choices.push(item);}
    }
    if(event.type==="finish")run.end=event;
    run.archive.add(event);
    if(tiered)run.tier.total++;
    else run.log.push(item);
  }
  if(tiered)run.tier.finish();
  return {run,first,source};
}
const at=(run,pos,step,id="a")=>({run,pos,step,id,level:"branch",expanded:true});

for(const tiered of [false,true])test("registered and activation formulas, prefix safety and frozen data, tier="+tiered,async()=>{
  const api=create(),values=[];
  const {run,source,first}=fixture(tiered);
  let reads=0;
  const read=run.archive.read.bind(run.archive);
  run.archive.read=i=>{reads++;return read(i);};
  api.commit(at(run,2,1));
  await settled();
  assert.equal(reads,0);
  const stop=api.subscribe(v=>values.push(v));
  await settled();
  const firstView=values[0];
  assert.deepEqual(firstView.cursor,{pos:2,type:"select",at_ms:2,nodes:1,selections:1});
  assert.equal(firstView.level,"branch");
  assert.equal(firstView.focus.formula,first.formula);
  assert.equal(firstView.focus.registered_formula,source.formula);
  assert.deepEqual(firstView.focus.parents,["b","b"]);
  assert.deepEqual(firstView.choice,{pos:2,step:1,at_ms:2,forced:false,formula_changed:true,
    queue:{name:"Q",size:3,rank:1,score:0}});
  assert.equal(JSON.stringify(firstView).includes("future"),false);
  assert.deepEqual(JSON.parse(JSON.stringify(firstView)),firstView);
  for(const part of [firstView,firstView.trace,firstView.focus,firstView.focus.parents,
      firstView.choice,firstView.choice.queue,firstView.cursor])assert(Object.isFrozen(part));
  assert.throws(()=>{firstView.focus.parents.length=0;},TypeError);
  assert.throws(()=>{firstView.choice.queue.size=8;},TypeError);
  assert.equal(Object.isFrozen(first.queue),false);
  assert.equal(Object.isFrozen(source.parents),false);
  api.commit(at(run,4,2));
  await settled();
  assert.equal(values[1].focus.formula,source.formula);
  assert.deepEqual(values[1].choice,{pos:4,step:2,formula_changed:null,reason:"again"});
  api.commit(at(run,5,1));
  await settled();
  assert.equal(values[2].choice.step,1);
  assert.equal(values[2].cursor.status,"unknown");
  assert.equal(values[2].cursor.selections,2);
  api.commit(at(run,1,2));
  await settled();
  assert.equal(values[3].choice,null);
  assert.equal(values[3].focus.formula,"p(X)");
  assert.equal(values[3].cursor.selections,0);
  api.commit(at(run,2,1,"b"));
  await settled();
  assert.equal(values[4].focus,null);
  assert.equal(values[4].choice,null);
  assert.equal(values[4].cursor.status,undefined);
  assert.equal(values[4].level,null);
  stop();
  const before=reads;
  api.commit(at(run,3,1));
  await settled();
  assert.equal(reads,before);
  assert.equal(values.length,5);
});

test("separate clocks, proof nodes, refocus after restoration and empty states",async()=>{
  const api=create(),values=[];
  api.subscribe(v=>values.push(v));
  const {run}=fixture(true,true);
  api.commit(at(run,3,1));
  await settled();
  assert.equal(values[0].trace.order,"separate");
  assert.equal(values[0].choice.step,1);
  const saved=fixture(true,true).run;
  api.commit(at(saved,3,1));
  await settled();
  assert.notEqual(values[0].trace.instance,values[1].trace.instance);
  assert.deepEqual(values[0].focus,values[1].focus);
  const proof=fixture(false,false,true).run;
  api.commit(at(proof,3,0));
  await settled();
  assert.equal(values[2].trace.order,"proof");
  assert.equal(values[2].choice,null);
  assert.equal(values[2].cursor.selections,0);
  assert.equal(values[2].focus.id,"a");
  for(const v of [{run:null},{run:{}},{run,compare:true}]){api.commit(v);await settled();}
  assert.deepEqual(values.slice(3).map(v=>v.view),["empty","waiting","compare"]);
  for(const v of values.slice(3))assert.ok(!v.focus&&!v.cursor&&!v.choice&&!v.trace);
});

test("deferred read cannot publish stale data, failed reads are contained",async()=>{
  const api=create(),values=[],{run}=fixture(false);
  let resolve;
  run.archive.task=fn=>new Promise(done=>{resolve=()=>done(fn());});
  api.subscribe(x=>values.push(x));
  api.commit(at(run,2,1));
  await settled();
  const newer=fixture(true).run;
  api.commit(at(newer,4,2));
  resolve();
  await settled();
  assert.equal(values.length,1);
  assert.equal(values[0].choice.step,2);
  run.archive.task=async()=>{throw Error("Storage unavailable");};
  api.commit(at(run,4,2));
  await settled();
  assert.equal(values.at(-1).view,"unavailable");
  assert.equal(values.at(-1).focus,null);
  api.commit(at(newer,2,1));
  await settled();
  assert.equal(values.at(-1).choice.step,1);
});

test("browser surface exposes only subscribe, isolates listeners and supports AbortSignal",async()=>{
  const warnings=[];
  const context=vm.createContext({window:{PTProfile:require("../prooftrace/web/profile.js")},
    queueMicrotask,console:{warn:s=>warnings.push(s)}});
  vm.runInContext(readFileSync(require.resolve("../prooftrace/web/observer.js"),"utf8"),context);
  const bridge=context.window.ProofTraceObserver;
  assert(Object.isFrozen(bridge));
  assert.deepEqual(Object.keys(bridge),["subscribe"]);
  const {run}=fixture(false),controller=new AbortController();
  context.frame=at(run,2,1);
  const emit=()=>vm.runInContext("PTObserver.commit(frame)",context);
  const seen=[];
  const one=bridge.subscribe(()=>{throw Error("one");});
  const two=bridge.subscribe(async()=>{throw Error("two");});
  bridge.subscribe(v=>seen.push(v),{signal:controller.signal});
  emit();
  await settled();
  assert.equal(seen.length,1);
  assert.equal(warnings.length,2);
  one();two();
  const other=[];
  bridge.subscribe(v=>other.push(v));
  await settled();
  assert.equal(other.length,1);
  assert.equal(seen.length,1);
  controller.abort();
  bridge.subscribe(v=>seen.push(v),{signal:controller.signal});
  emit();
  await settled();
  assert.equal(other.length,2);
  assert.equal(seen.length,1);
});

test("same-turn updates publish only the current trace and explicit unchanged spelling",async()=>{
  const api=create(),seen=[];
  const source={type:"node",id:"a",pos:1,formula:"P",parents:[],rule:"input",role:"input"};
  const choice={type:"select",id:"a",pos:2,step:1,formula:"P"};
  const header={type:"start",prover:"S",problem:"T",mode:"search",selection:"given"};
  const run={header,nodes:new Map([["a",source]]),choices:[choice],log:[header,source,choice],order:[source]};
  api.subscribe(v=>seen.push(v));
  api.commit(at(run,1,0));
  api.commit({...at(run,2,1),follow:true,live:true});
  await settled();
  assert.equal(seen.length,1);
  assert.equal(seen[0].choice.formula_changed,false);
  assert.equal(seen[0].following,true);
  assert.equal(seen[0].choice.queue,undefined);
  api.commit(at(run,0,0));
  await settled();
  assert.equal(seen[1].focus,null);
  assert.deepEqual(seen[1].cursor,{pos:0,type:"start",nodes:0,selections:0});
});
