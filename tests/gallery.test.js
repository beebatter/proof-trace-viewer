"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {preview,prepare}=require("../prooftrace/web/gallery.js");
const {capabilities}=require("../prooftrace/web/experiments.js");

const header={type:"start",prover:"Custom",selection:"decision",problem:"Different"};
const node=(id,...parents)=>({type:"node",id,parents,formula:"p("+id+")"});
const choose=(id,step,formula)=>({type:"select",id,step,formula});
const end={type:"finish",status:"proved",root:"result"};

test("preview uses actual IDs, repeated choices and the selection-time spelling",()=>{
  const events=[header,node("result","late"),node("side","unseen"),node("late"),
    choose("late",1),choose("side",2),choose("late",3,"q(a)"),end];
  const before=JSON.stringify(events),d=preview(events);
  assert.deepEqual(d.marks,[true,false,true]);
  assert.equal(d.steps[0].formula,"p(late)");
  assert.equal(d.steps[2].formula,"q(a)");
  assert.equal(d.missing,1);
  assert.equal(d.proof,2);
  assert.equal(JSON.stringify(events),before);
  assert.deepEqual(preview([...events.slice(0,-1),{...end,root:"side"}]).marks,[null,null,null]);
  for(const status of ["timeout","satisfiable","cancelled","error","unknown"]){
    assert.equal(preview([...events.slice(0,-1),{...end,status}]).proof,null);
  }
});

test("absence of choices never turns file order into search events",()=>{
  const graph=[header,node("result"),end];
  const item={id:"Different",title:["标题","A title"],topic:["领域","Topic"],traces:[{key:"rec"}]};
  const model=prepare({cases:[item]},{rec:graph});
  assert.equal(model.columns[0].prover,header.prover);
  assert.equal(model.longest,0);
  assert.equal(model.byKey.get("rec"),item);
  assert.equal(model.rows[0].lanes.values().next().value.count,0);
  assert.equal(prepare(null,{}).rows.length,0);
});

test("missing references outside a verified ancestry do not prevent comparison",()=>{
  const run={header,end,choices:[],unknown:new Set(["unseen"])};
  assert.equal(capabilities(run).proof,"partial");
  run.used=new Set(["result"]);
  assert.equal(capabilities(run).proof,"available");
  assert.equal(capabilities(run).missing_parents,1);
  run.broken=true;
  assert.equal(capabilities(run).proof,"unavailable");
});
