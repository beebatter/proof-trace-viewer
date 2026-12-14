"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {body,analyze,key}=require("../prooftrace/web/formulakey.js");
const structural=text=>key(text,"structure");

test("exact mode keeps variable names, literal order, spaces and terms in quoted annotations",()=>{
  const raw=String.raw`cnf('a,(b)', plain, (p('can\'t', X)  | q(X)),inference(r,[status(thm)],[c])).`;
  const text=String.raw`(p('can\'t', X)  | q(X))`;
  assert.equal(body(raw),text);
  assert.deepEqual(analyze(raw),{key:text,normalized:false,reason:"exact"});
  assert.equal(key(raw),key(text));
  assert.notEqual(key(raw),key(raw.replaceAll("X","Y")));
  assert.notEqual(key("p|q"),key("q|p"));
  assert.notEqual(key("p|q"),key("p | q"));
  assert.throws(()=>key(raw,"semantic"),RangeError);
});

test("TCF default-sort and bare disjunction use one structural identity",()=>{
  const inputs=[
    "tcf(t,plain,![X:$i,Y:$i]: (~r(f(Y),X)|r(X,Y)|p(X)),file('path',input)).",
    "cnf(any,axiom,(p(A) | r(A,B) | ~r(f(B),A))).",
    "~r(f(V0),V1) | (p(V1) | r(V1,V0))",
    "![U,V]: (r(U,V)|p(U)|~(r(f(V), U)))",
  ];
  for(const text of inputs) {
    assert.equal(analyze(text,"structure").normalized,true);
    assert.equal(structural(text),structural(inputs[0]));
  }
  assert.equal(structural("cnf(k,plain,(p(X) | q(X)))."),structural("q(Y)|p(Y)"));
  assert.equal(structural("p(X)|p(Y)|q(X)"),structural("p(B)|p(A)|q(A)"));
  assert.equal(structural("p(X)|p(Y)|q(X)"),structural("p(B)|p(A)|q(B)"));
});

test("literal multiplicities, order of terms, polarity, variable sharing and quotes survive",()=>{
  for(const [left,right] of [
    ["p(X)|q(X)","p(Y)|q(Z)"], ["p(X)|p(Y)|q(X)","p(X)|p(Y)|q(Z)"],
    ["p(X)|p(X)","p(X)"], ["p(a,b)","p(b,a)"],["p(X)","~p(X)"],
    ["a=b","a!=b"],["a=b","b=a"], ["p(X)","p('X')"],["p('A')","p('B')"],
    ['p("a,b")',"p(a,b)"],["p('|@')","p('@|')"],["p(1)","p(+1)"],
    ["p(X,X,Y)","p(X,Y,Y)"],["e(A,B)|e(B,C)|e(C,A)","e(A,B)|e(B,C)|e(C,D)"],
  ]) {
    assert.equal(analyze(left,"structure").normalized,true,left);
    assert.equal(analyze(right,"structure").normalized,true,right);
    assert.notEqual(structural(left),structural(right));
  }
});

test("unsupported syntax, invalid scope and bounded workloads fall back atomically",()=>{
  for(const text of [
    "", "X", "P(X)", "p()", "q(X)&p(X)", "p(X) => q(X)", "~(p(X)|q(Y))",
    "p(X) |", "q(,X)", "f(X))", "cnf(id,wrong,p(X)).", "cnf(id,plain,p(X))",
    "fof(id,axiom,p(X)).", "p('missing)", "?[X]:p(X)", "![X:$int]:p(X)",
    "![X]:p(X)|q(X)", "![X]:p(Y)", "![X,X]:p(X)", "![X,Y]:p(X)", "![X]:(r(X,Y))",
    "f(X). junk", "p(@)", "p(汉字)", "p(01)", "p(X)%comment",
  ]) {
    assert.deepEqual(analyze(text,"structure"),
        {key:"text:"+body(text),normalized:false,reason:"unsupported"},text);
  }
  // A raw key-looking string must never collide with a normalized clause.
  assert.notEqual(structural(structural("p(X)")),structural("p(X)"));
  for(const text of ["f(".repeat(65)+"a"+")".repeat(65),"a".repeat(16385),
     "p("+Array(1100).fill("a").join(",")+")",Array(97).fill("p").join("|"),
     Array.from({length:10},(_,i)=>"p(X"+i+")").join("|")]) {
    assert.deepEqual(analyze(text,"structure"),{key:"text:"+text,normalized:false,reason:"limit"});
  }
});
