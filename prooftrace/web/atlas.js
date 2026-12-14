// Structural summary of a completed run. No assumption about node arrival order,
// prover, formula syntax or the availability of search events.
(() => {
"use strict";

function analyze(run) {
  const nodes = run.order || Array.from(run.nodes.values());
  const total = nodes.length, index = new Map();
  nodes.forEach((n, i) => index.set(n.id, i));
  const incoming = new Uint32Array(total), outgoing = new Uint32Array(total);
  const unknown = new Set();
  let missingAt, missingEdges = 0;

  // Compress the forward adjacency lists. A per-child stamp counts a reference
  // to a parent only once, even if it occurred several times in a rule.
  const stamp = new Uint32Array(total);
  function visitEdges(visit) {
    stamp.fill(0);
    for (let i = 0; i < total; i++) {
      for (const id of nodes[i].parents) {
        const p = index.get(id);
        if (p === undefined || stamp[p] === i + 1) continue;
        stamp[p] = i + 1;
        visit(p, i);
      }
    }
  }
  visitEdges((p, i) => { incoming[i]++; outgoing[p]++; });
  const start = new Uint32Array(total + 1);
  const roles = {sources:0, sinks:0, forks:0, joins:0, isolated:0};
  let fork, join;
  for (let i = 0; i < total; i++) {
    const n = nodes[i];
    if (incoming[i] < n.parents.length) {
      for (const id of new Set(n.parents)) if (!index.has(id)) {
        unknown.add(id);
        missingAt ??= {id, child:n.id};
        missingEdges++;
      }
    }
    start[i + 1] = start[i] + outgoing[i];
    if (!n.parents.length) roles.sources++;
    if (!outgoing[i]) roles.sinks++;
    if (!outgoing[i] && !incoming[i]) roles.isolated++;
    if (outgoing[i] > 1) {
      roles.forks++;
      if (fork === undefined || outgoing[i] > outgoing[fork]) fork = i;
    }
    if (incoming[i] > 1) {
      roles.joins++;
      if (join === undefined || incoming[i] > incoming[join]) join = i;
    }
  }
  const edges = start[total], children = new Uint32Array(edges);
  const cursor = start.slice();
  visitEdges((p, i) => { children[cursor[p]++] = i; });

  // Count weak components, including isolated nodes and cyclic components.
  const queue = new Uint32Array(total), seen = new Uint8Array(total);
  let components = 0, tail = 0;
  function enqueue(i) {
    if (i === undefined || seen[i]) return;
    seen[i] = 1;
    queue[tail++] = i;
  }
  for (let i = 0; i < total; i++) if (!seen[i]) {
    components++;
    tail = 0;
    enqueue(i);
    for (let k = 0; k < tail; k++) {
      const u = queue[k];
      for (const id of nodes[u].parents) enqueue(index.get(id));
      for (let j = start[u]; j < start[u + 1]; j++) enqueue(children[j]);
    }
  }

  // Kahn's algorithm with longest-path predecessors. Only known edges affect
  // depth. Layer zero is reserved for cycles and anything depending on them.
  const pending = incoming.slice(), level = new Uint32Array(total);
  const prev = new Int32Array(total).fill(-1);
  let depth = 0, deepest = -1;
  tail = 0;
  for (let i = 0; i < total; i++) if (!pending[i]) {
    queue[tail++] = i;
    level[i] = 1;
  }
  for (let k = 0; k < tail; k++) {
    const p = queue[k];
    if (level[p] > depth || (level[p] === depth && p < deepest)) { depth = level[p]; deepest = p; }
    for (let j = start[p]; j < start[p + 1]; j++) {
      const i = children[j];
      if (level[i] < level[p] + 1 || (level[i] === level[p]+1 && p < prev[i])) {
        level[i] = level[p] + 1;
        prev[i] = p;
      }
      if (!--pending[i]) queue[tail++] = i;
    }
  }
  const blocked = total - tail, cyclic = blocked > 0;
  let cycleId;
  if (cyclic) {
    // A blocked descendant is not itself evidence of a cycle. Following any
    // pending parent until repetition identifies one node actually on a loop.
    seen.fill(0);
    let u = pending.findIndex(Boolean);
    while (!seen[u]) {
      seen[u] = 1;
      for (const id of nodes[u].parents) {
        const p = index.get(id);
        if (p !== undefined && pending[p]) { u = p; break; }
      }
    }
    cycleId = nodes[u].id;
  }
  const widths = new Uint32Array(depth + 1);
  for (let i = 0; i < total; i++) {
    if (pending[i]) level[i] = 0;
    widths[level[i]]++;
  }
  // Stable counting sort allows direct navigation to any node in a wide layer.
  const offsets = new Uint32Array(depth + 1), position = new Uint32Array(total);
  for (let d = 1; d <= depth; d++) offsets[d] = offsets[d - 1] + widths[d - 1];
  cursor.set(offsets);
  for (let i = 0; i < total; i++) {
    const slot = cursor[level[i]]++;
    queue[slot] = i;
    position[i] = slot - offsets[level[i]];
  }

  // Use peaks within bins, so a single very wide layer stays visible. Neither
  // the browser DOM size nor a focus change scales with the total node count.
  const bins = [], count = Math.min(24, depth);
  let widest = depth ? 1 : 0;
  for (let j = 0; j < count; j++) {
    const from = Math.floor(j * depth / count) + 1, to = Math.floor((j + 1) * depth / count);
    let peak = from;
    for (let d = from + 1; d <= to; d++) if (widths[d] > widths[peak]) peak = d;
    if (widths[peak] > widths[widest]) widest = peak;
    bins.push({from, to, peak});
  }
  const root = index.get(run.end?.root);
  const toRoot = root !== undefined && level[root] > 0;
  const path = [];
  for (let i = toRoot ? root : deepest; i !== -1; i = prev[i]) path.push(nodes[i].id);
  path.reverse();
  return {
    total, edges, components, depth, missing:unknown.size, missingEdges, missingAt,
    cyclic, blocked, cycleId, roles, fork, join, incoming, outgoing,
    index, nodes, level, widths, widest, bins, path, toRoot, position,
    at:(d, offset = 0) => offset >= 0 && offset < widths[d] ? nodes[queue[offsets[d] + offset]] : undefined
  };
}

const api = {analyze};
if (typeof window !== "undefined") window.ProofTraceAtlas = api;
if (typeof module !== "undefined") module.exports = api;
})();
