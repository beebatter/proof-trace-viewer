// Synthetic traces only. Run with node --test tests/space.test.js.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const atlas = require("../prooftrace/web/atlas.js");
const {build} = require("../prooftrace/web/space.js");

const node = (id, parents = [], role = parents.length ? "derived" : "input") =>
  ({type:"node", id, parents, role});
const pick = id => ({type:"select", id});
const proof = {status:"proved", root:"result"};

function run(events, end = {status:"timeout"}, header = {}) {
  const r = {header, log:[header], order:[], byId:new Map(), end};
  for (const event of events) {
    const row = {...event, pos:r.log.length};
    r.log.push(row);
    if (row.type === "node") r.order.push(row);
    else {
      if (!r.byId.has(row.id)) r.byId.set(row.id, []);
      r.byId.get(row.id).push(row);
    }
  }
  if (end) {
    r.log.push(end);
    r.analysis = atlas.analyze(r);
    if (end.root && !r.analysis.missing && ["proved","unsatisfiable"].includes(end.status)) {
      r.used = new Set([end.root]);
      for (const id of r.used) for (const p of r.order[r.analysis.index.get(id)].parents) r.used.add(p);
    }
  }
  return r;
}

const sum = (list, key) => list.reduce((n, item) => n + item[key], 0);
function conserved(g) {
  assert.equal(sum(g.tiles, "count"), g.total);
  assert.equal(sum(g.tiles, "selected"), g.selected);
  assert.equal(sum(g.tiles, "used"), g.used);
  assert.equal(sum(g.tiles, "self"), g.self);
  assert.equal(sum(g.tiles, "missingEdges"), g.missingEdges);
  assert.equal(sum(g.links, "count") + g.self, g.edges);
  for (const tile of g.tiles) {
    assert.equal(tile.ids.length, tile.count);
    for (const id of tile.ids) assert.strictEqual(g.tileFor(id), tile);
  }
  const ids = new Set(g.tiles.map(t => t.id));
  assert.equal(ids.size, g.tiles.length);
  for (const {from, to, count} of g.links) {
    assert(ids.has(from) && ids.has(to) && from !== to && count > 0);
  }
}

test("exclusive bands preserve overlapping input, selection and result memberships", () => {
  const r = run([node("result", ["a", "b", "s", "s"], "contradiction"),
    node("a", ["s","g"]), node("b", ["s","g"]), node("s"), node("g", [], "goal"),
    node("__proto__", ["s"]), node("constructor", ["g"]),
    pick("s"), pick("s"), pick("a"), pick("__proto__")], proof);
  const g = build(r);
  conserved(g);
  assert(g.final && g.certified);
  assert.deepEqual(g.bands, ["input","used","selected","derived"]);
  assert.deepEqual([g.total, g.edges, g.depth, g.selected, g.used], [7,9,3,3,5]);
  assert.equal(g.tileFor("constructor").band, "derived");
  assert.equal(g.tileFor("__proto__").band, "selected");
  const input = g.tileFor("s"), middle = g.tileFor("a"), end = g.tileFor("result");
  assert.deepEqual(input.ids, ["s","g"]);
  assert.deepEqual([input.used, input.selected, middle.used, middle.selected], [2,1,2,1]);
  assert.equal(end.col - input.col, 2);
  const weight = (a, b) => g.links.find(l => l.from === a.id && l.to === b.id)?.count;
  assert.equal(weight(input, middle), 4);
  assert.equal(weight(middle, end), 2);
  assert.equal(weight(input, end), 1);
  assert.equal(weight(end, input), undefined);
});

test("all replay prefixes match stopped streams after caching the full graph", () => {
  const events = [node("result", ["x","y"]), node("x", ["late"]), pick("x"),
    node("y", ["late"]), node("late", ["start"]), pick("y"), node("start"), pick("x")];
  const r = run(events, proof);
  const done = build(r);
  assert(done.certified);
  for (let pos = 0; pos <= events.length; pos++) {
    const {tileFor, ...prefix} = build(r, pos);
    const {tileFor:liveTile, ...live} = build(run(events.slice(0, pos), null));
    assert.deepEqual(prefix, live);
    assert(!prefix.final && !prefix.certified && !prefix.used);
    for (const n of r.order) assert.deepEqual(tileFor(n.id), liveTile(n.id));
    conserved({...prefix, tileFor});
  }
  assert.strictEqual(build(r), done);
  assert.equal(build(r, 4).depth, 2);
  assert.equal(build(r, 4).missing, 1);
  assert.equal(build(r, 4).missingEdges, 2);
  assert.equal(build(r, 4).tileFor("late"), undefined);
  assert.equal(build(r, 4).tileFor("y").band, "derived");
  assert.equal(build(r, 6).tileFor("y").band, "selected");
  assert.equal(done.depth, 4);
});

test("separate lists expose one static graph while selections and results obey the cursor", () => {
  const r = run([node("s"), node("x", ["s"]), node("result", ["x"]), pick("s"), pick("x")],
    proof, {"x-order":"separate"});
  for (let pos = 0; pos < r.log.length; pos++) {
    const g = build(r, pos);
    conserved(g);
    assert(g.separate);
    assert.deepEqual([g.total, g.edges, g.depth], [3,2,3]);
    assert.equal(g.selected, Number(pos >= 4) + Number(pos >= 5));
    assert.equal(g.used, pos === 6 ? 3 : 0);
  }
});

test("incomplete, invalid, unresolved or non-proof results never mark ancestry", () => {
  const events = [node("s"), node("result", ["s"])];
  const valid = run(events, {status:"unsatisfiable", root:"result"}, {mode:"proof"});
  assert(build(valid).certified);
  const missing = run([...events, node("side", ["?", "?", "s"]), node("other", ["?", "??"])], proof);
  const g = build(missing);
  conserved(g);
  assert.deepEqual([g.missing, g.missingEdges, g.edges], [2,3,2]);
  for (const r of [missing, run(events, null), run(events, {status:"proved"}),
    run(events, {status:"timeout", root:"result"}), run(events, {status:"satisfiable", root:"result"}),
    {...valid, broken:true}, {...valid, incomplete:true}]) {
    r.used = valid.used;
    const index = build(r);
    assert(!index.certified && !index.bands.includes("used"));
    assert.equal(index.used, 0);
  }
});

test("cycles and dependent nodes have a distinct unlayered column", () => {
  const r = run([node("a", ["b"]), node("b", ["a"]), node("s"), node("result", ["b","s"])], proof);
  const g = build(r);
  conserved(g);
  assert(!g.certified);
  assert.deepEqual([g.blocked, g.self, g.columns, g.depth], [3,3,2,1]);
  assert.deepEqual([g.tileFor("a").lo, g.tileFor("result").hi], [0,0]);
  assert.notEqual(g.tileFor("result").col, g.tileFor("s").col);
});

test("130k nodes and 260k references remain exact across resolutions", () => {
  const n = 130000;
  const r = run(Array.from({length:n}, (_, j) => {
    const i = n - 1 - j;
    const parents = i < 2 ? i ? ["0"] : [] : [String(i - 1), String(i - 2)];
    if (j < 3) parents.push("0");
    return node(String(i), parents);
  }));
  const g = build(r);
  conserved(g);
  assert.deepEqual([g.total, g.edges, g.depth, g.columns], [n, 260000, n, 10]);
  assert.equal(g.tiles.length, 11);
  assert.equal(g.links.find(l => l.from === "input-0" && l.to === "derived-9").count, 3);
  assert.equal(g.tileFor("1").lo, 2);
  assert.equal(g.tileFor("1").hi, n / 10);
  assert.strictEqual(build(r), g);
  const compact = build(r, r.log.length - 1, {columns:1});
  conserved(compact);
  assert.deepEqual([compact.columns, compact.self, compact.links[0].count], [1, 259995, 5]);
  assert.equal(build(r).columns, 10);
});

test("browser export works without a DOM, including an empty graph", () => {
  const window = {ProofTraceAtlas:atlas};
  const source = require("node:fs").readFileSync(require.resolve("../prooftrace/web/space.js"), "utf8");
  require("node:vm").runInNewContext(source, {window});
  const g = window.PTSpace.build(run([], null));
  conserved(g);
  assert.equal(g.columns, 0);
  assert.equal(g.tileFor("unknown"), undefined);
});

// Mirror the viewer's append-only log, keeping its raw and indexed rows
// distinct. Use the non-streaming prefix analysis as the reference.
function stream() {
  const r = run([], null);
  r.children = new Map();
  r.append = event => {
    const item = {...event, pos:r.log.length};
    r.log.push(event);
    if (event.type === "node") {
      r.order.push(item);
      for (const id of new Set(event.parents)) {
        if (!r.children.has(id)) r.children.set(id, []);
        r.children.get(id).push(item);
      }
    } else {
      if (!r.byId.has(item.id)) r.byId.set(item.id, []);
      r.byId.get(item.id).push(item);
    }
  };
  return r;
}

function comparePrefix(r, columns = 10, pos = r.log.length - 1) {
  const actual = build(r, pos, {columns});
  const {tileFor, ...result} = actual;
  const {tileFor:reference, ...expected} = build({...r, incomplete:true}, pos, {columns});
  assert.deepEqual(result, expected);
  conserved(actual);
  for (const n of r.order) assert.equal(tileFor(n.id)?.id, reference(n.id)?.id);
  return actual;
}

test("streamed membership and edge weights survive late selections, rebinning and rewind", () => {
  const r = stream();
  const empty = comparePrefix(r);
  r.append(node("a", [], "goal"));
  r.append(node("b", ["a", "a"]));
  r.append(node("c", ["b"]));
  for (let i = 0; i < 1400; i++) {
    r.append(node("d" + i, ["a", "b", "c"]));
    if (i % 64 === 0) comparePrefix(r, 2);
  }
  const saved = comparePrefix(r, 2), serialized = JSON.stringify(saved);
  for (const id of ["b", "b", "a", "d513", "c"]) {
    r.append(pick(id));
    comparePrefix(r, 2);
  }
  r.append(node("result", ["d1399", "b"], "contradiction"));
  comparePrefix(r, 2);
  comparePrefix(r, 1);
  comparePrefix(r, 10);
  comparePrefix(r, 1, 2);
  r.append(pick("result"));
  comparePrefix(r, 10);
  r.end = proof;
  r.log.push(proof);
  r.analysis = atlas.analyze(r);
  r.used = new Set(["result", "a", "b", "c", "d1399"]);
  const done = build(r);
  conserved(done);
  assert(done.certified && done.used === r.used.size);
  assert.equal(empty.tileFor("a"), undefined);
  assert.equal(saved.tileFor("b").band, "derived");
  assert.equal(saved.tileFor("result"), undefined);
  assert.equal(JSON.stringify(saved), serialized);
});

test("forward references invalidate streaming depths without changing earlier snapshots", () => {
  const r = stream();
  r.append(node("first"));
  const before = comparePrefix(r);
  for (const event of [node("waiting", ["late", "first"]), pick("waiting"),
    node("further", ["waiting"]), node("late", ["first"]), node("cycle", ["other"]),
    node("other", ["cycle"])]) {
    r.append(event);
    comparePrefix(r);
  }
  assert.equal(before.total, 1);
  assert.equal(before.tileFor("waiting"), undefined);
  assert.equal(build(r, 4).missing, 1);
  assert.equal(build(r, 5).depth, 4);
  assert.equal(build(r).blocked, 2);
});

test("appending to a stream does not reread previously indexed parent lists", () => {
  const r = stream();
  r.append(node("first"));
  r.append(node("second", ["first"]));
  build(r);
  let reads = 0;
  Object.defineProperty(r.order[1], "parents", {get() { reads++; return ["first"]; }});
  r.append(node("third", ["second"]));
  r.append(pick("second"));
  const view = build(r);
  assert.equal(reads, 0);
  assert.equal(view.edges, 2);
  assert.equal(view.tileFor("second").band, "selected");
});
