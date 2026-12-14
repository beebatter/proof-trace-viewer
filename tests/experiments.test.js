"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const Lab=require("../prooftrace/web/experiments.js");
const T=require("../prooftrace/web/turns.js");
function fixture(variant=false){
  const header={type:"start",mode:"search",prover:"Solver",selection:"decision",problem:"Example"};
  const x={type:"node",pos:1,ordinal:0,id:variant?"x":"a",parents:[],rule:"input",formula:variant?"p(X)|q(X)":"q(Y) | p(Y)"};
  const y={type:"node",pos:2,ordinal:1,id:"b",parents:[x.id,x.id],rule:variant?"resolve":"rename",formula:"f(a)"};
  const end={type:"finish",status:"proved",root:"b"};
  const choices=[{type:"select",id:x.id,step:1,queue:{rank:1,score:0}},
    {type:"select",id:y.id,step:2,forced:variant}];
  const run={header,nodes:new Map([[x.id,x],[y.id,y]]),used:new Set([x.id,y.id]),end,choices,
    unknown:new Set(),log:[header,x,y,...choices,end]};
  for(const e of run.log)Lab.observe(run,e);
  return run;
}
test("mode changes recompute registration, ancestry and direct inferences without changing formulas",()=>{
  const a=fixture(),b=fixture(true),raw=JSON.stringify([a.log,b.log]);
  function compare(mode){return T.compare(T.fromRun(a,mode),T.fromRun(b,mode));}
  assert.equal(compare("exact").firstDiff,1);
  const d=compare("structure"),report=Lab.comparison(d,[a.header,b.header]);
  assert.equal(report.first_divergence,null);
  assert.equal(report.first_exact_divergence,1);
  assert.deepEqual(report.inference,{first_difference:2,same:0,count:1});
  assert.equal(report.proof_overlap.ratio,1);
  assert.equal(report.registered_overlap.ratio,1);
  assert.equal(d.target.step,2);
  assert.equal(d.a.rows[0].formula,"q(Y) | p(Y)");
  assert.equal(compare("exact").proof.ratio,1/3);
  assert.equal(JSON.stringify([a.log,b.log]),raw);
  assert.throws(()=>T.compare(T.fromRun(a),T.fromRun(b,"structure")),/mode/);
});
test("parent multiplicity matters, unknown references are excluded from rule comparisons",()=>{
  const a=fixture(),b=fixture();
  b.log[2].parents.pop();
  assert.equal(T.compare(T.fromRun(a),T.fromRun(b)).firstInference,2);
  b.log[2].parents.push("missing");
  T.release(b);
  assert.equal(T.compare(T.fromRun(a),T.fromRun(b)).comparedInferences,0);
});
test("capability counts distinguish absent choices, zero score and separate timing",()=>{
  const run=fixture(true);
  assert.equal(Lab.snapshot(run).wait_steps.max,1);
  assert.equal(run.observed.longest.step,2);
  assert.equal(run.observed.firstForced,2);
  const c=Lab.capabilities(run);
  assert.equal(c.choices,2);assert.equal(c.scores,1);assert.equal(c.ranks,1);assert.equal(c.forced,1);
  run.header["x-order"]="separate";delete run.observed;
  for(const e of run.log)Lab.observe(run,e);
  assert.equal(Lab.snapshot(run).wait_steps,null);
  run.header.selection="none";
  assert.equal(Lab.capabilities(run).choices,null);
  run.broken=true;
  assert.equal(Lab.snapshot(run).proof,null);
});
test("disk scan and resident index use the same keys and honor cancellation",async()=>{
  const run=fixture();
  run.archive={disk:true,async *records(){yield* run.log;}};
  const original=T.fromRun(run,"structure");
  T.release(run);
  const task=T.fromHistory(run,"structure");
  T.release(run);
  await assert.rejects(task,/superseded/);
  const disk=await T.fromHistory(run,"structure");
  assert.deepEqual(disk.rows,original.rows);
  assert.equal((await T.fromHistory(run)).mode,"exact");
});
test("analysis import rejects unsafe references and incompatible alignment",()=>{
  const a={...Lab.snapshot(fixture()),trace_sha256:"1".repeat(64),selections:2,missing_parents:0,controls:{},vary:[]};
  const b={...a};
  const data={schema:"prooftrace/analysis-v1",mode:"structure",summary:{runs:2,pairs:1},runs:[a,b],
    pairs:[{left:0,right:1,alignment:"aligned",audit:{status:"unknown"},count:2,same:1,first_divergence:2,first_exact_divergence:1,jaccard:.5}]};
  assert.equal(Lab.validate(data),data);
  const proof_overlap={onlyA:1,onlyB:1,both:1,union:3,ratio:1/3};
  const report={...data,pairs:[{...data.pairs[0],proof_overlap}]};
  assert.equal(Lab.validate(report),report);
  proof_overlap.union=2;
  assert.throws(()=>Lab.validate(report));
  assert.throws(()=>Lab.validate({...data,runs:[a,{...b,vary:["budget_s"]}]}));
  for(const right of [null,2,"0",-1])assert.throws(()=>Lab.validate({...data,pairs:[{...data.pairs[0],right}]}));
  assert.throws(()=>Lab.validate({...data,runs:[a,{...b,status:"timeout"}]}));
  assert.throws(()=>Lab.validate({...data,runs:[a,{...b,status:"invalid",error:"bad",trace_sha256:18}]}));
  assert.throws(()=>Lab.validate({...data,pairs:[{...data.pairs[0],first_divergence:null}]}));
  a.controls={input_sha256:"1".repeat(64)};
  b.controls={input_sha256:"2".repeat(64)};
  assert.throws(()=>Lab.validate(data));
  data.pairs[0].audit.status="conflict";
  assert.equal(Lab.validate(data),data);
  b.selection="activation";
  assert.throws(()=>Lab.validate(data));
});
test("indexed decision filters use actual score zero, explicit overrides and snapshot bounds",async()=>{
  const r=fixture(true);
  r.archive={async task(fn){return fn();}};
  const filter={field:"score",op:"eq",threshold:0};
  assert.equal(Lab.matchChoice(r,0,filter).step,1);
  assert.equal(Lab.matchChoice(r,1,filter),null);
  assert.equal(Lab.matchChoice(r,1,{field:"gap",op:"ge",threshold:1}).step,2);
  assert.equal(Lab.matchChoice(r,1,{field:"proof",rule:"RESOL"}).step,2);
  assert.equal((await Lab.findChoices(r,{field:"forced"},0,1,20,()=>true)).rows.length,0);
  assert.equal((await Lab.findChoices(r,{field:"forced"},0,2,20,()=>true)).rows[0].step,2);
  r.header["x-order"]="separate";
  assert.equal(Lab.matchChoice(r,1,{field:"gap",op:"ge",threshold:1}),null);
});
test("source verification binds condition roles, identities and observed waits to original events",()=>{
  const audit=require("../prooftrace/web/audit.js"),run=fixture();
  const row={...Lab.snapshot(run),selections:2,controls:audit.controls(run.header),vary:[]};
  assert.ok(Lab.agrees(run,row));
  for(const change of [{vary:["strategy"]},{vary:null},{problem:"Other"},{prover:"Other"},{wait_steps:{max:0}}])
    assert.equal(Lab.agrees(run,{...row,...change}),false);
  run.header["x-experiment"]={vary:["strategy","model","strategy"]};
  assert.ok(Lab.agrees(run,{...row,vary:["model","strategy"]}));
  run.header["x-experiment"].vary=["input_sha256"];
  assert.ok(Lab.agrees(run,{...row,vary:null}));
  assert.equal(Lab.agrees(run,row),false);
});
