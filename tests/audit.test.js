const test=require("node:test");
const assert=require("node:assert/strict");
const {compareHeaders,observe,capabilities}=require("../prooftrace/web/audit.js");

function header(extra={}){
  return {type:"start",mode:"search",selection:"given",problem:"shared",prover:"lab",
    "x-experiment":{input_sha256:"A".repeat(64),solver_sha256:"b".repeat(64),
      collection:"events",seed:0,budget_s:12.5,preprocessor:"none",
      strategy:"A",model:"none",intervention:"none",vary:["strategy"],...extra}};
}
test("control mismatches are independent of display titles",()=>{
  const audit=compareHeaders(header(),{...header({strategy:"B"}),problem:"alias"});
  assert.equal(audit.status,"consistent");
  assert.equal(audit.fields.find(f=>f.key==="strategy").role,"treatment");
  assert.equal(compareHeaders(header(),header({seed:1})).status,"conflict");
  assert.equal(compareHeaders(header(),header({input_sha256:"f".repeat(64)})).status,"conflict");
  assert.equal(compareHeaders(header(),header({input_sha256:"a".repeat(64)})).status,"consistent");
});
test("unsupported or unilaterally declared varying controls are not ignored",()=>{
  assert.equal(compareHeaders(header(),header({strategy:"B",vary:[]})).status,"conflict");
  for(const vary of [null,true,"seed",["seed"],["toString"],["__proto__"]]){
    const result=compareHeaders(header({vary}),header({vary}));
    assert.equal(result.status,"unknown");
    assert.equal(result.vary_agreed,false);
  }
  const parent=Object.create(header()["x-experiment"]);
  assert.equal(compareHeaders(header(),{...header(),"x-experiment":parent}).status,"unknown");
  assert.equal(compareHeaders({},{}).status,"unknown");
});
test("score zero counts, proof-only has unknown choice count",()=>{
  const counters=observe({steps:2,missing_parents:0},header());
  observe(counters,{type:"select",queue:{rank:1,score:0}});
  observe(counters,{type:"select",forced:true});
  const end={status:"unsatisfiable",root:"a"};
  assert.deepEqual(capabilities(header(),end,counters),{selection:"given",choices:2,
    finished:true,proof:"available",timeline:true,missing_parents:0,queues:1,ranks:1,scores:1,forced:1});
  assert.equal(capabilities({...header(),mode:"proof",selection:"none"},end,counters).choices,null);
  assert.equal(capabilities(header(),{status:"timeout",root:"a"},counters).proof,"unavailable");
  assert.equal(capabilities(header(),end,{steps:0}).proof,"partial");
});
