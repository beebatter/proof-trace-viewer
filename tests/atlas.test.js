// Run with node --test tests/atlas.test.js. All graphs are synthetic.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {analyze} = require("../prooftrace/web/atlas.js");

function graph(rows, root) {
  const order = rows.map(([id, ...parents]) => ({id, parents}));
  return analyze({order, end:{root}});
}

test("empty run and isolated nodes do not fabricate references", () => {
  const empty = graph([]);
  assert.equal(empty.depth, 0);
  assert.equal(empty.components, 0);
  assert.equal(empty.cyclic, false);
  assert.deepEqual(empty.path, []);
  const a = graph([["__proto__"], ["constructor"], ["0"]], "0");
  assert.equal(a.components, 3);
  assert.equal(a.roles.isolated, 3);
  assert.deepEqual(a.path, ["0"]);
  assert.deepEqual([...a.widths], [0,3]);
});

test("a forward-referenced diamond counts unique edges and its undirected component", () => {
  const a = graph([["d","b","c","c"], ["b","a","a"], ["a"], ["c","a"], ["x"]], "d");
  assert.equal(a.edges, 4);
  assert.equal(a.components, 2);
  assert.equal(a.missing, 0);
  assert.equal(a.depth, 3);
  assert.deepEqual([...a.widths], [0,2,2,1]);
  assert.deepEqual(a.roles, {sources:2, sinks:2, forks:1, joins:1, isolated:1});
  assert.equal(a.nodes[a.fork].id, "a");
  assert.equal(a.nodes[a.join].id, "d");
  assert.deepEqual(a.path, ["a", "b", "d"]);
  assert.equal(a.at(2, 1).id, "c");
  assert.equal(a.at(2, 2), undefined);
  assert.equal(a.position[a.index.get("c")], 1);
});

test("a shorter chain to the recorded root takes precedence over a deeper side branch", () => {
  const rows = [["z","a","b"], ["b","a"], ["a"], ["c","b"], ["d","c"]];
  const a = graph(rows, "z");
  assert.equal(a.depth, 4);
  assert.equal(a.toRoot, true);
  assert.deepEqual(a.path, ["a","b","z"]);
  const b = graph(rows);
  assert.equal(b.toRoot, false);
  assert.deepEqual(b.path, ["a","b","c","d"]);
});

test("missing IDs and unresolved references have distinct counts", () => {
  const a = graph([["x","?","?"],["y","?","x","??"]]);
  assert.equal(a.missing, 2);
  assert.equal(a.missingEdges, 3);
  assert.equal(a.edges, 1);
  assert.equal(a.cyclic, false);
  assert.equal(a.roles.sources, 0);
  assert.deepEqual(a.missingAt, {id:"?", child:"x"});
  assert.deepEqual(a.path, ["x","y"]);
});

test("identify a real cycle witness without calling every blocked descendant cyclic", () => {
  const a = graph([["descendant","src","x"], ["x","?","y"], ["y","x"], ["src"], ["sink","src"]], "descendant");
  assert.equal(a.cyclic, true);
  assert.equal(a.blocked, 3);
  assert.ok(["x","y"].includes(a.cycleId));
  assert.equal(a.level[a.index.get("descendant")], 0);
  assert.equal(a.toRoot, false);
  assert.equal(a.components, 1);
  assert.deepEqual(a.path, ["src","sink"]);
  assert.deepEqual([...a.widths], [3,1,1]);
  const all = graph([["a","a"],["b","c"],["c","b"]]);
  assert.equal(all.depth, 0);
  assert.equal(all.components, 2);
  assert.equal(all.blocked, 3);
  assert.deepEqual(all.bins, []);
  assert.deepEqual(all.path, []);
});

test("a 200,000-node chain in reverse input order is iterative with bounded chart size", () => {
  const n = 200000;
  const order = Array.from({length:n}, (_, i) => ({id:String(n - i), parents:i === n - 1 ? [] : [String(n - i - 1)]}));
  const a = analyze({order, end:{root:String(n)}});
  assert.equal(a.depth, n);
  assert.equal(a.path.length, n);
  assert.equal(a.path[0], "1");
  assert.equal(a.path[n - 1], String(n));
  assert.equal(a.bins.length, 24);
  assert.equal(a.bins[0].from, 1);
  assert.equal(a.bins.at(-1).to, n);
  assert.equal(a.at(193179).id, "193179");
});

test("one wide layer remains visible even when surrounded by narrow layers", () => {
  const rows = Array.from({length:96}, (_, i) => i ? [String(i), String(i - 1)] : ["0"]);
  for (let i = 0; i < 9999; i++) rows.push(["s" + i,"50"]);
  const a = graph(rows);
  assert.equal(a.widths[52], 10000);
  assert.equal(a.widest, 52);
  assert.equal(a.at(52, 9999).id, "s9998");
  assert.ok(a.bins.some(b => b.peak === 52));
});
