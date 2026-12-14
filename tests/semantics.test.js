"use strict";
const assert=require("node:assert/strict");
const test=require("node:test");
const fs=require("node:fs");
const path=require("node:path");
const S=require("../prooftrace/web/semantics.js");

function example(key) {
  const file=path.join(__dirname,"..","examples","semantic",key+".jsonl");
  return fs.readFileSync(file,"utf8").trim().split(/\r?\n/).map(JSON.parse);
}
function state() {return {nodes:new Map(),inputs:[]};}
function insert(run,item) {
  run.nodes.set(item.id,item);
  if(item.role==="input"||item.role==="goal") run.inputs.push(item);
  return item;
}
function raw(run,id,formula,pos,parents=[],rule="input") {
  return insert(run,{type:"node",id,formula,pos,parents,rule,role:parents.length?"derived":"input"});
}

function paint(model) {
  let labels=0;
  const g={};
  for(const method of ["rect","text","line","path","arrow","circle"]) {
    g[method]=(...values)=>{
      for(const value of values) if(typeof value==="number") assert(Number.isFinite(value));
      if(method==="text") labels++;
    };
  }
  model.draw(g);
  assert(labels>0,"A semantic diagram must label its content");
}

function playback(events,rename,en) {
  const run=state(), summary=[];
  const key=x=>rename?"opaque-"+x:x;
  for(const [pos,e] of events.entries()) {
    if(e.type==="start") {
      run.header=rename?{...e,prover:"Mystery",problem:"No title"}:e;
      continue;
    }
    if(e.type==="finish") continue;
    const id=key(e.id);
    if(e.type==="node") {
      const n={...e,pos,id,parents:e.parents.map(key)};
      if(rename) {
        n.label="IGNORE_THIS";
        n["x-reading"]={label:"IGNORE_THIS",story:"IGNORE_THIS"};
      }
      insert(run,n);
    }
    const node=run.nodes.get(id);
    assert(node);
    const action=e.type==="select"?{...e,id,pos}:null;
    const ctx=S.makeContext(run,node,pos,en,action);
    assert(ctx.body.length>0);
    assert.equal(ctx.selected?.step,action?.step);
    assert.equal(ctx.node.formula,action?.formula||node.formula);
    assert(ctx.parents.every(p=>run.nodes.get(p.id).pos<=pos));
    assert(ctx.inputs.every(p=>run.nodes.get(p.id).pos<=pos));
    const model=S.read(ctx);
    assert(model.title && model.tag && model.explain && model.basis);
    assert.doesNotMatch(model.title+model.explain,/IGNORE_THIS/);
    assert.notEqual(model.kind,"structure",ctx.body);
    assert.notEqual(S.name(model.kind,en),S.name("structure",en));
    const group=S.group(model);
    assert(Object.hasOwn(S.categories,group));
    paint(model);
    summary.push([e.type,model.kind,group]);
  }
  return summary;
}

const cases=[
  ["bounds",8,0,"bounds","conflict"],
  ["budget",17,0,"bounds","conflict"],
  ["equality",20,0,"equality","conflict"],
  ["geometry",4,0,"geometry","checked"],
  ["logic",7,4,"logic","conflict"],
  ["route",23,19,"graph","conflict"],
  ["sets",10,8,"sets","conflict"]
];
for(const [key,nodes,selections,kind,group] of cases) {
  test(key+" · real prefixes retain their semantic family after renaming",()=>{
    const events=example(key);
    const steps=playback(events,false,false);
    assert.equal(steps.filter(row=>row[0]==="node").length,nodes);
    assert.equal(steps.filter(row=>row[0]==="select").length,selections);
    assert.deepEqual(steps.at(-1),["node",kind,group]);
    assert.deepEqual(playback(events,true,false),steps);
    assert.deepEqual(playback(events,true,true),steps);
  });
}

test("unseen or unrelated premises cannot provide a contradiction witness",()=>{
  const run=state();
  raw(run,"start","x >= 5",1);
  raw(run,"unrelated","x <= 2",2);
  const root=raw(run,"root","false",3,["start","later"],"unit-resolution");
  raw(run,"later","x <= 3",4);
  const early=S.makeContext(run,root,3,true);
  assert.deepEqual(early.missing,["later"]);
  assert.deepEqual(early.inputs.map(n=>n.id),["start"]);
  assert.equal(early.partial,true);
  const model=S.read(early);
  assert(model.warning);
  assert.notEqual(model.kind,"bounds");
  const late=S.makeContext(run,root,4,true);
  assert.equal(S.read(late).kind,"bounds");
  assert.equal(S.read(late).warning,"");
  assert.deepEqual(late.inputs.map(p=>p.id),["start","later"]);
});

test("unrecognized syntax keeps recorded dependencies and marks missing IDs",()=>{
  const run=state();
  raw(run,"origin","theta",1);
  const target=raw(run,"node","∀ x ∈ U . φ(x) ⊢ ψ(x)",2,["origin","absent"],"custom");
  const ctx=S.makeContext(run,target,2,false);
  const m=S.read(ctx);
  assert.deepEqual(ctx.parents.map(p=>p.id),["origin"]);
  assert.deepEqual(ctx.missing,["absent"]);
  assert.equal(ctx.body,target.formula);
  assert.equal(m.kind,"structure");
  assert.equal(S.group(m),"structure");
  assert(m.warning);
  paint(m);
});

test("resolution requires matching complementary literals, remainder and rule",()=>{
  const run=state();
  raw(run,"condition","~r(t) | q(t)",1);
  raw(run,"observation","r(t)",2);
  const target=raw(run,"result","q(t)",3,["condition","observation"],"resolution");
  const model=n=>S.read(S.makeContext(run,n,3,true));
  assert.equal(model(target).tag,"Elimination");
  assert.match(model(target).title,/r\(t\)/);
  assert.notEqual(model({...target,rule:"opaque"}).tag,"Elimination");
  assert.notEqual(model({...target,formula:"unrelated"}).tag,"Elimination");
  assert.notEqual(model({...target,parents:[...target.parents,"absent"]}).tag,"Elimination");
});

test("a selection uses its own formula only for the matching ID and visible step",()=>{
  const run=state();
  const original=raw(run,"chosen","old_statement",1);
  const step={type:"select",id:original.id,step:1,pos:3,formula:"cnf(row,plain, (x >= 9))."};
  const before=S.makeContext(run,original,2,false,step);
  assert.equal(before.selected,null);
  assert.equal(S.read(before).kind,"logic");
  const at=S.makeContext(run,original,3,false,step);
  assert.equal(at.body,"(x >= 9)");
  assert.equal(at.node.formula,step.formula);
  assert.equal(S.read(at).kind,"bounds");
  assert.equal(S.makeContext(run,original,3,false,{...step,id:"other"}).body,"old_statement");
  assert.equal(run.nodes.get(original.id).formula,"old_statement");
});

test("indexed coordinate evidence never reads unrelated or future inputs",()=>{
  const run={header:{},nodes:new Map(),inputs:[],coordinates:[]};
  for(let pos=1;pos<400;pos++){
    const formula=pos%2?"p(a)":"point(x,"+pos+",0)";
    const n={id:String(pos),role:"input",parents:[],pos,formula};
    run.nodes.set(n.id,n);run.inputs.push(n);
    S.indexInput(run.coordinates,n,formula);
    if(pos%2||pos>10)Object.defineProperty(n,"formula",{get(){throw Error("outside prefix or unrelated");}});
  }
  assert.equal(run.coordinates.length,128);
  const ctx=S.makeContext(run,run.nodes.get("10"),10);
  assert.deepEqual(ctx.known.map(n=>n.id),["2","4","6","8","10"]);
});
