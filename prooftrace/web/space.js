// A weighted projection of the visible reference graph. No DOM, formula
// parsing or solver-specific assumptions. Positions are inclusive log indices.
(() => {
"use strict";
const atlas = typeof window !== "undefined" ? window.ProofTraceAtlas : require("./atlas.js");
const rows = ["input", "used", "selected", "derived"];
const complete = new WeakMap();
const streams = new WeakMap();
// Assign edges to their child's block. This makes an appended suffix cheap
// and preserves registration order both in member lists and in tied links.
const blockSize = 512;

function block(state, first, columns) {
  const end = Math.min(state.total, first + blockSize);
  const slots = new Uint32Array(end - first);
  const groups = new Map(), weights = new Map();
  const slotFor = i => {
    const row = state.input[i] ? 0 : state.selected[i] ? 2 : 3;
    return row * columns + Math.floor((state.level[i] - 1) * columns / state.depth);
  };
  for (let i = first; i < end; i++) {
    const d = state.level[i], to = slots[i - first] = slotFor(i);
    let group = groups.get(to);
    if (!group) {
      group = {lo:d, hi:d, ids:[], selected:0, self:0};
      groups.set(to, group);
    }
    group.lo = Math.min(group.lo, d);
    group.hi = Math.max(group.hi, d);
    group.ids.push(state.order[i].id);
    if (state.selected[i]) group.selected++;
    for (let j = state.offset[i]; j < state.offset[i + 1]; j++) {
      const from = slotFor(state.parents[j]);
      if (from === to) { group.self++; continue; }
      const key = from * (rows.length * columns) + to;
      weights.set(key, (weights.get(key) || 0) + 1);
    }
  }
  return {slots, groups, weights};
}

function snapshot(state, limit) {
  const {index, total, depth} = state;
  const columns = Math.min(depth, limit), grid = new Array(rows.length * columns);
  const weights = new Map(), slots = [];
  let self = 0, selected = 0;
  for (let first = 0, b = 0; first < total; first += blockSize, b++) {
    const part = state.blocks[b] ??= block(state, first, columns);
    slots.push(part.slots);
    for (const [slot, group] of part.groups) {
      const band = rows[Math.floor(slot / columns)], col = slot % columns;
      const tile = grid[slot] ??= {
        id:band + "-" + col, band, col, lo:group.lo, hi:group.hi, ids:[],
        count:0, selected:0, used:0, self:0, missingEdges:0
      };
      tile.lo = Math.min(tile.lo, group.lo);
      tile.hi = Math.max(tile.hi, group.hi);
      tile.count += group.ids.length;
      tile.ids.push(...group.ids);
      tile.selected += group.selected;
      tile.self += group.self;
      selected += group.selected;
      self += group.self;
    }
    for (const [key, count] of part.weights) weights.set(key, (weights.get(key) || 0) + count);
  }
  const tiles = grid.filter(Boolean);
  const links = Array.from(weights, ([key, count]) => ({
    from:grid[Math.floor(key / grid.length)].id, to:grid[key % grid.length].id, count
  }));
  // The index only grows. The bound and immutable block slots make a retained
  // snapshot insensitive to later registrations, selections and rebinning.
  return {
    tiles, links, columns, bands:[...new Set(tiles.map(t => t.band))],
    total, edges:state.parents.length, self, missing:0, missingEdges:0,
    depth, blocked:0, selected, used:0, certified:false, separate:false, final:false,
    tileFor(id) {
      const i = index.get(id);
      return i < total ? grid[slots[Math.floor(i / blockSize)][i % blockSize]] : undefined;
    }
  };
}

// Fast path for an append-only stream whose parents precede their children.
// Unknown parents require the full analysis: their eventual arrival can
// change all later depths. Rewinds also use the exact prefix analysis below.
function extend(run, pos, limit) {
  let s = streams.get(run);
  if (s === null || !Number.isInteger(pos) || pos < 0 || pos >= run.log.length) return;
  if (!s || s.order !== run.order) {
    s = {order:run.order, pos:0, index:new Map(), total:0, depth:0, level:[],
      input:[], selected:[], offset:[0], parents:[], blocks:[]};
    streams.set(run, s);
  }
  if (pos < s.pos) return;
  const fallback = () => { streams.set(run, null); };
  const invalidate = i => { s.blocks[Math.floor(i / blockSize)] = undefined; };
  const previous = s.total, depth = s.depth;
  for (let p = s.pos + 1; p <= pos; p++) {
    const e = run.log[p];
    if (e?.type === "node") {
      const n = s.order[s.total];
      if (!n || n.pos !== p || n.id !== e.id || s.index.has(n.id)) return fallback();
      let d = 1;
      const parents = n.parents.length > 1 ? new Set(n.parents) : n.parents;
      for (const parent of parents) {
        const j = s.index.get(parent);
        if (j === undefined) return fallback();
        d = Math.max(d, s.level[j] + 1);
        s.parents.push(j);
      }
      s.offset.push(s.parents.length);
      s.index.set(n.id, s.total++);
      s.input.push(n.role === "input" || n.role === "goal");
      s.level.push(d);
      s.depth = Math.max(d, s.depth);
    } else if (e?.type === "select") {
      const i = s.index.get(e.id);
      if (i === undefined) return fallback();
      if (s.selected[i]) continue;
      s.selected[i] = true;
      if (i >= previous) continue;
      invalidate(i);
      if (s.input[i]) continue;
      // The selected source changes the band of every outgoing edge.
      if (!run.children) { s.blocks.length = 0; continue; }
      for (const child of run.children.get(e.id) || []) {
        if (child.pos > s.pos) break;
        invalidate(s.index.get(child.id));
      }
    } else return fallback();
  }
  if (s.order[s.total]?.pos <= pos) return fallback();
  if (s.total > previous) invalidate(previous);
  if (depth !== s.depth || s.limit !== limit) s.blocks.length = 0;
  s.limit = limit;
  s.pos = pos;
  return snapshot(s, limit);
}

function topology(run, pos, separate) {
  // Separate choice lists have no registration timeline. For ordinary logs,
  // even the depth of an old node can change when a forward reference arrives.
  const {order} = run;
  if (separate || !order.length || order[order.length - 1].pos <= pos)
    return run.analysis || atlas.analyze({order});
  let lo = 0, hi = order.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (order[mid].pos <= pos) lo = mid + 1;
    else hi = mid;
  }
  return atlas.analyze({order:order.slice(0, lo)});
}

function build(run, pos = run.log.length - 1, {columns:limit = 10} = {}) {
  if (!Number.isInteger(limit) || limit < 1) throw new RangeError("Expected a positive column count");
  const final = !!run.end && !run.broken && !run.incomplete && pos === run.log.length - 1;
  const cached = final && complete.get(run);
  if (cached && cached.limit === limit) return cached.result;

  const separate = run.header?.["x-order"] === "separate";
  if(!separate && run.flow?.total && !run.broken && !run.incomplete &&
      pos>=0 && pos<run.log.length-1) {
    return run.flow.snapshot(limit,pos,false,run.flow.seek(pos));
  }
  if(!separate && run.flow?.total && !run.broken && !run.incomplete && !run.used &&
      pos===run.log.length-1 && (!final || run.flow.total>32768)){
    streams.delete(run);
    const result=run.flow.snapshot(limit,pos,final);
    if(final)complete.set(run,{limit,result});
    return result;
  }
  if (final) streams.delete(run);
  else if (!separate && !run.end && !run.broken && !run.incomplete) {
    const streamed = extend(run, pos, limit);
    if (streamed) return streamed;
  }
  const a = topology(run, pos, separate);
  const {index, total, edges, depth, blocked, missing, missingEdges} = a;
  // This flag means the reported result has complete, traceable ancestry.
  // It says nothing about independent verification of the proof.
  const certified = final && !missing && !blocked &&
    ["proved", "unsatisfiable"].includes(run.end.status) &&
    index.has(run.end.root) && !!run.used?.has(run.end.root);
  const layered = Math.min(depth, limit), columns = layered + (blocked ? 1 : 0);
  const grid = new Array(rows.length * columns);
  const slots = new Uint32Array(total);
  let selected = 0, used = 0;
  for (let i = 0; i < total; i++) {
    const {id, role} = a.nodes[i], d = a.level[i];
    const picked = run.byId.get(id)?.[0]?.pos <= pos;
    const ancestor = certified && run.used.has(id);
    // Exclusive rows, overlapping badge counts. An input can have been
    // selected and can occur in the result ancestry without being drawn twice.
    const row = role === "input" || role === "goal" ? 0 : ancestor ? 1 : picked ? 2 : 3;
    const col = d ? Math.floor((d - 1) * layered / depth) : layered;
    const slot = slots[i] = row * columns + col;
    const tile = grid[slot] ??= {
      id:rows[row] + "-" + col, band:rows[row], col, lo:d, hi:d, ids:[],
      count:0, selected:0, used:0, self:0, missingEdges:0
    };
    tile.lo = Math.min(tile.lo, d);
    tile.hi = Math.max(tile.hi, d);
    tile.ids.push(id);
    tile.count++;
    if (picked) { tile.selected++; selected++; }
    if (ancestor) { tile.used++; used++; }
  }

  // Project each distinct (parent, child) directly, including links that
  // skip columns. Internal links stay on the tile. Unknown parents have no
  // source tile, so only the target records the unresolved reference.
  const pairs = new Map();
  let self = 0;
  for (let i = 0; i < total; i++) {
    const to = slots[i], target = grid[to], parents = a.nodes[i].parents;
    // viewer.ingest already deduplicates. Match Atlas on unnormalized data too.
    for (const id of parents.length === a.incoming[i] ? parents : new Set(parents)) {
      const p = index.get(id);
      if (p === undefined) { target.missingEdges++; continue; }
      const from = slots[p];
      if (from === to) { target.self++; self++; continue; }
      const key = from * grid.length + to;
      const pair = pairs.get(key);
      if (pair) pair.count++;
      else pairs.set(key, {from:grid[from].id, to:target.id, count:1});
    }
  }

  const tiles = grid.filter(Boolean);
  const bands = [...new Set(tiles.map(tile => tile.band))];
  const result = {
    tiles, links:[...pairs.values()], columns, bands, total, edges, self, missing, missingEdges,
    depth, blocked, selected, used, certified, separate, final,
    tileFor:id => grid[slots[index.get(id)]]
  };
  // Never retain successive prefix graphs or multiple resolutions of one run.
  if (final) complete.set(run, {limit, result});
  return result;
}

const api = {build};
if (typeof window !== "undefined") window.PTSpace = api;
if (typeof module !== "undefined") module.exports = api;
})();
