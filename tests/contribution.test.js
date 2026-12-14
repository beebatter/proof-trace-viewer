"use strict";
const test=require("node:test"), assert=require("node:assert/strict");
const {Flow,Storage,Successors}=require("../prooftrace/web/stream.js");
const {analyze}=require("../prooftrace/web/atlas.js");
const {index,view}=require("../prooftrace/web/contribution.js");

// Use the viewer's real edge representation, including forward references,
// deduplication and a root which need not be the final registered node.
function trace(rows,root,status="proved"){
  const storage=new Storage();
  const r={log:[{}],nodes:new Map(),order:[],children:new Successors(storage),edgeCount:0};
  for(const [id,...parents] of rows){
    const {node}=storage.node(r,{type:"node",id,parents,rule:"opaque",
      role:parents.length?"derived":"input",formula:"unparsed"},r.log.length);
    r.log.push(node);r.nodes.set(id,node);r.order.push(node);
    r.children.append(node);r.edgeCount=node.edges;
  }
  r.end={type:"finish",status,root};
  r.log.push(r.end);
  r.analysis=analyze(r);
  return r;
}
const at=(r,id)=>view(r,{pos:r.log.length-1,id});

test("the entire proof strip disappears before finish, on failures and without an explicit root",()=>{
  const rows=[["p"],["q","p"]];
  const r=trace(rows,"q","unsatisfiable");
  assert.ok(at(r,"q"));
  for(let pos=0;pos<r.log.length-1;pos++)assert.equal(view(r,{pos,id:"p"}),null);
  for(const flag of ["broken","incomplete"])assert.equal(at({...r,[flag]:true},"p"),null);
  for(const status of ["timeout","unknown","cancelled","satisfiable","error"])
    assert.equal(at(trace(rows,"q",status),"q"),null);
  assert.equal(at(trace(rows),"p"),null);
  assert.equal(at(trace(rows,"absent"),"p"),null);
  assert.equal(at(trace([["p","q"],["q","p"]],"p"),"p"),null);
  r.end=null;
  assert.equal(at(r,"q"),null);
});

test("rendered ancestry follows only reported edges even when a separate branch is deeper",()=>{
  const r=trace([["ω","a","b","b"],["a","c"],["b","c"],["c"],["detour","c"],
    ["next","detour"],["last","next"]],"ω");
  const proof=index(r);
  assert.strictEqual(index(r),proof);
  assert.deepEqual([...proof.used],["ω","a","b","c"]);
  assert.equal(proof.inferences,3);
  assert.equal(proof.missing,0);
  assert.deepEqual(at(r,"ω").parents,["a","b"]);
  assert.deepEqual(at(r,"c").children.map(n=>n.id),["a","b"]);
  const outside=at(r,"last");
  assert.equal(outside.cited,false);
  assert.deepEqual(outside.cells.map(cell=>cell.id),["c","a","ω"]);
  assert.equal(at(r,"c").hops,2);
  assert.equal(at(r,"b").main,false);
  assert.equal(at(r,"b").hops,1);
  assert.deepEqual(at(r,"b").cells.map(cell=>cell.id),["b","ω"]);
});

test("missing references are counted on the recorded proof, never across unrelated branches",()=>{
  const r=trace([["s","constructor","missing"],["constructor","__proto__"],["__proto__"],
    ["other","elsewhere"]],"s");
  assert.deepEqual(at(r,"s").parents,["constructor","missing"]);
  assert.equal(index(r).missing,1);
  assert.equal(r.analysis.missing,2);
  assert.equal(index(r).used.has("missing"),false);
  assert.deepEqual(at(r,"s").cells.map(cell=>cell.id),["__proto__","constructor","s"]);
  const only=at(trace([["single"]],"single"));
  assert.equal(only.hops,0);
  assert.equal(only.cells.length,1);
  assert.equal(only.proof.inferences,0);
  const missing=at(trace([["single","unseen"]],"single"));
  assert.equal(missing.proof.inferences,0);
  assert.equal(missing.proof.missing,1);
});

test("the incremental graph uses the same paths without re-reading cold ancestry",()=>{
  const r=trace([["p"],["x","p"],["other"],["q","other","x"]],"q");
  const flow=new Flow(r);
  for(const n of r.order)assert.ok(flow.append(n));
  r.analysis=flow.analysis();
  index(r);
  for(const n of r.order.slice(0,-1))Object.defineProperty(n,"parents",{get(){assert.fail("cold graph");}});
  assert.deepEqual(at(r,"q").cells.map(c=>c.id),["p","x","q"]);
});

test("a side branch uses an actual shortest path when longer alternatives exist",()=>{
  const r=trace([["x"],["y","x"],["z","y"],["u","z"],["v","u"],
    ["side"],["longer","side"],["longest","longer"],["shortcut","side"],
    ["end","v","longest","shortcut"]],"end");
  const v=at(r,"side");
  assert.equal(v.main,false);
  assert.deepEqual(v.cells.map(cell=>cell.id),["side","shortcut","end"]);
  assert.deepEqual(v.children.map(n=>n.id),["longer","shortcut"]);
});

test("deep paths retain the focus and exact skip counts without touching archived payloads",()=>{
  const depth=20000;
  function* rows(){
    for(const key of ["x","y"]){
      yield [key+0];
      for(let i=1;i<depth;i++)yield [key+i,key+(i-1)];
    }
    yield ["end","x"+(depth-1),"y"+(depth-1)];
  }
  const r=trace(rows(),"end");
  index(r);
  for(const n of r.order)Object.defineProperty(n,"formula",{get(){assert.fail("cold formula");}});
  for(const [id,hops,length] of [["end",0,depth+1],["x30",depth-30,depth+1],
    ["y25",depth-25,depth-25+1],["y19999",1,2]]){
    const {cells,hops:distance}=at(r,id);
    assert.equal(distance,hops);
    assert.ok(cells.length<=7);
    assert.ok(cells.some(c=>!c.skip&&c.id===id));
    assert.equal(cells.at(-1).id,"end");
    assert.equal(cells.reduce((sum,c)=>sum+(c.skip||1),0),length);
    for(const [i,c] of cells.entries()){
      if(c.skip)assert.ok(r.nodes.has(c.id));
      else if(i&&!cells[i-1].skip)assert.ok(r.nodes.get(c.id).parents.includes(cells[i-1].id));
    }
  }
});
