// One count per selection, in allocation pages. Rebuilt from the event
// stream on resume. No dependence on payload pages, queue names or rules.
(() => {
"use strict";
const traces=new WeakMap(), page=4096;
function record(run,action,node) {
  if(!run.flow||run.header.mode!=="search"||run.header["x-order"]==="separate")return;
  let data=traces.get(run);
  if(!data){data={pages:[],pins:{gap:[],growth:[]},length:0};traces.set(run,data);}
  const step=action.step,i=step-1;
  if(i!==data.length)return;
  (data.pages[Math.floor(i/page)]??=new Uint32Array(page))[i%page]=run.flow.roles.sinks;
  data.length++;
  // Each list contains only strict records. The first tie wins. Pairs
  // are packed so even a monotonically growing wait needs 8 bytes/record.
  const gap=step-node.pos+node.ordinal;
  const n=run.flow.total, added=i?n-data.total:0;
  const pin=(kind,value)=>{
    const a=data.pins[kind];
    if(!(value>(a.peak||0)))return;
    const count=a.count||0;
    const block=a[count>>>8]??=new Uint32Array(512);
    block[2*(count%256)]=step;block[2*(count%256)+1]=value;
    a.peak=value;a.count=count+1;
  };
  pin("gap",gap);pin("growth",added);
  if(action.forced&&!data.forced)data.forced={kind:"forced",index:step,value:step};
  data.total=n;
}
function available(run,n){return n>0&&n<=traces.get(run)?.length;}
function point(run,k){
  if(!available(run,k))return null;
  const i=k-1, data=traces.get(run),nodes=run.choices[i].pos-k;
  const tips=data.pages[Math.floor(i/page)][i%page];
  return {index:k,nodes,tips,extended:nodes-tips,edges:run.order[nodes-1]?.edges??0};
}
function sample(run,lo,hi,limit){
  if(!available(run,hi)||!(lo>=1&&lo<=hi))return [];
  const n=hi-lo+1,count=Math.min(n,Math.max(2,limit)),bins=[];
  for(let i=0;i<count;i++){
    const index=count===1?lo:lo+Math.round(i*(n-1)/(count-1));
    const p=point(run,index);
    bins.push({...p,from:index,to:index,peak:p.nodes,samples:1});
  }
  return bins;
}
function landmarks(run,n){
  const data=traces.get(run),out=[];
  if(!available(run,n))return out;
  if(data.forced?.index<=n)out.push(data.forced);
  for(const kind of ["growth","gap"]){
    const a=data.pins[kind];
    const get=(i,field)=>a[i>>>8][2*(i%256)+field];
    let lo=0,hi=a.count||0;
    while(lo<hi){
      const mid=(lo+hi)>>>1;
      if(get(mid,0)<=n)lo=mid+1;else hi=mid;
    }
    if(lo)out.push({kind,index:get(lo-1,0),value:get(lo-1,1)});
  }
  return out;
}
// x-decision is optional. Ambiguous or stale evidence never overrides
// select.queue. Do not interpret a missing key or score as a zero.
function decision(row,d) {
  const q=row?.queue,positive=n=>Number.isSafeInteger(n)&&n>0;
  const name=s=>typeof s==="string"&&s.trim();
  const scalar=v=>Number.isFinite(v)||typeof v==="string"||typeof v==="boolean";
  if(!q||!d||!name(q.name)||!positive(row.step)||!Array.isArray(d.queues))return null;
  const queues=d.queues.filter(v=>name(v?.name)&&positive(v.rank));
  const active=queues.find(v=>v.name===q.name);
  if(!active||q.rank&&q.rank!==active.rank||active.rank>q.size||new Set(queues.map(a=>a.name)).size!==queues.length)return null;
  const other=name(d.other)&&row.id!==d.other&&positive(active.other_rank)&&!(active.other_rank>q.size)?d.other:null;
  const keys=Array.isArray(d.keys)?d.keys.filter(v=>name(v?.name)&&scalar(v.value)&&["asc","desc"].includes(v.direction)):[];
  const diff=other&&keys.length===d.keys?.length?keys.find(v=>v.value!==v.other):null;
  const distinguish=diff&&scalar(diff.other)&&typeof diff.other===typeof diff.value?diff:null;
  const entered=positive(d.entered)&&d.entered<=row.step?d.entered:null;
  const history=Array.isArray(d.history)&&d.history.every((v,i,a)=>positive(v?.step)&&
    v.step>=entered&&v.step<=row.step&&(!i||a[i-1].step<v.step)&&positive(v.rank)&&positive(v.size)&&v.rank<=v.size)
    &&d.history.at(-1)?.step===row.step&&d.history.at(-1).rank===active.rank?d.history:[];
  return {queues,active,other,keys,distinguish,entered,history};
}
const api={decision,point,sample,record,available,landmarks};
if(typeof module!=="undefined")module.exports=api;
if(typeof window!=="undefined")window.PTEvolution=api;
})();
