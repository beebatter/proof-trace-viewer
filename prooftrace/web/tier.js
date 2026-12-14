// The live directory holds node identity and a head pointer per node. The
// immutable adjacency and selection pages can be discarded independently.
// They are derived from, and can always be rebuilt from, the event archive.
(()=>{
"use strict";
const browser=typeof window!=="undefined";
const {Miss}=browser?PTArchive:require("./archive.js");
const {Entry}=browser?PTStream:require("./stream.js");
const ROWS=1024;
const bytesOf=v=>Object.values(v).reduce((sum,a)=>sum+(a?.byteLength||0),0);
function transaction(db,mode,body){
  return new Promise((resolve,reject)=>{
    const tx=db.transaction("index",mode);
    tx.oncomplete=()=>resolve();
    tx.onabort=()=>reject(tx.error||Error("Index transaction aborted"));
    try{body(tx.objectStore("index"));}catch(err){tx.abort();reject(err);}
  });
}

class Pool {
  constructor(archive,limit=48){
    this.a=archive;this.limit=limit;this.hot=new Map();this.waiting=[];
    this.writes=this.reads=this.bytes=this.pending=this.total=this.evicted=this.residentBytes=0;
  }
  get closed(){return this.a.closed;}
  find(p){return p;}
  page(key,kind){
    return {key,kind,size:0,rows:0,data:null,inUse:0};
  }
  use(p){
    if(!p?.data)throw new Miss(this,p);
    if(this.hot.delete(p))this.hot.set(p,true);
    return p.data;
  }
  seal(p,data){
    p.data=data;p.size=bytesOf(data);this.total+=p.rows;
    this.waiting.push(p);
    this.flush();
  }
  flush(){
    const a=this.a;
    if(!a.enabled||!a.name||!this.waiting.length||a.closed)return;
    const pages=this.waiting;this.waiting=[];
    this.pending+=pages.length;
    a.chain=a.chain.then(async()=>{
      if(a.closed||!a.enabled)return;
      await transaction(a.db,"readwrite",store=>{
        for(const p of pages)store.put(p.data,p.key);
      });
      if(a.closed)return;
      for(const p of pages){
        this.hot.set(p,true);this.residentBytes+=p.size;
        this.writes++;this.bytes+=p.size;
      }
      this.trim();
    }).catch(e=>a.fallback(e)).finally(()=>{
      this.pending-=pages.length;
      a.report();
    });
  }
  trim(){
    if(this.hot.size<=this.limit&&this.residentBytes<=8*1024*1024)return;
    for(const p of this.hot.keys()){
      if(p.inUse||p.loading)continue;
      this.hot.delete(p);this.evicted+=p.rows;this.residentBytes-=p.size;
      p.data=null;
      if(this.hot.size<=this.limit&&this.residentBytes<=8*1024*1024)break;
    }
  }
  load(pages){
    const pending=[],fetch=[];
    for(const p of new Set(pages)){
      if(p.loading)pending.push(p.loading);
      else if(!p.data)fetch.push(p);
    }
    if(fetch.length){
      const results=[];
      const work=transaction(this.a.db,"readonly",store=>{
        for(const p of fetch)results.push(store.get(p.key));
      }).then(()=>{
        if(this.closed)throw Error("History closed");
        for(const [i,p] of fetch.entries()){
          const data=results[i].result;
          if(!data||bytesOf(data)!==p.size||data.offsets?.length!==p.rows||
              (p.kind==="graph"?data.previous?.length!==data.sources?.length:
                data.flags?.length!==p.rows||data.previous?.length!==p.rows||data.heads?.length!==p.rows))
            throw Error("Missing or damaged index page");
          p.data=data;this.reads++;this.evicted-=p.rows;this.hot.set(p,true);this.residentBytes+=p.size;
        }
        this.a.report();
      }).finally(()=>{for(const p of fetch)p.loading=null;});
      for(const p of fetch)p.loading=work;
      pending.push(work);
    }
    if(pending.length)return Promise.all(pending);
  }
  async withPages(pages,read){
    const pins=new Set(pages);
    for(const p of pins)p.inUse++;
    try{const pending=this.load(pins);if(pending)await pending;return read();}
    finally{for(const p of pins)p.inUse--;this.trim();this.a.report();}
  }
  status(){
    return {historyTier:!this.a.enabled?"memory":this.writes?"disk":"warming",
      historyIndexRows:this.total-this.evicted,historyIndexBytes:this.bytes,
      historyIndexReads:this.reads,historyIndexWrites:this.writes,historyIndexPending:this.pending};
  }
}

// Ordinary array helpers are also used by the small, non-tiered reader.
// No sparse JS array or retained row object per action is needed here.
function sequence(length,read){
  const view={get length(){return length();},
    at(i){return this[i<0?this.length+i:i];},
    slice(start=0,end=this.length){
      const n=this.length,first=Math.max(0,start<0?n+start:start),limit=Math.min(n,end<0?n+end:end);
      return Array.from({length:Math.max(0,limit-first)},(_,j)=>read(first+j));
    },
    *[Symbol.iterator](){for(let i=0,n=this.length;i<n;i++)yield read(i);},
    toJSON(){return Array.from(this);}
  };
  return new Proxy(view,{get(target,key){
    if(typeof key==="string"&&key!==""&&String(+key)===key){
      const i=+key;
      return Number.isInteger(i)&&i>=0&&i<length()?read(i):undefined;
    }
    return target[key];
  }});
}
function upper(list,pos,field="pos"){
  let a=0,b=list.length;
  while(a<b){const mid=(a+b)>>>1;if(list[mid][field]<=pos)a=mid+1;else b=mid;}
  return a;
}
class Choice {
  constructor(t,step,id){
    this.t=t;this.type="select";this.step=step;this.key=id;
  }
  get pos(){return this.t.position(this.step);}
  get data(){return this.t.choiceData(this.step);}
  get id(){return this.key??this.t.r.order[this.data.offsets[(this.step-1)%ROWS]].id;}
  get forced(){return !!(this.data.flags[(this.step-1)%ROWS]&1);}
  get variant(){return !!(this.data.flags[(this.step-1)%ROWS]&2);}
  get formula(){return this.variant?this.toJSON().formula:undefined;}
  get reason(){return this.toJSON().reason;}
  get at_ms(){const v=this.data.times[(this.step-1)%ROWS];return Number.isFinite(v)?v:undefined;}
  get childHead(){return this.data.heads[(this.step-1)%ROWS];}
  get queue(){return this.data.queues?.[(this.step-1)%ROWS];}
  get size(){const v=this.data.sizes?.[(this.step-1)%ROWS];return v||undefined;}
  toJSON(){return this.t.a.read(this.pos);}
}

// A reverse link points to the preceding child ordinal, not a location
// inside a mutable page. Late references keep their original wire IDs.
class Graph {
  constructor(tier){
    this.t=tier;this.blocks=[];this.tail=new Uint32Array(256);
    this.waiting=new Map();this.wide=new Map();this.rules=new Map();
  }
  node(r,e,pos){
    const i=r.order.length;
    if(i===this.tail.length){
      const tmp=new Uint32Array(2*i);tmp.set(this.tail);this.tail=tmp;
    }
    const refs=e.parents.length<=1?e.parents:[...new Set(e.parents)];
    const n=new Entry(this,e,pos,i,r.edgeCount+refs.length,this.rules.get(e.rule)??e.rule);
    if(this.rules.size<1024)this.rules.set(n.rule,n.rule);
    let p=this.active;
    if(!p){
      this.active=p=this.t.pool.page("g"+this.blocks.length,"graph");
      p.base=r.edgeCount;
      p.data={offsets:[],sources:[],previous:[],late:null};
      this.blocks.push(p);
    }
    const d=p.data;
    d.offsets.push(d.sources.length);p.rows++;
    for(const id of refs){
      const parent=r.nodes.get(id);
      if(!parent){
        (d.late??={})[d.sources.length]=id;
        d.sources.push(0);d.previous.push(0);
        if(!this.waiting.has(id))this.waiting.set(id,[]);
        this.waiting.get(id).push(n);
      }else{
        const a=parent.ordinal;
        d.sources.push(a+1);d.previous.push(this.tail[a]);this.tail[a]=i+1;
        this.wide.get(a)?.push(n);
      }
    }
    if(p.rows===ROWS)this.seal();
    return {node:n,record:n};
  }
  get archive(){return this.t.a;}
  seal(){
    const p=this.active;
    if(!p)return;
    const d=p.data;
    this.t.pool.seal(p,{offsets:Uint32Array.from(d.offsets),sources:Uint32Array.from(d.sources),
      previous:Uint32Array.from(d.previous),late:d.late});
    this.active=null;
  }
  parents(n){
    const i=n.ordinal,d=this.t.pool.use(this.blocks[Math.floor(i/ROWS)]);
    const start=d.offsets[i%ROWS],end=d.offsets[i%ROWS+1]??d.sources.length;
    const ids=[];
    for(let k=start;k<end;k++)ids.push(d.sources[k]?this.t.r.order[d.sources[k]-1].id:d.late[k]);
    return ids;
  }
  get(id,head){
    const r=this.t.r, parent=r.nodes.get(id), prior=this.waiting.get(id);
    if(!parent)return prior;
    const a=parent.ordinal,last=this.tail[a];
    head??=last;
    if(!head)return prior;
    if(head===last&&this.wide.has(a))return this.wide.get(a);
    const out=[];
    for(let j=head;j;){
      const i=j-1,d=this.t.pool.use(this.blocks[Math.floor(i/ROWS)]);
      const start=d.offsets[i%ROWS],end=d.offsets[i%ROWS+1]??d.sources.length;
      out.push(r.order[i]);
      let k=start;
      while(k<end&&d.sources[k]!==a+1)k++;
      if(k===end)throw Error("Broken child index");
      j=d.previous[k];
    }
    out.reverse();
    const result=prior?prior.concat(out):out;
    if(head===last&&result.length>=128){
      if(this.wide.size>=64)this.wide.delete(this.wide.keys().next().value);
      this.wide.set(a,result);
    }
    return result;
  }
  append(){} // Already linked by node().
}

// A view operation may be resumed after a page fault. All ingestion checks
// which can fault are made before publishing any part of that event.
class Tier {
  constructor(r){
    this.r=r;this.a=r.archive;this.pool=this.a.index=new Pool(this.a);
    this.graph=new Graph(this);this.pages=[];this.recent=new Map();this.posts=new Map();
    this.total=this.steps=this.interventions=0;this.ranked=[];
    r.children=this.graph;r.storage=this.graph;
    r.choices=sequence(()=>this.steps,i=>this.ref(i+1));
    r.forced=sequence(()=>this.interventions,i=>this.forced(i));
    r.log=sequence(()=>this.total,i=>this.event(i));
    r.byId={get:id=>this.posting(id),has:id=>this.posts.has(id)};
    this.stats=new Metrics(this);
  }
  position(step){
    // A registration is preceded by the header, its ordinal and all
    // earlier selections. Rank/select needs no per-event address table.
    const nodes=this.r.order;
    let lo=0,hi=nodes.length;
    while(lo<hi){
      const mid=(lo+hi)>>>1;
      if(nodes[mid].pos-mid-1<step)lo=mid+1;else hi=mid;
    }
    return lo+step;
  }
  // A prefix seek crosses a small consecutive range of nodes and choices.
  // Fetch the corresponding index pages in one transaction before painting.
  needRange(start,end){
    if(start>end)return;
    const before=upper(this.r.order,start-1),after=upper(this.r.order,end);
    const missing=[];
    const collect=(pages,lo,hi)=>{
      for(let i=Math.floor(lo/ROWS);i*ROWS<hi;i++){
        const p=pages[i];
        if(p&&!p.data)missing.push(p);
      }
    };
    collect(this.graph.blocks,before,after);
    collect(this.pages,start-1-before,end-after);
    if(missing.length){
      const miss=new Miss(this.pool,missing[0]);
      miss.pages=missing;throw miss;
    }
  }
  event(i){
    const r=this.r;
    if(!i)return r.header;
    if(r.end&&i===this.total-1)return r.end;
    const n=upper(r.order,i);
    return r.order[n-1]?.pos===i?r.order[n-1]:this.ref(i-n);
  }
  choiceData(step){return this.pool.use(this.pages[Math.floor((step-1)/ROWS)]);}
  ref(step,id){
    let row=this.recent.get(step);
    if(!row){
      row=new Choice(this,step,id);
      this.recent.set(step,row);
      if(this.recent.size>2048)this.recent.delete(this.recent.keys().next().value);
    }else if(id!==undefined)row.key=id;
    return row;
  }
  latest(id,pos){
    const p=this.posts.get(id);
    if(!p||pos<p.pos)return;
    if(pos===p.pos||pos<p.second)return this.ref(p.first,id);
    let step=p.last;
    if(step===p.first||this.position(step)<=pos)return this.ref(step,id);
    const here=this.event(pos);
    if(here?.type==="select"&&here.id===id)return here;
    while(step!==p.first&&this.position(step)>pos){
      const data=this.choiceData(step),i=(step-1)%ROWS,skip=data.skips?.[i];
      if(skip&&this.position(skip)===pos)return this.ref(skip,id);
      step=skip&&this.position(skip)>pos?skip:data.previous[i];
    }
    return this.ref(step,id);
  }
  posting(id){
    const p=this.posts.get(id);
    if(!p)return;
    const t=this;
    return {0:t.ref(p.first,id),length:p.count,some(fn){
      let s=p.last;
      while(s){
        if(fn(t.ref(s,id)))return true;
        s=t.choiceData(s).previous[(s-1)%ROWS];
      }
      return false;
    }};
  }
  forced(i){
    let a=0,b=this.pages.length;
    while(a<b){
      const mid=(a+b)>>>1;
      if(this.pages[mid].before<=i)a=mid+1;else b=mid;
    }
    const p=this.pages[a-1],d=this.pool.use(p);
    let n=p.before;
    for(let j=0;j<p.rows;j++)if(d.flags[j]&1&&n++===i)return this.ref((a-1)*ROWS+j+1);
  }
  choose(e,node,pos){
    const {step}=e;
    let p=this.open;
    if(!p){
      this.open=p=this.pool.page("s"+this.pages.length,"selection");
      p.before=this.interventions;
      p.data={offsets:[],previous:[],heads:[],skips:null,times:[],flags:[],sizes:null,queues:null};
      this.pages.push(p);
    }
    const d=p.data,slot=p.rows++,post=this.posts.get(e.id);
    d.previous.push(post?.last||0);
    // Record the head at activation. A rewind must not scan all future
    // children, nor read their index pages just to discard them.
    d.heads.push(this.graph.tail[node.ordinal]);
    d.offsets.push(node.ordinal);d.times.push(e.at_ms??NaN);
    d.flags.push(+!!e.forced+2*("formula" in e)+4*!!e.queue);
    if(e.queue){
      const {size,name,rank,score}=e.queue;
      (d.queues??={})[slot]={size,name,rank,score};
    }
    if(e.queue?.size)(d.sizes??=new Float64Array(ROWS))[slot]=e.queue.size;
    if(e.forced)this.interventions++;
    if(post){
      post.last=step;post.count++;
      if(post.count===2)post.second=pos;
      // Binary lifting on each repeated ID. Keep only the roots of
      // completed power-of-two ranges, with skip links on disk.
      if(post.count%16===0){
        const stack=post.roots??=[];
        for(let v=post.count/16;v%2===0;v/=2)stack.pop();
        if(stack.length)(d.skips??=new Uint32Array(ROWS))[slot]=stack.at(-1);
        stack.push(step);
      }
    }
    else{
      this.posts.set(node.id,{first:step,last:step,count:1,pos,desc:0});
      for(const key of node.parents){
        const parent=this.posts.get(key);
        if(!parent||parent.pos>=node.pos)continue;
        parent.desc++;
        if(!this.ranked.includes(parent))this.ranked.push(parent);
        parent.id=key;
        this.ranked.sort((a,b)=>b.desc-a.desc||a.first-b.first);
        if(this.ranked.length>3)this.ranked.pop();
      }
    }
    this.steps++;
    this.stats.append(e,node,pos);
    if(p.rows===ROWS)this.seal();
    return this.ref(step,node.id);
  }
  seal(){
    const p=this.open;
    if(!p)return;
    const d=p.data;
    this.pool.seal(p,{offsets:Uint32Array.from(d.offsets),previous:Uint32Array.from(d.previous),
      heads:Uint32Array.from(d.heads),skips:d.skips,times:Float64Array.from(d.times),flags:Uint8Array.from(d.flags),sizes:d.sizes,queues:d.queues});
    this.open=null;
  }
  finish(){this.graph.seal();this.seal();}
  prepare(e){
    if(e.type!=="select"||this.posts.has(e.id))return;
    const node=this.r.nodes.get(e.id);
    if(node){this.graph.parents(node);if(this.r.flow)this.graph.get(e.id);}
  }
  async full(fn){
    return this.pool.withPages([...this.pages,...this.graph.blocks],fn);
  }
}

const keys=["newInferences","gap","elapsed_ms","size","parents"];
function point(index){return {index,peak:null,total:0,samples:0};}
function merge(out,part){
  if(!part.samples)return;
  if(out.peak===null||part.peak>out.peak){out.peak=part.peak;out.index=part.index;}
  out.samples+=part.samples;out.total+=part.total;
}
function add(out,v,index){
  if(!Number.isFinite(v))return;
  if(out.peak===null||v>out.peak){out.peak=v;out.index=index;}
  out.samples++;out.total+=v;
}
// Store bounded rollups, never the full sequence of profile rows. At
// coarse scales bins follow block boundaries; exposed ranges stay exact.
class Metrics {
  constructor(t){
    this.t=t;this.span=8;this.blocks=[];this.first={};
  }
  append(e,n,pos){
    const r=this.t.r;
    if(this.open){
      const row=this.open;
      row.newInferences=r.inferences.length-row.start;
      const slot=Math.floor((row.index-1)/this.span);
      const block=this.blocks[slot]??={};
      for(const key of keys)add(block[key]??=point(row.index),row[key],row.index);
      if(this.blocks.length===4096 && row.index%this.span===0){
        for(let i=0;i<this.blocks.length;i+=2){
          const merged=this.blocks[i];
          for(const k of keys)merge(merged[k],this.blocks[i+1][k]);
          this.blocks[i/2]=merged;
        }
        this.blocks.length/=2;this.span*=2;
      }
    }
    const ms=e.at_ms-n.at_ms;
    this.open={index:e.step,start:r.inferences.length,newInferences:0,
      gap:e.step-n.pos+n.ordinal,parents:n.edges-(r.order[n.ordinal-1]?.edges||0),
      size:e.queue?.size,elapsed_ms:Number.isFinite(ms)&&ms>=0?+ms.toFixed(3):undefined};
    for(const k of keys)if(Number.isFinite(this.open[k])&&!this.first[k])this.first[k]=e.step;
  }
  row(step,horizon){
    const t=this.t,r=t.r,ev=t.ref(step),n=r.nodes.get(ev.id),after=n.pos-n.ordinal-1;
    const ms=ev.at_ms-n.at_ms;
    const row={index:step,id:n.id,pos:ev.pos,at_ms:ev.at_ms,forced:ev.forced,
      parents:n.edges-(r.order[n.ordinal-1]?.edges||0),
      get queue(){return ev.queue;},get size(){return ev.size;}};
    if(r.header['x-order']!=="separate"){
      const end=Math.min(horizon,step<t.steps?t.position(step+1)-1:Infinity);
      row.after=after;row.gap=step-1-after;
      if(Number.isFinite(ms)&&ms>=0)row.elapsed_ms=+ms.toFixed(3);
      row.newNodes=end-row.pos-(r.end&&end===r.log.length-1?1:0);
      row.newInferences=row.newNodes?upper(r.inferences,end)-upper(r.inferences,row.pos):0;
    }
    return row;
  }
  series(n,horizon){
    const rows=sequence(()=>n,i=>this.row(i+1,horizon));
    rows.hasMetric=k=>this.first[k]<=n;
    rows.bins=(k,lo,hi,limit)=>this.bins(rows,k,lo,hi,limit,horizon);
    return rows;
  }
  // A small or zoomed-in prefix can be much shorter than the current
  // rollup span. Read just the requested scalar, without materializing
  // thousands of action objects on each render.
  value(key,step,horizon){
    const t=this.t,r=t.r;
    if(key==="newInferences"){
      const pos=t.position(step),end=Math.min(horizon,step<t.steps?t.position(step+1)-1:Infinity);
      return end===pos?0:upper(r.inferences,end)-upper(r.inferences,pos);
    }
    const d=t.choiceData(step),slot=(step-1)%ROWS;
    if(key==="size")return d.sizes?.[slot]||undefined;
    const n=r.order[d.offsets[slot]];
    if(key==="parents")return n.edges-(r.order[n.ordinal-1]?.edges||0);
    if(key==="gap")return step-n.pos+n.ordinal;
    const ms=d.times[slot]-n.at_ms;
    if(key==="elapsed_ms"&&Number.isFinite(ms)&&ms>=0)return +ms.toFixed(3);
  }
  bins(rows,key,lo,hi,limit,horizon){
    lo=Math.max(1,Math.min(lo,rows.length));hi=Math.min(rows.length,Math.max(hi,lo));
    const n=hi-lo+1,span=this.span,out=[];
    const align=n>=Math.max(8*span,limit*8);
    const size=Math.min(align?Math.floor(n/span):n,limit);
    let from=lo;
    for(let i=1;i<=size;i++){
      let to=lo+Math.floor(i*n/size)-1;
      if(align&&i<size)to=Math.floor(to/span)*span;
      const bin=Object.assign(point(from),{from,to});
      for(let j=from;j<=to;){
        if((j-1)%span===0&&j+span-1<=to&&j+span-1<rows.length){
          merge(bin,this.blocks[(j-1)/span][key]);j+=span;
        }else{
          add(bin,this.value(key,j,horizon),j);j++;
        }
      }
      out.push(bin);from=to+1;
    }
    return out;
  }
}
const api={Tier,Pool,sequence,upper};
if(browser)window.PTTier=api;
else module.exports=api;
})();
