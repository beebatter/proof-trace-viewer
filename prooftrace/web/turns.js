/* Post-run diagnostics. No score, proof membership or causal label is inferred. */
(() => {
"use strict";
const Formula=typeof module!=="undefined" && module.exports?require("./formulakey.js"):globalThis.ProofTraceFormula;
const {body}=Formula;
const keys=rows=>new Set(rows.map(r=>r.key));
function overlap(a,b) {
  let both=0;
  for(const k of a) if(b.has(k)) both++;
  const union=a.size+b.size-both;
  return {both,union,onlyA:a.size-both,onlyB:b.size-both,ratio:union?both/union:null};
}
// #same position is occurrence-based, overlap uses distinct bodies. With no
// repetitions, LIS of matched positions gives the exact LCS in O(n log n).
function segment(a,b) {
  const x=keys(a),y=keys(b),m=overlap(x,y), count=Math.min(a.length,b.length);
  let same=0;
  for(let i=0;i<count;i++) if(a[i].key===b[i].key) same++;
  let lcs=null, median=null;
  if(x.size===a.length && y.size===b.length) {
    const map=new Map(b.map(r=>[r.key,r.step])), tails=[],drift=[];
    for(const r of a) {
      const step=map.get(r.key);
      if(step===undefined) continue;
      drift.push(Math.abs(step-r.step));
      let l=0,h=tails.length;
      while(l<h) {
        const mid=(l+h)>>1;
        if(tails[mid]<step) l=mid+1; else h=mid;
      }
      tails[l]=step;
    }
    lcs=tails.length;
    drift.sort((p,q)=>p-q);
    if(drift.length) median=(drift[(drift.length-1)>>1]+drift[drift.length>>1])/2;
  }
  return {...m,same,count,lcs,median};
}
function firstIndex(rows,field) {
  const by=new Map();
  for(const row of rows) if(!by.has(row[field])) by.set(row[field],row);
  return by;
}
// Each compact graph entry stores ID, body key, first visible choice number,
// milliseconds and then zero or more parent IDs. Never compare IDs across runs.
function index(data) {
  const {rows,graph}=data, children=new Map(),nodes=new Map(),bodies=new Map();
  for(const g of graph) {
    nodes.set(g[0],g);
    if(!bodies.has(g[1])) bodies.set(g[1],g[0]);
    for(let i=4;i<g.length;i++) {
      if(!children.has(g[i])) children.set(g[i],[]);
      children.get(g[i]).push(g[0]);
    }
  }
  const byId=firstIndex(rows,"id"), byKey=firstIndex(rows,"key");
  const forced=rows.filter(x=>x.forced===true);
  const branches=[];
  for(const row of byId.values()) {
    let count=0,first=null;
    for(const id of children.get(row.id)||[]) {
      const s=byId.get(id);
      if(s && s.step>row.step && nodes.get(id)[2]>row.step) {
        count++;
        if(!first||s.step<first.step) first=s;
      }
    }
    if(count) branches.push({row,first,count});
  }
  branches.sort((p,q)=>q.count-p.count || p.row.step-q.row.step);
  return {rows,graph,byId,byKey,bodies,children,nodes,forced,branches,
          mode:data.mode||"exact",coverage:data.coverage,proof:data.proof,
          separate:!!data.separate,name:data.name,status:data.status,missing:data.missing||0};
}
const cache=new WeakMap(), pending=new WeakMap();
function builder(r,history=false,mode="exact") {
  const coverage={choices:0,nodes:0};
  const proof=r.used?new Set():null;
  const graph=[],rows=[];
  // A later selection may omit the formula or supply its own variant.
  // Keep originals only for selected IDs while reading the archive once.
  const originals=history?new Map():null;
  function append(e) {
    if(e.type==="node") {
      const parents=new Set(e.parents);
      const item=Formula.analyze(e.formula,mode);
      if(item.normalized)coverage.nodes++;
      if(proof && r.used.has(e.id))proof.add(item.key);
      graph.push([e.id,item.key,rows.length+1,e.at_ms,...parents]);
      if(originals && (!r.byId || r.byId.has(e.id)))
        originals.set(e.id,{formula:e.formula,rule:e.rule,parents:e.parents});
    }
    if(e.type==="select") {
      const stored=(originals||r.nodes).get(e.id);
      const node=stored.toJSON?.()??stored, formula=e.formula||node.formula;
      const item=Formula.analyze(formula,mode);
      if(item.normalized)coverage.choices++;
      rows.push({...(e.toJSON?.()??e),key:item.key,exact:mode==="exact"?item.key:body(formula),
        normalized:item.normalized,formula,parents:node.parents,rule:node.rule,cited:r.used?.has(e.id)});
    }
  }
  function finish() {
    originals?.clear();
    return index({graph,rows,mode,coverage,proof,separate:r.header["x-order"]==="separate",status:r.end?.status,missing:r.unknown.size,name:r.header.prover});
  }
  return {append,finish};
}
// One index per run. Switching modes never retains a second full graph.
// Disk pages and large structural passes can be cancelled between chunks.
function fromRun(r,mode="exact") {
  if(cache.get(r)?.mode===mode)return cache.get(r);
  release(r);
  const lane=builder(r,false,mode);
  for(const e of r.log) lane.append(e);
  const out=lane.finish();
  if(r.end) cache.set(r,out);
  return out;
}
async function fromHistory(r,mode="exact",progress) {
  if(cache.get(r)?.mode===mode)return cache.get(r);
  if(!r.archive?.records || (!r.archive.disk && r.log.length<2048))return fromRun(r,mode);
  if(pending.get(r)?.mode===mode)return pending.get(r).job;
  release(r);
  const task={mode};
  pending.set(r,task);
  task.job=(async()=>{
    const lane=builder(r,true,mode);
    let i=0,stamp=performance.now();
    for await(const event of r.archive.records()){
      if(++i%256===0 && performance.now()-stamp>28){
        progress?.(i,r.log.length);
        await new Promise(resolve=>setTimeout(resolve,0));
        stamp=performance.now();
      }
      if(pending.get(r)!==task)throw new Error("Comparison superseded");
      lane.append(event);
    }
    return lane.finish();
  })();
  try {
    const out=await task.job;
    if(r.end && pending.get(r)===task)cache.set(r,out);
    return out;
  } finally {
    if(pending.get(r)===task)pending.delete(r);
  }
}
function release(r) {
  pending.delete(r);
  cache.delete(r);
}
function branch(run,root) {
  const levels=[], seen=new Set([root.id]), descendants=[];
  let q=[root.id];
  while(q.length) {
    const next=[];
    for(const id of q) for(const child of run.children.get(id)||[]) {
      if(seen.has(child)) continue;
      seen.add(child);
      next.push(child);
      descendants.push(run.nodes.get(child));
    }
    if(next.length) levels.push(next);
    q=next;
  }
  seen.delete(root.id);
  const direct=new Set(levels[0]);
  const selected=[...run.byId.values()].filter(r=>seen.has(r.id));
  const first=selected.find(r=>r.step>root.step && direct.has(r.id) && run.nodes.get(r.id)[2]>root.step);
  function at(step=Infinity,ms=Infinity) {
    if(step===Infinity && ms===Infinity) {
      let selectedDirect=0;
      for(const r of selected) if(direct.has(r.id)) selectedDirect++;
      return {direct:direct.size,count:seen.size,chosen:selected.length,selectedDirect};
    }
    // Restrict reachability itself, not just the terminal vertices. A file
    // may cite a parent that will only be registered after the cutoff.
    // The Set doubles as the worklist. No graph copies or recursion.
    const result={direct:0,count:0,chosen:0,selectedDirect:0};
    function visible(s,time) {
      if(step!==Infinity) {
        if(run.separate || !Number.isFinite(s)) {result.partial=true;return false;}
        if(s>step) return false;
      }
      if(ms===Infinity) return true;
      if(!Number.isFinite(time)) {result.partial=true;return false;}
      return time<=ms;
    }
    const start=run.nodes.get(root.id);
    if(!start) return {...result,partial:true};
    if(!visible(start[2],start[3])) return result;
    const reached=new Set([root.id]);
    for(const id of reached) for(const child of run.children.get(id)||[]) {
      if(reached.has(child)) continue;
      const g=run.nodes.get(child);
      if(!visible(g[2],g[3])) continue;
      reached.add(child);
      result.count++;
      if(direct.has(child)) result.direct++;
      const r=run.byId.get(child);
      if(r && visible(r.step,r.at_ms)) {
        result.chosen++;
        if(direct.has(child)) result.selectedDirect++;
      }
    }
    return result;
  }
  return {root,levels,descendants,selected,first,at,seen};
}
// A descendant becomes observable when the *whole* path to the root has
// been registered. Sweep once, including forward references and cycles.
// A step cutoff is immediately after the selection, before later events.
function branchProgress(run,tr) {
  if(!tr || run.separate) return null;
  const n=run.rows.length, count=new Uint32Array(n+1), chosen=new Uint32Array(n+1);
  const reached=new Set(), pending=[], root=tr.root.id;
  // Native traces are already in registration order. Compact imports may
  // list parents after children, even when their timestamps are earlier.
  let ordered=run.graph;
  if(ordered.some((g,i)=>i && g[2]<ordered[i-1][2]))
    ordered=ordered.slice().sort((a,b)=>a[2]-b[2]);
  for(const node of ordered) {
    const id=node[0], s=node[2];
    if(!Number.isInteger(s)||s<1||s>n||reached.has(id)) continue;
    if(id!==root) {
      if(!tr.seen.has(id)) continue;
      let i=4;
      while(i<node.length && !reached.has(node[i])) i++;
      if(i===node.length) continue;
    }
    reached.add(id);
    pending.push(id);
    while(pending.length) {
      const key=pending.pop();
      if(key!==root) {
        count[s]++;
        const first=run.byId.get(key);
        if(first) chosen[Math.max(s,first.step)]++;
      }
      for(const next of run.children.get(key)||[]) {
        if(reached.has(next)) continue;
        const registered=run.nodes.get(next)[2];
        if(!Number.isInteger(registered)||registered<1||registered>s) continue;
        reached.add(next);
        pending.push(next);
      }
    }
  }
  for(let i=1;i<=n;i++) {
    count[i]+=count[i-1];
    chosen[i]+=chosen[i-1];
  }
  return step=>({count:count[Math.min(step,n)],chosen:chosen[Math.min(step,n)]});
}
// One visual column per step for short runs. For long runs the separation
// of the lanes is the fraction of *paired positions* with different bodies.
function pathBins(a,b,limit) {
  const n=Math.min(a.rows.length,b.rows.length), k=Math.min(n,limit), bins=[];
  for(let i=0;i<k;i++) {
    const start=Math.floor(i*n/k)+1,end=Math.floor((i+1)*n/k);
    let different=0;
    for(let j=start-1;j<end;j++) if(a.rows[j].key!==b.rows[j].key) different++;
    bins.push({start,end,different});
  }
  return bins;
}
// IDs are local. Compare only the recorded rule and the multiset of
// immediate parent formulas. A missing premise never counts as a match.
function derivation(a,p,b,q){
  if(!p || !q || !p.rule || !q.rule || !p.parents?.length || !q.parents?.length)return null;
  const parents=(run,row)=>Array.from(row.parents,id=>run.nodes.get(id)?.[1]);
  const x=parents(a,p),y=parents(b,q);
  if(x.includes(undefined)||y.includes(undefined))return null;
  if(p.rule!==q.rule||x.length!==y.length)return false;
  x.sort();y.sort();
  return x.every((v,i)=>v===y[i]);
}
function compare(a,b) {
  if(a.mode!==b.mode)throw new Error("Mismatched comparison modes");
  let firstExact=null,firstInference=null,matchingInferences=0,comparedInferences=0,exactSame=0;
  const proof=a.proof && b.proof?overlap(a.proof,b.proof):null;
  const n=Math.min(a.rows.length,b.rows.length),end=Math.max(a.rows.length,b.rows.length);
  let shared=0,firstDiff=null,rejoin=null,mixed=null,identical=null,span=null,min=null;
  const sizeA=new Uint32Array(end+1),sizeB=new Uint32Array(end+1),both=new Uint32Array(end+1),prefix=[];
  let setSplit=null,setRejoin=null;
  for(let j=0;j<end;j++) {
    const p=a.rows[j],q=b.rows[j],step=j+1;
    // Use the existing first-occurrence index. A simultaneous first
    // appearance on both sides contributes to the intersection only once.
    const newA=p && a.byKey.get(p.key).step===step,newB=q && b.byKey.get(q.key).step===step;
    sizeA[step]=sizeA[j]+(newA?1:0);
    sizeB[step]=sizeB[j]+(newB?1:0);
    if(newA && b.byKey.get(p.key)?.step<step) shared++;
    if(newB && a.byKey.get(q.key)?.step<=step) shared++;
    both[step]=shared;
    if(j>=n) continue;
    const same=p.key===q.key, union=sizeA[step]+sizeB[step]-shared, ratio=shared/union;
    if((p.exact??p.key)===(q.exact??q.key))exactSame++;
    else firstExact??=step;
    if(same){
      const agrees=derivation(a,p,b,q);
      if(agrees!==null){
        comparedInferences++;
        if(agrees)matchingInferences++;
        else firstInference??=step;
      }
    }
    prefix.push(ratio);
    if(shared!==union) setSplit??=step;
    else if(setSplit) setRejoin??=step;
    if(!same&&!firstDiff) firstDiff=step;
    if(!firstDiff) continue;
    if(!min||ratio<min.ratio) min={step,ratio};
    if(same&&!rejoin) rejoin=step;
    if(!span || span.same!==same) span={start:step,length:0,same};
    span.length++; span.end=step;
    if(same && (!identical||span.length>identical.length)) identical=span;
    if(!same && (!mixed||span.length>mixed.length)) mixed=span;
  }
  // Preference for a delivered intervention. Otherwise inspect the first
  // distinct choice. Never assume that a differing step was forced.
  const marks=[...a.forced.map(x=>({...x,arm:0})),...b.forced.map(x=>({...x,arm:1}))].sort((x,y)=>x.step-y.step);
  const target=marks[0] || (firstDiff && b.rows[firstDiff-1]) || null;
  const pivot=target?.step||firstDiff||1;
  const unique=[a.rows.find(x=>!b.byKey.has(x.key)),b.rows.find(x=>!a.byKey.has(x.key))];
  const range=(lo,hi)=>segment(a.rows.slice(lo-1,hi),b.rows.slice(lo-1,hi));
  const full=range(1,end), aligned=pivot<=n?range(pivot,n):null;
  const branchRoots=target && !a.separate && !b.separate?[a,b].map((lane,i)=>(target.arm??1)===i?target:lane.byKey.get(target.key)):null;
  const tracks=branchRoots?.map((r,i)=>r?branch(i?b:a,r):null);
  const progress=tracks?.map((tr,i)=>branchProgress(i?b:a,tr));
  // Retain the actual override as the pivot, even if this same node and
  // selected body had appeared earlier. Match follow-up from its first pick.
  const starts=tracks?.map((tr,i)=>tr && (i?b:a).rows.find(row=>
    row.id===tr.root.id && row.key===tr.root.key).step);
  const window=tracks?.every(Boolean)?Math.min(a.rows.length-starts[0],b.rows.length-starts[1]):null;
  // g[2] is the ordinal of the first select after registration. Thus
  // g[2] <= k is exactly node.pos <= rows[k-1].pos, excluding the finish tail.
  const followup=window===null?null:tracks.map((tr,i)=>{
    const start=starts[i],end=start+window;
    return {start,end,equal:tr.at(end),full:tr.at()};
  });
  function at(step) {
    if(!Number.isInteger(step) || step<0 || step>end) return null;
    const shared=both[step],union=sizeA[step]+sizeB[step]-shared;
    return {both:shared,onlyA:sizeA[step]-shared,onlyB:sizeB[step]-shared,union,
      ratio:union?shared/union:null, descendants:progress?.map(get=>get?.(step)??null)??null};
  }
  const firstOnly=tracks?.map((tr,i)=>tr?.selected.find(s=>!(i?a:b).byKey.has(s.key)));
  const generated=overlap(new Set(a.bodies.keys()),new Set(b.bodies.keys()));
  const local=tracks?.every(Boolean)?overlap(...tracks.map(tr=>new Set(tr.descendants.map(g=>g[1])))):null;
  const hit=firstDiff?a.rows[firstDiff-1]:null;
  const delayed=hit?b.rows.find(r=>r.step>firstDiff&&r.key===hit.key):null;
  return {a,b,n,end,firstDiff,firstExact,firstInference,matchingInferences,comparedInferences,exactSame,proof,rejoin,min,identical,mixed,prefix,target,pivot,marks,
    unique,range,full,aligned,tracks,window,followup,firstOnly,generated,local,delayed,at,setSplit,setRejoin};
}
// For an already chosen branch, find the selected child with the largest
// recorded downstream graph. Do not attribute shared descendants exclusively.
function strongest(run,tr) {
  if(!tr) return null;
  let best,largest=0;
  for(const id of tr.levels[0]||[]) {
    const r=run.byId.get(id);
    if(!r || r.step<=tr.root.step || run.nodes.get(id)[2]<=tr.root.step) continue;
    const seen=new Set([id]);
    for(const key of seen) {
      for(const next of run.children.get(key)||[]) if(tr.seen.has(next)) seen.add(next);
    }
    if(seen.size-1>largest) {best=r;largest=seen.size-1;}
  }
  return best ? branch(run,best) : null;
}
const api={derivation,index,fromRun,fromHistory,release,body,segment,overlap,branch,compare,strongest,pathBins};
if(typeof module!=="undefined" && module.exports) module.exports=api;
else window.ProofTraceTurns=api;
})();

