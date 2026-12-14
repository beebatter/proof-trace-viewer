"use strict";
const assert=require("node:assert/strict"),test=require("node:test");
const fs=require("node:fs"),path=require("node:path");
const {read}=require("../prooftrace/web/sem_relations.js");
const entry=x=>({body:x,role:"input"});
const show=(body,inputs=[],parents=[],options={})=>read({
  body,inputs:inputs.map(entry),parents:parents.map(entry),node:{role:"derived"},...options
});
function draw(model) {
  const text=[];
  const check=(...args)=>{
    assert(args.every(v=>typeof v!=="number" || Number.isFinite(v)));
    for(const v of args) if(typeof v==="string") assert.doesNotMatch(v,/\b(NaN|undefined|Infinity)\b/);
  };
  model.draw({text(x,y,s){assert(x>=0 && x<=720);assert(y>=0 && y<=240);text.push(s);},
    line:check,path:check,rect:check,arrow:check,circle:check});
  assert.ok(text.length>0);
  return text.join(" ");
}

for(const [name,kind] of [["sets","sets"],["route","graph"],["geometry","geometry"]]) {
  test(name+" uses the formulas of every recorded node and selection",()=>{
    const source=fs.readFileSync(path.join(__dirname,"../examples/semantic/"+name+".jsonl"),"utf8");
    const nodes=new Map();
    for(const e of source.trim().split("\n").map(JSON.parse)) {
      if(e.type==="node") {
        const parents=e.parents.map(k=>nodes.get(k)), inputs=parents.flatMap(p=>p.role==="input"?[p]:p.inputs);
        nodes.set(e.id,{...e,body:e.formula,parents,inputs});
      }
      if(!["select","node"].includes(e.type)) continue;
      const n=nodes.get(e.id);
      for(const en of [false,true]) {
        const m=read({body:e.formula||n.body,parents:n.parents,inputs:n.inputs,
          node:{role:n.role,id:"unknown",label:"unrelated"},en});
        assert.equal(m?.kind,kind,n.body);
        const text=draw(m);
        if(n.body==="$false") {
          assert(m.flags.includes("conflict"));
          if(kind==="graph") {
            assert.match(m.explain,/a → b → c → d/);
            assert.doesNotMatch(m.explain,/b → e/);
          } else assert.match(text,/pip ∉ living/);
        }
        if(n.body==="perpendicular(a,b,c)") {
          assert(m.flags.includes("checked"));
          assert.match(m.explain,/-3 × 0 \+ 0 × 4 = 0/);
        }
      }
    }
  });
}

test("typed Horn clauses survive reordered literals and unknown domains decline",()=>{
  for(const f of [
    "(![X:$i,Y:$i,Z:$i]:(member(X,Z)|~subset(Y,Z)|~member(X,Y)))",
    "(member(x,A) & subset(A,B)) => member(x,B)",
    "x ∈ A", "x ∉ B", "A ⊆ B","~subset(a,b)","proper_subset(a,b)","disjoint(a,b)"
  ]) {
    const m=show(f);
    assert.equal(m.kind,"sets",f);
    draw(m);
  }
  for(const f of ["", "rain(garden)", "?[X]: member(X,s)", "member(X,one)|member(X,two)",
    "~edge(a,b)|member(a,s)","~member(a,set(X))", "member(pip, birds, X)", "foo member(x,A)",
    "point(p,0,1/0)", "point(p,0,X)", "distance(a,b,Q)", "adjacency(x,y)", "point()",
    "evil(a,b)", "⊥", "edge(a,b) | arbitrary(a,b)", "member(x,z) && ~subset(A,B)", "a".repeat(100000)]) {
    assert.equal(show(f,[],[],{node:{id:"point(a,0,0)",label:"edge(A,B)"}}),null,f.slice(0,80));
  }
});

test("an empty clause only gets a relation diagram from exactly opposite parents",()=>{
  assert.equal(show("$false",[],["member(x,S)","~member(y,S)"]),null);
  assert.equal(show("$false",[],["member(x,S)","~in(x,S)"]),null);
  assert.equal(show("$false",[],["edge(a,b)","~edge(b,a)"]),null);
  assert.equal(show("$false",["edge(a,b)","~edge(a,b)"]),null);
  assert(show("$false",[],["edge(a,b)","~edge(a,b)"]).flags.includes("conflict"));
});

test("known siblings, reversed edges and guesses are not path evidence",()=>{
  const m=show("reachable(a,d)",["edge(a,b)","edge(d,b)"],[],{known:[entry("edge(b,d)")]});
  assert.doesNotMatch(m.explain,/a → b → d/);
  assert.match(draw(m),/路径未展开/);
  const unary=show("reachable(c)",["reachable(a)","link(a,b)","link(b,c)"]);
  assert.match(unary.explain,/a → b → c/);
  const long=show("reach(s0,s15)",Array.from({length:15},(_,i)=>"arc(s"+i+",s"+(i+1)+")"));
  assert.match(draw(long),/略 11 点/);
  const neg=show("~reachable(x,y)",["edge(x,y)"],[],{node:{role:"goal"}});
  assert(neg.flags.includes("goal"));
  assert.match(neg.title,/假设/);
});

test("geometry has exact rational checks, explicit disagreement and no invented coordinates",()=>{
  const points=["point(a,0,0)","point(b,3,0)","point(c,3,4)","point(d,0,4)","point(m,1.5,0)"];
  for(const f of ["distance(a,c,5)","perp(a,b,c)","parallel(a,b,d,c)",
                  "midpoint(m,a,b)","collinear(a,b,m)","~collinear(a,b,c)"]) {
    const m=show(f,points);
    assert.ok(m.flags.includes("checked"),f);
    draw(m);
  }
  for(const f of ["distance(a,c,-5)","perp(a,c,b)","parallel(a,b,b,c)",
                  "midpoint(a,m,b)","collinear(a,b,c)","~perp(a,b,c)"]) {
    const m=show(f,points);
    assert.ok(m.flags.includes("mismatch"),f);
    draw(m);
  }
  for(const m of [
    show("perp(a,b,c)",[],[],{known:points.map(entry)}),
    show("perp(a,b,c)",points.concat("point(c,3,3)")),
    show("perp(a,b,c)",points.slice(0,2).concat("~point(c,3,4)")),
    show("perp(a,a,c)",points)
  ]) {
    assert(m.flags.includes("underdefined"));
    draw(m);
  }
  const fractions=show("dist(x,y,1/2)",["coord(x,0,0)","coord(y,0.3,0.4)"]);
  assert(fractions.flags.includes("checked"));
  const tiny=show("col(a,b,c)",["pt(a,0,0)","pt(b,1,1)","pt(c,2,2.00000000000001)"]);
  assert(tiny.flags.includes("mismatch"));
});
