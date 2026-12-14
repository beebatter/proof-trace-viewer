// Infer one interpretation from visible coordinate constraints only. A layout
// is a conditional geometric model, never a proof or a claim about the search.
(()=>{
"use strict";
const same=(p,q)=>p.key===q.key && p.row===q.row && p.col===q.col;
const address=p=>[p.key,p.row,p.col].join(",");

// A unit translation exchanges the incoming and outgoing edges with blanks.
// Try each moving slot. For a horizontal slide, the gap along the column
// axis fixes width, and the full contiguous edge fixes height. Transpose for
// vertical slides. The order of blanks along an edge is immaterial.
function slide(a,b,changed,mover) {
  const p=a[mover],q=b[mover];
  const dr=q.row-p.row,dc=q.col-p.col;
  if(p.key!==q.key || Math.abs(dr)+Math.abs(dc)!==1)return;
  if(dr<0||dc<0)[a,b]=[b,a];
  const blanks=changed.filter(i=>i!==mover);
  const u=dr?"row":"col",v=dr?"col":"row",origin=a[mover];
  const distance=a[blanks[0]][u]-origin[u];
  if(distance<1||distance>64||blanks.length>64)return;
  function edge(state,offset) {
    const places=new Set();
    for(const i of blanks) {
      const cell=state[i],index=cell[v]-origin[v];
      if(cell.key!==origin.key || cell[u]!==origin[u]+offset ||
          index<0 || index>=blanks.length || places.has(index))return false;
      places.add(index);
    }
    return true;
  }
  if(!edge(a,distance)||!edge(b,0))return;
  return {mover,blanks,h:dr?distance:blanks.length,w:dr?blanks.length:distance};
}

// No guessed size for a stationary participant. Every slot must be constrained
// by the observed rules. An unresolved swap of two single cells is ambiguous.
function interpret(records) {
  const ground=[],rules=[],swaps=[];
  const signature={};
  for(const {parsed} of records) {
    const {positive,negative,encoding}=parsed;
    for(const [key,value] of Object.entries(encoding)){
      if(signature[key]!==undefined && signature[key]!==value)return;
      signature[key]=value;
    }
    if(!negative) {
      if(positive.every(p=>p.key===":"))ground.push(positive);
    } else rules.push([negative,positive]);
  }
  if(!ground.length||!rules.length||signature.zero&&signature.integers)return;
  const names=ground[0].map(p=>p.id);
  if(new Set(names).size!==names.length)return;
  const matches=side=>side.every((p,i)=>!p.id||p.id===names[i]);
  if(!ground.every(matches))return;
  const candidates=[];
  for(const [a,b] of rules){
    if(!matches(a)||!matches(b))return;
    const changed=[];
    for(let i=0;i<a.length;i++){
      if(!a[i].id||!b[i].id){
        if(a[i].variable!==b[i].variable)return;
      }else if(!same(a[i],b[i]))changed.push(i);
    }
    if(changed.length<2||changed.length>65)return;
    const moves=changed.map(i=>slide(a,b,changed,i)).filter(Boolean);
    if(moves.length)candidates.push(moves);
    else{
      // Permuting arbitrary independent origins can be verified only after
      // all the involved slots have been identified by other rules.
      const sites=side=>changed.map(i=>address(side[i])).sort().join(";");
      if(sites(a)!==sites(b))return;
      swaps.push(changed);
    }
  }
  const determined=new Map();
  const fits=({mover,blanks,h,w})=>{
    const piece=determined.get(mover);
    return (!piece||(!piece.hole&&piece.h===h&&piece.w===w))&&
      blanks.every(i=>!determined.has(i)||determined.get(i).hole);
  };
  let open=candidates;
  while(open.length){
    const pending=[];
    for(const possibilities of open){
      const valid=possibilities.filter(fits);
      if(!valid.length)return;
      if(valid.length>1){pending.push(valid);continue;}
      const {mover,blanks,h,w}=valid[0];
      determined.set(mover,{h,w});
      for(const i of blanks)determined.set(i,{hole:true,h:1,w:1});
    }
    if(pending.length===open.length)return;
    open=pending;
  }
  if(determined.size!==names.length||swaps.some(group=>group.some(i=>!determined.get(i).hole)))return;
  const pieces=names.map((id,i)=>({id,...determined.get(i)}));
  const area=pieces.reduce((n,p)=>n+p.w*p.h,0);
  if(area>4096)return;
  let rows,cols;
  for(const state of ground){
    const r=Math.max(...state.map((p,i)=>p.row+pieces[i].h));
    const c=Math.max(...state.map((p,i)=>p.col+pieces[i].w));
    if(r>64||c>64||r*c!==area||rows&&(r!==rows||c!==cols))return;
    const occupied=new Set();
    for(const [i,p] of state.entries()){
      for(let y=0;y<pieces[i].h;y++)for(let x=0;x<pieces[i].w;x++)
        occupied.add((p.row+y)*c+p.col+x);
    }
    if(occupied.size!==area)return;
    rows=r;cols=c;
  }
  return {method:"rectangle-edge-exchange",inputs:records.map(r=>r.id),
    profile:{...signature,rows,cols,pieces}};
}

// The cache is keyed by a run's own input directory. Only a bounded number of
// parsed slot constraints survive. No formula strings or future layouts are
// held by the view. A rewind recomputes from the visible prefix on demand.
const tables=new WeakMap();
function add(index,node,parsed){
  const {negative,positive,encoding}=parsed;
  if(!positive||positive.length<2||(!negative&&!positive.every(p=>p.key===":")))return;
  let table=tables.get(index);
  if(!table)tables.set(index,table={groups:new Map(),slots:0});
  if(table.stop!==undefined)return;
  table.slots+=positive.length*(negative?2:1);
  if(table.slots>8192){table.stop=node.pos;return;}
  const key=encoding.predicate+"/"+positive.length;
  if(!table.groups.has(key))table.groups.set(key,{records:[]});
  table.groups.get(key).records.push({parsed,id:node.id,pos:node.pos});
}
function infer(index,pos,signature){
  const table=tables.get(index);
  if(!table||(table.stop!==undefined&&pos>=table.stop))return;
  const group=table.groups.get(signature);
  if(!group)return;
  const {records}=group;
  let lo=0,hi=records.length;
  while(lo<hi){
    const mid=(lo+hi)>>>1;
    if(records[mid].pos<=pos)lo=mid+1;else hi=mid;
  }
  // Unknown signatures and future sources carry no information. A visible
  // but underconstrained signature can be disclosed in the evidence panel.
  if(!lo)return;
  if(group.count!==lo){
    group.result=lo<2?null:(interpret(records.slice(0,lo))??null);
    group.count=lo;
  }
  return group.result;
}
const api={add,infer,has:index=>tables.has(index)};
if(typeof module!=="undefined"&&module.exports)module.exports=api;
else window.PTBoardProfiles=api;
})();
