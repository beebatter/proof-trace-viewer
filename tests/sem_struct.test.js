"use strict";
const assert=require("node:assert/strict");
const test=require("node:test");
const fs=require("node:fs");
const path=require("node:path");
const reader=require("../prooftrace/web/sem_struct.js");

function context(a,b,c,en=false) {
  return {body:c,parents:[{id:"left",body:a},{id:"right",body:b}],missing:[],en,
    node:{id:"result",rule:"opaque",formula:c}};
}

function inspect(ctx) {
  const m=reader.read(ctx);
  assert(m?.proof && m.basis && m.title && m.tag && m.explain);
  assert.equal(m.kind,"logic");
  const values=[];
  function point(x,y) {
    assert(Number.isFinite(x)&&x>=0&&x<=720);
    assert(Number.isFinite(y)&&y>=0&&y<=240);
  }
  m.draw({
    rect(x,y,w,h){point(x,y);point(x+w,y+h);},
    arrow(x,y,u,v){point(x,y);point(u,v);},
    text(x,y,s,size){
      point(x,y);
      assert(s.length && size>=12);
      values.push(s);
    }
  });
  assert(values.length>=7);
  return m;
}

test("nested term resolution in a captured search independently of rule labels",()=>{
  const events=fs.readFileSync(path.join(__dirname,"../examples/path-vampire.jsonl"),"utf8")
    .trim().split("\n").map(JSON.parse);
  const nodes=new Map(events.filter(x=>x.type==="node").map(n=>[n.id,n]));
  const steps=[...nodes.values()].filter(n=>n.parents.length===2);
  const [first,second,last]=steps.map(n=>context(...n.parents.map(id=>nodes.get(id).formula),n.formula));
  const proof=inspect(first).proof;
  assert.deepEqual(proof.bindings,[{parent:"B",variable:"X0",term:"path(A.X0)"}]);
  assert.equal(proof.pivot,"wet(path(A.X0))");
  assert.equal(inspect(second).proof.pivot,"slippery(path(garden))");
  assert.equal(reader.read(last),null); // basic ground match belongs to the existing reader
});

test("predicate and function renaming leaves the local operation unchanged",()=>{
  for(let i=0;i<64;i++) {
    const p="symbol"+i,q="rel_"+(63-i),name="foo_"+i;
    const a="! [U:$i, V:$i] : (("+p+"(U,V) & z(V)) => "+q+"("+name+"(U)))";
    const b=p+"(ace,beta)",out=q+"("+name+"(ace)) | ~z(beta)";
    for(const en of [true,false]) {
      const ctx=context(a,b,out,en);
      const m=inspect(ctx);
      assert.equal(m.proof.operation,"binary-resolution");
      assert.equal(m.proof.pivot,b);
      assert.deepEqual(m.proof.bindings.map(v=>v.term),["ace","beta"]);
      assert.equal(reader.read({...ctx,body:out.replace("beta","other")}),null);
    }
  }
});

test("variable scope is local, renaming must be bijective across all literals",()=>{
  const a="~p(X) | r(X,Y) | t(Y)",b="p(f(X)) | u(X)";
  const proof=inspect(context(a,b,"t(A) | u(B) | r(f(B),A)")).proof;
  assert.deepEqual(proof.bindings,[{parent:"A",variable:"X",term:"f(B.X)"}]);
  assert.equal(proof.rename.length,2);
  for(const invalid of ["t(A) | u(A) | r(f(A),A)","t(C) | u(B) | r(f(B),A)",
      "t(A) | u(B) | r(f(A),B)", "t(A) | r(f(B),A)", "t(A) | u(a) | r(f(a),A)"]) {
    assert.equal(reader.read(context(a,b,invalid)),null);
  }
});

test("occurs check and repeated variables reject impossible substitutions",()=>{
  assert.equal(reader.read(context("p(X,X)","~p(f(Y),Y)","$false")),null);
  assert.equal(reader.read(context("p(X,X)","~p(a,b)","$false")),null);
  assert.equal(reader.read(context("p(X)","~p(a,b)","$false")),null);
  assert.equal(reader.read(context("p(X)","p(a)","$false")),null);
  assert.equal(reader.read(context("p(X)","~p(a)","r(a)")),null);
  const m=inspect(context("p(X,X)","~p(f(X),f(X))","$false"));
  assert(m.flags.includes("conflict"));
  assert.equal(m.proof.pivot,"p(f(B.X),f(B.X))");
});

test("demodulation changes exactly one occurrence, in either orientation",()=>{
  for(const order of [false,true]) for(const reverse of [false,true]) {
    const eq=reverse?"X = f(X)":"f(X) = X";
    const src="p(f(a),g(f(a))) | ~q(a)";
    const ctx=context(order?src:eq,order?eq:src,"~q(a) | p(f(a),g(a))",order);
    const m=inspect(ctx);
    assert(m.flags.includes("rewrite"));
    assert.equal(m.proof.operation,"equality-rewrite");
    assert.equal(m.proof.equality,order?"B":"A");
    assert.equal(m.proof.before,"f(a)");
    assert.equal(m.proof.after,"a");
    assert.deepEqual(m.proof.path,[1,0]);
    for(const body of ["~q(a) | p(a,g(a))","p(f(a),g(a))","~q(b) | p(f(a),g(a))",src]) {
      assert.equal(reader.read({...ctx,body}),null);
    }
  }
  assert.equal(reader.read(context("f(X) != X","p(f(a))","p(a)")),null);
  assert.equal(reader.read(context("f(X) = Z","p(f(a))","p(Z)")),null);
  assert.equal(reader.read(context("f(a) = b","p(f(X))","p(b)")),null);
  assert.equal(reader.read(context("f(X) = a | k","p(f(b))","p(a)")),null);
});

test("malformed, unsupported, incomplete, or overly deep input declines",()=>{
  const ctx=context("~p(X) | q(X)","p(a)","q(a)");
  assert.equal(reader.read({...ctx,missing:["unseen"]}),null);
  assert.equal(reader.read({...ctx,parents:[ctx.parents[0]]}),null);
  for(const a of ["? [X] : (~p(X)|q(X))","! [Y] : (~p(X)|q(X))",
      "! [X:nat] : (~p(X)|q(X))","! [X] : ~p(X)|q(X)",
      "~p(X) | q(X) |", "p(X) => q(X) => r(X)", "~p(X) & q(X)",
      "~p(X,) | q(X)","~p(X) | q(X)/*","~p(X)|q(X) | $false",
      "(".repeat(80)+"~p(X) | q(X)"+")".repeat(80)," ".repeat(4200)+"~p(X)|q(X)"]) {
    assert.equal(reader.read(context(a,"p(a)","q(a)")),null,a);
  }
  assert.equal(reader.read(context("~p | q","p","q")),null);
  assert.equal(reader.read(context("~p(a) | q(a)","p(a)","q(a)")),null);
});

test("budget caps expansion of nested substitutions",()=>{
  const seq=Array.from({length:22},(_,i)=>"V"+i);
  const a="p("+seq.join(",")+","+seq.join(",")+")";
  const b="~p("+seq.map(x=>"X"+x).join(",")+","+seq.slice(1).map(x=>"f(X"+x+",X"+x+")").concat("a").join(",")+")";
  assert.equal(reader.read(context(a,b,"$false")),null);
});
