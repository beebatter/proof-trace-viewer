// The experiment browser reads summaries, not whole graph indexes. The only
// way from an imported summary to source evidence is a user-supplied file.
(() => {
"use strict";
const audit=typeof module!=="undefined" && module.exports?require("./audit.js"):globalThis.ProofTraceAudit;
function observe(run,event){
  const counts=run.observed??={};
  if(event.type==="node")return;
  audit.observe(counts,event);
  if(event.type!=="select")return;
  if(event.queue?.size)counts.sizes=true;
  if(event.forced && !counts.firstForced)counts.firstForced=event.step;
  if(run.header["x-order"]==="separate")return;
  const node=run.nodes.get(event.id);
  // node.pos - 1 - node.ordinal is the number of selections before registration.
  const gap=event.step-node.pos+node.ordinal;
  if(gap>(counts.longest?.gap??-1))counts.longest={gap,step:event.step};
}
function capabilities(run){
  return audit.capabilities(run.header,run.broken?null:run.end,
    {...run.observed,steps:run.choices.length,missing_parents:run.unknown.size,proof_complete:!!run.used});
}
function snapshot(run){
  const caps=capabilities(run);
  return {problem:run.header.problem,prover:run.header.prover,source:run.filename||run.sourceLabel||"",
    status:run.broken?"invalid":run.end?.status||"incomplete",selection:caps.selection,
    nodes:run.nodes.size,edges:run.edgeCount,capabilities:caps,
    proof:run.used&&!run.broken?{root:run.end.root,nodes:run.used.size}:null,
    wait_steps:run.observed?.longest?{max:run.observed.longest.gap}:null};
}
function comparison(d,headers){
  const {a,b}=d;
  return {schema:"prooftrace/comparison-v1",mode:a.mode,audit:audit.compareHeaders(...headers),
    runs:[a,b].map((run,i)=>({problem:headers[i].problem,prover:run.name,selection:headers[i].selection,
      status:run.status,choices:run.rows.length,nodes:run.graph.length,missing_parents:run.missing,
      coverage:a.mode==="structure"?run.coverage:null})),
    first_divergence:d.firstDiff,first_exact_divergence:d.firstExact,same:d.full.same,count:d.n,
    exact_same:d.exactSame,jaccard:d.full.ratio,unpaired:d.end-d.n,
    inference:{first_difference:d.firstInference,same:d.matchingInferences,count:d.comparedInferences},
    proof_overlap:d.proof,registered_overlap:d.generated};
}
const object=v=>v && typeof v==="object"&&!Array.isArray(v);
const count=n=>Number.isSafeInteger(n)&&n>=0;
// Summaries are untrusted reports, never a source for automatic file opens.
// Check internal consistency before replacing an already displayed analysis.
function validate(data){
  const fail=()=>{throw Error("Invalid prooftrace/analysis-v1 document");};
  const text=x=>typeof x==="string"&&x.trim()!=="";
  if(data?.schema!=="prooftrace/analysis-v1"||!["structure","exact"].includes(data.mode)||
    !Array.isArray(data.runs)||!data.runs.length||!Array.isArray(data.pairs)||
    data.summary?.runs!==data.runs.length||data.summary?.pairs!==data.pairs.length)fail();
  const headers=[];
  for(const r of data.runs){
    if(!object(r)||typeof r.source!=="string"||!text(r.status))fail();
    if(r.status==="invalid"){
      if(!text(r.error)||r.trace_sha256!==null||r.proof!=null||r.capabilities!=null||
        r.nodes!=null||r.wait_steps!=null)fail();
      headers.push(null);continue;
    }
    const c=r.capabilities;
    if(!["proved","unsatisfiable","satisfiable","timeout","unknown","cancelled","error"].includes(r.status)||
      !text(r.problem)||!text(r.prover)||!["none","given","activation","decision"].includes(r.selection)||
      typeof r.trace_sha256!=="string"||!/^[a-f0-9]{64}$/.test(r.trace_sha256)||
      !count(r.nodes)||!count(r.selections)||!object(c)||c.selection!==r.selection||c.finished!==true||
      !count(r.missing_parents)||c.missing_parents!==r.missing_parents||
      r.selection==="none"&&r.selections!==0||c.choices!==(r.selection==="none"?null:r.selections)||
      typeof c.timeline!=="boolean"||c.timeline&&!c.choices||
      !["partial","unavailable","available"].includes(c.proof)||
      (c.proof==="available")!==!!r.proof||c.proof!=="unavailable"&&
      (!["proved","unsatisfiable"].includes(r.status)||c.proof==="partial"&&!r.missing_parents)||
      r.proof!=null&&(!text(r.proof.root)||!count(r.proof.nodes)||!r.proof.nodes||r.proof.nodes>r.nodes)||
      r.wait_steps!=null&&(!c.timeline||!count(r.wait_steps.max)||r.wait_steps.max>=c.choices))fail();
    for(const k of ["ranks","queues","scores","forced"])
      if(c.choices===null?c[k]!==null:!count(c[k])||c[k]>c.choices)fail();
    if(c.ranks>c.queues||c.scores>c.queues||!object(r.controls))fail();
    const header={problem:r.problem,prover:r.prover,selection:r.selection,
      "x-experiment":{...r.controls,vary:r.vary}};
    if(JSON.stringify(audit.varyingFields(header))!==JSON.stringify(r.vary))fail();
    headers.push(header);
  }
  for(const pair of data.pairs){
    if(!object(pair)||![pair.left,pair.right].every(i=>count(i)&&i<data.runs.length))fail();
    const a=data.runs[pair.left],b=data.runs[pair.right];
    const alignment=[a,b].some(r=>r.status==="invalid")?"invalid":
      !a.selections||!b.selections?"no_choices":a.selection!==b.selection?"selection_mismatch":"aligned";
    if(pair.alignment!==alignment)fail();
    if(pair.proof_overlap!=null){
      const p=pair.proof_overlap;
      if(!a.proof||!b.proof||![p.both,p.onlyA,p.onlyB,p.union].every(count)||
        !p.union||p.union!==p.both+p.onlyA+p.onlyB||p.both+p.onlyA>a.proof.nodes||
        p.both+p.onlyB>b.proof.nodes||!Number.isFinite(p.ratio)||
        Math.abs(p.ratio-p.both/p.union)>Number.EPSILON)fail();
    }
    if(alignment!=="invalid"){
      const report=audit.compareHeaders(headers[pair.left],headers[pair.right]);
      if(report.status!==pair.audit?.status)fail();
    }
    if(alignment!=="aligned"){
      if([pair.first_divergence,pair.first_exact_divergence,pair.same,pair.count,pair.jaccard].some(v=>v!=null))fail();
      continue;
    }
    if(pair.count!==Math.min(a.selections,b.selections)||!count(pair.same)||pair.same>pair.count||
       !Number.isFinite(pair.jaccard)||pair.jaccard<0||pair.jaccard>1||
       (pair.same===pair.count)!==(pair.first_divergence===null)||
       ![pair.first_divergence,pair.first_exact_divergence].every(v=>v===null||count(v)&&v>0&&v<=pair.count))fail();
  }
  return data;
}
function agrees(run,row){
  const c=capabilities(run);
  const control=audit.controls(run.header);
  return run.header.problem===row.problem&&run.header.prover===row.prover&&
    JSON.stringify(audit.varyingFields(run.header))===JSON.stringify(row.vary)&&
    run.end?.status===row.status&&run.nodes.size===row.nodes&&run.edgeCount===row.edges&&
    (run.observed?.longest?.gap??null)===(row.wait_steps?.max??null)&&
    run.header.selection===row.selection&&run.choices.length===row.selections&&
    (run.used?.size??null)===(row.proof?.nodes??null)&&(!run.used||run.end.root===row.proof.root)&&
    Object.keys(c).every(k=>c[k]===row.capabilities[k])&&
    Object.keys(control).every(k=>control[k]===row.controls[k]);
}
function node(tag,text,cls){
  const el=document.createElement(tag);
  if(text!==undefined)el.textContent=text;
  if(cls)el.className=cls;
  return el;
}
function button(label,fn,cls){
  const b=node("button",label,cls);
  b.type="button";b.onclick=fn;return b;
}
const fmt=n=>Number.isFinite(n)?n.toLocaleString("en-US"):"—";
function table(titles){
  const el=node("table"),head=el.createTHead().insertRow(),body=el.createTBody();
  for(const label of titles)head.append(node("th",label));
  const row=(...cells)=>{
    const tr=body.insertRow();
    for(const v of cells)tr.insertCell().append(v??"—");
    return tr;
  };
  return {el,row};
}
function status(t,value){
  return value==="consistent"?t("已记录条件一致","Recorded controls match"):
    value==="conflict"?t("条件不同 · 仅供探索","Control mismatch · exploratory"):
    t("条件未齐 · 仅供探索","Missing controls · exploratory");
}
function auditPanel(a,b,t){
  const report=audit.compareHeaders(a.header,b.header);
  const details=node("details",undefined,"xp-audit"),key=node("summary",status(t,report.status));
  details.dataset.status=report.status;
  const labels={problem:t("题目名","Problem"),input_sha256:t("输入指纹","Input SHA-256"),prover:t("证明器","Prover"),
    solver_sha256:t("程序指纹","Binary SHA-256"),preprocessor:t("预处理","Preprocessing"),seed:t("随机种子","Seed"),
    budget_s:t("预算（秒）","Budget (s)"),collection:t("采集方式","Collection"),selection:t("事件单位","Event unit"),
    strategy:t("策略","Strategy"),model:t("模型","Model"),intervention:t("干预","Intervention")};
  const tableView=table([t("实验条件","Conditions"),t("左轨","Left"),t("右轨","Right"),t("核对","Check")]);
  for(const v of report.fields){
    const treatment=v.role==="treatment";
    const same=v.state==="same",diff=v.state==="different";
    const label=labels[v.key]+(treatment?t(" · 实验变量"," · varied"):"");
    const row=tableView.row(label,v.left,v.right,same?t("相同","Match"):diff?t("不同","Differs"):t("未知","Unknown"));
    row.dataset.state=diff&&v.role==="control"?"conflict":v.state;
  }
  const note=report.vary_agreed?t("按来源声明核对。未声称独立验算或因果关系。","Compared as declared by sources. No independent proof or causal check."):
    t("两侧实验变量声明不一致或无效。","Invalid or mismatched declarations of varying fields.");
  details.append(key,tableView.el,node("p",note));
  return details;
}
function coverageLabel(run,t,kinds){
  const c=capabilities(run);
  if(c.choices===null)return run.header.mode==="proof"?t("仅证明结构","Proof only"):t("仅图结构","Graph only");
  if(!c.choices)return run.end?t("未记录选择事件","No choices recorded"):t("尚无选择记录","No choices yet");
  return [kinds[c.selection],c.ranks?t("排名","Ranks"):null,c.scores?t("评分","Scores"):null].filter(Boolean).join(" · ");
}
// Read only cited nodes, in registration order for locality on disk.
// No choice index is built for proofs from different kinds of searches.
async function proofMap(run,mode,valid){
  const keys=new Map();
  let normalized=0,stamp=performance.now();
  const nodes=Array.from(run.used,id=>run.nodes.get(id)).sort((a,b)=>a.ordinal-b.ordinal);
  for(const n of nodes){
    if(!valid())return;
    const result=await run.archive.task(()=>ProofTraceFormula.analyze(n.formula,mode),valid);
    if(!result)return;
    if(!keys.has(result.key))keys.set(result.key,n.id);
    if(result.normalized)normalized++;
    if(performance.now()-stamp>32){
      await new Promise(resolve=>setTimeout(resolve,0));
      stamp=performance.now();
    }
  }
  return {keys,normalized};
}
async function proofView(host,runs,mode,t,open,valid){
  const maps=await Promise.all(runs.map(r=>proofMap(r,mode,valid)));
  if(!valid()||!maps.every(Boolean))return;
  const [x,y]=maps.map(m=>m.keys);
  const groups=[[],[],[]];
  for(const [key,id] of x)groups[y.has(key)?1:0].push([id,y.get(key)]);
  for(const [key,id] of y)if(!x.has(key))groups[2].push([null,id]);
  const counts=groups.map(g=>g.length);
  const both=counts[1],union=counts.reduce((a,b)=>a+b,0);
  const stats={both,union,onlyA:counts[0],onlyB:counts[2],ratio:both/union};
  const label=node("strong",t("证明引用 · 共有 ","Proof ancestry · shared ")+fmt(both)+" / "+fmt(union)+" · "+(100*stats.ratio).toFixed(2)+"%");
  const bar=node("div",undefined,"xp-proof-bar");
  const titles=[t("左轨独有","Left only"),t("双方共有","Shared"),t("右轨独有","Right only")];
  const controls=node("div",undefined,"xp-groups"),panel=node("div",undefined,"xp-witness");
  const buttons=[];
  function pick(k,offset=0){
    buttons.forEach((b,i)=>b.setAttribute("aria-pressed",String(i===k)));
    const items=groups[k],ids=items[offset],rev=++revision;
    const nav=node("div",undefined,"xp-pages");
    const prev=button("‹",()=>pick(k,offset-1)),next=button("›",()=>pick(k,offset+1));
    prev.disabled=!offset;next.disabled=offset+1===items.length;
    nav.append(prev,node("span",fmt(offset+1)+" / "+fmt(items.length)),next);
    panel.replaceChildren(nav);
    ids.forEach((id,i)=>{
      if(!id)return;
      const r=runs[i],n=r.nodes.get(id);
      const link=button(r.header.prover+" · "+id+" ↗",()=>open(r,id),"xp-jump");
      const cell=node("div"),raw=node("code");
      cell.append(link,raw);panel.append(cell);
      r.archive.task(()=>ProofTraceFormula.body(n.formula),()=>valid()&&rev===revision)
        .then(text=>{if(text!=null)raw.title=raw.textContent=text;})
        .catch(err=>{raw.textContent=err.message;});
    });
  }
  let revision=0;
  for(const [i,count] of counts.entries()){
    const title=titles[i]+" "+fmt(count);
    const segment=node("i");
    segment.style.flexGrow=count;segment.title=title;
    bar.append(segment);
    const b=button(title,()=>pick(i));b.disabled=!count;
    controls.append(b);buttons.push(b);
  }
  const note=mode==="structure"?t(" · 回退原文 "," · Text fallback ")+
    fmt(runs.reduce((n,r,k)=>n+r.used.size-maps[k].normalized,0)):"";
  host.replaceChildren(label,bar,controls,panel,node("small",t("从成功结论根逆向追溯，按公式去重。点击编号查看引用链。","Distinct bodies traced from reported proof roots. Open an ID to inspect the citation path.")+note));
  pick(counts[0]?0:counts[2]?2:1);
  return stats;
}
// Work on the compact choice index. A query has a fixed end cursor, even
// if the producer is still running. Missing scores never pass a threshold.
function matchChoice(r,index,filter){
  const row=r.choices[index],n=r.nodes.get(row.id),q=row.queue;
  if(filter.rule && !n.rule.toLowerCase().includes(filter.rule.toLowerCase()))return null;
  const field=filter.field;
  let value;
  if(field==="gap"){
    if(r.header["x-order"]==="separate")return null;
    value=row.step-n.pos+n.ordinal;
  }else if(field==="forced"){
    if(!row.forced)return null;
  }else if(field==="proof"){
    if(!r.used?.has(row.id))return null;
  }else if(field!=="all"){
    if(!["score","rank","size"].includes(field))return null;
    value=q?.[field];
  }
  if(["gap","score","rank","size"].includes(field)){
    if(!Number.isFinite(value))return null;
    if(filter.threshold!=null){
      const x=filter.threshold;
      if(!(filter.op==="ge"?value>=x:filter.op==="le"?value<=x:value===x))return null;
    }
  }
  return {step:row.step,id:n.id,rule:n.rule,queue:q?.name,value};
}
async function findChoices(r,filter,from,end,limit,valid){
  const rows=[];
  let i=from,stamp=performance.now();
  while(i<end&&rows.length<limit&&valid()){
    // Local results make retries idempotent on a cold index page.
    const part=await r.archive.task(()=>{
      const items=[];
      let j=i;
      while(j<Math.min(end,i+512)&&items.length<limit-rows.length){
        const hit=matchChoice(r,j++,filter);
        if(hit)items.push(hit);
      }
      return {items,j};
    },valid);
    if(!part)break;
    rows.push(...part.items);i=part.j;
    if(performance.now()-stamp>24){
      await new Promise(resolve=>setTimeout(resolve,0));
      stamp=performance.now();
    }
  }
  return {rows,next:i};
}
function finder(r,t,open){
  const c=capabilities(r),end=r.choices.length;
  const host=node("section",undefined,"xp-find"),form=node("form",undefined,"xp-tools");
  const metric=node("select"),op=node("select"),threshold=node("input"),rule=node("input");
  metric.setAttribute("aria-label",t("筛选指标","Metric"));
  op.setAttribute("aria-label",t("比较方式","Operator"));
  for(const [key,title,enabled] of [
    ["all",t("全部选择","All choices"),true],["forced",t("实际干预","Overrides"),c.forced],
    ["gap",t("等待步数","Wait steps"),c.timeline],["rank",t("队列排名","Rank"),c.ranks],
    ["score",t("记录评分","Score"),c.scores],["size",t("队列规模","Queue size"),r.observed?.sizes],
    ["proof",t("最终证明引用 · 回看","Proof citation · retrospective"),r.used]
  ])if(enabled)metric.add(new Option(title,key));
  for(const [key,title] of [["ge","≥"],["le","≤"],["eq","="]])op.add(new Option(title,key));
  threshold.type="number";threshold.step="any";threshold.placeholder=t("任意数值","Any value");
  rule.type="search";rule.placeholder=t("规则名包含…","Rule contains…");
  for(const input of [threshold,rule])input.setAttribute("aria-label",input.placeholder);
  const submit=node("button",t("查找决策","Find choices"));
  const results=node("div",undefined,"xp-scroll"),footer=node("div",undefined,"xp-meta");
  form.append(metric,op,threshold,rule,submit);
  host.append(form,results,footer);
  let revision=0;
  const clear=()=>{
    revision++;results.replaceChildren();footer.replaceChildren();
    threshold.disabled=threshold.hidden=op.hidden=["all","forced","proof"].includes(metric.value);
  };
  form.oninput=clear;metric.onchange=clear;clear();
  form.onsubmit=e=>{
    e.preventDefault();
    const filter={field:metric.value,op:op.value,rule:rule.value.trim(),
      threshold:threshold.disabled||threshold.value===""?null:threshold.valueAsNumber};
    const previous=[];
    async function search(from){
      const id=++revision,valid=()=>host.isConnected&&host.closest("dialog")?.open&&revision===id;
      results.replaceChildren();footer.textContent=t("读取选择索引…","Reading choice index…");
      try{
        const {rows,next}=await findChoices(r,filter,from,end,20,valid);
        if(!valid())return;
        const items=table([t("步号","Step"),t("节点","Node"),t("推理规则","Rule"),t("队列","Queue"),t("数值","Value")]);
        for(const row of rows)items.row(button("#"+fmt(row.step),()=>open(r,row.step),"xp-jump"),
          row.id,row.rule,row.queue,row.value==null?"—":String(row.value));
        if(rows.length)results.append(items.el);
        footer.textContent=rows.length?t("已查至 ","Scanned through ")+fmt(next)+" / "+fmt(end):
          t("本段无匹配选择","No matches in this interval");
        if(previous.length)footer.append(button(t("上一页","Previous"),()=>search(previous.pop())));
        if(next<end)footer.append(button(t("下一页","Next"),()=>{previous.push(from);search(next);}));
      }catch(err){if(valid())footer.textContent=err.message;}
    }
    search(0);
  };
  return host;
}
function create({dialog,t,kinds,results,source,select,pair,attach,variant}){
  let batch=null,request;
  function layout(title){
    request?.abort();
    dialog.replaceChildren();
    const bar=node("div",undefined,"xp-header"),label=node("h2",title);
    label.id="lab-title";
    const close=button("×",()=>dialog.close(),"bare icon");
    close.setAttribute("aria-label",t("关闭","Close"));
    bar.append(label,close);dialog.append(bar);
    if(!dialog.open)dialog.showModal();
  }
  function decisions(r){
    layout(t("查找决策","Find choices")+" · "+r.header.problem);
    dialog.append(finder(r,t,select),node("p",t("只检索已收到的选择。等待从节点登记起算，缺失评分不参与筛选。","Searches received choices. Wait starts at registration. Missing scores are excluded.")));
  }
  function coverage(r){
    layout(r.header.problem);
    const c=capabilities(r),list=table([t("来源记录","Source evidence"),r.header.prover]);
    if(c.choices)dialog.append(button(t("查找决策 →","Find choices →"),()=>decisions(r)));
    const none=t("未记录","Not recorded");
    list.row(t("事件类型","Event unit"),kinds()[c.selection]);
    list.row(t("实际选择","Recorded choices"),c.choices===null?none:fmt(c.choices));
    list.row(t("按步还原搜索图","Search graph by step"),c.timeline?t("可用","Available"):t("不可用","Unavailable"));
    for(const [field,label] of [["queues",t("含队列信息","Queue metadata")],["ranks",t("含排名","Ranks")],["scores",t("含评分","Scores")],["forced",t("明确标记干预","Marked overrides")]]){
      const value=c[field];
      list.row(label,c.choices&&value!=null?fmt(value)+" / "+fmt(c.choices):none);
    }
    list.row(t("缺失父节点","Missing parents"),fmt(c.missing_parents));
    list.row(t("证明引用","Proof ancestry"),c.proof==="available"?t("可追溯","Traceable"):
      c.proof==="partial"?t("引用不全","Partial"):none);
    const meta=node("details",undefined,"xp-audit");
    meta.append(node("summary",t("运行条件与来源指纹","Run conditions and fingerprints")));
    const conditions=table([t("字段","Field"),t("来源声明","Recorded value")]);
    for(const [key,value] of Object.entries(audit.controls(r.header)))conditions.row(key,value);
    meta.append(conditions.el);
    dialog.append(list.el,meta,node("p",t("全记录统计。覆盖数仅计算实际提供相应字段的事件。","Whole-record statistics. Counts include only explicitly recorded evidence.")));
  }
  function show(view=batch?"batch":"local"){
    const imported=view==="batch"&&batch;
    const local=imported?[]:source().filter(r=>r.header);
    const rows=imported?batch.runs:local.map(r=>({...snapshot(r),variant:variant(r)}));
    layout(t("实验概览","Experiments"));
    const tools=node("div",undefined,"xp-tools"),error=node("p",undefined,"xp-error");
    error.setAttribute("role","alert");
    function pickFile(label,callback,multiple=false){
      const input=node("input");
      input.type="file";input.multiple=multiple;input.hidden=true;
      const b=button(label,()=>input.click());
      input.onchange=async()=>{
        if(!input.files.length)return;
        b.disabled=true;error.textContent="";
        try{await callback([...input.files]);}
        catch(err){error.textContent=err.message;}
        finally{b.disabled=false;input.value="";}
      };
      tools.append(input,b);
    }
    if(batch)tools.append(button(imported?t("已打开的轨迹","Open traces"):t("查看批量结果","Batch results"),
      ()=>show(imported?"local":"batch")));
    pickFile(t("读取分析 JSON","Open analysis JSON"),async([file])=>{
      request?.abort();
      const data=validate(JSON.parse(await file.text()));
      if(!dialog.open||!tools.isConnected)return;
      batch=data;show("batch");
    });
    if(imported){
      tools.append(button(t("移除摘要","Clear summary"),()=>{batch=null;show("local");},"bare"));
    }
    dialog.append(tools,error);
    if(!rows.length){
      dialog.append(node("p",t("导入轨迹，或用命令行生成可复核的批量结果。","Import traces or generate a batch report from the command line.")),
        node("code","prooftrace analyze --pair a.jsonl b.jsonl --mode structure -o analysis.json"));
      return;
    }
    const needle=node("input");
    needle.type="search";needle.placeholder=t("按题目、证明器、结果筛选","Filter problem, prover or status");
    needle.setAttribute("aria-label",needle.placeholder);tools.prepend(needle);
    const label=r=>r.status==="invalid"?t("无效记录","Invalid"):r.status==="incomplete"?t("未结束","Incomplete"):
      Object.hasOwn(results(),r.status)?results()[r.status]:r.status;
    const meta=node("div",undefined,"xp-meta"),list=node("div",undefined,"xp-scroll");
    let marked=null,offset=0;
    const size=30;
    if(imported){
      const headline=node("p",t("外部摘要，尚未复核原文件 · ","Imported summary, sources unverified · ")+
        (batch.mode==="exact"?t("原文","Text"):t("结构","Structure"))+
        t("。点击行后选择原文件，核对 SHA-256 再打开。"," · Select original files when prompted. SHA-256 is checked before replay."));
      dialog.append(headline);
    }
    const choose=(indices)=>{
      request?.abort();
      const token=request=new AbortController();
      const valid=()=>!token.signal.aborted&&dialog.open&&tools.isConnected;
      const expected=indices.map(i=>rows[i]);
      const input=node("input");
      input.type="file";input.multiple=indices.length>1;
      input.onchange=async()=>{
        if(!input.files.length)return;
        try{
          error.textContent=t("正在核对来源…","Checking sources…");
          if(!valid())return;
          await attach(expected,[...input.files],batch.mode,valid,token.signal,progress=>{
            if(valid())error.textContent=progress;
          });
        }catch(err){if(valid())error.textContent=err.message;}
      };
      error.textContent=expected.map(r=>r.source).join(" · ");
      input.click();
    };
    function paint(){
      list.replaceChildren();meta.replaceChildren();
      const query=needle.value.trim().toLowerCase();
      const filtered=rows.map((r,i)=>({r,i})).filter(({r})=>
        [r.problem,r.prover,r.source,r.variant,r.selection,r.status,label(r)].join(" ").toLowerCase().includes(query));
      const totals=new Map();
      for(const {r} of filtered)totals.set(label(r),(totals.get(label(r))||0)+1);
      meta.append(node("b",fmt(filtered.length)+t(" 条记录"," runs")));
      for(const [name,n] of totals)meta.append(node("span",name+" "+fmt(n)));
      const name=t("问题 / 来源","Problem / Source");
      const items=table([name,t("结果","Status"),t("选择事件","Choices"),t("证明节点 / 登记","Proof / nodes"),
        t("最长等待","Max wait"),t("排名 / 评分覆盖","Rank / score"),t("复核","Review")]);
      list.append(items.el);
      for(const {r,i} of filtered.slice(offset,offset+size)){
        const c=r.capabilities;
        const title=node("div"),sub=node("small",[r.prover,r.variant||r.source].filter(Boolean).join(" · "));
        const text=r.problem||r.source;
        if(r.status==="invalid"){
          title.append(node("b",text),node("small",r.error||""));
        }else title.append(button(text,()=>imported?choose([i]):select(local[i]),"xp-jump"),sub);
        const choices=c?.choices==null?t("无记录","Unrecorded"):fmt(c.choices)+" "+kinds()[c.selection];
        const proof=r.proof?fmt(r.proof.nodes):"—";
        let wait=fmt(r.wait_steps?.max);
        if(!imported && local[i].observed?.longest)
          wait=button(wait+" ↗",()=>select(local[i],local[i].observed.longest.step),"xp-jump");
        const controls=node("div");
        if(!imported&&rows.length>1){
          const other=marked!==null && marked!==i;
          const b=button(other?t("设为右轨","Pair right"):i===marked?t("取消","Cancel"):t("设为左轨","Set left"),()=>{
            if(other){pair(local[marked],local[i]);return;}
            marked=i===marked?null:i;paint();
          });
          b.setAttribute("aria-pressed",String(marked===i));controls.append(b);
        }else if(imported&&r.trace_sha256){
          const code=node("code",r.trace_sha256.slice(0,8));
          code.title=r.trace_sha256;controls.append(code);
        }else if(!imported)controls.append(button(t("来源","Evidence"),()=>coverage(local[i])));
        const tr=items.row(title,label(r),choices,proof+" / "+fmt(r.nodes),wait,
            c?.choices?fmt(c.ranks)+" / "+fmt(c.scores):"—",controls);
        tr.dataset.status=r.status;
      }
      if(filtered.length>size){
        const prev=button("‹",()=>{offset-=size;paint();}),next=button("›",()=>{offset+=size;paint();});
        prev.disabled=offset===0;next.disabled=offset+size>=filtered.length;
        meta.append(prev,node("span",fmt(offset+1)+"–"+fmt(Math.min(filtered.length,offset+size))),next);
      }
    }
    needle.oninput=()=>{offset=0;paint();};
    dialog.append(meta,list);
    paint();
    dialog.append(node("p",t("等待按登记后到本次选择前经过的其他选择计。排名与评分分别显示记录条数。破折号表示不可得。","Wait counts intervening choices since registration. Rank and score counts show coverage. A dash indicates unavailable data.")));
    if(imported && batch.pairs.length){
      const h=node("h3",fmt(batch.pairs.length)+t(" 组指定对照"," specified pairs"));
      dialog.append(h);
      const wrap=node("div",undefined,"xp-scroll");
      const pairs=table([t("左右来源","Paired sources"),t("条件","Controls"),t("首次分歧","First split"),t("同位匹配","Matches"),t("选句重合","Choice Jaccard"),t("证明共有 / 并集","Proof intersection / union")]);
      const more=button(t("更多对照","More pairs"),()=>next());
      let i=0;
      function next(){
        const stop=Math.min(i+size,batch.pairs.length);
        for(;i<stop;i++){
          const p=batch.pairs[i],title=rows[p.left].source+" ⇄ "+rows[p.right].source;
          const aligned=p.alignment==="aligned";
          const reason=p.alignment==="selection_mismatch"?t("单位不同","Different units"):
            p.alignment==="invalid"?t("无效","Invalid"):t("缺少选择","No choices");
          pairs.row(p.alignment==="invalid"?title:button(title,()=>choose([p.left,p.right]),"xp-jump"),
            status(t,p.audit?.status),aligned?(p.first_divergence?"#"+fmt(p.first_divergence):t("未分歧","No split")):reason,
            aligned?fmt(p.same)+" / "+fmt(p.count):"—",aligned?(100*p.jaccard).toFixed(2)+"%":"—",
            p.proof_overlap?fmt(p.proof_overlap.both)+" / "+fmt(p.proof_overlap.union):"—");
        }
        more.hidden=i===batch.pairs.length;
      }
      next();wrap.append(pairs.el);dialog.append(wrap,more);
    }
  }
  dialog.onclose=()=>{if(!dialog.open){request?.abort();dialog.replaceChildren();}};
  return {show,coverage,decisions};
}
const api={matchChoice,findChoices,agrees,proofView,observe,capabilities,comparison,snapshot,validate,create,auditPanel,coverageLabel};
if(typeof module!=="undefined"&&module.exports)module.exports=api;
else globalThis.PTExperiments=api;
})();
