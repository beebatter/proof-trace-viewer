// Run with node --test tests/turns.test.js. All traces are synthetic.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const turns = require("../prooftrace/web/turns.js");

function lane(label, keys, forced = []) {
  const rows = keys.map((key, i) => ({
    id: label + i, step: i + 1, key, forced: forced.includes(i + 1)
  }));
  const graph = rows.map(r => [r.id, r.key, r.step, r.step * 10]);
  return turns.index({name: label, rows, graph});
}

test("body keys keep internal whitespace, variables, quotes and nested terms", () => {
  const term = String.raw`![X:$i]: (p(X,'it\'s,here') | q("a,b", [x,y], {z,w}))`;
  assert.equal(turns.body("  tcf(a, plain,  " + term + " ,inference(rule,[],[b]))."), term);
  assert.equal(turns.body("fof('a,(b)', axiom, " + term + ")."), term);
  assert.equal(turns.body("CNF (u, axiom, p(X)  | q(Y))."), "p(X)  | q(Y)");
  assert.equal(turns.body("  p(a,b)  "), "p(a,b)");
  assert.equal(turns.body("cnf(x,plain)."), "cnf(x,plain).");
  assert.notEqual(turns.body("cnf(x,axiom,p(X))."), turns.body("cnf(x,axiom,p(Y))."));
});

test("first fork, actual intervention, delay, rejoin and common-step alignment", () => {
  const a = lane("A", ["p", "q", "r", "s", "t", "u"]);
  const b = lane("B", ["p", "s", "q", "r", "t", "u", "v"], [2]);
  const c = turns.compare(a, b);
  assert.equal(c.firstDiff, 2);
  assert.equal(c.target.id, "B1");
  assert.equal(c.target.arm, 1);
  assert.equal(c.pivot, 2);
  assert.equal(c.delayed.step, 3);
  assert.equal(c.rejoin, 5);
  assert.deepEqual(c.identical, {start: 5, end: 6, length: 2, same: true});
  assert.deepEqual(c.mixed, {start: 2, end: 4, length: 3, same: false});
  assert.deepEqual(c.min, {step: 2, ratio: 1 / 3});
  assert.deepEqual(c.prefix, [1, 1 / 3, 2 / 4, 1, 1, 1]);
  assert.deepEqual(c.tracks.map(t => t.root.step), [4, 2]);
  assert.equal(c.window, 2);
  assert.equal(c.n, 6);
  assert.equal(c.end, 7);
  assert.deepEqual(c.aligned, {
    both: 5, onlyA: 0, onlyB: 0, union: 5, ratio: 1,
    same: 2, count: 5, lcs: 4, median: 1
  });
  assert.equal(c.full.ratio, 6 / 7);
  assert.equal(c.full.onlyB, 1);
  assert.equal(c.unique[1].step, 7);
  assert.equal(c.range(2, 4).same, 0);
  assert.equal(c.range(2, 4).ratio, 1);
  assert.equal(c.range(2, 4).lcs, 2);
});

test("an unforced fork is observable but does not become an intervention", () => {
  const c = turns.compare(lane("A", ["p", "q"]), lane("B", ["p", "r"]));
  assert.equal(c.firstDiff, 2);
  assert.equal(c.rejoin, null);
  assert.equal(c.target.key, "r");
  assert.deepEqual(c.marks, []);
  assert.equal(c.tracks[0], null);
  assert.equal(c.local, null);
  assert.equal(c.window, null);
  assert.deepEqual(c.unique.map(row => row.key), ["q", "r"]);
});

test("reported intervention on either side takes priority over an earlier mismatch", () => {
  const a = lane("A", ["p", "q", "r", "s"], [3]);
  const b = lane("B", ["q", "r", "p", "s"], [4]);
  const c = turns.compare(a, b);
  assert.equal(c.firstDiff, 1);
  assert.equal(c.pivot, 3);
  assert.deepEqual(c.marks.map(r => [r.arm, r.step]), [[0, 3], [1, 4]]);
  assert.deepEqual(c.tracks.map(t => t.root.id), ["A2", "B1"]);
});

test("different IDs do not split matching bodies, even with a censored tail", () => {
  const a = lane("A", ["p", "q"]);
  for (const b of [lane("B", ["p", "q"]), lane("B", ["p", "q", "r"], [3])]) {
    const c = turns.compare(a, b);
    assert.equal(c.firstDiff, null);
    assert.equal(c.rejoin, null);
    assert.equal(c.mixed, null);
    assert.equal(c.full.same, 2);
    assert.equal(c.full.count, 2);
    assert.equal(c.full.lcs, 2);
    assert.deepEqual(c.prefix, [1, 1]);
    if (b.rows.length > a.rows.length) assert.equal(c.aligned, null);
  }
});

test("repeated bodies count by occurrence for position and by distinct key for overlap", () => {
  assert.equal(turns.compare(lane("A", ["p", "q"]), lane("B", ["p", "p"])).tracks[1].root.step, 2);
  const a = lane("A", ["p", "p", "q", "r"]);
  const b = lane("B", ["p", "q", "p", "p"]);
  const c = turns.compare(a, b);
  assert.deepEqual(c.prefix, [1, 1 / 2, 1, 2 / 3]);
  assert.deepEqual(c.full, {
    both: 2, union: 3, onlyA: 1, onlyB: 0, ratio: 2 / 3,
    same: 1, count: 4, lcs: null, median: null
  });
  assert.equal(c.aligned.lcs, null);
  assert.equal(a.byKey.get("p").step, 1);
  assert.equal(a.byId.size, 4);
});

test("single trace records selected children and counts a diamond once at shortest depth", () => {
  const rows = ["root", "right", "left", "shared", "end"].map((id, i) =>
    ({id, key: id, step: i + 1, at_ms: 10 * (i + 1), forced: i === 0}));
  const graph = [
    ["root", "root", 1, 0], ["left", "left", 2, 14, "root"],
    ["right", "right", 2, 15, "root"], ["shared", "shared", 4, 35, "left", "right"],
    ["end", "end", 5, 45, "shared", "left"], ["unused", "unused", 5, 47, "right"]
  ];
  const run = turns.index({rows, graph});
  assert.deepEqual(run.forced, [rows[0]]);
  assert.deepEqual(run.branches[0], {row: rows[0], first: rows[1], count: 2});
  const tr = turns.branch(run, rows[0]);
  assert.equal(tr.first.id, "right");
  assert.deepEqual(tr.levels, [["left", "right"], ["shared", "end", "unused"]]);
  assert.deepEqual(tr.at(), {direct: 2, count: 5, chosen: 4, selectedDirect: 2});
  assert.deepEqual(tr.at(2), {direct: 2, count: 2, chosen: 1, selectedDirect: 1});
  assert.deepEqual(tr.at(Infinity, 35), {direct: 2, count: 3, chosen: 2, selectedDirect: 2});
  assert.equal(turns.strongest(run, tr).root.id, "right");
  assert.equal(turns.strongest(run, null), null);
});

test("fromRun uses the selected formula, keeps the generated body and respects event order", () => {
  const node = {type: "node", id: "x", formula: "cnf(x,axiom,p | q).", parents: [], rule: "input"};
  const child = {type: "node", id: "y", formula: "r", parents: ["x", "x"], rule: "rule"};
  const trace = {
    log: [node, child, {type: "select", id: "x", step: 1, formula: "q | p"}],
    nodes: new Map([["x", node], ["y", child]]), unknown: new Set(), header: {prover: "Toy"}
  };
  const before = turns.fromRun(trace);
  assert.equal(before.rows[0].key, "q | p");
  assert.equal(before.nodes.get("x")[1], "p | q");
  assert.deepEqual(before.children.get("x"), ["y"]);
  trace.log.push({type: "select", id: "y", step: 2});
  trace.end = {status: "timeout"};
  const after = turns.fromRun(trace);
  assert.equal(after.rows.length, 2);
  assert.equal(after.rows[1].key, "r");
  assert.equal(after.status, "timeout");
  assert.deepEqual(after.branches, []); // Child was already present before root selection.
});

test("empty or unpaired traces never invent a matched step or discrepancy", () => {
  const empty = lane("empty", []);
  const full = lane("full", ["x"]);
  assert.deepEqual(empty.branches, []);
  for (const [a, b] of [[empty, empty], [empty, full], [full, empty]]) {
    const c = turns.compare(a, b);
    assert.equal(c.firstDiff, null);
    assert.equal(c.target, null);
    assert.equal(c.aligned, null);
    assert.equal(c.full.count, 0);
    assert.equal(c.full.ratio, a === b ? null : 0);
    assert.equal(c.full.median, null);
    assert.deepEqual(c.prefix, []);
  }
});

test("a generated descendant need not be selected, or selected on both sides", () => {
  function makeLane(tag, selectedKeys, generatedKeys) {
    const rows = selectedKeys.map((key, i) => ({
      key, id: tag + key, step: i + 1, forced: tag === "b" && i === 0
    }));
    const root = tag + "root";
    const graph = [
      [root, "root", 1, 0], [tag + "q", "q", 1, 0],
      ...generatedKeys.map(key => [tag + key, key, selectedKeys.indexOf("root") + 2, 10, root])
    ];
    return turns.index({rows, graph});
  }
  const a = makeLane("a", ["q", "root", "x"], ["x", "y"]);
  const b = makeLane("b", ["root", "q", "x", "y"], ["x", "y", "z"]);
  const c = turns.compare(a, b);
  assert.equal(c.window, 1);
  assert.equal(c.generated.ratio, 4 / 5);
  assert.equal(c.local.ratio, 2 / 3);
  assert.equal(c.full.ratio, 3 / 4);
  assert.equal(c.firstOnly[0], undefined);
  assert.equal(c.firstOnly[1].key, "y");
  assert.equal(c.tracks[1].at(c.tracks[1].root.step + c.window).chosen, 0);
  assert.equal(c.tracks[1].at().chosen, 2);
  assert.equal(c.tracks[1].at().count, 3);
});

test("do not strip incomplete or ambiguous formula wrappers", () => {
  for(const formula of ["cnf(p,q,r) & z","cnf(p,q,r) & ~z","cnf(p,q,r).",
    "cnf(p,plain,r) & z.","cnf(p,plain,r,broken(.","cnf(p,axiom,p([a))).",
    "cnf(p,plain,r). cnf(p,plain,s).","cnf(p,plain,foo)"]) {
    assert.equal(turns.body(formula),formula);
  }
  assert.equal(turns.body("cnf(p,plain,f('a,)',X),inference(r,[],[y]))."),"f('a,)',X)");
});

test("separate graphs never create an inferred follow-up window",()=>{
  const a=lane("a",["p","q"]), b=lane("b",["q","p"]);
  a.separate=true;
  const d=turns.compare(a,b);
  assert.equal(d.firstDiff,1);
  assert.equal(d.window,null);
  assert.equal(d.tracks,undefined);
});

test("prefix reachability cannot cross an unregistered parent in either clock",()=>{
  const rows=["a","x","z"].map((id,i)=>({id,key:id,step:i+1,at_ms:10*(i+1)}));
  // x was reported early and refers to z, which will cite a at 25 ms.
  const graph=[["a","a",1,0],["x","x",2,15,"z"],["z","z",3,25,"a"]];
  const tr=turns.branch(turns.index({rows,graph}),rows[0]);
  const none={direct:0,count:0,chosen:0,selectedDirect:0};
  assert.deepEqual(tr.at(2),none);
  assert.deepEqual(tr.at(Infinity,24),none);
  assert.deepEqual(tr.at(2,30),none);
  assert.deepEqual(tr.at(3,20),none);
  assert.deepEqual(tr.at(3,25),{direct:1,count:2,chosen:1,selectedDirect:0});
  assert.deepEqual(tr.at(),{direct:1,count:2,chosen:2,selectedDirect:1});
  assert.deepEqual(tr.at(2),none);
});

test("a shared descendant remains reachable along any visible path",()=>{
  const rows=["source","target","later"].map((id,i)=>({id,key:id,step:i+1}));
  const graph=[["source","s",1,0],["target","t",2,8,"later","now"],
               ["later","l",3,20,"source"],["now","n",2,6,"source"]];
  const tr=turns.branch(turns.index({rows,graph}),rows[0]);
  assert.deepEqual(tr.at(2),{direct:1,count:2,chosen:1,selectedDirect:0});
  assert.deepEqual(tr.at(3),{direct:2,count:3,chosen:2,selectedDirect:1});
  assert.deepEqual(tr.at(Infinity,10),{direct:1,count:2,chosen:0,selectedDirect:0,partial:true});
});

test("unknown clocks do not create resolved edges or inferred ordering",()=>{
  const rows=[{id:"r",step:1,key:"a"},{id:"q",step:2,key:"b",at_ms:14}];
  const graph=[["r","a",1,0],["p","p",2,null,"r"],["q","b",2,12,"p"]];
  const unknown={direct:0,count:0,chosen:0,selectedDirect:0,partial:true};
  const tr=turns.branch(turns.index({rows,graph}),rows[0]);
  assert.deepEqual(tr.at(Infinity,20),unknown);
  assert.deepEqual(tr.at(2),{direct:1,count:2,chosen:1,selectedDirect:0});
  const split=turns.branch(turns.index({rows,graph,separate:true}),rows[0]);
  assert.deepEqual(split.at(2),unknown);
  assert.deepEqual(split.at(),tr.at());
});

test("same IDs are local, a same-step match is distinct from equal cumulative sets",()=>{
  const a=lane("x",["p","q","r","s","q"]);
  const b=lane("x",["p","s","r","q","q","t"]);
  const d=turns.compare(a,b);
  assert.equal(d.firstDiff,2);
  assert.equal(d.rejoin,3);
  assert.equal(d.setSplit,2);
  assert.equal(d.setRejoin,4);
  for(let step=0;step<=d.end;step++) {
    const {descendants,...stats}=d.at(step);
    const keys=run=>new Set(run.rows.slice(0,step).map(x=>x.key));
    assert.deepEqual(stats,turns.overlap(keys(a),keys(b)));
  }
  assert.equal(d.at(6).onlyB,1);
  assert.equal(d.at(-1),null);
  assert.equal(d.at(7),null);
  assert.equal(d.at(1.5),null);
  const reorder=turns.compare(lane("a",["p","q"]),lane("b",["q","p"]));
  assert.equal(reorder.setRejoin,2);
  assert.equal(reorder.rejoin,null);
  const tail=turns.compare(lane("a",["p"]),lane("b",["p","q"]));
  assert.equal(tail.setSplit,null);
  assert.equal(tail.setRejoin,null);
  assert.equal(tail.at(2).descendants,null);
});

test("path bins cover paired positions once, preserving sparse differences",()=>{
  const a=lane("x",["a","b","c","d","e","f","g"]);
  const b=lane("x",["a","b","X","d","Y","f","Z","tail"]);
  assert.deepEqual(turns.pathBins(a,b,3),[
    {start:1,end:2,different:0},{start:3,end:4,different:1},{start:5,end:7,different:2}
  ]);
  assert.deepEqual(turns.pathBins(a,b,100).map(r=>r.different),[0,0,1,0,1,0,1]);
  assert.deepEqual(turns.pathBins(lane("empty",[]),b,100),[]);
});

test("scrubbing matches explicit reachability at every cutoff, including late premises and tail",()=>{
  const rows=["a","x","z","x","y"].map((id,i)=>({id,key:id,step:i+1,forced:i===0}));
  const graph=[["y","y",5,50,"z","a"],["x","x",2,20,"z"],["a","a",1,10],
    ["z","z",3,30,"a","x"],["late","late",6,55,"y"]];
  const a=turns.index({rows,graph}), b=lane("b",["a","b","c","d","e","f"]);
  const d=turns.compare(a,b);
  for(const step of [6,1,2,4,3,5,0,2]) {
    const {count,chosen}=d.tracks[0].at(Math.min(step,rows.length));
    assert.deepEqual(d.at(step).descendants[0],{count,chosen});
  }
  assert.deepEqual(d.at(2).descendants[0],{count:0,chosen:0});
  assert.deepEqual(d.at(3).descendants[0],{count:2,chosen:2});
  assert.deepEqual(d.at(6).descendants[0],{count:3,chosen:3});
  assert.equal(d.tracks[0].at().count,4);
  b.separate=true;
  assert.equal(turns.compare(a,b).at(3).descendants,null);
});

test("equal follow-up anchors at each first target pick and excludes the finish tail",()=>{
  const a=turns.index({rows:["q","r","r","c"].map((id,i)=>({id,key:id,step:i+1,forced:i===2})),
    graph:[["q","q",1],["r","r",1],["c","c",4,0,"r"],["d","d",5,0,"c"]]});
  const b=turns.index({rows:["r","q","x","c","y"].map((key,i)=>({id:"b"+key,key,step:i+1})),
    graph:[["br","r",1],["bq","q",1],["bx","x",2,0,"br"],["bc","c",4,0,"bx"],["by","y",5,0,"br"]]});
  const d=turns.compare(a,b);
  assert.equal(d.pivot,3);
  assert.equal(d.window,2);
  assert.deepEqual(d.followup,[
    {start:2,end:4,equal:{direct:1,selectedDirect:1,count:1,chosen:1},
      full:{direct:1,selectedDirect:1,count:2,chosen:1}},
    {start:1,end:3,equal:{direct:1,selectedDirect:1,count:1,chosen:1},
      full:{direct:2,selectedDirect:2,count:3,chosen:3}}
  ]);
  assert.equal(turns.compare(a,lane("z",["q"])).followup,null);
  a.separate=true;
  assert.equal(turns.compare(a,b).followup,null);
});
