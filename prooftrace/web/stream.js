// The projection stores graph ordinals, identity and timing. Exact event
// payloads (including duplicated parents and extensions) live in the archive.
(()=>{
"use strict";
const storage=Symbol("storage"), original=Symbol("wire");
class Event {
  constructor(store,e,pos){this[storage]=store;this.pos=pos;this.at_ms=e.at_ms;
    if(!store.archive)this[original]=e;
  }
  toJSON(){return this[original]||this[storage].archive.read(this.pos);}
  get formula(){return this.toJSON().formula;}
  get label(){return this.toJSON().label;}
  get ["x-reading"](){return this.toJSON()["x-reading"];}
}
class Entry extends Event {
  constructor(store,e,pos,ordinal,edges,rule){
    super(store,e,pos);
    this.id=e.id;this.type="node";this.role=e.role;this.rule=rule;
    this.ordinal=ordinal;this.edges=edges;
  }
  get parents(){return this[storage].parents(this);}
}
class Action extends Event {
  constructor(store,e,pos,id){
    super(store,e,pos);
    this.type="select";this.id=id;this.step=e.step;this.forced=e.forced;
    // The timeline only needs the scalar queue fields. Preserve any
    // arbitrary queue extensions exclusively in the authoritative record.
    if(e.queue){
      const {rank,size,name,score}=e.queue;
      this.queue={rank,size,name,score};
    }
    this.variant="formula" in e;
  }
  get formula(){return this.variant?super.formula:undefined;}
  get reason(){return this.toJSON().reason;}
}
// Singleton lists are common for both successor and activation indices.
class Lists extends Map {
  add(key,value){
    const prior=super.get(key);
    if(!prior)super.set(key,value);
    else if(Array.isArray(prior))prior.push(value);
    else super.set(key,[prior,value]);
  }
  get(key){
    const found=super.get(key);
    return found&&!Array.isArray(found)?[found]:found;
  }
  forEach(fn,context){for(const key of this.keys())fn.call(context,this.get(key),key,this);}
  *values(){for(const key of this.keys())yield this.get(key);}
  *entries(){for(const key of this.keys())yield [key,this.get(key)];}
  [Symbol.iterator](){return this.entries();}
}
// Flat adjacency saves a separate object and array per edge. Forward
// references use a sparse overflow until the general topology pass.
class Storage {
  constructor(archive){
    this.archive=archive;this.rules=new Map();this.unresolved=new Map();
    this.head=new Uint32Array(128);this.tail=new Uint32Array(128);
    this.sources=new Uint32Array(256);this.targets=new Uint32Array(256);
    this.next=new Uint32Array(256);
    this.wide=new Map();
  }
  node(run,e,pos){
    this.run=run;
    const len=e.parents.length,i=run.order.length;
    const list=len<2 || (len===2&&e.parents[0]!==e.parents[1])?e.parents:[...new Set(e.parents)];
    const rule=this.rules.get(e.rule)??e.rule;
    if(this.rules.size<1024)this.rules.set(rule,rule);
    const node=new Entry(this,e,pos,i,run.edgeCount+list.length,rule);
    if(i>=this.head.length){
      this.head=resize(this.head,i*2);this.tail=resize(this.tail,i*2);
    }
    if(node.edges>=this.sources.length){
      const size=Math.max(node.edges+1,this.sources.length*2);
      for(const key of ["sources","targets","next"])this[key]=resize(this[key],size);
    }
    let edge=run.edgeCount;
    for(const id of list){
      ++edge;
      this.targets[edge]=i;
      const parent=run.nodes.get(id);
      if(!parent){this.unresolved.set(edge,id);continue;}
      this.attach(edge,parent.ordinal);
    }
    return {node,record:node};
  }
  attach(edge,index){
    this.sources[edge]=index+1;
    if(this.tail[index])this.next[this.tail[index]]=edge;
    else this.head[index]=edge;
    this.tail[index]=edge;
  }
  parents(n){
    const start=n.ordinal?this.run.order[n.ordinal-1].edges:0;
    const ids=new Array(n.edges-start);
    for(let e=start+1;e<=n.edges;e++){
      const index=this.sources[e];
      ids[e-start-1]=index?this.run.order[index-1].id:this.unresolved.get(e);
    }
    return ids;
  }
  choice(run,e,pos){return new Action(this,e,pos,run.nodes.get(e.id).id);}
}
// Keep each index in chronological order. Resolve a late parent's previous
// mentions before the first new child can be registered against that parent.
class Successors {
  constructor(store){this.store=store;this.waiting=new Map();}
  append(node){
    const s=this.store;
    const delayed=this.waiting.get(node.id);
    if(delayed){
      for(const edge of delayed){s.attach(edge,node.ordinal);s.unresolved.delete(edge);}
      this.waiting.delete(node.id);
    }
    const start=node.ordinal?s.run.order[node.ordinal-1].edges:0;
    for(let e=start+1;e<=node.edges;e++){
      if(s.sources[e]){
        const cached=s.wide.get(s.sources[e]-1);
        if(cached)cached.push(node);
      }else{
        const id=s.unresolved.get(e);
        if(!this.waiting.has(id))this.waiting.set(id,[]);
        this.waiting.get(id).push(e);
      }
    }
  }
  get(id){
    const s=this.store,n=s.run?.nodes.get(id);
    if(!n)return this.waiting.get(id)?.map(e=>s.run.order[s.targets[e]]);
    if(!s.head[n.ordinal])return;
    const cached=s.wide.get(n.ordinal);
    if(cached)return cached;
    const out=[];
    for(let e=s.head[n.ordinal];e;e=s.next[e])out.push(s.run.order[s.targets[e]]);
    if(out.length>=128)s.wide.set(n.ordinal,out);
    return out;
  }
}
// The plot maintains fixed depth buckets. When a new depth crosses the
// right edge, adjacent buckets merge; no prior edges have to be scanned.
const bands=["input","selected","derived"], B=32, S=B*bands.length;
const isInput=n=>n.role==="input"||n.role==="goal";
class Projection {
  constructor(){
    this.span=1;
    this.count=new Float64Array(S);
    this.picks=new Float64Array(S);
    this.edges=new Float64Array(S*S);
    this.selected=0;
  }
  shard(depth){return Math.floor((depth-1)/this.span);}
  expand(depth){
    while(depth>B*this.span){
      const next=i=>Math.floor(i/B)*B+((i%B)>>1);
      // Destinations never follow sources. Clear each old slot on moving it.
      for(let i=0;i<S;i++){
        const k=next(i);
        if(k!==i){
          this.count[k]+=this.count[i];this.count[i]=0;
          this.picks[k]+=this.picks[i];this.picks[i]=0;
        }
        for(let j=0;j<S;j++){
          const a=i*S+j,b=k*S+next(j);
          if(a!==b){this.edges[b]+=this.edges[a];this.edges[a]=0;}
        }
      }
      this.span*=2;
    }
  }
}
function resize(arr,length) {
  const next=new Uint32Array(length);
  if(arr)next.set(arr);
  return next;
}
class Flow {
  constructor(run) {
    this.run=run;this.plot=new Projection();
    this.depth=this.components=this.total=0;
    this.roles={sources:0,sinks:0,forks:0,joins:0,isolated:0};
    this.grow(64);
  }
  grow(size) {
    for(const key of ["level","prev","incoming","outgoing","parent","widths","position","firstPick"])
      this[key]=resize(this[key],size);
  }
  find(i){
    const a=this.parent;
    while(a[i]!==i){a[i]=a[a[i]];i=a[i];}
    return i;
  }
  slot(n){
    const i=n.ordinal;
    return this.plot.shard(this.level[i])+(isInput(n)?0:this.firstPick[i]?B:2*B);
  }
  append(n){
    const i=n.ordinal, {nodes}=this.run, r=this.roles, p=this.plot;
    if(i+1>=this.level.length)this.grow(this.level.length*2);
    this.components++;this.parent[i]=i;
    let d=1,root=i;
    for(const key of n.parents){
      const a=nodes.get(key);
      if(!a)return false; // use the general topology path for forward references
      const j=a.ordinal, degree=++this.outgoing[j];
      if(degree===1){r.sinks--;if(!this.incoming[j])r.isolated--;}
      if(degree===2)r.forks++;
      if(degree>1 && (this.fork===undefined || degree>this.outgoing[this.fork] ||
          (degree===this.outgoing[this.fork] && j<this.fork)))this.fork=j;
      if(d<=this.level[j] || (d===this.level[j]+1 && j+1<this.prev[i])){d=this.level[j]+1;this.prev[i]=j+1;}
      const other=this.find(j);
      if(root!==other){this.parent[root]=other;root=other;this.components--;}
    }
    const degree=this.incoming[i]=n.parents.length;
    if(!degree){r.sources++;r.isolated++;}
    if(degree>=2){r.joins++;if(this.join===undefined||degree>this.incoming[this.join])this.join=i;}
    r.sinks++;
    this.total++;
    this.level[i]=d;
    this.position[i]=this.widths[d]++;
    if(d>this.depth){this.deepest=i;this.depth=d;p.expand(d);}
    const t=this.slot(n);
    p.count[t]++;
    for(const key of n.parents)p.edges[this.slot(nodes.get(key))*S+t]++;
    return true;
  }
  select(n,pos) {
    const i=n.ordinal,p=this.plot;
    if(this.firstPick[i])return;
    const a=this.slot(n);
    this.firstPick[i]=pos;
    const b=this.slot(n);
    p.picks[b]++;p.selected++;
    if(a===b)return;
    p.count[a]--;p.count[b]++;
    for(const key of n.parents){
      const k=this.slot(this.run.nodes.get(key))*S;
      p.edges[k+a]--;p.edges[k+b]++;
    }
    for(const kid of this.run.children.get(n.id)||[]){
      const k=this.slot(kid);
      p.edges[a*S+k]--;p.edges[b*S+k]++;
    }
  }
  // Sparse snapshots keep an arbitrary history seek local. Store only
  // nonzero link weights, never event records or formula text.
  checkpoint(pos){
    const pairs=[],p=this.plot;
    const last=this.checkpoints?.at(-1);
    if(last&&last.total===this.total&&last.selected===p.selected){
      this.checkpoints.push({...last,pos});return;
    }
    for(let i=0;i<p.edges.length;i++)if(p.edges[i])pairs.push(i,p.edges[i]);
    (this.checkpoints??=[]).push({pos,total:this.total,depth:this.depth,
      span:p.span,selected:p.selected,count:p.count.slice(),picks:p.picks.slice(),
      pairs:new Float64Array(pairs)});
  }
  // Move a second, small set of counters through the immutable event
  // history. Seek from the nearest of the head, current cursor or live tail.
  seek(pos,fromHead=false) {
    try{return this.advance(pos,fromHead);}
    catch(error){
      // A page fault can occur after a partial cursor update. Never
      // resume from a partially advanced projection.
      this.history=null;throw error;
    }
  }
  advance(pos,fromHead=false) {
    const {run,level,firstPick,position}=this, end=run.log.length-1;
    let h=this.history;
    if(fromHead || !h || Math.abs(pos-h.pos)>Math.min(pos,end-pos)){
      const plot=new Projection();
      h={plot,pos:0,total:0,depth:0};
      if(!fromHead && end-pos<pos){
        for(const key of ["count","picks","edges"])plot[key].set(this.plot[key]);
        plot.span=this.plot.span;plot.selected=this.plot.selected;
        Object.assign(h,{pos:end,total:this.total,depth:this.depth});
      }
      this.history=h;
    }
    const key=this.checkpoints?.[Math.floor(pos/4096)-1];
    if(key && (fromHead || pos-key.pos<Math.abs(pos-h.pos))){
      const plot=new Projection();
      plot.count.set(key.count);plot.picks.set(key.picks);
      plot.span=key.span;plot.selected=key.selected;
      for(let i=0;i<key.pairs.length;i+=2)plot.edges[key.pairs[i]]=key.pairs[i+1];
      this.history=h={plot,pos:key.pos,total:key.total,depth:key.depth};
    }
    const p=h.plot, direction=h.pos<=pos?1:-1;
    const slot=(n,t)=>{
      const i=n.ordinal;
      return p.shard(level[i])+(isInput(n)?0:firstPick[i]&&firstPick[i]<=t?B:2*B);
    };
    if(run.tier&&h.pos!==pos)run.tier.needRange(Math.min(h.pos,pos)+1,Math.max(h.pos,pos));
    while(h.pos!==pos){
      const t=direction===1?h.pos+1:h.pos, e=run.log[t];
      h.pos+=direction;
      if(e.type==="node"){
        const n=run.nodes.get(e.id), i=n.ordinal;
        if(!position[i])h.depth=level[i]-(direction===1?0:1);
        h.total+=direction;
        p.expand(h.depth);
        const b=slot(n,t);
        p.count[b]+=direction;
        for(const id of n.parents)p.edges[slot(run.nodes.get(id),t)*S+b]+=direction;
      }else if(e.type==="select"){
        const n=run.nodes.get(e.id);
        if(firstPick[n.ordinal]!==t)continue;
        const a=slot(n,t-1), b=slot(n,t);
        p.picks[b]+=direction;p.selected+=direction;
        if(a===b)continue;
        p.count[a]-=direction;p.count[b]+=direction;
        for(const id of n.parents){
          const k=slot(run.nodes.get(id),t)*S;
          p.edges[k+a]-=direction;p.edges[k+b]+=direction;
        }
        for(const kid of run.children.get(n.id,e.childHead)||[]){
          if(kid.pos>t)break;
          const k=slot(kid,t);
          p.edges[a*S+k]-=direction;p.edges[b*S+k]+=direction;
        }
      }
    }
    // A merged bucket cannot be split by subtracting its tail. Rebuild
    // only across a resolution boundary, keeping replay path independent.
    if(p.span>1 && h.depth<=B*p.span/2)return this.seek(pos,true);
    return h;
  }
  snapshot(limit,pos,final,projection=this) {
    const {run,level,firstPick}=this, {total,depth,plot:p}=projection;
    const span=p.span, width=span*Math.max(1,Math.ceil(depth/(span*limit)));
    const columns=Math.ceil(depth/width), grid=[], dest=[], links=[];
    let self=0;
    // Classify lazily on click/export. Do not materialize every member just
    // to draw tile counts. A held snapshot must not see later selections.
    const locate=n=>{
      if(!n||n.ordinal>=total)return;
      const i=n.ordinal, picked=firstPick[i]&&firstPick[i]<=pos;
      return grid[(isInput(n)?0:picked?1:2)*columns+Math.floor((level[i]-1)/width)];
    };
    let members;
    const materialize=()=>{
      if(members)return;
      members=new Map(grid.filter(Boolean).map(tile=>[tile,[]]));
      for(let i=0;i<total;i++){const n=run.order[i];members.get(locate(n)).push(n.id);}
    };
    for(let i=0;i<S;i++)if(p.count[i]){
      const row=Math.floor(i/B),col=Math.floor((i%B)*span/width),slot=row*columns+col;
      dest[i]=grid[slot]??={
        id:bands[row]+"-"+col,band:bands[row],col,lo:col*width+1,hi:Math.min(depth,(col+1)*width),
        count:0,selected:0,used:0,self:0,missingEdges:0,
        get ids(){materialize();return members.get(this);}
      };
      dest[i].count+=p.count[i];
      dest[i].selected+=p.picks[i];
    }
    const pairs=new Map();
    for(let i=0;i<S;i++)if(dest[i])for(let j=0;j<S;j++){
      const count=p.edges[i*S+j];
      if(!count)continue;
      const a=dest[i],b=dest[j];
      if(a===b){self+=count;b.self+=count;continue;}
      const key=a.id+"/"+b.id;
      let edge=pairs.get(key);
      if(!edge){edge={from:a.id,to:b.id,count:0};pairs.set(key,edge);links.push(edge);}
      edge.count+=count;
    }
    const tiles=grid.filter(Boolean);
    return {tiles,links,columns,bands:[...new Set(tiles.map(t=>t.band))],total,depth,
      edges:run.order[total-1]?.edges??0,self,missing:0,missingEdges:0,blocked:0,selected:p.selected,used:0,
      certified:false,separate:false,final,tileFor:id=>locate(run.nodes.get(id))};
  }
  analysis(){
    const {run,total,level,incoming,outgoing,widths,roles,components,depth,position,fork,join}=this;
    const nodes=run.order;
    const index={get:key=>run.nodes.get(key)?.ordinal,has:key=>run.nodes.has(key)};
    const root=index.get(run.end?.root),toRoot=root!==undefined;
    const bins=[],count=Math.min(24,depth),path=[];
    let widest=depth?1:0;
    for(let k=0;k<count;k++){
      const from=Math.floor(k*depth/count)+1,to=Math.floor((k+1)*depth/count);
      let peak=from;
      for(let j=from+1;j<=to;j++)if(widths[j]>widths[peak])peak=j;
      if(widths[peak]>widths[widest])widest=peak;
      bins.push({from,to,peak});
    }
    for(let j=root??this.deepest;j>=0;j=this.prev[j]-1)path.push(nodes[j].id);
    path.reverse();
    let offsets,layer;
    function at(d,k=0){
      if(!(k>=0&&k<widths[d]))return;
      if(!layer) {
        offsets=new Uint32Array(depth+1);layer=new Uint32Array(total);
        for(let j=1;j<=depth;j++)offsets[j]=offsets[j-1]+widths[j-1];
        for(let j=0;j<total;j++)layer[offsets[level[j]]+position[j]]=j;
      }
      return nodes[layer[offsets[d]+k]];
    }
    return {nodes,index,total,level:level.subarray(0,total),incoming:incoming.subarray(0,total),
      outgoing:outgoing.subarray(0,total),widths:widths.subarray(0,depth+1),position:position.subarray(0,total),
      roles,components,depth,edges:run.edgeCount,missing:0,missingEdges:0,blocked:0,cyclic:false,
      fork,join,widest,bins,path,toRoot,at};
  }
}
const api={Entry,Flow,Lists,Storage,Successors};
if(typeof window!=="undefined")window.PTStream=api;
if(typeof module!=="undefined")module.exports=api;
})();
