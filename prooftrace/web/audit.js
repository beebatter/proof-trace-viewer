// Mirrors prooftrace/audit.py. No filesystem, URL or DOM access.
(() => {
"use strict";
const treatments = ["strategy","model","intervention"];
const keys = ["problem","input_sha256","prover","solver_sha256","preprocessor",
  "seed","budget_s","collection","selection",...treatments];
const counters = ["queues","ranks","scores","forced"];
const legacy = {budget_s:"x-budget-s",strategy:"x-profile"};
const object = v => v && typeof v==="object" && !Array.isArray(v) ? v : {};
const own = (obj,k) => Object.hasOwn(obj,k) ? obj[k] : undefined;
// Python's whitespace set plus BOM includes these control characters.
const text = v => typeof v==="string" && /[^\s\x1c-\x1f\x85]/.test(v) && !/[\uD800-\uDFFF]/u.test(v);
const placeholder = /^[\s\x1c-\x1f\x85]*(unknown|unspecified|\?)[\s\x1c-\x1f\x85]*$/;
function value(header,metadata,key){
  let v;
  if(["problem","prover","selection"].includes(key)) v=own(header,key);
  else if(Object.hasOwn(legacy,key)&&!Object.hasOwn(metadata,key)) v=own(header,legacy[key]);
  else v=own(metadata,key);
  if(key==="budget_s"){
    if(Object.hasOwn(metadata,key)&&Object.hasOwn(header,"x-budget-s")&&header["x-budget-s"]!==v) return null;
    return Number.isFinite(v)&&v>0&&v<=Number.MAX_SAFE_INTEGER?v:null;
  }
  if(key==="seed"&&Number.isSafeInteger(v)) return v;
  if(!text(v)||placeholder.test(v.toLowerCase())) return null;
  if(key==="input_sha256"||key==="solver_sha256") return /^[a-fA-F0-9]{64}$/.test(v)?v.toLowerCase():null;
  return v;
}
function vary(m){
  const items=Object.hasOwn(m,"vary")?m.vary:[];
  return Array.isArray(items)&&items.every(k=>treatments.includes(k)) ? new Set(items) : null;
}
function varyingFields(header){
  const fields=vary(object(own(object(header),"x-experiment")));
  return fields?[...fields].sort():null;
}
function controls(header){
  header=object(header);
  const metadata=object(own(header,"x-experiment"));
  return Object.fromEntries(keys.map(k=>[k,value(header,metadata,k)]));
}
function compareHeaders(a,b){
  a=object(a);b=object(b);
  const x=object(own(a,"x-experiment")), y=object(own(b,"x-experiment"));
  const u=vary(x), v=vary(y);
  const agreed=!!(u&&v&&u.size===v.size&&[...u].every(k=>v.has(k)));
  let missing=!agreed,conflict=false;
  const fields=keys.map(key=>{
    const left=value(a,x,key),right=value(b,y,key);
    const state=left===null||right===null?"unknown":left===right?"same":"different";
    const role=key==="problem"?"context":agreed&&u.has(key)?"treatment":"control";
    if(role!=="context"&&state==="unknown") missing=true;
    if(role==="control"&&state==="different") conflict=true;
    return {key,left,right,state,role};
  });
  return {status:conflict?"conflict":missing?"unknown":"consistent",fields,vary_agreed:agreed};
}
function observe(counts,event){
  if(event.type==="start") {
    for(const k of counters) counts[k]=0;
  }else if(event.type==="select"){
    const q=event.queue||{};
    counts.queues=(counts.queues||0)+Number(q.name!==undefined||q.size!==undefined||q.rank!==undefined||q.score!==undefined);
    counts.ranks=(counts.ranks||0)+Number(q.rank!==undefined);
    counts.scores=(counts.scores||0)+Number(q.score!==undefined);
    counts.forced=(counts.forced||0)+Number(event.forced===true);
  }
  return counts;
}
function capabilities(header,finish,counts){
  header=object(header);finish=object(finish);counts=object(counts);
  const selection=header.selection??null;
  const events=header.mode==="search"&&["activation","given","decision"].includes(selection);
  const count=k=>Number.isSafeInteger(counts[k])&&counts[k]>=0?counts[k]:null;
  const choices=events?count(Object.hasOwn(counts,"steps")?"steps":"selections"):null;
  const missing=count("missing_parents");
  let proof="unavailable";
  if(["proved","unsatisfiable"].includes(finish.status)&&text(finish.root))
    proof=missing===0||counts.proof_complete===true?"available":"partial";
  const data={selection,choices,finished:!!finish.status,proof,
    timeline:!!choices&&header["x-order"]!=="separate",missing_parents:missing};
  for(const k of counters){
    const n=count(k);
    data[k]=choices!==null&&n!==null&&n<=choices?n:null;
  }
  return data;
}
const api={compareHeaders,controls,varyingFields,observe,capabilities};
if(typeof module!=="undefined"&&module.exports) module.exports=api;
else globalThis.ProofTraceAudit=api;
})();
