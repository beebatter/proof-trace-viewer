// One database per trace. The durable marker lives with the event pages.
// No event payload, title, server URL or path is placed in localStorage.
(()=>{
"use strict";
const PREFIX="prooftrace-history-v2-", VERSION=1, KEY="manifest";
const validName=name=>typeof name==="string"&&name.startsWith(PREFIX)&&/^[a-zA-Z0-9.-]+$/.test(name.slice(PREFIX.length));
const t=(zh,en)=>document.documentElement.lang==="en"?en:zh;
const $=id=>document.getElementById(id);
const changed=(el,text)=>{if(el.textContent!==text)el.textContent=text;};
const positive=n=>Number.isSafeInteger(n)&&n>0;
const unavailable=()=>new Error(t("此环境不支持保留记录，请导出 JSONL。","Local retention unavailable. Export JSONL instead."));
const busy=()=>new Error(t("此记录正在其他页面打开，请先关闭该页面。","Close this trace in its other tab first."));
const damaged=()=>new Error(t("记录不完整或版本不兼容，请重新导入原始文件。","Missing or incompatible data. Reopen the original trace."));
const supported=()=>{
  try{return !!(globalThis.indexedDB&&globalThis.navigator?.locks);}
  catch{return false;}
};

// Detect accidental corruption before handing any cursor to the viewer.
function checksum(record){
  const text=JSON.stringify(record);
  let h=2166136261;
  for(let i=0;i<text.length;i++)h=Math.imul(h^text.charCodeAt(i),16777619);
  return h>>>0;
}
function checkpoint(r,view,updated=Date.now()){
  const a=r.archive;
  let events=a.saved,pages=a.writes,bytes=a.bytes;
  if(!events)return;
  // A received HTTP packet may still be queued for writing. Only the
  // archive's committed prefix is eligible for server-side resume.
  const resume=a.resume&&positive(a.resume.cursor)&&a.resume.cursor<=events?{...a.resume}:null;
  const complete=!!r.end&&!r.broken&&events===a.total;
  if(!complete&&a.receipt&&!resume)return;
  if(!complete&&resume){
    // A later event page may have committed between seal and pagehide.
    // Rewind the manifest to the exact prefix that the server can verify.
    while(events>resume.cursor){
      const page=a.pages[pages-1];
      if(!page||page.first+page.count!==events||page.first<resume.cursor)return;
      events=page.first;bytes-=page.size;pages--;
    }
  }
  const end=events-1, at=Number.isSafeInteger(view.at)&&view.at>=0?view.at:end;
  const cursor={...view,at:Math.min(end,at)};
  if("resume" in cursor)cursor.resume=resume;
  if(at>end){delete cursor.id;delete cursor.step;delete cursor.choice;}
  const data={version:VERSION,name:a.name,updated,title:r.header.problem,prover:r.header.prover,
    events,pages,bytes,complete,view:cursor,resume};
  return {...data,checksum:checksum(data)};
}
function valid(record,name){
  if(!record||!validName(name))return false;
  const {checksum:hash,...data}=record,v=data.view;
  return data.name===name && data.version===VERSION &&
    typeof data.title==="string" && typeof data.prover==="string" &&
    positive(data.updated) && positive(data.events) && positive(data.pages) &&
    data.pages<=data.events && positive(data.bytes) && typeof data.complete==="boolean" &&
    !!v && Number.isSafeInteger(v.at) && v.at>=0 && v.at<data.events &&
    (v.id==null||typeof v.id==="string") &&
    (v.step==null||Number.isSafeInteger(v.step)&&v.step>=0&&v.step<data.events) &&
    (v.source==null||typeof v.source==="string") &&
    (!data.resume||positive(data.resume.cursor)&&data.resume.cursor<=data.events&&
      (data.complete||data.resume.cursor===data.events)&&
      typeof data.resume.source==="string"&&
      (data.resume.prefix==null||/^[a-f0-9]{64}$/.test(data.resume.prefix))) &&
    hash===checksum(data);
}

// Never create an empty replacement for an evicted database. Listing and
// garbage collection may race a tab that has just removed its last copy.
function existing(name){
  return new Promise((resolve,reject)=>{
    if(!validName(name))throw damaged();
    const req=indexedDB.open(name);
    let missing=false;
    req.onupgradeneeded=()=>{missing=true;req.transaction.abort();};
    req.onerror=()=>missing?resolve(null):reject(req.error);
    req.onsuccess=()=>{const db=req.result;db.onversionchange=()=>db.close();resolve(db);};
  });
}
function marker(db,record){
  return new Promise((resolve,reject)=>{
    const write=record!==undefined;
    const tx=db.transaction("session",write?"readwrite":"readonly");
    tx.onabort=()=>reject(tx.error||new Error("History transaction aborted"));
    const store=tx.objectStore("session");
    const req=!write?store.get(KEY):record===null?store.delete(KEY):store.put(record,KEY);
    tx.oncomplete=()=>resolve(req.result);
  });
}
async function inspect(name){
  const db=await existing(name);
  if(!db)return;
  try{return await marker(db);}
  finally{db.close();}
}
// Called by the archive sweep only while holding the same exclusive lock.
// On errors, leave even an unreadable marker alone for explicit removal.
async function protect(name){
  try{return (await inspect(name))!==undefined;}
  catch{return true;}
}

// Database enumeration is preferred. Older engines use one opaque key per
// database as a directory. A key alone never makes a trace restorable.
function pointer(name,keep){
  if(indexedDB.databases)return;
  if(keep)localStorage.setItem(name,"1");
  else localStorage.removeItem(name);
}
async function listed(){
  const names=indexedDB.databases?(await indexedDB.databases()).map(d=>d.name):Object.keys(localStorage);
  const entries=[];
  for(const name of names.filter(validName)){
    const record=await inspect(name).catch(()=>null);
    if(record===undefined)continue;
    entries.push(valid(record,name)?record:{name,invalid:true,updated:0});
  }
  return entries.sort((a,b)=>b.updated-a.updated);
}
function exclusive(name,work){
  return new Promise((resolve,reject)=>{
    if(!validName(name))throw damaged();
    navigator.locks.request(name,{ifAvailable:true},async lock=>{
      if(!lock){reject(busy());return;}
      try{await work(resolve);resolve();}
      catch(e){reject(e);}
    }).catch(reject);
  });
}
function drop(name){
  return exclusive(name,async()=>{
    await new Promise((resolve,reject)=>{
      const req=indexedDB.deleteDatabase(name);
      req.onsuccess=resolve;req.onerror=()=>reject(req.error);
    });
    pointer(name,false);
  });
}
// The lock lasts through viewer ownership, not just the initial open. The
// callback must attach release to the new archive before exposing the run.
function restore(name,open){
  return exclusive(name,async ready=>{
    const db=await existing(name);
    if(!db)throw damaged();
    try{
      const record=await marker(db);
      if(!valid(record,name))throw damaged();
      let release;
      const hold=new Promise(done=>{release=done;});
      await open(record,db,release);
      ready();
      await hold;
    }finally{db.close();}
  });
}

function bind({open,error}){
  const button=$("keep-history"),resume=$("resume-history"),list=$("saved-history"),shelf=$("shelf");
  const params=new URLSearchParams(location.search), memory=params.get("history")==="memory";
  const allowed=!memory&&supported(),auto=allowed&&params.get("persist")==="1";
  const states=new WeakMap();
  let current,revision=0,known=0;
  const report=reason=>error(reason?.message||String(reason));
  function state(r){
    if(!states.has(r)){
      const a=r.archive;
      const s={view:{},timer:null,busy:false,manual:false,failure:false,record:null,epoch:0};
      states.set(r,s);
      a.onSessionClose=()=>{
        clearTimeout(s.timer);
        // Best effort only. The last transaction already committed before
        // pagehide is the guaranteed lower bound, even on process death.
        if(a.kept&&a.db&&!s.removing&&!s.failure&&a.saved){
          const record=checkpoint(r,s.view);
          if(valid(record,a.name))marker(a.db,record).catch(()=>{});
        }
      };
    }
    return states.get(r);
  }
  function paint(){
    const r=current,a=r?.archive;
    if(button.hidden!==!r)button.hidden=!r;
    const s=r&&state(r),saved=a?.kept&&s?.record;
    const data=document.documentElement.dataset;
    for(const [key,value] of Object.entries({historySaved:saved?.events||0,
      historySavedPos:saved?.view?.at??"",historySavedStep:saved?.view?.step??"",
      historySavedLevel:saved?.view?.level??"",historySavedExpanded:saved?.view?.expanded??""})){
      if(data[key]!==String(value))data[key]=String(value);
    }
    if(!r)return;
    const pressed=!!a.kept;
    const disabled=!allowed||s.busy||(!a.enabled&&!pressed);
    if(button.disabled!==disabled)button.disabled=disabled;
    if(button.getAttribute("aria-pressed")!==String(pressed))button.setAttribute("aria-pressed",String(pressed));
    const label=s.busy?t("处理中…","Saving…"):s.failure?t("保留中断","Save paused"):
      s.confirm?t("确认取消","Confirm unpin"):pressed?t("已保留","Kept locally"):t("保留到本机","Keep locally");
    changed(button,label);
    const title=!allowed?unavailable().message:pressed?
      t("同一浏览器与站点可继续查看。点击取消保留。","Resume in this browser on this site. Click to unpin.")+
        (saved?" · "+saved.events+t(" 条事件已保存"," events saved"):""):
      t("将轨迹保存在此浏览器，下次从「记录」打开。","Store this trace in this browser and reopen it from Records.");
    if(button.title!==title)button.title=title;
  }
  async function commit(r,initial=false){
    const a=r.archive,s=state(r);
    if(a.closed||s.removing||s.writing||(!initial&&!a.kept))return;
    const epoch=s.epoch;
    const cancelled=()=>a.closed||s.removing||epoch!==s.epoch;
    s.writing=true;
    if(initial){s.busy=true;paint();}
    try{
      if(!allowed||!a.enabled)throw unavailable();
      if(initial||a.saved<a.total||a.receipt?.cursor!==a.resume?.cursor)await a.ensure();
      if(cancelled())return;
      if(!a.enabled||!a.db||!a.saved)throw unavailable();
      const record=checkpoint(r,s.view);
      if(!valid(record,a.name))throw damaged();
      if(initial)pointer(a.name,true);
      await marker(a.db,record);
      if(cancelled())return;
      a.kept=true;s.record=record;s.failure=false;
      if(initial){a.report?.();known++;refreshShortcut();}
    }catch(e){
      if(cancelled())return;
      s.failure=true;
      report(e);
    }finally{
      s.writing=false;
      if(!s.removing)s.busy=false;
      if(r===current)paint();
      if(s.dirty){s.dirty=false;update(r);}
    }
  }
  function update(r){
    const a=r.archive;
    if(a.closed||!a.kept&&!states.get(r)?.writing)return;
    const s=state(r);
    if(s.removing||s.failure)return;
    if(s.writing){s.dirty=true;return;}
    if(s.timer)return;
    // Periodic, rather than trailing, so a continuous stream cannot starve
    // the durable cursor. Sealing is never performed once per event.
    s.timer=setTimeout(()=>{s.timer=null;commit(r);},r.end?60:750);
  }
  async function unpin(r){
    const a=r.archive,s=state(r);
    ++s.epoch;
    clearTimeout(s.timer);s.timer=null;s.confirm=false;s.manual=true;s.removing=true;s.busy=true;
    paint();
    try{
      await marker(a.db,null);
      a.kept=false;s.record=null;s.failure=false;
      a.report?.();
      pointer(a.name,false);
      known=Math.max(0,known-1);refreshShortcut();
    }finally{s.busy=s.removing=false;paint();}
  }
  button.onclick=async()=>{
    const r=current;
    if(!r)return;
    const s=state(r);
    if(!r.archive.kept){s.manual=true;await commit(r,true);return;}
    if(!s.confirm){
      s.confirm=true;paint();
      setTimeout(()=>{s.confirm=false;if(r===current)paint();},4000);
      return;
    }
    try{await unpin(r);}catch(e){report(e);}
  };
  function show(run,view={}){
    current=run&&!run.demo&&run.header&&!memory?run:null;
    if(current){
      const s=state(current),a=current.archive;
      s.view=view;
      if(a.kept||s.writing)update(current);
      else if(auto&&!s.manual&&!s.busy){
        s.manual=true;
        commit(current,true);
      }
    }
    paint();refreshShortcut();
  }
  function refreshShortcut(){
    if(resume.hidden!==!known)resume.hidden=!known;
    if(known)changed(resume,t("打开本机保留的记录","Open saved traces")+" · "+known);
  }
  resume.onclick=()=>$("library").click();
  if(allowed)listed().then(items=>{known=items.length;refreshShortcut();}).catch(()=>{});

  function entry(tag,cls,text){
    const el=document.createElement(tag);
    el.className=cls;
    if(text)el.textContent=text;
    return el;
  }
  async function library(runs){
    const token=++revision;
    list.dataset.ready="0";list.hidden=true;list.replaceChildren();
    try{
      if(!allowed)return;
      const entries=await listed();
      if(token!==revision)return;
      known=entries.length;refreshShortcut();
      if(!known)return;
      list.hidden=false;
      const message=entry("p","saved-message");
      message.setAttribute("role","status");
      list.append(entry("h3","",t("本机保留","Saved in this browser")),message);
      for(const item of entries){
        const r=runs.find(r=>r.archive?.name===item.name&&!r.archive.closed);
        const row=entry("div","row saved-row"),b=entry("button","book resume"),del=entry("button","bare drop",t("删除","Delete"));
        const title=item.invalid?t("存档损坏或版本不兼容","Unreadable or incompatible record"):item.title;
        b.append(entry("strong","",title));
        if(!item.invalid){
          const date=new Date(item.updated).toLocaleString(document.documentElement.lang,{dateStyle:"short",timeStyle:"short"});
          const tag=r?t("已打开","Open"):item.complete?t("完整","Complete"):t("已保存片段","Saved prefix");
          const step=item.view.step?" · #"+item.view.step:"";
          b.append(entry("small","",item.prover+" · "+tag+step+" · "+date));
        }
        b.disabled=!!r||!!item.invalid;
        b.onclick=async()=>{
          b.disabled=del.disabled=true;
          message.textContent=t("正在恢复…","Restoring…");
          try{
            await restore(item.name,open);
            if(token===revision)shelf.close();
          }catch(e){message.textContent=e.message;b.disabled=del.disabled=false;}
        };
        del.onclick=async()=>{
          if(!del.dataset.confirm){
            del.dataset.confirm="1";
            del.textContent=t("确认删除","Confirm delete");
            setTimeout(()=>{delete del.dataset.confirm;del.textContent=t("删除","Delete");},4000);
            return;
          }
          b.disabled=del.disabled=true;
          try{
            if(r)await unpin(r);else await drop(item.name);
            if(token===revision)await library(runs);
          }catch(e){message.textContent=e.message;b.disabled=!!r||!!item.invalid;del.disabled=false;}
        };
        row.append(b,del);list.append(row);
      }
    }catch(e){list.hidden=false;list.textContent=e.message;}
    finally{if(token===revision)list.dataset.ready="1";}
  }
  shelf.addEventListener("close",()=>{revision++;list.replaceChildren();list.hidden=true;});
  return {show,update,library};
}
const api={PREFIX,protected:protect,bind};
if(typeof window!=="undefined")window.PTSessions=api;
if(typeof module!=="undefined")module.exports={...api,checkpoint,valid};
})();
