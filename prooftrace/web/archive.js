// Only committed event pages can be evicted. Pinned traces retain a
// validated checkpoint. Other databases stay temporary.
(()=>{
"use strict";
const encoder=new TextEncoder(), decoder=new TextDecoder("utf-8",{fatal:true});
const PAGE_ROWS=256, PAGE_BYTES=192*1024, CACHE_ROWS=4096, CACHE_BYTES=4*1024*1024;
const PREFIX="prooftrace-history-v2-";
const active=new Set();
let serial=0, reporting;
const name=()=>PREFIX+(globalThis.crypto?.randomUUID?.()||Date.now()+"-"+Math.random())+"-"+(++serial);

function transaction(db,mode,body){
  return new Promise((resolve,reject)=>{
    const tx=db.transaction("events",mode);
    tx.onabort=()=>reject(tx.error||new Error("Aborted history transaction"));
    tx.oncomplete=()=>resolve();
    try{body(tx.objectStore("events"));}
    catch(error){tx.abort();reject(error);}
  });
}
function open(owner){
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open(owner.name,1);
    request.onupgradeneeded=()=>{
      for(const table of ["events","index","session"])request.result.createObjectStore(table);
    };
    request.onerror=()=>reject(request.error);
    request.onsuccess=()=>{
      const db=request.result;
      if(owner.closed){db.close();reject(new Error("History closed"));return;}
      db.onversionchange=()=>db.close();
      owner.db=db;resolve(db);
    };
  });
}
// A live Web Lock distinguishes an abandoned database after a crash from
// another active tab, even if that tab has been idle a long time.
async function cleanup(){
  if(!navigator.locks||!indexedDB.databases)return;
  for(const {name} of await indexedDB.databases()){
    if(!name?.startsWith(PREFIX))continue;
    await navigator.locks.request(name,{ifAvailable:true},async lock=>{
      if(lock && !await PTSessions.protected(name))indexedDB.deleteDatabase(name);
    });
  }
}
let swept=false;
function connect(owner){
  if(!globalThis.navigator?.locks)return open(owner);
  if(!swept){swept=true;cleanup().catch(()=>{});}
  return new Promise((resolve,reject)=>{
    navigator.locks.request(owner.name,async()=>{
      if(owner.closed){reject(new Error("History closed"));return;}
      const hold=new Promise(release=>{owner.release=release;});
      resolve(open(owner));
      await hold;
    }).catch(reject);
  });
}

class Miss extends Error {
  constructor(owner,pos){super("History page required");this.owner=owner;this.pos=pos;}
}
function checksum(bytes,offsets){
  let h=2166136261;
  for(let i=0;i<bytes.length;i++)h=Math.imul(h^bytes[i],16777619);
  for(let i=0;i<offsets.length;i++)h=Math.imul(h^offsets[i],16777619);
  return h>>>0;
}
class Page {
  constructor(first){this.first=first;this.count=0;this.size=0;this.lines=[];this.live=[];}
  add(row,line){
    this.live.push(row);this.lines.push(line);
    this.count++;this.size+=line.length;
  }
  seal(){
    const offsets=new Uint32Array(this.count+1),bytes=new Uint8Array(this.size);
    for(let j=0;j<this.count;j++){
      bytes.set(this.lines[j],offsets[j]);offsets[j+1]=offsets[j]+this.lines[j].length;
    }
    this.lines=this.live=null;
    this.data={first:this.first,offsets,bytes,check:checksum(bytes,offsets)};
  }
  decode(pos,data=this.data){
    const i=pos-this.first;
    if(this.live)return this.live[i];
    const {offsets,bytes}=data;
    return JSON.parse(decoder.decode(bytes.subarray(offsets[i],offsets[i+1])));
  }
}
class Archive {
  constructor({enabled=true,threshold=8192,maxPages=48,onError=()=>{}}={}){
    this.pages=[];this.cache=new Map();this.recent=new Map();
    this.maxPages=maxPages;this.threshold=threshold;this.enabled=enabled;this.onError=onError;
    this.mode="memory";this.total=this.writes=this.reads=this.pending=this.bytes=this.recentBytes=0;
    this.saved=this.cachedBytes=0;this.chain=Promise.resolve();this.pinned=new Set();
  }
  get disk(){return !!this.writes;}
  get resident(){return this.total-this.saved+this.cacheRows()+this.recent.size;}
  cacheRows(){let n=0;for(const p of this.cache.keys())n+=p.count;return n;}
  report(){
    if(reporting!==this||this.scheduled)return;
    this.scheduled=true;
    queueMicrotask(()=>{
      this.scheduled=false;
      if(reporting!==this)return;
      const state=document.documentElement.dataset;
      for(const [key,v] of Object.entries({history:this.mode,historyWrites:this.writes,
          historyReads:this.reads,historyResident:this.resident,historyPending:this.pending,
          historyBytes:this.bytes,...this.index?.status()})){
        if(state[key]!==String(v))state[key]=v;
      }
      const info=document.getElementById("history-info");
      if(info){
        const en=document.documentElement.lang==="en";
        info.hidden=this.mode==="memory";
        const fallback=this.mode==="fallback";
        const text=fallback?(en?"History · RAM fallback":"历史 · 已回退内存"):
          (en?"History · disk":"历史 · 磁盘");
        if(info.textContent!==text)info.textContent=text;
        info.title=fallback?(en?"Storage unavailable. New records remain in RAM. Export before closing.":
          "磁盘不可用，后续记录保留在内存。请在关闭前导出。"):
          (this.kept?(en?"Kept in this browser":"已保留在本机"):(en?"Session cache, cleared on close":"临时缓存，关闭时清除"))+" · "+
          (this.bytes/1048576).toFixed(1)+" MiB · "+this.reads+(en?" page reads":" 次读页");
      }
    });
  }
  display(){
    if(reporting&&reporting!==this){reporting.pinned.clear();reporting.trim();}
    reporting=this;this.report();
  }
  begin(){
    if(this.name||!this.enabled||this.closed)return;
    this.name=name();
    active.add(this);
    this.chain=connect(this).catch(e=>this.fallback(e));
    this.flush(this.page?this.pages.slice(0,-1):this.pages.slice());
    this.index?.flush();
  }
  async ensure(){
    if(!this.enabled||this.closed)throw Error("History storage unavailable");
    this.begin();
    const point=this.receipt;
    const count=this.total;
    await this.pressure(true);
    if(!this.enabled||this.closed||this.saved<count)throw Error("Incomplete history");
    if(point&&point.cursor===count)this.resume=point;
  }
  async attach(name,db,release,manifest,consume){
    this.name=name;this.db=db;this.release=release;this.kept=true;
    this.resume=this.receipt=manifest.resume;
    this.mode="disk";this.restoring=true;
    active.add(this);
    db.onversionchange=()=>db.close();
    const damaged=()=>new Error("Incomplete or damaged saved trace");
    try{
      // The manifest is a commit point. Pages beyond it may be from an
      // interrupted transaction sequence and are never exposed as events.
      while(this.saved<manifest.events){
        let result;
        await transaction(db,"readonly",store=>{
          result=store.getAll(IDBKeyRange.bound(this.saved,manifest.events-1),24);
        });
        if(!result.result.length)throw damaged();
        for(const item of result.result){
          const {offsets,bytes,check}=item;
          if(item.first!==this.saved||!(offsets instanceof Uint32Array)||!(bytes instanceof Uint8Array)||
             offsets.length<2||offsets.length>PAGE_ROWS+1||offsets[0]!==0||
             offsets[offsets.length-1]!==bytes.length||checksum(bytes,offsets)!==check)throw damaged();
          const page=new Page(this.saved);
          page.count=offsets.length-1;page.size=bytes.length;
          page.live=page.lines=null;page.data=item;
          if(this.saved+page.count>manifest.events)throw damaged();
          this.pages.push(page);this.cache.set(page,true);
          this.cachedBytes+=page.size;this.bytes+=page.size;
          this.writes++;this.saved+=page.count;
          const rows=[];
          for(let j=0;j<page.count;j++)rows.push(page.decode(page.first+j));
          await consume(rows);
          if(this.total!==this.saved)throw damaged();
          this.trim();
        }
        const pending=this.pressure();
        if(pending)await pending;
      }
      if(this.writes!==manifest.pages||this.bytes!==manifest.bytes)throw damaged();
      await this.chain;
      if(!manifest.complete){
        await transaction(db,"readwrite",store=>store.delete(IDBKeyRange.lowerBound(this.saved)));
      }
      this.restoring=false;
    }catch(e){this.close();throw e;}
  }
  add(row){
    if(this.restoring){this.total++;return;}
    const bytes=encoder.encode(JSON.stringify(row));
    if(this.page&&this.page.size+bytes.length>PAGE_BYTES)this.seal();
    if(!this.page){this.page=new Page(this.total);this.pages.push(this.page);}
    this.page.add(row,bytes);this.total++;
    this.unsaved=(this.unsaved||0)+bytes.length;
    if(this.enabled && !this.name && (this.total>=this.threshold||this.unsaved>=CACHE_BYTES)){
      this.begin();
    }
    if(this.page.count>=PAGE_ROWS||row.type==="finish"||this.page.size>=PAGE_BYTES)this.seal();
  }
  seal(){
    const page=this.page;
    if(!page)return;
    page.seal();this.page=null;
    if(this.name&&this.enabled)this.flush([page]);
  }
  fallback(error){
    if(!this.enabled||this.closed)return;
    this.enabled=false;this.mode="fallback";
    this.report();this.onError(error);
  }
  flush(pages){
    if(!pages.length)return;
    this.pending+=pages.length;
    this.chain=this.chain.then(async()=>{
      if(this.closed||!this.enabled)return;
      await transaction(this.db,"readwrite",store=>{
        for(const page of pages)store.add(page.data,page.first);
      });
      if(this.closed)return;
      this.mode="disk";
      for(const page of pages){
        this.saved+=page.count;this.bytes+=page.size;this.writes++;
        this.cache.set(page,true);this.cachedBytes+=page.size;
      }
      this.trim();
    }).catch(e=>this.fallback(e)).finally(()=>{
      this.pending-=pages.length;this.report();
    });
  }
  pressure(final=false){
    if(final)this.seal();
    const n=this.pending+(this.index?.pending||0);
    if(n>=8||final&&n)return this.chain;
  }
  find(pos){
    let lo=0,hi=this.pages.length;
    while(lo+1<hi){
      const mid=(lo+hi)>>>1;
      if(this.pages[mid].first<=pos)lo=mid;else hi=mid;
    }
    return this.pages[lo];
  }
  trim(){
    if(this.cache.size<=this.maxPages&&this.cachedBytes<=2*CACHE_BYTES)return;
    for(const page of this.cache.keys()){
      if(this.pinned.has(page)||page.inUse)continue;
      this.cache.delete(page);this.cachedBytes-=page.size;page.data=null;
      if(this.cache.size<=this.maxPages&&this.cachedBytes<=2*CACHE_BYTES)break;
    }
  }
  read(pos) {
    const prior=this.recent.get(pos);
    if(prior)return prior.row;
    const p=this.find(pos);
    if(!p.data&&!p.live)throw new Miss(this,pos);
    if(this.cache.delete(p))this.cache.set(p,true);
    const row=p.decode(pos);
    if(!p.live){
      const i=pos-p.first, size=p.data.offsets[i+1]-p.data.offsets[i];
      if(size<=CACHE_BYTES){
        this.recent.set(pos,{row,size});this.recentBytes+=size;
        while(this.recent.size>CACHE_ROWS || this.recentBytes>CACHE_BYTES){
          const k=this.recent.keys().next().value;
          this.recentBytes-=this.recent.get(k).size;this.recent.delete(k);
        }
      }
    }
    return row;
  }
  load(pages){
    const fetch=[], waits=[];
    for(const p of pages){
      if(p.loading)waits.push(p.loading);
      else if(!p.data&&!p.live)fetch.push(p);
    }
    if(fetch.length){
      const results=[];
      const work=transaction(this.db,"readonly",store=>{
        for(const page of fetch)results.push(store.get(page.first));
      }).then(()=>{
        if(this.closed)throw new Error("History closed");
        for(const [i,page] of fetch.entries()){
          const data=results[i].result;
          if(!data||data.first!==page.first||data.bytes?.length!==page.size||data.offsets?.length!==page.count+1||
             data.offsets[page.count]!==page.size||checksum(data.bytes,data.offsets)!==data.check)throw new Error("Missing or incomplete history page");
          page.data=data;this.cache.set(page,true);this.cachedBytes+=page.size;this.reads++;
        }
        this.report();
      }).finally(()=>{for(const p of fetch)p.loading=null;});
      for(const p of fetch)p.loading=work;
      waits.push(work);
    }
    if(waits.length)return Promise.all(waits);
  }
  prefetch(positions,view=false){
    if(!this.disk)return;
    const pages=new Set();
    for(const pos of positions){
      if(!Number.isInteger(pos)||pos<0||pos>=this.total)continue;
      const page=this.find(pos);
      if(view||!this.recent.has(pos))pages.add(page);
    }
    if(view)this.pinned=pages;
    const promise=this.load(pages);
    if(promise){
      for(const p of pages)p.inUse=(p.inUse||0)+1;
      return promise.then(()=>{
        for(const pos of positions)if(Number.isInteger(pos)&&pos>=0&&pos<this.total)this.read(pos);
      }).finally(()=>{
        for(const p of pages)p.inUse--;
        this.trim();this.report();
      });
    }
    this.trim();
  }
  // A batch may exceed both byte limits. Keep its pages until the
  // consumer has copied its results, including on an exceptional exit.
  async withPages(positions,fn){
    if(this.closed)throw new Error("History closed");
    if(!this.disk)return fn();
    const pins=new Set();
    for(const pos of positions){
      if(Number.isInteger(pos)&&pos>=0&&pos<this.total)pins.add(this.find(pos));
    }
    for(const p of pins)p.inUse=(p.inUse||0)+1;
    try{
      const pending=this.load(pins);
      if(pending)await pending;
      if(this.closed)throw new Error("History closed");
      return fn();
    }finally{
      for(const p of pins)p.inUse--;
      this.trim();this.report();
    }
  }
  async task(fn,valid=()=>true){
    const pins=new Map();
    try{
      while(valid()&&!this.closed){
        try{return fn();}
        catch(error){
          if(!(error instanceof Miss))throw error;
          const a=error.owner,p=a.find(error.pos);
          const missing=error.pages||[p];
          for(const page of missing){
            if(pins.has(page))throw new Error("History read interrupted");
            pins.set(page,a);page.inUse=(page.inUse||0)+1;
          }
          await a.load(missing);
        }
      }
    }finally{
      for(const p of pins.keys())p.inUse--;
      for(const owner of new Set(pins.values())){owner.trim();owner.report?.();owner.a?.report();}
    }
  }
  async *records(){
    // Never pin the entire export and never displace the current view.
    const stop=this.total;
    let count=0;
    for(const p of this.pages){
      if(p.first>=stop)break;
      p.inUse=(p.inUse||0)+1;
      try{
        if(!p.data&&!p.live)await this.load([p]);
        const data=p.data, live=p.live;
        for(let i=0;i<p.count&&p.first+i<stop;i++){
          if(this.closed)throw new Error("History closed during export");
          count++;
          yield live?live[i]:p.decode(p.first+i,data);
        }
      }finally{p.inUse--;this.trim();}
    }
    if(this.closed||count!==stop)throw new Error("History closed during export");
  }
  close(){
    if(this.closed)return;
    this.onSessionClose?.();
    this.closed=true;
    active.delete(this);
    if(this.db)this.db.close();
    if(this.name&&!this.kept)try{indexedDB.deleteDatabase(this.name);}catch{}
    this.release?.();
    if(reporting===this)reporting=null;
    this.cache.clear();this.recent.clear();this.pinned.clear();
    this.pages.length=0;this.page=null;
  }
}
if(typeof window!=="undefined"){
  window.PTArchive={Archive,Miss};
  window.addEventListener("pagehide",e=>{if(!e.persisted)for(const a of active)a.close();});
}
if(typeof module!=="undefined")module.exports={Archive,Miss};
})();
