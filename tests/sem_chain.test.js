"use strict";
const assert=require("node:assert/strict");
const test=require("node:test");
const fs=require("node:fs");
const path=require("node:path");
const reader=require("../prooftrace/web/sem_chain.js");

const lift="~fx(U,V) | hx(U,V)";
const extend="~fx(V,W) | hx(U,W) | ~hx(U,V)";
const trans="~hx(U,V) | ~hx(V,W) | hx(U,W)";
const edges=["fx(a,b)","fx(b,c)","fx(c,d)"];
function context(rows=[lift,extend,...edges],body="hx(a,d)") {
  const inputs=rows.map((body,i)=>({body,id:"e"+i,role:"input"}));
  return {inputs,body,parents:inputs.slice(-2),node:{id:"out",role:"derived"},missing:[]};
}
function check(c) {
  const m=reader.read(c);
  assert.equal(m?.kind,"graph");
  assert(m.proof.operation==="relation-chain" && m.title && m.basis && m.explain && m.tag);
  assert(m.flags.includes("chainWitness"));
  const point=(x,y)=>assert(x>=0&&x<=720&&y>=0&&y<=240);
  const labels=[];
  m.draw({
    rect(x,y,w,h){point(x,y);point(x+w,y+h);},
    arrow(x,y,u,v){point(x,y);point(u,v);assert(x<u);},
    line(x,y,u,v){point(x,y);point(u,v);},
    text(x,y,s){point(x,y);labels.push(s);}
  });
  assert(labels.length>=5);
  return m;
}

test("renamed binary chains survive reversed premise order and misleading labels",()=>{
  for(let i=0;i<40;i++) {
    const a="opaque_"+i,b="mystery_"+(40-i);
    const rename=s=>s.replaceAll("fx",a).replaceAll("hx",b);
    const rows=[...edges,extend,lift,"fx(b,e)","fx(c,a)"].map(rename);
    const ctx=context(rows,rename("hx(a,d)"));
    ctx.node.label="IGNORE";
    for(const en of [true,false]) {
      const r=check({...ctx,en});
      assert.deepEqual(r.proof.nodes,["a","b","c","d"]);
      assert.deepEqual(r.proof.edges.map(e=>e.id),["e0","e1","e2"]);
      assert.equal(r.proof.relation,b);
      assert.equal(r.proof.predicate,a);
      assert(!r.title.includes("IGNORE"));
    }
  }
});

test("captured route ancestry with all predicate names replaced",()=>{
  const records=fs.readFileSync(path.join(__dirname,"../examples/semantic/route.jsonl"),"utf8")
    .trim().split("\n").map(JSON.parse);
  const nodes=new Map(records.filter(n=>n.type==="node").map(n=>[n.id,{...n,body:n.formula
    .replaceAll("edge","foo").replaceAll("reachable","bar")}]));
  const ctx=id=>{
    const node=nodes.get(id),keys=new Set([id]);
    for(const k of keys) for(const p of nodes.get(k).parents) keys.add(p);
    const inputs=[...keys].map(k=>nodes.get(k)).filter(n=>n.role==="input"||n.role==="goal");
    return {node,body:node.body,inputs,parents:node.parents.map(k=>nodes.get(k)),missing:[]};
  };
  const root=ctx(records.at(-1).root);
  const conflict=check(root);
  assert(conflict.flags.includes("conflict"));
  assert.deepEqual(conflict.proof.nodes,["a","b","c","d"]);
  const pos=check(ctx(conflict.proof.positive));
  assert.deepEqual(pos.proof.nodes,conflict.proof.nodes);
  assert.equal(pos.proof.relation,"bar");
  assert(!pos.flags.includes("conflict"));
});

test("pure transitivity and rule extension in either direction",()=>{
  const raw=edges.map(s=>s.replace("fx","hx"));
  const prepend="![P:$i,Q:$i,R:$i]: ((fx(P,Q) & hx(Q,R)) => hx(P,R))";
  const inc="! [X,Y] : (fx(X,Y) => hx(X,Y))";
  for(const [rules,parts,kind] of [
    [[trans],raw,"transitive"],[[inc,prepend],edges,"prepend"],[[lift,extend],edges,"append"],
    [[lift,trans],edges,"transitive"]]) {
    const {proof}=check(context([...rules,...parts]));
    assert(proof.rules.some(r=>r.kind===kind));
    assert.deepEqual(proof.nodes,["a","b","c","d"]);
  }
});

test("counterexamples with the wrong binding, direction, arity, or extra conditions decline",()=>{
  for(const step of ["~hx(X,Y)|~fx(Z,Y)|hx(X,Z)","~hx(X,Y)|~fx(Y,Z)|hx(Z,X)",
    "~hx(X,Y)|~fx(Y,U)|hx(X,Z)", "~hx(X,Y)|~fx(Y,X)|hx(X,X)",
    "~hx(X,Y)|~fx(Y,Z)|~side(X,Y)|hx(X,Z)", "~hx(X,Y)|~fx(Y,Z)|hx(X,Y,Z)",
    "! [X,Y] : (~hx(X,Y)|~fx(Y,Z)|hx(X,Z))",
    "? [X,Y,Z] : (~hx(X,Y)|~fx(Y,Z)|hx(X,Z))",
    "~hx(x,y)|~fx(y,z)|hx(x,z)","~anything(X,Y)|~fx(Y,Z)|hx(X,Z)"]) {
    assert.equal(reader.read(context([lift,step,...edges])),null,step);
  }
  for(const base of ["~fx(X,Y)|hx(Y,X)", "~other(X,Y)|hx(X,Y)", "~fx(X,X)|hx(X,X)"])
    assert.equal(reader.read(context([base,extend,...edges])),null);
  for(const rules of [[extend],[lift],[lift,extend,trans],[lift,extend,"~other(X,Y)|hx(X,Y)"]])
    assert.equal(reader.read(context([...rules,...edges])),null);
});

test("ground input evidence and a fully visible horizon are required",()=>{
  for(const extra of [{partial:true},{isolated:true},{missing:["hidden"]},{parents:[]},
      {node:{role:"goal"}},{node:{role:"input"}},{separate:true,selected:{step:1}}])
    assert.equal(reader.read({...context(),...extra}),null);
  for(const body of ["~hx(a,d)","hx(X,d)","~hx(X,d) | hx(Y,d)","hx(a,a)","hx(a,b)","hx(d,a)"])
    assert.equal(reader.read(context(undefined,body)),null);
  for(const body of ["~fx(b,c)","fx(c,b)","fx(X,c)","fx(b,Y)","fx(b,f(c))","fx(b,c) | fx(q,v)"]){
    const c=context([lift,extend,edges[0],body,edges[2]]);
    c.known=[{id:"irrelevant",role:"input",body:edges[1]}];
    assert.equal(reader.read(c),null,body);
  }
  for(const role of ["goal","derived"]) {
    const c=context();
    c.inputs[3].role=role;
    assert.equal(reader.read(c),null);
  }
});

test("the contradiction needs two opposite visible units about the same pair",()=>{
  const c=context(undefined,"$false");
  c.parents=[{id:"p",body:"hx(a,d)"},{id:"n",body:"~hx(a,d)"}];
  const m=check(c);
  assert.equal(m.proof.positive,"p");
  assert.equal(m.proof.negative,"n");
  assert.equal(reader.read({...c,tptp:true,body:"false"}),null);
  assert.equal(reader.read({...c,parents:[...c.parents,...c.inputs]}),null);
  for(const body of ["hx(a,d)","~hx(d,a)","~fx(a,d)","~hx(X,d)","~hx(a,d)|hx(b,d)"])
    assert.equal(reader.read({...c,parents:[c.parents[0],{body,id:"n"}]}),null);
});

test("long chains retain every cited edge when a compact diagram omits the middle",()=>{
  const inputs=Array.from({length:80},(_,i)=>"fx(n"+i+",n"+(i+1)+")");
  const m=check(context([lift,extend,...inputs],"hx(n0,n80)"));
  assert.equal(m.proof.edges.length,80);
  assert.equal(m.proof.nodes.at(-1),"n80");
});
