"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"), path=require("node:path");
const {read}=require("../prooftrace/web/sem_math.js");
const facts=items=>items.map((body,i)=>({id:"arg"+i,body}));
const witness=(items,en=false)=>read({body:"false",inputs:facts(items),en});
function trace(name) {
  const rows=fs.readFileSync(path.join(__dirname,"..","examples",name+".jsonl"),"utf8")
    .trim().split("\n").map(JSON.parse).filter(e=>e.type==="node");
  const visible=new Map();
  return rows.map(n=>{
    const parents=n.parents.map(k=>visible.get(k));
    const inputs=[...new Set(parents.flatMap(p=>p.role==="input"?[p]:p.inputs))];
    const entry={id:"ref"+visible.size,rule:n.rule,role:n.role,body:n.formula,parents,inputs};
    visible.set(n.id,entry);
    return {node:entry,body:entry.body,parents,inputs};
  });
}
function paint(model) {
  const labels=[];
  const drawer=new Proxy({}, {get(_,key){return (...args)=>{
    for(const v of args) {
      assert.notEqual(v,undefined);
      if(typeof v==="number") assert(Number.isFinite(v));
    }
    if(key==="text") {
      const [x,y,text,size]=args;
      assert(x>=0 && x<=720 && y>=0 && y<=240 && size>=15);
      assert.equal(typeof text,"string");
      labels.push(text);
    }
  };}});
  model.draw(drawer);
  assert(labels.length>=2);
  return labels;
}

test("every step of four solver traces renders independently of problem titles, node IDs and labels",()=>{
  let count=0;
  for(const name of ["meetings","semantic/budget","semantic/bounds","semantic/equality"]) {
    for(const ctx of trace(name)) {
      count++;
      for(const en of [false,true]) {
        const m=read({...ctx,en});
        assert(m,ctx.body);
        assert(m.title && m.explain && m.basis && m.tag);
        if(ctx.node.role==="input") assert(m.flags.includes("fact"));
        if(ctx.body!=="false") assert(!m.flags.includes("conflict"));
        paint(m);
      }
    }
  }
  assert.equal(count,62);
});

test("separate measured constraints yield a contradiction only with relevant ancestors",()=>{
  const ctx=trace("meetings").at(-1), model=read(ctx);
  assert(model.flags.includes("aggregate"));
  assert.match(model.title,/10/);
  assert.match(model.explain,/70/);
  assert(paint(model).includes("40 + 30 = 70"));
  assert(paint(model).includes("x ≥ 40"));
  assert.equal(read({...ctx,parents:[],inputs:ctx.inputs.slice(1)}),null);
  assert.equal(read({...ctx,parents:[],inputs:[]}),null);
  assert.match(read({...ctx,inputs:[]}).explain,/70/);
});

test("weighted sum is inferred from coefficients, not just summing variable bounds",()=>{
  const model=read(trace("semantic/budget").at(-1));
  assert.match(model.title,/超出 1$/);
  assert(paint(model).includes("12 + 12 = 24"));
  assert(paint(model).includes("2·x ≥ 12"));
  assert.equal(witness(["x>=6","y>=4","2*x+3*y<=24"]),null);
  assert.equal(witness(["x>=6","y>=4","x+3*y<=23"]),null);
  assert.match(witness(["x>=6","y>=4","2*x+3*y<=23"]).explain,/24/);
});

test("lower and upper bounds, negative signs, offsets and strict endpoints",()=>{
  for(const [items,delta] of [
    [["x + 2 <= 4","x>=4"],"2"],
    [["-2*x<=-10","4>=x"],"1"],
    [["a<=6","b>=4","2*a-3*b>=1"],"1"],
    [["x>=6","y<=3","x-y+2<=4"],"1"],
    [["3*x>=4","x<=1"],"1/3"]
  ]) {
    const m=witness(items);
    assert(m.flags.includes("conflict"));
    assert((m.title+" "+m.explain).includes(delta));
    paint(m);
  }
  assert.equal(witness(["x<=2","x>=2"]),null);
  assert.equal(witness(["x≥0.1","y≥0.2","x+y≤0.3"]),null);
  assert.match(witness(["x≥0.1","y≥0.2","x+y<0.3"]).title,/边界/);
  assert.match(witness(["(not (<= 2 x))","x>=2"]).explain,/严格/);
  assert.equal(witness(["x<=4","y>4"]),null);
});

test("exclusive theory disjunction describes a lemma, not observed simultaneous assumptions",()=>{
  const lane=trace("semantic/bounds");
  const lemma=read(lane[0]),end=read(lane.at(-1));
  assert(lemma.flags.includes("rule"));
  assert(!lemma.flags.includes("conflict"));
  assert(end.flags.includes("conflict"));
  assert.match(end.explain,/15/);
  assert.equal(read({body:"(or (<= speed 60) (>= speed 75))"}),null);
  assert.equal(read({body:"(or (not (<= speed 80)) (not (>= speed 75)))"}),null);
});

test("equalities allow a chain in either orientation, never bridge disconnected facts",()=>{
  const eq=trace("semantic/equality");
  const step=read(eq.find(e=>e.node.rule==="trans"));
  assert(step.flags.includes("chain"));
  assert.match(step.explain,/a = b = c/);
  const result=read(eq.at(-1));
  assert.match(result.explain,/a ≠ c/);
  assert.match(result.explain,/a = b = c/);
  assert.equal(witness(["a=b","z=c","a!=c"]),null);
  assert.equal(witness(["a=b","b=c","a=c"]),null);
  assert.equal(witness(["a=b","b!=c","a!=c"]),null);
  assert.match(witness(["a≠c","c=b","b=a"]).explain,/a = b = c/);
  assert.match(witness(["~(frog=toad)","frog=x","x=toad"]).explain,/frog = x = toad/);
});

test("numeric equalities are points, rewrite equalities do not assert their components",()=>{
  const m=witness(["x=4","x=3"]);
  assert(m.flags.includes("conflict"));
  assert.equal(witness(["(= (>= x 75) (>= x 75))","x<=60"]),null);
  assert.equal(witness(["(not (>= x 75))","x<=60"]),null);
  assert.equal(witness(["(or (not (>= x 75)) (not (<= x 60)))","x<=60"]),null);
  assert.match(read({body:"(= (not true) false)",node:{rule:"rewrite"}}).title,/化为假/);
});

test("Boolean equations are constraints unless a transformation is reported",()=>{
  const body="(= (<= x 1) (>= x 5))";
  for(const node of [{role:"input",rule:"asserted"},{role:"goal",rule:"rewrite"},
      {role:"derived",rule:"inference"},{}]) {
    for(const en of [false,true]) {
      const model=read({node,body,en});
      assert(model.flags.includes("biconditional"));
      assert(!model.flags.includes("rewrite"));
      assert.doesNotMatch(model.explain,/改写|rewrite/);
      const labels=paint(model);
      assert(labels.includes("x ≤ 1") && labels.includes("x ≥ 5"));
      assert(!labels.some(s=>/改写前|Before/.test(s)));
    }
  }
  assert(read({body:"(= (<= x 1) false)",node:{role:"input"}}).flags.includes("biconditional"));
  assert(read({body:"(= (not true) false)",node:{role:"derived",rule:"rewrite"}}).flags.includes("rewrite"));
});

test("ordinary TPTP names do not denote truth constants",()=>{
  const inputs=facts(["x>=10","x<=5"]);
  assert.equal(read({body:"false",node:{formula:"cnf(f,axiom,false)."},inputs}),null);
  assert.equal(read({body:"true",node:{formula:"fof(t,plain,true).",rule:"th-lemma"}}),null);
  assert.equal(read({tptp:true,body:"false",inputs}),null);
  assert(read({body:"$false",node:{formula:"cnf(f,plain,$false)."},inputs}).flags.includes("conflict"));
  assert(read({body:"false",inputs}).flags.includes("conflict"));
});

test("reject unsupported, malformed, nonlinear and excessive input",()=>{
  for(const body of ["p(x)","x*x<=42","(<= (* x y) 2)","x<=1 | y<=2","2 <= x <= 4","(<= x 1) extra",
    "a=b=c","(>= p)","x + 2","(= p q r)","∀x.x<1","x<=1e5","\ufeff(=> p q)","(and (<= x 3) y)",
    "(= (+ x (* y z)) a)","1".repeat(9999),"(".repeat(70)+"x=2"+")".repeat(70),"","false","true",null,undefined]) {
    assert.equal(read({body}),null,String(body).slice(0,60));
  }
  for(const s of ["toString","__proto__","constructor","speed_1"]) paint(read({body:s+">=1"}));
});
