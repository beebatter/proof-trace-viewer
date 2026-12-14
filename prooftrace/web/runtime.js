// Only a loopback workbench explicitly marked by its operator can launch.
// Reports, imported data, links and the offline sample viewer never submit.
(()=>{
"use strict";
const root="/api/prooftrace/v1", idPattern=/^pt-[a-f0-9]{32}$/, sha=/^[a-f0-9]{64}$/;
const valid=(ok,why)=>{if(!ok)throw Error(why);};
const el=(tag,cls,text)=>{
  const node=document.createElement(tag);
  if(cls)node.className=cls;
  if(text!=null)node.textContent=text;
  return node;
};
const button=(cls,label,fn)=>{
  const b=el("button",cls,label);b.type="button";b.onclick=fn;return b;
};
function connect({t,opened,notice,results,review}){
  if(document.documentElement.dataset.runtime!=="on"||location.protocol!=="http:"||
     !["127.0.0.1","localhost"].includes(location.hostname))return null;
  let config,providers=[],problems=new Map(),selected="",pending=false,loaded=false,issue="";
  const started=new Map(),stopping=new Set(),latest=new Map();
  let refreshList=null;
  const owns=id=>idPattern.test(id);
  const getProvider=id=>providers.find(p=>p.id===id);
  const startText=()=>t("开始运行","Start run");
  const resultKey=(engine,problem)=>engine+"/"+problem;
  function state(info){
    if(!info)return "";
    if(info.status==="running")return "running";
    if(info.status==="archiving")return Object.hasOwn(results(),info.outcome)?info.outcome:"archiving";
    if(info.status!=="finished")return "interrupted";
    return Object.hasOwn(results(),info.outcome)?info.outcome:"unknown";
  }
  function verdict(info){
    const key=state(info);
    if(key==="running")return t("运行中","Running");
    if(key==="archiving")return t("归档中","Saving");
    if(key==="interrupted")return t("未完成","Incomplete");
    return results()[key]||"";
  }
  // Only a real receipt for the selected provider and identical input can
  // supply a result. An older replay must never overwrite a newer attempt.
  function index(items){
    latest.clear();
    for(const item of items){
      if(!item.engine||!item.input_sha256||problems.get(item.problem)!==item.input_sha256)continue;
      const key=resultKey(item.engine,item.problem),prev=latest.get(key);
      const stamp=Date.parse(item.started),last=Date.parse(prev?.started);
      if(!prev||Number.isFinite(stamp)&&(!Number.isFinite(last)||stamp>last))latest.set(key,item);
    }
    refreshList?.();
  }
  function complete(info,run){
    if(!info)return;
    const broken=run.incomplete||run.broken||!run.end;
    Object.assign(info,{steps:run.choices.length,status:broken?"interrupted":"finished",
      outcome:broken?null:run.end.status});
    if(!info.engine)return;
    const key=resultKey(info.engine,info.problem);
    if(latest.get(key)?.id===info.id)latest.set(key,info);
    refreshList?.();
  }
  function action(run,item,sample){
    if(!run.end||run.incomplete||run.broken)return null;
    const info=started.get(run.source)||item;
    const problem=sample?.id||info?.problem,hash=sample?.input?.sha256||info?.input_sha256;
    if(!hash||problems.get(problem)!==hash||run.header?.["x-experiment"]?.input_sha256!==hash)return null;
    const provider=sample?providers.find(p=>p.label===run.header.prover):getProvider(info?.engine);
    if(!provider)return null;
    return {title:t("用 ","Run with ")+(provider.localLabel?.(t)||provider.label)+" · "+problem,
      execute:()=>launch(problem,provider.id)};
  }
  const choose=id=>{
    selected=id;
    try{sessionStorage.setItem("pt-engine",id);}catch{}
  };
  try{selected=sessionStorage.getItem("pt-engine")||"";}catch{}
  function failure(name){
    if(name==="busy"||name===409)return t("另一个证明正在运行，请稍后重试。","A prover is already running. Try again shortly.");
    if(name==="token"||name===403)return t("服务已变更，请刷新页面。","Service changed. Reload the page.");
    if(name==="invalid_request"||name==="not_found"||name==="changed_or_incomplete")
      return t("题目、程序或记录已变化，请刷新后核对。","Input, provider or run changed. Reload to check.");
    return t("无法确认启动结果，请先刷新查看运行记录。","Could not confirm launch. Check run history before retrying.");
  }
  async function api(path,body){
    const opt={cache:"no-store",redirect:"error"};
    if(body)Object.assign(opt,{method:"POST",body:JSON.stringify(body),
      headers:{"Content-Type":"application/json","X-ProofTrace-Token":config.token}});
    const res=await fetch(root+path,opt),data=await res.json();
    if(!res.ok)throw Object.assign(Error("HTTP "+res.status),{reason:data.error||res.status});
    return data;
  }
  function source(info){
    valid(owns(info.id),"Invalid run ID");
    return {...info,steps:info.selections,title:info.prover+" · "+info.problem,
      detail:[info.outcome,info.input_sha256?.slice(0,12)].filter(Boolean).join(" · ")};
  }
  async function load(refresh=false){
    if(refresh)return (await api("/runs")).runs.map(source);
    try{
      const [cap,list]=await Promise.all([api(""),api("/runs")]);
      valid(cap.schema==="prooftrace/runtime-v1"&&sha.test(cap.token)&&Array.isArray(cap.engines)&&
        Array.isArray(cap.problems)&&Array.isArray(list.runs),"Unknown runtime");
      config=cap;
      const extension=window.PTWorkbench?.execution?.();
      providers=[...(extension?[extension]:[]),...cap.engines];
      if(!getProvider(selected))selected=providers[0]?.id||"";
      problems=new Map(cap.problems.map(row=>[row.id,row.sha256]));
      issue="";
      return list.runs.map(source);
    }catch{
      providers=[];config=null;
      issue=t("本机服务未连接，请刷新。仍可查看录制。","Local service unavailable. Reload or open a recording.");
      return [];
    }finally{loaded=true;}
  }
  async function launch(problem,engine=selected,peer=null){
    if(pending)return;
    const provider=getProvider(engine),digest=problems.get(problem);
    if(!digest||!provider)return;
    pending=true;
    const host=document.getElementById("gallery");
    const hint=host.querySelector(".eg-feedback");
    notice();
    document.querySelectorAll(".eg-runtime button,.eg-runtime select,.eg-go,.eg-runnable,.pt-repeat,.pt-other")
      .forEach(b=>{if(!b.disabled){b.disabled=true;b.dataset.launching="";}});
    if(hint)hint.textContent=t("正在启动 ","Starting ")+provider.label+" · "+problem;
    try{
      const info=provider.start?await provider.start(problem,digest,config.seconds,config.token):
        source(await api("/runs",{engine,problem,input_sha256:digest}));
      valid(info.id&&info.problem===problem&&info.input_sha256===digest&&info.engine===engine,"Run mismatch");
      started.set(info.id,info);
      latest.set(resultKey(engine,problem),info);
      refreshList?.();
      if(hint)hint.textContent="";
      if(!peer)choose(engine);
      opened(info,peer);
    }catch(err){
      const msg=failure(err.reason);
      if(hint&&host.closest("dialog[open],#empty:not([hidden])"))hint.textContent=msg;
      else notice(msg);
    }finally{
      pending=false;
      document.querySelectorAll("[data-launching]").forEach(b=>{b.disabled=false;delete b.dataset.launching;});
    }
  }
  function gallery(host,model){
    refreshList=null;
    const bar=el("div","eg-runtime"),hint=el("span","eg-feedback");
    hint.setAttribute("role","status");
    host.querySelector(".eg-top").after(bar);
    if(!loaded||!providers.length){
      if(!loaded)for(const title of host.querySelectorAll(".eg-title"))title.disabled=true;
      hint.textContent=!loaded?t("正在连接本机服务…","Connecting…"):
        issue||t("未配置证明器。用 --iprover 或 --vampire 指定本机程序。","Replay only. Configure --iprover or --vampire.");
      bar.append(hint);return;
    }
    const picker=el("select","eg-engine");
    picker.setAttribute("aria-label",t("本机证明器","Local prover"));
    for(const p of providers)picker.add(new Option(p.localLabel?.(t)||p.label,p.id));
    picker.value=selected;
    const name=el("label","eg-select",t("现场证明","Run locally"));
    name.append(picker);
    bar.append(name,el("span","eg-budget",t("最长 "+config.seconds+" 秒",config.seconds+" s limit")),hint);
    const extra=[...problems].filter(([id])=>!model.rows.some(r=>r.item.id===id));
    let custom,customResult;
    if(extra.length){
      custom=el("select","eg-local");
      customResult=button("eg-result","",null);
      custom.setAttribute("aria-label",t("已接入的题目","Registered problems"));
      for(const [id] of extra)custom.add(new Option(id,id));
      custom.selectedIndex=extra.length-1;
      bar.append(custom,customResult,button("eg-go",startText(),()=>launch(custom.value)));
    }
    host.classList.add("eg-native");
    host.querySelector(".eg-legend span").textContent=t("点题名运行，点结果查看本机记录，点数字或柱子回放录制","Title to run · Result for a local run · Counts and ticks for recordings");
    const rhs=el("span","eg-rhs");
    rhs.append(el("span","",t("最近结果","Last result")),el("span","",t("本机运行 / 录制","Run / Recordings")));
    host.querySelector(".eg-header").append(rhs);
    const actions=[];
    for(const row of host.querySelectorAll(".eg-row")){
      const id=row.dataset.problem;
      const item=model.rows.find(r=>r.item.id===id)?.item;
      if(!item||problems.get(id)!==item.input.sha256){
        const title=row.querySelector(".eg-title");
        title.disabled=true;
        title.title=t("原题指纹不符，仅可回放","Input mismatch. Replay only.");
        continue;
      }
      const title=row.querySelector(".eg-title"),go=button("eg-go",startText(),()=>launch(id));
      const result=button("eg-result","",null);
      title.classList.add("eg-runnable");
      title.onclick=go.onclick;
      row.querySelector(".eg-actions").prepend(result,go);
      actions.push({title,go,id,result});
    }
    function showResult(b,id){
      const info=latest.get(resultKey(selected,id)),value=verdict(info);
      b.dataset.status=state(info);
      b.textContent=value||"—";
      b.disabled=!info||["unavailable","interrupted"].includes(info.status);
      b.onclick=b.disabled?null:()=>review(info.id);
      if(info)b.dataset.run=info.id;
      else delete b.dataset.run;
      const description=info?[info.prover,id,value,new Date(info.started).toLocaleString()].join(" · "):
        id+t(" · 暂无本机记录"," · No local runs");
      b.title=description;
      b.setAttribute("aria-label",description);
    }
    function refresh(){
      const engine=getProvider(selected);
      if(!engine||!picker.isConnected)return;
      for(const {title,go,id,result} of actions){
        const label=t("用 "+engine.label+" 现场证明 ", "Run "+engine.label+" on ")+id;
        go.setAttribute("aria-label",startText()+" · "+engine.label+" · "+id);
        go.title=title.title=label;
        showResult(result,id);
      }
      if(custom)showResult(customResult,custom.value);
    }
    refreshList=refresh;
    if(custom)custom.onchange=refresh;
    picker.onchange=()=>{choose(picker.value);refresh();};refresh();
  }

  async function cancel(id,b){
    if(stopping.has(id))return;
    stopping.add(id);b.disabled=true;
    b.textContent=t("停止中…","Stopping…");
    try{await api("/runs/"+id+"/cancel",{});}
    catch(e){if(e.reason!=="not_found"){stopping.delete(id);notice(t("未能确认停止，请查看运行状态。","Stop not confirmed. Check the run."));}}
  }
  function present(host,run,item,compare,kinds){
    const id=run?.source,origin=started.get(id)||item;
    host.hidden=compare||!origin||!origin.engine;
    if(host.hidden)return;
    const provider=getProvider(origin.engine);
    host.dataset.run=id;
    const fresh=started.has(id),end=run.end;
    const status=run.broken||run.incomplete?"error":!end?"running":end.status;
    host.dataset.status=status;
    const live=!end&&!run.broken&&!run.incomplete;
    const start=new Date(origin.started);
    const time=Number.isFinite(+start)?start.toLocaleTimeString(undefined,{hour12:false}):"";
    const stamp=el("strong","pt-source",live?t("本机运行中","Running locally"):
      status==="error"?t("本机运行异常","Local run error"):fresh?t("本次实跑","New local run"):t("本机记录","Saved local run"));
    stamp.title=id;
    const duration=end?.at_ms??origin.elapsed_ms;
    const facts=[time,Number.isFinite(duration)&&!live?Math.round(duration*10)/10+" ms":null,
      run.nodes.size+t(" 节点"," nodes"),run.header?.selection&&run.header.selection!=="none"?
        run.choices.length+" "+kinds[run.header.selection]:null].filter(Boolean);
    const details=el("span","pt-meta",facts.join(" · "));
    details.title=id+" · SHA-256 "+origin.input_sha256;
    const buttons=el("div","pt-options");
    if(live&&owns(id)){
      const b=button("pt-cancel",stopping.has(id)?t("停止中…","Stopping…"):t("停止","Stop"),()=>cancel(id,b));
      b.disabled=stopping.has(id);buttons.append(b);
    }else if(!live&&origin.input_sha256&&origin.input_sha256===problems.get(origin.problem)){
      const other=providers.find(p=>(p.family||p.id)!==(provider?.family||origin.engine));
      if(other&&end&&!run.broken&&["proved","unsatisfiable","satisfiable","timeout","unknown"].includes(end.status)){
        buttons.append(button("pt-other",t("用 "+other.label+" 对照","Compare with "+other.label),
          ()=>launch(origin.problem,other.id,run)));
      }
    }
    if(end?.status==="error"&&end.detail)facts.push(end.detail);
    details.textContent=facts.join(" · ");
    host.replaceChildren(stamp,details,buttons);
  }
  async function follow(id,consume){
    valid(owns(id),"Invalid run ID");
    let cursor=0,prefix="",failures=0;
    for(;;){
      const args=new URLSearchParams({from:String(cursor),wait_ms:"800"});
      if(prefix)args.set("prefix",prefix);
      const abort=new AbortController(),timer=setTimeout(()=>abort.abort(),6000);
      let res,body;
      try{
        res=await fetch(root+"/runs/"+id+"/events?"+args,{cache:"no-store",redirect:"error",signal:abort.signal});
        if(res.ok)body=await res.text();
        if(res.status===425||res.ok&&!body.endsWith("\n"))throw Error("incomplete page");
      }catch{
        if(++failures>6)throw Error(t("连接中断，刷新可恢复。","Disconnected. Reload to resume."));
        await new Promise(resolve=>setTimeout(resolve,Math.min(1000,100*2**failures)));
        continue;
      }finally{clearTimeout(timer);}
      valid(res.ok&&res.headers.get("X-Proof-Trace")===id,t("记录缺失、已变化或未保存完整。","Missing, changed or incomplete run."));
      const next=res.headers.get("X-Proof-Prefix");
      valid(sha.test(next)&&(!prefix||res.headers.get("X-Proof-Resume")===prefix),"Prefix mismatch");
      const lines=body.slice(0,-1).split("\n"),meta=JSON.parse(lines.shift());
      valid(Number.isSafeInteger(meta.count)&&meta.next===cursor+lines.length&&meta.next<=meta.count&&
        typeof meta.done==="boolean"&&(!meta.done||meta.next===meta.count)&&(!prefix||lines.length||prefix===next),"Cursor mismatch");
      const events=lines.map(s=>JSON.parse(s));
      if(!cursor&&events.length){
        const first=events[0],seed=started.get(id);
        valid(first["x-run-id"]===id&&(!seed||first["x-experiment"]?.input_sha256===seed.input_sha256&&
          first["x-engine"]===seed.engine&&first.problem===seed.problem),"Run identity mismatch");
      }
      if(meta.error)throw Error(meta.error);
      cursor=meta.next;prefix=next;failures=0;
      if(events.length||meta.done)await consume(events,meta.done,{after:cursor,last_seq:meta.count,status:meta.done?"finished":"running"});
      if(meta.done)return;
    }
  }
  return {load,gallery,present,follow,owns,started,complete,index,verdict,action};
}
window.PTRuntime={connect};
})();
