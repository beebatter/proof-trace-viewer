// Synthetic, bounded cross-checks for the incremental index and wire records.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {analyze} = require("../prooftrace/web/atlas.js");
const {build} = require("../prooftrace/web/space.js");
const {Flow, Lists, Storage} = require("../prooftrace/web/stream.js");

function trace() {
  const run = {nodes:new Map(), order:[], edgeCount:0, children:new Lists(), byId:new Lists()};
  const flow = new Flow(run), storage = new Storage(), records = [], raw = [], picks = new Set();
  function add(id, parents = [], role = parents.length ? "derived" : "input", extra = {}) {
    const event = Object.freeze({type:"node", id, role, rule:"r", formula:id,
      parents:Object.freeze(parents), ...extra});
    const {node, record} = storage.node(run, event, records.length+1);
    raw.push(event);
    records.push(record);
    run.nodes.set(id, node);
    run.order.push(node);
    run.edgeCount += node.parents.length;
    for (const parent of node.parents) run.children.add(parent, node);
    return flow.append(node);
  }
  function pick(id) {
    picks.add(id);
    const event = {type:"select", id, pos:records.length+1};
    records.push(event);
    run.byId.add(id,event);
    flow.select(run.nodes.get(id), records.length);
  }
  return {run, flow, add, pick, records, raw, picks,
    snapshot:limit => flow.snapshot(limit, records.length, Boolean(run.end))};
}

function checkAnalysis({run, flow, raw}) {
  const reference = analyze({order:raw, end:run.end}), actual = flow.analysis();
  for (const key of ["total","edges","depth","roles","components","fork","join","incoming",
    "outgoing","position","level","widths","bins","widest","cyclic","blocked","missing",
    "missingEdges","toRoot"]) assert.deepEqual(actual[key], reference[key], key);
  for (const [id, index] of reference.index) {
    assert.equal(actual.index.get(id), index);
    assert.equal(actual.at(reference.level[index], reference.position[index]).id, id);
  }
  assert.equal(actual.at(actual.depth, actual.widths[actual.depth]), undefined);
  // Resolve tied longest paths by registration order in both analyzers.
  assert.deepEqual(actual.path, reference.path);
  if (actual.toRoot) assert.equal(actual.path.at(-1), run.end.root);
  actual.path.forEach((id, i) => {
    const index = reference.index.get(id);
    assert.equal(reference.level[index], i+1);
    if (i) assert(raw[index].parents.includes(actual.path[i-1]));
  });
  return reference;
}

// Rebuild every tile and directed weight from raw parent IDs and the batch
// analyzer's levels. No incremental buckets or child index are used here.
function checkProjection(g, a, picks, limit, final = false) {
  let span = 1;
  while (span*32 < a.depth) span *= 2;
  const width = span*Math.max(1, Math.ceil(a.depth/(span*limit)));
  assert.equal(g.columns, Math.ceil(a.depth/width));
  assert.deepEqual([g.total,g.depth,g.edges,g.selected,g.final], [a.total,a.depth,a.edges,picks.size,final]);
  const groups = new Map(), membership = new Map(), weights = new Map();
  for (const [id,i] of a.index) {
    const {role,parents} = a.nodes[i];
    const band = ["goal","input"].includes(role) ? "input" : picks.has(id) ? "selected" : "derived";
    const col = Math.floor((a.level[i]-1)/width), key = band+"-"+col;
    if (!groups.has(key)) groups.set(key, {band, col, lo:col*width+1, hi:Math.min(a.depth,(col+1)*width),
      ids:[], selected:0, self:0});
    const t = groups.get(key);
    t.ids.push(id);
    if (picks.has(id)) t.selected++;
    membership.set(id, key);
    for (const parent of new Set(parents)) {
      const from = membership.get(parent), pair = from+"/"+key;
      if (from === key) t.self++;
      else weights.set(pair, (weights.get(pair)||0)+1);
    }
  }
  assert.deepEqual(new Set(g.bands), new Set([...groups.values()].map(t => t.band)));
  assert.equal(g.tiles.length, groups.size);
  for (const tile of g.tiles) {
    const {band,col,lo,hi,ids,selected,self} = tile;
    assert.deepEqual({band,col,lo,hi,ids,selected,self}, groups.get(tile.id));
    assert.equal(tile.count, ids.length);
    for (const id of ids) assert.strictEqual(g.tileFor(id), tile);
    groups.delete(tile.id);
  }
  assert.equal(g.links.length, weights.size);
  assert.deepEqual(new Map(g.links.map(e => [e.from+"/"+e.to,e.count])), weights);
  assert.equal(g.tiles.reduce((s,t) => s+t.self,0), g.self);
  assert.equal(g.links.reduce((s,e) => s+e.count,g.self), a.edges);
}

function check(t) {
  const reference = checkAnalysis(t);
  for (const limit of [1,7,32]) checkProjection(t.snapshot(limit), reference, t.picks, limit, Boolean(t.run.end));
}

test("disconnected components, ties, repeated references and an explicit non-deepest root", () => {
  const t = trace();
  check(t);
  t.add("__proto__");
  t.add("constructor", [], "goal");
  t.add("isolated");
  t.add("left", ["constructor","constructor"]);
  t.add("right", ["__proto__"]);
  check(t);
  t.add("join", ["right","left","right"]);
  t.add("other", ["constructor","__proto__"]);
  t.add("side", ["join"], "contradiction");
  check(t);
  t.run.end = {status:"timeout", root:"right"};
  check(t);
  assert.deepEqual(t.flow.analysis().path, ["__proto__","right"]);
});

test("early and late picks move incoming, outgoing and intra-tile edges exactly once", () => {
  const t = trace();
  t.add("root");
  t.pick("root");
  t.add("a", ["root"]);
  t.pick("a");
  t.add("b", ["a"]);
  t.add("c", ["a","b"]);
  t.add("d", ["b","c"]);
  check(t);
  for (const id of ["c","b","b","root","d","a"]) {
    t.pick(id);
    check(t);
  }
  assert.deepEqual([...t.run.children.values()].map(list => list.length), [1,2,2,1]);
  assert.deepEqual([...t.run.children].map(([k,v]) => [k,v.map(n => n.id)]),
    [["root",["a"]],["a",["b","c"]],["b",["c","d"]],["c",["d"]]]);
});

test("depth expansion and array growth preserve weights and lazy historical membership", () => {
  const t = trace(), held = [];
  for (let d=1; d<=132; d++) {
    const parents = d===1 ? [] : [String(d-1)];
    if (d>5 && d%3===0) parents.push(String(d-5));
    assert(t.add(String(d), parents));
    if (d%4===0) t.pick(String(d));
    if (d>2 && d%3===0) t.pick(String(d-2));
    if ([31,32,33,63,64,65,127,128,129].includes(d)) {
      check(t);
      held.push([t.snapshot(7), analyze({order:t.raw.slice()}), new Set(t.picks)]);
      t.pick(String(d-1));
    }
  }
  check(t);
  for (const [snapshot,reference,picks] of held) {
    assert.equal(snapshot.tileFor("132"), undefined);
    checkProjection(snapshot, reference, picks, 7);
  }
});

test("a missing parent requests full topology analysis", () => {
  const t = trace();
  t.add("a");
  assert.equal(t.add("b", ["a","later"]), false);
  assert.equal(analyze(t.run).missing, 1);
});

test("the public space view switches between live, rewound and completed proof projections", () => {
  const t = trace(), {run, flow} = t;
  t.add("a");
  t.add("b", ["a"]);
  t.add("c", ["b"]);
  t.pick("b");
  t.add("goal", ["b"], "contradiction");
  Object.assign(run, {flow, log:[{type:"start"},...t.records]});
  const live = build(run);
  checkProjection(live, analyze({order:t.raw}), t.picks, 10);
  const prior = build(run,3);
  assert.equal(prior.tileFor("b").band, "derived");
  assert.equal(prior.tileFor("goal"), undefined);
  assert.equal(prior.selected, 0);
  assert.equal(build(run).tileFor("b").band, "selected");
  run.end = {type:"finish", status:"proved", root:"goal"};
  run.log.push(run.end);
  run.used = new Set(["a","b","goal"]);
  run.analysis = flow.analysis();
  const final = build(run);
  assert(final.certified && final.final);
  assert.equal(final.used, 3);
  assert.equal(final.tileFor("b").band, "used");
  assert.equal(final.tileFor("c").band, "derived");
  assert.equal(live.tileFor("b").band, "selected");
  assert.equal(build(run,3).selected, 0);
});

test("UTF-8 pages, repeated parents and legacy field collisions survive JSON export", () => {
  const t = trace();
  const formulas = ["x".repeat(191),"x".repeat(192),"\uFEFF∀x. 变量𝑿\n".repeat(8000),
    "等".repeat(80000),"λ".repeat(90000),"📐".repeat(70000)];
  for (const [i,formula] of formulas.entries()) {
    t.add(String(i), i ? [String(i-1)] : [], i ? "derived" : "goal",
      {formula, at_ms:i/4, label:"𝛼", "x-meta":{values:[null,false,0,"雪"]}});
  }
  t.add("repeat", ["0","0","2"]);
  t.add("legacy", ["repeat"], "derived", {pos:0, ordinal:9, edges:3, toJSON:"raw", ["__proto__"]:1});
  t.add("extras", [], "input", {["__proto__"]:"literal", constructor:false});
  assert.deepEqual(JSON.parse(JSON.stringify(t.records)), t.raw);
  assert.deepEqual(t.run.order.map(n => n.formula), t.raw.map(e => e.formula));
  assert.deepEqual(t.run.nodes.get("repeat").parents, ["0","2"]);
  assert.equal(t.run.nodes.get("legacy").ordinal, formulas.length+1);
  check(t);
});

test("seeking forward and backward preserves each exact prefix, including late first picks", () => {
  const t=trace(), {run,flow}=t;
  for(let i=0;i<170;i++){
    t.add(String(i),i===0?[]:i===1?["0"]:[String(i-1),String(i>>2)]);
    if(i%4===1)t.pick(String(i));
    if(i%5===0)t.pick(String(i>>1));
    if(i%9===0)t.pick("0");
  }
  Object.assign(run,{flow,log:[{type:"start"}, ...t.records]});
  const cursors=[1,10,38,99,90,105,140,201,220,2,160,128,101,14,1,3];
  for(let i=t.records.length-1;i>0;i--)cursors.push(i);
  for(const pos of cursors){
    const view=build(run,pos);
    const events=t.records.slice(0,pos);
    const nodes=events.filter(e=>e.type==="node");
    const picked=new Set(events.filter(e=>e.type==="select").map(e=>e.id));
    let span=1;
    while(32*span<nodes.length)span*=2;
    assert.equal(view.columns,Math.ceil(nodes.length/(span*Math.ceil(nodes.length/(span*10)))));
    assert.equal(view.depth,nodes.length);
    assert.equal(view.total,nodes.length);
    assert.equal(view.selected,picked.size);
    const pairs=new Map();
    let self=0;
    for(const node of nodes){
      const b=view.tileFor(node.id);
      assert.equal(b.band,node.role==="input"?"input":picked.has(node.id)?"selected":"derived");
      assert(+node.id+1>=b.lo && +node.id+1<=b.hi);
      for(const parent of node.parents){
        const a=view.tileFor(parent);
        if(a===b){self++; continue;}
        const k=a.id+"/"+b.id;
        pairs.set(k,1+(pairs.get(k)||0));
      }
    }
    assert.equal(view.self,self);
    assert.deepEqual(new Map(view.links.map(x=>[x.from+"/"+x.to,x.count])),pairs);
    for(const tile of view.tiles)assert.equal(tile.count,tile.ids.length);
  }
});
