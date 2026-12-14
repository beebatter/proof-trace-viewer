"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const fs=require("node:fs");
const M=require("../prooftrace/web/micro.js");
const S=require("../prooftrace/web/semantics.js");
function context(formula,...parents) {
  const nodes=new Map(parents.map((s,pos)=>[String(pos),{id:String(pos),pos,formula:s,parents:[],role:"input"}]));
  const node={id:"current",pos:parents.length,formula,rule:"opaque",parents:[...nodes.keys()]};
  nodes.set(node.id,node);
  return S.makeContext({nodes,inputs:[]},node,node.pos);
}

test("first-order variable occurrences stay local even when the spelling matches",()=>{
  const ctx=context("t(A) | u(B) | r(f(B),A)","~p(X) | r(X,Y) | t(Y)","p(f(X)) | u(X)");
  const {occurrences,proof}=M.inspect(ctx);
  assert.equal(occurrences.get("A.X").count,2);
  assert.equal(occurrences.get("B.X").count,2);
  assert.equal(occurrences.get("C.B").count,2);
  assert(!occurrences.has("X"));
  assert.equal(M.symbol("B.X"),"X");
  assert.equal(M.symbol("3.14"),"3.14");
  assert.deepEqual(proof.bindings,[{parent:"A",variable:"X",term:"f(B.X)"}]);
  assert.deepEqual(proof.rename.sort(),[["A.Y","A"],["B.X","B"]]);
  const bad=context("t(A) | u(A) | r(f(A),A)",...ctx.parents.map(p=>p.body));
  assert.equal(M.inspect(bad).proof,null);
  assert.equal(M.inspect({...ctx,missing:["hidden"]}).proof,null);
  assert.equal(M.inspect({...ctx,isolated:true}).proof,null);
});

test("typed quantified rules, argument positions and opaque symbol renaming",()=>{
  for(let n=0;n<8;n++) {
    const name="arbitrary_"+n;
    const rule="![X:$i,Y:$i,Z:$i]: (~"+name+"(X,g(Y),Z)|"+name+"(X,g(Z),Y))";
    const ctx=context("tcf(out,plain,("+name+"(one,g(three),two))).",name+"(one,g(two),three)","tcf(q,plain,"+rule+").");
    const {proof,diff,current}=M.inspect(ctx);
    assert.equal(proof.operation,"binary-resolution");
    assert.equal(proof.bindings.length,3);
    assert.deepEqual(diff.edits.map(x=>x.at),[2,3]);
    assert.equal(diff.scope,"A");
    assert.equal(current.raw,ctx.node.formula);
    assert.equal(current.body,"("+name+"(one,g(three),two))");
  }
});

test("a spelling difference never suffices to establish a mapping",()=>{
  const {diff,proof}=M.inspect(context("f(a,a)","f(a,b)"));
  assert.deepEqual(diff.edits.map(x=>x.at),[2]);
  assert.equal(proof,null);
  assert.equal(M.inspect(context("f(a,b)","~f(a,c)")).diff,null);
  assert.equal(M.inspect(context("f(a,b)","g(a,b)")).diff,null);
});

test("single premise matching checks every occurrence in the clause",()=>{
  const parent="u(X,X) | t(Y,X)";
  const {proof}=M.inspect(context("u(a,a) | t(f(B),a)",parent));
  assert.equal(proof.operation,"instance");
  assert.deepEqual(proof.bindings.map(x=>x.term),["a","f(C.B)"]);
  assert.equal(M.inspect(context("u(a,b) | t(f(B),a)",parent)).proof,null);
  assert.equal(M.inspect(context("u(a,a) | t(f(B),b)",parent)).proof,null);
  assert.equal(M.inspect(context(parent,parent)).proof,null);
  assert.deepEqual(M.inspect(context("u(V,V) | t(U,V)",parent)).proof.rename,[["A.X","V"],["A.Y","U"]]);
});

test("unit equality changes exactly one subterm, including prefix syntax",()=>{
  const eq="f(X)=X",subject="p(f(a),g(f(a)))";
  const proof=M.inspect(context("p(f(a),g(a))",eq,subject)).proof;
  assert.equal(proof.operation,"equality-rewrite");
  assert.deepEqual(proof.path,[1,0]);
  assert.equal(M.inspect(context("p(a,g(a))",eq,subject)).proof,null);
  for(const reverse of [true,false]) {
    const inputs=["(= A B)","(opaque A (pair A A))"];
    if(reverse)inputs.reverse();
    const m=M.inspect(context("(opaque A (pair B A))",...inputs));
    assert.equal(m.proof.operation,"equality-rewrite");
    assert.deepEqual(m.proof.path,[1,0]);
    assert.equal(m.occurrences.get("A").scope,undefined);
    assert.equal(M.inspect(context("(opaque B (pair B A))",...inputs)).proof,null);
  }
});

test("unsupported, incomplete, and deeply nested syntax retains source",()=>{
  for(const text of ["? [X] : (~p(X)|q(X))","? [X] : (! [X] : p(X))","p('X')",
      "(let ((x y)) (= x y))","(forall ((x Int)) (> x 0))","f(".repeat(80)+"a"+")".repeat(80),
      "f(a,b", "p(".repeat(2100)+")", "<script>fail()</script>"]) {
    const m=M.inspect(context(text));
    assert.equal(m.current.raw,text);
    assert.equal(m.current.syntax,"raw");
    assert.equal(m.occurrences.size,0);
    assert.equal(m.proof,null);
  }
});

test("only the selection version and visible parents participate",()=>{
  const node={id:"chosen",pos:1,formula:"p(a)",parents:["later"]};
  const other={id:"later",pos:4,formula:"p(X)",parents:[]};
  const nodes=new Map([[node.id,node],[other.id,other]]);
  const ctx=S.makeContext({nodes,inputs:[]},node,3,false,{id:node.id,pos:3,formula:"p(b)"});
  const m=M.inspect(ctx);
  assert.equal(m.current.raw,"p(b)");
  assert.equal(m.rows.length,1);
  assert(!m.occurrences.has("a"));
  assert(!m.occurrences.has("A.X"));
  assert.equal(m.proof,null);
});

test("all packaged semantic examples retain the exact source",()=>{
  const dir=path.join(__dirname,"../examples/semantic");
  for(const file of fs.readdirSync(dir).filter(f=>f.endsWith(".jsonl"))) {
    const events=fs.readFileSync(path.join(dir,file),"utf8").trim().split("\n").map(JSON.parse);
    const nodes=new Map();
    for(const [pos,e] of events.entries()) if(e.type==="node") {
      const n={...e,pos};
      nodes.set(n.id,n);
      for(const en of [true,false]) {
        const m=M.inspect(S.makeContext({nodes,inputs:[]},n,pos,en));
        assert.equal(m.current.raw,n.formula);
        assert.equal(m.rows.length+m.extra.length,n.parents.length+1);
      }
    }
  }
});
