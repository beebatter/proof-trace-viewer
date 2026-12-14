/* Derive a timeline or structural layers from the event contract alone.
 * Chronology: [selection, next selection). A reference is required before
 * treating a registration as a child. Presence in the interval is not cause.
 */
(() => {
"use strict";
const cache=new WeakMap(), streaming=new WeakMap();
const autoLimit=32768;
function count(rows,pos) {
  let i=0,j=rows.length;
  while(i<j) {
    const mid=i+((j-i)>>1);
    if(rows[mid].pos<=pos)i=mid+1;else j=mid;
  }
  return i;
}
function fileOrder(run){
  return run.header?.mode==="proof"||run.header?.selection==="none"||!!run.end&&!run.choices.length;
}
function order(run) {
  if(run.header?.["x-order"]==="separate") return "separate";
  if(fileOrder(run)) return "layers";
  return "sequence";
}
// Closed intervals reuse the structural selection and node handles. Retain
// the two measured totals only, never a second copy of the step metadata.
class Interval {
  constructor(event,node,nodes,inferences){
    this.event=event;this.node=node;this.newNodes=nodes;this.newInferences=inferences;
  }
  get index(){return this.event.step;}
  get id(){return this.event.id;}
  get pos(){return this.event.pos;}
  get at_ms(){return this.event.at_ms;}
  get forced(){return !!this.event.forced;}
  get parents(){return this.node.parents.length;}
  get queue(){return this.event.queue;}
  get after(){return this.node.pos-this.node.ordinal-1;}
  get gap(){return this.index-1-this.after;}
  get elapsed_ms(){
    const ms=this.at_ms-this.node.at_ms;
    if(Number.isFinite(ms)&&ms>=0)return +ms.toFixed(3);
  }
  toJSON(){
    const {index,id,pos,at_ms,forced,parents,queue,after,gap,elapsed_ms,newNodes,newInferences}=this;
    return {index,id,pos,at_ms,forced,parents,queue,after,gap,elapsed_ms,newNodes,newInferences};
  }
}
function closedRow(run,index,horizon,mode){
  if(!run.archive||mode!=="sequence")return stepRow(run,index,horizon,mode);
  const event=run.choices[index],end=run.choices[index+1].pos-1,nodes=end-event.pos;
  return new Interval(event,run.nodes.get(event.id),nodes,
    nodes?count(run.inferences,end)-count(run.inferences,event.pos):0);
}
function stepRow(run,index,horizon,mode) {
  const event=run.choices[index], node=run.nodes.get(event.id);
  const row={index:index+1,id:event.id,pos:event.pos,at_ms:event.at_ms,
    forced:!!event.forced,parents:node.parents.length,queue:event.queue};
  if(mode==="sequence") {
    // In v1 a registration is preceded by start, earlier nodes and choices.
    const prev=node.ordinal==null?count(run.choices,node.pos):node.pos-node.ordinal-1;
    const ms=event.at_ms-node.at_ms;
    const end=Math.min(horizon,(run.choices[index+1]?.pos??Infinity)-1);
    row.after=prev;
    row.gap=index-prev;
    if(Number.isFinite(ms)&&ms>=0) row.elapsed_ms=+ms.toFixed(3);
    // Between consecutive choices only nodes can occur. Exclude finish.
    row.newNodes=end-event.pos-(run.end&&end===run.log.length-1?1:0);
    row.newInferences=row.newNodes?count(run.inferences,end)-count(run.inferences,event.pos):0;
  }
  return row;
}
// Stop strictly at the requested horizon, including during a live feed.
// Completed results are cached only for that specific, finalized run object.
function profile(run,pos=run.log.length-1,{full=false}={}) {
  const final=!!run.end && !run.broken && pos===run.log.length-1;
  const saved=cache.get(run);
  if(final&&saved&&(!full||!saved.deferred))return saved;
  const mode=!final&&run.header.mode==="search"&&!run.choices.length?"sequence":order(run),a=run.analysis;
  const data={mode,final,through:pos,rows:[],groups:[],pivots:[],nodes:count(run.order,pos),
    choices:count(run.choices,pos),certified:final&&!!run.used};
  // Finishing a long feed must not build a second copy of the timeline or
  // enumerate and sort every fork. Keep an already live timeline interactive.
  if(final&&!full&&Math.max(data.nodes,data.choices)>autoLimit) {
    data.deferred=true;
    const ready=run.tier?data.choices:streaming.get(run)?.closed.length||0;
    if(mode!=="layers"&&data.choices-ready<=autoLimit) {
      data.rows=prefix(run,pos).rows;
      if(mode==="sequence")data.initial=data.rows.length?count(run.order,data.rows[0].pos):data.nodes;
      // Hand off the cursor as the immutable final timeline. Replay gets its
      // own cursor over the same sealed rows, even after a rewind to zero.
      streaming.delete(run);
      cache.set(run,data);
    }
    return data;
  }
  const {rows,pivots,groups}=data;
  const add=(kind,row,value,group)=>{if(row)pivots.push({kind,id:row.id,index:row.index,value,group});};
  if(mode==="layers") {
    if(!final||!a) return data;
    for(let d=1;d<=a.depth;d++) {
      const width=a.widths[d];
      if(!width)continue;
      const row={index:d,id:a.at(d).id,width,joins:0};
      if(run.used)row.support=0;
      for(let j=0;j<width;j++) {
        const node=a.at(d,j);
        if(a.incoming[a.index.get(node.id)]>=2) row.joins++;
        if(run.used?.has(node.id)) {if(!row.support)row.id=node.id;row.support++;}
      }
      rows.push(row);
    }
    const loc=node=>node&&({index:a.level[a.index.get(node.id)],id:node.id});
    if(run.used)add("root",loc(run.nodes.get(run.end.root)),run.used.size);
    add("widest",rows[a.widest-1],a.widths[a.widest]);
    if(a.fork!==undefined)add("fork",loc(a.nodes[a.fork]),a.outgoing[a.fork]);
    if(a.join!==undefined)add("join",loc(a.nodes[a.join]),a.incoming[a.join]);
  } else {
    let longest,peak,intervention,join,largest;
    const closed=saved?.rows||streaming.get(run)?.closed;
    for(let i=0;i<data.choices;i++) {
      const row=(i+1<data.choices&&closed?.[i])||stepRow(run,i,pos,mode);
      rows.push(row);
      if(row.forced && !intervention)intervention=row;
      if(row.parents>=2 && (!join||row.parents>join.parents))join=row;
      if(row.queue?.size && (!largest||row.queue.size>largest.queue.size))largest=row;
      if(row.gap>0 && (!longest||row.gap>longest.gap)) longest=row;
      if(row.newInferences>0 && (!peak||row.newInferences>peak.newInferences))peak=row;
    }
    if(mode==="sequence") {
      data.initial=rows.length?count(run.order,rows[0].pos):data.nodes;
      for(const row of rows) {
        if(row.newNodes<2)continue;
        const start=count(run.order,row.pos);
        const members=[];
        for(let j=start;j<start+row.newNodes;j++) {
          const n=run.order[j];
          if(!n.parents.includes(row.id)) continue;
          const s=run.byId.get(n.id)?.[0];
          members.push({id:n.id,step:s&&s.pos<=pos?s.step:null});
        }
        if(members.length<2)continue;
        const hits=members.filter(m=>m.step!==null);
        hits.sort((a,b)=>a.step-b.step);
        const first=hits[0];
        const group={id:row.id,index:row.index,observed:hits.length,total:members.length,
          firstGap:first?first.step-row.index-1:null,
          members:hits.concat(members.filter(m=>m.step===null))};
        groups.push(group);
      }
      // Report fully revisited and partially revisited cohorts separately.
      // Within each, rank by first observed return. No missing value is a delay.
      groups.sort((a,b)=>(b.firstGap??-1)-(a.firstGap??-1)||a.index-b.index);
      for(const kind of ["revisited","partial","unseen"]) {
        const g=groups.find(g=>kind==="revisited"?g.observed===g.total:
          kind==="partial"?g.observed>0&&g.observed<g.total:!g.observed);
        if(g)add(kind,g,g.firstGap??g.total,g);
      }
    }
    if(intervention)pivots.unshift({kind:"forced",id:intervention.id,index:intervention.index,value:intervention.index});
    if(peak)add("peak",peak,peak.newInferences);
    if(longest)add("gap",longest,longest.gap);
    if(largest)add("queue",largest,largest.queue.size);
    if(join)add("join",join,join.parents);
  }
  if(final){cache.set(run,data);indexRows(rows);streaming.delete(run);}
  return data;
}
// Only our own timelines have an immutable prefix. Arbitrary input arrays
// passed to bins() stay uncached because a caller may edit any value.
const indexes=new WeakMap(), blockSize=128;
function indexRows(rows) {
  indexes.set(rows,{blocks:new Map(),metrics:new Map()});
}
const metric=(row,key)=>key==="size"?row.queue?.size:row[key];
function hasMetric(rows,key) {
  if(rows.hasMetric)return rows.hasMetric(key);
  const metrics=indexes.get(rows)?.metrics;
  if(!metrics)return rows.some(row=>Number.isFinite(metric(row,key)));
  if(!metrics.has(key))metrics.set(key,{scanned:0,first:Infinity});
  const m=metrics.get(key);
  // Never remember a result from the last, still open interval.
  while(m.first===Infinity && m.scanned<rows.length-1) {
    const i=m.scanned++;
    if(Number.isFinite(metric(rows[i],key)))m.first=i;
  }
  return m.first<rows.length-1 || !!rows.length&&Number.isFinite(metric(rows[rows.length-1],key));
}
function interval(rows,key,from,to,blocks) {
  let peak=null,index=from,total=0,samples=0;
  for(let j=from;j<=to;) {
    if(blocks&&(j-1)%blockSize===0&&j+blockSize-1<=to&&j+blockSize<=rows.length) {
      const slot=(j-1)/blockSize;
      const b=blocks[slot]??=interval(rows,key,j,j+blockSize-1);
      if(b.samples&&(peak===null||b.peak>peak)){peak=b.peak;index=b.index;}
      samples+=b.samples;total+=b.total;
      j+=blockSize;
    } else {
      const value=metric(rows[j-1],key);
      if(Number.isFinite(value)) {
        if(peak===null||value>peak){peak=value;index=j;}
        samples++;total+=value;
      }
      j++;
    }
  }
  return {from,to,index,peak,total,samples};
}
function bins(rows,key,lo=1,hi=rows.length,limit=64) {
  if(!rows.length)return [];
  if(rows.bins)return rows.bins(key,lo,hi,limit);
  lo=Math.max(1,Math.min(lo,rows.length));
  hi=Math.min(rows.length,Math.max(lo,hi));
  const n=hi-lo+1,size=Math.min(n,limit),out=[];
  const store=indexes.get(rows)?.blocks;
  if(store&&!store.has(key))store.set(key,[]);
  const blocks=store?.get(key);
  for(let i=0;i<size;i++) {
    const from=lo+Math.floor(i*n/size),to=lo+Math.floor((i+1)*n/size)-1;
    out.push(interval(rows,key,from,to,blocks));
  }
  return out;
}
// rows is a live cursor, not a snapshot. Keep sealed intervals separately so
// rewinding and resuming never makes future rows or interval totals visible.
function prefix(run,pos) {
  const mode=run.header["x-order"]==="separate"?"separate":"sequence";
  const choices=count(run.choices,pos);
  if(run.tier){
    const rows=run.tier.stats.series(choices,pos);
    return {mode,final:false,through:pos,rows,groups:[],pivots:[],nodes:count(run.order,pos),choices};
  }
  if(!streaming.has(run)){
    const rows=[];
    indexRows(rows);
    streaming.set(run,{rows,closed:cache.get(run)?.rows||[]});
  }
  const {rows,closed}=streaming.get(run);
  const stop=Math.max(0,choices-1);
  rows.length=Math.min(stop,Math.max(0,rows.length-1));
  for(let i=rows.length;i<stop;i++)rows.push(closed[i]??=closedRow(run,i,pos,mode));
  if(choices)rows.push(stepRow(run,choices-1,pos,mode));
  return {mode,final:false,through:pos,rows,groups:[],pivots:[],nodes:count(run.order,pos),choices};
}
function recommendedChoice(run) {
  if(!run.end||run.broken||run.end.root||!run.choices.length)return;
  const f=profile(run).pivots.find(p=>p.kind==="forced"||p.kind==="revisited"||p.kind==="partial");
  if(!f)return;
  const step=f.group?f.group.members[0].step:f.index;
  return run.choices[step-1];
}
function recommendation(run) {
  return recommendedChoice(run)?.id;
}
function groupFor(data,id,step,preferredIndex) {
  const groups=data?.groups;
  if(!groups?.length)return;
  const member=g=>g.members.some(m=>m.id===id);
  // A sibling switch can pin the upstream group. A repeated selection
  // must never inherit the outgoing branch of a different step.
  if(preferredIndex!=null) {
    const preferred=groups.find(g=>g.index===preferredIndex);
    if(preferred&&member(preferred))return preferred;
  }
  return groups.find(g=>g.index===step&&g.id===id)||groups.find(member);
}
const api={profile,fileOrder,order,bins,hasMetric,recommendedChoice,recommendation,groupFor,count,prefix};
if(typeof window!=="undefined")window.PTProfile=api;
if(typeof module!=="undefined")module.exports=api;
})();
