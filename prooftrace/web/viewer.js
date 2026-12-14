(() => {
"use strict";
const $ = id => document.getElementById(id);
const make = (tag, cls, text) => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
};
function button(label, action, cls = "") {
  const b = make("button", cls, label);
  b.onclick = action;
  return b;
}
const languageKey="prooftrace.language";
const languageCode=value=>value==="en"?"en":/^zh(?:-cn)?$/i.test(value||"")?"zh":null;
function initialLanguage() {
  const explicit=languageCode(new URLSearchParams(location.search).get("lang"));
  if(explicit)return explicit;
  try{return languageCode(localStorage.getItem(languageKey))||"en";}
  catch(_){return "en";}
}
let en=initialLanguage()==="en";
const t = (zh, english) => en ? english : zh;
const roles = () => ({
  input:t("已知","Given"), goal:t("目标 / 假设","Goal / assumption"),
  derived:t("推得","Derived"), contradiction:t("矛盾","Conflict")
});
const results = () => ({
  proved:t("已证明","Proved"), unsatisfiable:t("不可满足","Unsatisfiable"),
  satisfiable:t("可满足","Satisfiable"),timeout:t("超时","Timed out"),
  unknown:t("未知","Unknown"),cancelled:t("已取消","Cancelled"),error:t("运行出错","Run error")
});
const kinds = () => ({given:t("选句","given clause"),activation:t("激活","activation"),
  decision:t("决策","decision"),none:t("无选择记录","no selections")});
const clip = (s, n=44) => s.length>n ? s.slice(0,n)+"…" : s;
const wireString = s => typeof s==="string" && !/[\ud800-\udfff]/u.test(s);
const isText = s => wireString(s) && /[^\s\u001c-\u001f\u0085]/u.test(s);
function portable(value) {
  if(value===null || typeof value==="boolean")return true;
  if(typeof value==="number")return Math.abs(value)<=Number.MAX_SAFE_INTEGER;
  if(Array.isArray(value))return value.every(portable);
  if(typeof value==="object")return Object.keys(value).every(k=>wireString(k)&&portable(value[k]));
  return wireString(value);
}
function extensions(record) {
  for(const k in record){
    if(k.startsWith("x-") && (!isText(k.slice(2)) || !portable(record[k])))return false;
  }
  return true;
}
function notice(msg="") {
  $("alert").hidden = !msg;
  $("alert").textContent = msg;
}
function demand(ok, message) { if(!ok) throw Error(message); }
const reading=window.ProofTraceReading;
const note=(event,key)=>reading.note(event,key,en);
function trace(demo="") {
  const archive=new PTArchive.Archive({
    enabled:!demo&&new URLSearchParams(location.search).get("history")!=="memory"
  });
  const storage=new PTStream.Storage(archive);
  const r={demo,archive,storage,log:[],nodes:new Map(),order:[],choices:[],byId:new PTStream.Lists(),forced:[],edgeCount:0,
    children:new PTStream.Successors(storage),inputs:[],coordinates:[],inferences:[],unknown:new Set(),end:null,header:null,broken:false};
  if(archive.enabled)r.tier=new PTTier.Tier(r);
  r.flow=new PTStream.Flow(r);
  return r;
}
function ingest(run, e) {
  const {log,nodes,choices,children,unknown,byId,order} = run;
  const pos = log.length, wire=e;
  const check = (ok,why) => demand(ok,t("事件 ","Event ")+(pos+1)+" · "+why);
  check(e && typeof e==="object" && !Array.isArray(e) && !run.end,"invalid event or record after finish");
  check(extensions(e), t("扩展字段无效，大数请用字符串","Invalid extension. Use strings for large numbers."));
  if ("schema" in e) check(e.schema==="prooftrace/v1",t("不支持该版本，需要 prooftrace/v1","Unsupported schema, expected prooftrace/v1"));
  if ("at_ms" in e) check(Number.isFinite(e.at_ms) && e.at_ms>=0,"at_ms");
  if (!pos) {
    check(e.type==="start" && e.schema==="prooftrace/v1",t("需要 prooftrace/v1 格式的 JSONL","expected prooftrace/v1 JSONL"));
    check(isText(e.prover) && isText(e.problem) && ["proof","search"].includes(e.mode) &&
      Object.hasOwn(kinds(),e.selection) && isText(e.selection) && (e.mode!=="proof" || e.selection==="none"),"invalid start");
    run.header=e;
  } else if (e.type==="node") {
    check(isText(e.id) && !nodes.has(e.id) && isText(e.formula) && isText(e.rule) &&
      isText(e.role) && Object.hasOwn(roles(),e.role) && (!("label" in e)||isText(e.label)) &&
      Array.isArray(e.parents) && e.parents.every(p=>isText(p) && p!==e.id),"invalid or duplicate node");
    const {node,record}=run.storage.node(run,e,pos);
    e=record;
    nodes.set(e.id,node);
    unknown.delete(e.id);
    order.push(node);
    if(node.role==='input'||node.role==='goal'){
      run.inputs.push(node);
      PTSemantics.indexInput(run.coordinates,node,wire.formula);
    }else run.inferences.push(node);
    for (const id of node.parents) {
      if (!nodes.has(id)) unknown.add(id);
    }
    children.append(node);
    run.edgeCount=node.edges;
    if(run.flow&&!run.flow.append(node))run.flow=null;
  } else if (e.type==="select") {
    check(run.header.selection!=="none" && nodes.has(e.id) && Number.isSafeInteger(e.step) && e.step===choices.length+1 &&
      (!("forced" in e) || typeof e.forced==="boolean") &&
      ["formula","reason"].every(k=>!(k in e)||isText(e[k])),"invalid selection / step");
    if ("queue" in e) {
      const q=e.queue;
      check(q && typeof q==="object" && !Array.isArray(q) && extensions(q) && (!("name" in q)||isText(q.name)) &&
        (!("score" in q)||Number.isFinite(q.score)) &&
        ["size","rank"].every(k=>!(k in q)||(Number.isSafeInteger(q[k])&&q[k]>0)) &&
        !(q.rank>q.size),"invalid queue");
    }
    if(run.tier){
      run.tier.prepare(e);
      e=run.tier.choose(e,nodes.get(e.id),pos);
    }else{
      e=run.storage.choice(run,e,pos);
      choices.push(e);
      if(e.forced)run.forced.push(e);
      byId.add(e.id,e);
    }
    run.lastChoice=e;
    run.flow?.select(nodes.get(wire.id),pos);
    PTEvolution.record(run,wire,nodes.get(wire.id));
  } else {
    check(e.type==="finish" && isText(e.status) && Object.hasOwn(results(),e.status) &&
      (!("root" in e)||nodes.has(e.root)) && (!("detail" in e)||wireString(e.detail)),"invalid finish");
    run.end=e;
    analyze(run);
    if(e.root && ["proved","unsatisfiable"].includes(e.status)) {
      const proof=PTContribution.index(run);
      if(proof&&!proof.missing){
        run.used=proof.used;
        run.support=run.inputs.filter(n=>run.used.has(n.id));
      }
    }
  }
  PTExperiments.observe(run,wire);
  run.archive.add(wire);
  if(run.tier){
    run.tier.total++;
    if(run.end)run.tier.finish();
  }else log.push(e);
  if(pos && pos%4096===0)run.flow?.checkpoint(pos);
}
async function ingestBatch(r,events){
  for(const event of events){
    if(r.tier&&event?.type==="finish"&&(!r.flow||event.root)){
      // A proof may refer to any earlier node. Keep the graph available
      // through cycle validation and the complete ancestry walk.
      await r.tier.pool.withPages(r.tier.graph.blocks,()=>ingest(r,event));
    }else{
      try{ingest(r,event);}
      catch(e){
        if(!(e instanceof PTArchive.Miss))throw e;
        await r.archive.task(()=>ingest(r,event));
      }
    }
  }
}
async function importRun(run,file,onProgress,signal){
  let batch=[];
  async function drain(){
    const rows=batch;batch=[];
    if(rows.length)await ingestBatch(run,rows);
    const pending=run.archive.pressure();
    if(pending)await pending;
  }
  const info=await ProofTraceIO.read(file,event=>batch.push(event),onProgress,{signal,drain});
  await drain();return info;
}
// Number of visible entries in a chronological index, even on very large runs.
function countAt(list,pos) {
  let a=0,b=list.length;
  while(a<b) {
    const mid=Math.floor((a+b)/2);
    if(list[mid].pos<=pos) a=mid+1;
    else b=mid;
  }
  return a;
}
function analyze(run) {
  const report=run.flow && run.order.length>32768 ? run.flow.analysis() : ProofTraceAtlas.analyze(run);
  demand(!report.cyclic,t("循环引用，涉及节点 ","Cyclic parent references at ")+report.cycleId);
  run.analysis=report;
}
function readRun(records,demo="") {
  const run=trace(demo);
  for(const event of records) ingest(run,event);
  demand(run.end,"Missing finish");
  return run;
}
// Nothing is opened implicitly from the optional example catalog.
const runs=[], examples=window.PROOF_SAMPLES||{};
const gallery=PTGallery.prepare(window.PROOF_COLLECTION,examples);
const runtime=window.PTRuntime?.connect({t,notice,results,review(id){
  const dialog=$("example-picker");
  if(dialog.open)dialog.close();
  openSource(id,new URLSearchParams());
  window.scrollTo(0,0);
},opened(info,peer){
  const dialog=$("example-picker");
  if(dialog.open)dialog.close();
  notice();
  sources.set(info.id,info);
  const option=new Option(sourceOption(info),info.id);
  option.title=info.id;
  const picker=$("sources");
  picker.add(option,Math.min(1,picker.options.length));picker.hidden=false;
  openSource(info.id,new URLSearchParams(),{peer});
  window.scrollTo(0,0);
}});
function renderGallery(modal=false){
  const available=!!gallery.rows.length;
  $("examples").hidden=!available;
  if(!available)return;
  $("examples").textContent=runtime?t("选题","Problems"):t("示例","Examples");
  $("empty").classList.add("has-gallery");
  const dialog=$("example-picker"),host=$("gallery");
  (modal?dialog:$("empty")).append(host);
  const close=()=>dialog.close();
  PTGallery.render(host,gallery,{t,kinds:kinds(),results:results(),
    close:modal?close:null,
    save:input=>download(new Blob([input.text],{type:"text/plain;charset=utf-8"}),input.file),
    open:(first,second,step)=>{
      if(dialog.open)close();
      notice();
      change(sample(first),{step});
      if(second){matchMode="structure";openPair(current,sample(second));}
      window.scrollTo(0,0);
    }
  });
  runtime?.gallery(host,gallery);
  if(!runtime&&location.protocol==="file:"){
    const tip=make("details","eg-tip");
    tip.append(make("summary","",t("怎样现场证明？","How to run a prover")),
      make("span","",t("当前文件用于回放。打开 Proof Trace 桌面应用，或在安装工具包后运行 ",
        "For a new run, open the Proof Trace desktop app or install the package and run ")),
      make("code","","prooftrace workbench --open"));
    host.append(tip);
  }
}
function openGallery(){
  if(current){
    player.freeze();
    renderGallery(true);
    $("example-picker").showModal();
  }else $("gallery").querySelector("input")?.focus();
  if(runtime)refreshReceipts();
}
$("example-picker").onclose=()=>{if(!$("example-picker").open)renderGallery();};
$("examples").onclick=openGallery;
function sample(key) {
  if(!key||!Object.hasOwn(examples,key))return;
  const problem=examples[key][0].problem;
  for(const [name,records] of Object.entries(examples)){
    if(records[0].problem===problem&&!runs.some(r=>r.demo===name))runs.push(readRun(records,name));
  }
  return runs.find(r=>r.demo===key);
}
function peers(r) {
  const hash=r?.source&&runtime&&sources.get(r.source)?.input_sha256;
  if(hash)return runs.filter(x=>x===r||!x.demo&&x.header?.["x-experiment"]?.input_sha256===hash);
  return runs.filter(x=>r?.demo?x.demo&&x.header.problem===r.header.problem:!x.demo);
}
const embedded=$("embedded");
const reports=embedded?JSON.parse(embedded.textContent).map((records,i)=>{
  const run=readRun(records);
  run.filename="Report "+(i+1);
  return run;
}):[];
if(embedded){embedded.textContent="";embedded.remove();}
runs.unshift(...reports);
// An embedding may provide a pinned local event reader. Standalone reports
// contain no reader, and never make requests based on a query parameter.
const sourceId=(window.PTWorkbench||runtime) && new URLSearchParams(location.search).get("run_id");
let live=document.documentElement.dataset.stream==="on" ? trace() : null;
if(live) runs.unshift(live);
let current=runs[0], at=Math.max(0,(current?.log.length||0)-1), focusId, follow=!!live;
let compare=false, left=current, right=runs[1], formulaMode=false, decisionPage=0;
const endOf = r=>Math.max(0,r.log.length-1);
const currentRoot = (r,pos) => r.log[pos]?.root || r.log[pos]?.id || (r.log[pos]?.type==="finish" && r.choices.at(-1)?.id) || r.order[countAt(r.order,pos)-1]?.id;
const variant=r=>note(r.header,"variant")||(typeof r.header?.["x-variant"]==="string"?r.header["x-variant"]:"");
const tabsLabel = r => r.sourceLabel || (reports.includes(r)&&(variant(r)||
  (reports.filter(x=>x.header.problem===r.header.problem).length===1?clip(titleOf(r),28):""))) || (r===live ? t("接入","Stream")+" · "+(r.header?.prover||"…") :
  r.demo ? r.header.prover : r.header.prover+" · "+(r.filename||r.header.problem));
const role = (r,n) => note(n,"role")==="goal" && n.role==="input" ? "goal" : n.role;
const caption = (r,n) => reading.caption(n,en);
const story = (r,n) => reading.story(n,en);
function titleOf(r) {
  const digest=r.source&&r.header?.["x-experiment"]?.input_sha256;
  const example=gallery.byKey.get(r.demo)||(digest&&gallery.rows.find(row=>row.item.input.sha256===digest)?.item);
  if(example)return example.id+" · "+t(...example.title);
  if(note(r.header,"title")) return note(r.header,"title");
  const p=r.header?.problem;
  if(!p) return t("等待证明器传来数据","Waiting for events");
  return p;
}
function activeSelection(r,id,pos) {
  if(!compare && r===current && inspected && inspected.id===id && inspected.pos<=pos)return inspected;
  if(r.tier)return r.tier.latest(id,pos);
  const list=r.byId.get(id)||[];
  return list[countAt(list,pos)-1];
}
function nodeTitle(r,n,action) {
  if(formulaMode) return action?.formula||n.formula;
  if(action?.formula && action.formula!==n.formula && !note(n,"label") && !n.label)
    return reading.caption({...n,formula:action.formula},en);
  return caption(r,n);
}

function graphSubset(r,pos,id) {
  const total=countAt(r.order,pos);
  const center=r.nodes.get(id);
  // Pack each clause as close as possible to the conclusions that depend on it.
  if(total<=24) {
    const depths=new Map(), pending=new Map(), ready=[];
    const all=r.order.slice(0,total);
    for(const n of all) {
      const degree=countAt(r.children.get(n.id)||[],pos);
      pending.set(n.id,degree);
      if(!degree) ready.push(n);
      depths.set(n.id,0);
    }
    for(let i=0;i<ready.length;i++) {
      const n=ready[i];
      for(const p of n.parents) if(pending.has(p)) {
        depths.set(p,Math.max(depths.get(p),depths.get(n.id)+1));
        pending.set(p,pending.get(p)-1);
        if(!pending.get(p)) ready.push(r.nodes.get(p));
      }
    }
    const layers=[];
    for(const n of all) (layers[depths.get(n.id)]??=[]).push(n);
    if(ready.length===total && layers.length<=5 && layers.every(l=>l.length<=5)) {
      // Keep premises adjacent in the same order as the conclusions they feed.
      for (let i=1;i<layers.length;i++){
        const order=new Map();
        layers[i-1].forEach((n,j)=>n.parents.forEach(p=>order.set(p,j)));
        layers[i].sort((a,b)=>(order.get(a.id)??99)-(order.get(b.id)??99));
      }
      return {layers:layers.reverse(),total,local:false};
    }
  }
  const parents=[];
  for(const p of center?.parents||[]) {
    if(r.nodes.get(p)?.pos<=pos) parents.push(r.nodes.get(p));
    if(parents.length>=5) break;
  }
  const kids=(r.children.get(id)||[]).slice(0,5).filter(n=>n.pos<=pos && !parents.includes(n));
  return {layers:[parents,center?[center]:[],kids].filter(l=>l.length),total,local:true};
}
function svgElement(tag,attrs) {
  const el=document.createElementNS("http://www.w3.org/2000/svg",tag);
  for(const [key,value] of Object.entries(attrs)) el.setAttribute(key,value);
  return el;
}
let serial=0;
// Vertical layout can change the observed height. Write outside the
// observer delivery cycle and use only the already committed edge list.
const resize=new ResizeObserver(entries=>requestAnimationFrame(()=>{
  for(const {target} of entries)if(target.isConnected)target.draw?.();
}));
function graph(box,r,pos,id,onPick) {
  const {layers,total,local}=graphSubset(r,pos,id);
  const area=make("div","graph");
  box.replaceChildren(area);
  if (!total) {
    area.classList.add("empty");
    area.textContent=r.end && pos===endOf(r) ? t("没有推导节点","No derivations") :
      t("等待第一条事实…","Waiting for the first statement…");
    return "";
  }
  const svg=svgElement("svg",{"aria-hidden":"true"});
  const prefix="head"+(++serial);
  const coords=new Map();
  area.append(svg);
  for(const list of layers) {
    const layer=make("div","layer");
    for(const n of list) {
      const selected=n.id===id;
      const b=button("",()=>onPick(n.id),"node "+role(r,n)+(selected?" active":""));
      const choice=activeSelection(r,n.id,pos);
      if(highlight && r.used && pos===endOf(r) && !r.used.has(n.id)) {
        b.classList.add("sidebranch");
        b.setAttribute("aria-description",t("未连到结论","Outside the result ancestry"));
      }
      b.title=n.id+" · "+(choice?.formula||n.formula);
      b.setAttribute("aria-pressed",String(selected));
      b.append(make("small","",n.id+(choice?"  ·  "+kinds()[r.header.selection]+" "+choice.step:"")),
        make("strong","",clip(nodeTitle(r,n,choice),92)));
      coords.set(n.id,{n,b,parents:Array.from(n.parents)});
      layer.append(b);
    }
    area.append(layer);
  }
  area.draw=()=>{
    if(!area.isConnected) return;
    const vertical=area.clientWidth < Math.max(610,layers.length*149) || layers.some(l=>l.length>3) && area.clientWidth<720;
    area.classList.toggle("vertical",vertical);
    svg.replaceChildren();
    const colors=["#8b9db8","#2558b6"];
    const defs=svgElement("defs",{});
    colors.forEach((color,i)=>{
      const m=svgElement("marker",{id:prefix+i,markerWidth:6,markerHeight:6,refX:5,refY:3,orient:"auto"});
      m.append(svgElement("path",{d:"M0 0 L6 3 L0 6Z",fill:color}));
      defs.append(m);
    });
    svg.append(defs);
    const origin=svg.getBoundingClientRect();
    for(const entry of coords.values()) entry.rect=entry.b.getBoundingClientRect();
    for(const {n,rect:b,parents} of coords.values()) for(const p of parents) {
      const a=coords.get(p)?.rect;
      if(!a) continue;
      const hot=Number(id===p||id===n.id);
      const x= (vertical?a.left+a.width/2:a.right)-origin.left;
      const y= (vertical?a.bottom:a.top+a.height/2)-origin.top;
      const X= (vertical?b.left+b.width/2:b.left-3)-origin.left;
      const Y= (vertical?b.top-3:b.top+b.height/2)-origin.top;
      const u=(x+X)/2,v=(y+Y)/2;
      const d="M"+x+" "+y+" C"+(vertical?[x,v,X,v,X,Y]:[u,y,u,Y,X,Y]).join(" ");
      svg.append(svgElement("path",{d,fill:"none",stroke:colors[hot],"stroke-width":hot?2.1:1.55,
        "marker-end":"url(#"+prefix+hot+")"}));
    }
  };
  // Measuring between panels would recompute every edge twice on a seek.
  resize.observe(area);
  const edges=r.order[total-1].edges;
  const missing=pos===endOf(r)?r.unknown.size:0;
  return (local?t("局部 "+coords.size+" / ","Local "+coords.size+" / "):"")+total+t(" 节点"," nodes")+" · "+edges+
    t(" 条引用"," references")+(missing?" · "+missing+t(" 个父节点缺失"," missing parents"):"");
}

function explain(r,pos,id,onPick,box=$("detail")) {
  box.replaceChildren();
  const n=r.nodes.get(id), event=r.log[pos];
  const done=event?.type==="finish";

  const badge=make("div","row");
  if(n) badge.append(make("span","chip "+role(r,n),roles()[role(r,n)]),make("b","mono",id));
  if(done && !r.broken && id===event.root && r.used) badge.append(make("small","",t("记录的结论","Reported result")));
  if(done && !r.used) badge.append(make("small","",t("仅查看节点","Inspecting a node")));
  if(r.broken) badge.append(make("small","",t("输入异常","Input error")));
  box.append(badge);
  if(!n) {
    box.append(make("h2","",done ? results()[event.status] : t("从事实出发","Start with the facts")),
      make("p","",done?overview(r):t("节点代表一个说法。沿箭头看它和哪些说法一起推导出了新结论。","Follow the arrows from statements to consequences.")));
    return;
  }
  const action=activeSelection(r,id,pos);

  box.append(make("h2","",clip(nodeTitle(r,n,action),100)),make("p","",story(r,n)));
  if(done && r.used && !r.used.has(id)) box.append(make("small","",t("已记录的结论没有引用这个分支。","No recorded path from this branch to the result.")));
  if(action) {
    const q=action.queue, info=[];
    info.push(kinds()[r.header.selection]+" #"+action.step);
    if(action.forced) info.push(t("干预","Forced"));
    if(q?.name) info.push(q.name);
    if(q?.size) info.push(q.size+t(" 个候选"," candidates"));
    if(q?.rank) info.push(t("排名 ","Rank ")+q.rank);
    if(q?.score!==undefined) info.push(t("评分 ","Score ")+q.score);
    if(action.at_ms!==undefined) info.push(action.at_ms+" ms");
    box.append(make("div","eyebrow",info.join(" · ")));
    const reason=note(action,"reason")||action.reason;
    box.append(make("p","note",reason||t("日志未说明选择依据。","No reason recorded.")));
  }
  box.append(make("hr"));
  function showFormula(title,text) {
    const part=make("div");
    part.append(make("h3","",title),make("pre","formula",text));
    box.append(part);
  }
  const alt=action?.formula && action.formula!==n.formula;
  if(alt) showFormula(t("选中时的公式","Formula when selected"),action.formula);
  showFormula(alt?t("生成时的公式","Formula when generated"):t("完整公式","Full formula"),n.formula);
  box.append(make("div","rule",t("来源 / 规则  ·  ","Source / rule  ·  ")+n.rule));
  function links(label,length,getId) {
    if(!length) return;
    const row=make("div","row");
    row.append(make("small","",label+" "+length));
    let shown=0;
    function more(){
      const stop=Math.min(shown+10,length);
      while(shown<stop) {
        const k=getId(shown), linked=r.nodes.get(k);
        if(linked?.pos<=pos) {
          const b=button(k,()=>onPick(k),"link "+role(r,linked));
          b.title=caption(r,linked);
          row.append(b);
        } else row.append(make("small","",k+t("（未见）"," (missing)")));
        shown++;
      }
      if(shown<length) {
        const expand=button("+10",()=>{expand.remove();r.archive.task(more,()=>row.isConnected).catch(historyFailure);},"bare");
        row.append(expand);
      }
    }
    more();
    box.append(row);
  }
  links(t("依据","From"),n.parents.length,i=>n.parents[i]);
  const kids=r.children.get(id)||[];
  links(t("推向","To"),countAt(kids,pos),i=>kids[i].id);
  if(!compare && !done && r.end && pos<endOf(r)) {
    box.append(button(t("看它后来的去向 →","See later consequences →"),()=>{
      at=endOf(r);
      decisionPage=Math.max(0,Math.ceil(r.choices.length/10)-1);
      pick(n.id);
    },"bare"));
  }
  if(!compare && action && action.pos!==pos) {
    box.append(button(t("回到处理它的时刻","Jump to its selection")+" #"+action.step,()=>move(action.pos),"bare"));
  }
  if(done && event.detail) box.append(make("small","",event.detail));
}

let player;
function stop(){player?.stop();}
function move(pos,manual=true) {
  inspected=null;
  if(manual)player.hold();
  at=Math.max(0,Math.min(endOf(current),pos));
  focusId=undefined;
  decisionPage=Math.max(0,Math.floor((countAt(current.choices,at)-1)/10));
  render();
}
function pick(id,record) {
  inspected=record?.type==="select"?record:null;
  stop(); follow=false;
  focusId=id;
  const chosen=inspected||(!current.tier?activeSelection(current,id,at):null);
  if(chosen)decisionPage=Math.floor((chosen.step-1)/10);
  else if(current.tier)current.pageFor=id;
  render();
}
function change(r,{initial=false,step}={}) {
  stop();
  if(current!==r||compare&&runtime&&r?.source) {
    if(!importing)$("loading").hidden=true;
    // Only change the URL on an explicit switch. Preserve the initial deep link.
    if(!initial && (window.PTWorkbench||runtime) && (current?.source||r?.source) && location.protocol!=="file:") {
      const url=new URL(location.href);
      url.search=new URLSearchParams({...(r?.source?{run_id:r.source}:{}),lang:en?"en":"zh"});
      history.replaceState(null,"",url);
    }
  }
  if(!r){
    current=left=right=inspected=pairFocus=null;
    compare=follow=expanded=false;
    $("search").value="";
    render();return;
  }
  PTScales.reset(r);PTLens.reset(r);PTResearch.reset(r);
  pairFocus=null;
  left=r;right=peers(r).find(x=>x!==r);
  compare=false;
  current=r;
  if(r.source)live=r;
  $("search").value="";
  follow=current===live;
  if(step&&r.demo&&r.choices[step-1]){
    PTScales.open(r,new URLSearchParams({scale:"step"}),()=>{});
    move(r.choices[step-1].pos,false);return;
  }
  const preferred=r.tier&&r.tier.pool.evicted?null:PTProfile.recommendedChoice(r);
  if(preferred) {
    at=endOf(current);focusId=preferred.id;inspected=preferred;
    decisionPage=Math.floor(((inspected?.step||1)-1)/10);render();
  } else if(follow&&!r.end)followTail(r);
  else move(endOf(r),false);
}
function decisions(r,pos,box) {
  const isProof=r.header?.mode==="proof";
  const total=countAt(r.choices,pos);
  const line=make("div","row");
  const title=isProof?t("只有证明结构","Proof structure only"):
    t("实际处理顺序","Processing order")+" · "+total+" "+(kinds()[r.header?.selection]||"");
  line.append(make("h2","",title));
  box.replaceChildren(line);
  const info={
    given:t("证明器从候选中选了一条继续推理。点击任一步，回到它被选中的时刻。","A clause was chosen for processing. Click a step to rewind."),
    activation:t("激活表示这条子句开始参与推理。点击任一步，查看当时的图和公式。","Activation lets a clause participate in reasoning. Select a step to see the graph and formula at that time."),
    decision:t("点击决策查看发生时的推导图。","Click a decision to visit that point in the trace."),
    none:t("记录中没有选句事件。","No selections recorded.")
  };
  box.append(make("p","",r.header?.["x-order"]==="separate"?
    t("点选任一步，在完整图上定位这次选择。各节点生成的先后未知。","Pick a step to locate it on the full graph. Node creation order is unknown."):isProof?t("箭头来自证明文件的引用。播放按文件顺序展开，无法还原实际搜索顺序。","Arrows follow proof references. File order cannot recover search order."):info[r.header?.selection]||""));
  if(!total) return;
  const forced=countAt(r.forced,pos);
  if(forced) {
    const jump=make("div","row shortcuts");
    jump.append(make("small","",t("实际干预","Interventions")+" · "+forced));
    for(const s of r.forced.slice(Math.max(0,forced-6),forced)) {
      jump.append(button("#"+s.step+" · "+s.id,()=>{move(s.pos);$("stage").scrollIntoView({block:"center"});},"link goal"));
    }
    box.append(jump);
  }
  const page=Math.min(decisionPage,Math.ceil(total/10)-1);
  if(total>10) {
    const pager=make("div","row");
    const jump=make("input");
    jump.type="number";jump.min=1;jump.max=total;jump.value=page*10+1;
    jump.setAttribute("aria-label",t("选择步号","Selection step"));
    const go=()=>{
      const choice=r.choices[Number(jump.value)-1];
      if(choice && choice.pos<=pos) {move(choice.pos); $("stage").scrollIntoView({block:"center"});}
    };
    jump.onkeydown=e=>{if(e.key==="Enter") go();};
    const prev=button("‹",()=>{decisionPage=page-1;render();},"icon bare");
    const next=button("›",()=>{decisionPage=page+1;render();},"icon bare");
    prev.disabled=!page;next.disabled=(page+1)*10>=total;
    pager.append(prev,jump,button(t("跳转","Go"),go),next);
    line.append(pager);
  }
  const list=make("div","steps");
  for(const s of r.choices.slice(page*10,Math.min(total,(page+1)*10))) {
    const n=r.nodes.get(s.id);
    const b=button("",()=>{move(s.pos);$("stage").scrollIntoView({block:"center"});},"step"+(s.id===focusId && s.step===activeSelection(r,s.id,pos)?.step?" on":""));
    if(highlight && r.used && pos===endOf(r) && !r.used.has(s.id)) b.classList.add("sidebranch");
    b.append(make("small","","#"+s.step+" · "+s.id+(s.forced?t(" · 干预"," · Forced"):"")),
      make("span","excerpt",clip(nodeTitle(r,n,s),80)));
    list.append(b);
  }
  box.append(list);
  if(pos===endOf(r) && r.end && !r.broken && r.header["x-order"]!=="separate") {
    ProofTraceView.single(box,r,s=>{move(r.choices[s-1].pos);$("stage").scrollIntoView({block:"center"});},t);
  }
}
let lookupId=0;
function lookup() {
  const token=++lookupId;
  const q=$("search").value.trim().toLowerCase(), results=$("results");
  results.replaceChildren();
  if(!q) return;
  const r=current, limit=countAt(r.order,at);
  let start=0, found=0;
  async function more(){
    let batch=0;
    while(start<limit && batch<15) {
      if(start && !(start%2048)){
        await new Promise(resolve=>setTimeout(resolve,0));
        if(token!==lookupId)return;
      }
      const n=r.order[start++];
      const match=()=>[n.id,n.formula,n.rule,n.label,caption(r,n)].some(x=>x?.toLowerCase().includes(q)) ||
          (r.byId.get(n.id)||[]).some(s=>s.pos<=at && s.formula?.toLowerCase().includes(q));
      let hit;
      try{hit=match();}catch(error){
        if(!(error instanceof PTArchive.Miss))throw error;
        hit=await r.archive.task(match,()=>token===lookupId);
        if(token!==lookupId)return;
      }
      if(!hit)continue;
      const b=button("",()=>{pick(n.id);$("canvas").scrollIntoView({block:"center"});},"result "+role(r,n));
      b.append(make("span","",n.id),make("span","mono excerpt",n.formula));
      results.append(b);
      found++;batch++;
    }
    if(start<limit){
      const next=button(t("更多","More"),()=>{next.remove();more().catch(historyFailure);});
      results.append(next);
    } else if(!found) results.append(make("p","",t("当前回放位置之前没有匹配项。","No matches up to the current event.")));
  }
  more().catch(historyFailure);
}
function overview(r) {
  if(r.broken) return t("数据流异常，不能确认结果。","Input error. Result unconfirmed.");
  if(r.incomplete) return t("记录中断，只有部分数据。","Incomplete trace. Only a prefix is available.");
  return r.end ? note(r.end,"summary")||note(r.end,"result")||reading.outcome(r.end.status,en) : t("等待结果","Awaiting result");
}
function stateLabel(r) {
  return r.broken?t("异常","Error"):r.incomplete?t("不完整","Incomplete"):r.end?results()[r.end.status]:t("接收中","Receiving");
}
let pairFocus, inspected, pairStep, forceAnalysis=false;
let matchMode=(new URLSearchParams(location.search).get("match")||document.body.dataset.match)==="structure"?"structure":"exact";
let highlight=true;
function pairDiagram(host,r,id,pos) {
  const n=r.nodes.get(id);
  if(!n) {host.replaceChildren();return;}
  const ctx=PTSemantics.makeContext(r,n,pos,en,activeSelection(r,id,pos));
  ProofTraceFigure.inline(host,{node:ctx.node,parents:ctx.parents,inputs:ctx.inputs,en,
    step:ctx.selected?.step,context:ctx,origin:r.header.prover+" · "+r.header.problem});
}
function drawPair() {
  const pair=$("pair"),pool=peers(current);
  const twins=make("div","twins");
  const info=t("图按推导关系排列。各证明器的“激活”和“选句”含义不同，次数不能直接比较效率。","Edges describe derivations. Activations and given clauses are different events. Counts do not measure relative speed.");
  const strip=make("div","xp-strip");
  const frame=viewRevision,lanesAtStart=[left,right],matching=matchMode;
  const active=()=>frame===viewRevision&&strip.isConnected&&compare&&
    left===lanesAtStart[0]&&right===lanesAtStart[1]&&matching===matchMode;
  strip.append(PTExperiments.auditPanel(left,right,t));
  pair.replaceChildren(strip,twins);
  const setPick=(side,id)=>{pairFocus={side,id}; render();};
  const side=(r,i)=>{
    const card=make("div","card");
    const top=make("div","summary");
    const select=make("select");
    select.setAttribute("aria-label",i?t("右侧轨迹","Right trace"):t("左侧轨迹","Left trace"));
    for(const x of pool) {
      const opt=make("option","",clip(titleOf(x),46)+" · "+tabsLabel(x));
      opt.selected=x===r;
      opt.disabled=x===(i?left:right);
      select.append(opt);
    }
    select.onchange=()=>{
      if(i) right=pool[select.selectedIndex];else left=pool[select.selectedIndex];
      pairFocus=null;pairStep=null;forceAnalysis=false;
      render();
    };
    const row=make("div","row");
    row.append(select,make("span","eyebrow",stateLabel(r)));
    top.append(row,make("p","",overview(r)));
    const holder=make("div");
    card.append(top,holder);
    twins.append(card);
    const pos=endOf(r);
    const id=pairFocus?.side===i?pairFocus.id:currentRoot(r,pos);
    const count=graph(holder,r,pos,id,key=>setPick(i,key));
    const panel=make("div","pt-panel");
    card.insertBefore(panel,holder);
    if(id) pairDiagram(panel,r,id,pos);
    if(r.choices.length && r.end) PTLens.survey(card,r,en,row=>{change(r);move(row.pos);inspect('lens');});
    const foot=make("div","mapfoot");
    foot.append(make("span","",count+" · "+(r.header?.selection==="none"?t("仅结构","Structure only"):
      r.choices.length+" "+(kinds()[r.header?.selection]||""))),button(t("单独回放 →","Replay →"),()=>change(r),"bare"));
    card.append(foot);
  };
  side(left,0);side(right,1);
  pair.append(make("p","note",info));
  for(const [i,run] of [left,right].entries()) {
    if(run.unknown.size && run.end) twins.children[i].querySelector(".summary").append(
       make("p","note",run.used?t("证明引用齐全 · 旁支缺 "+run.unknown.size+" 个父节点",
         "Proof references complete · "+run.unknown.size+" missing parents outside the proof"):
         t("引用不完整，缺少 "+run.unknown.size+" 个来源。","Missing premises: "+run.unknown.size)));
  }
  const ready=[left,right].every(r=>r.end&&!r.broken&&!r.incomplete);
  const aligned=ready && left.choices.length && right.choices.length && left.header.selection===right.header.selection;
  const overlap=ready && left.used && right.used;
  const coverage=make("output");
  if(aligned||overlap){
    const mode=make("select"),modeLabel=make("label","",t("匹配","Match"));
    mode.id="match-mode";
    for(const [value,label] of [["exact",t("原文","Exact text")],["structure",t("子句结构","Clause structure")]]){
      const option=make("option","",label);
      option.value=value;mode.append(option);
    }
    mode.value=matchMode;
    mode.onchange=()=>{matchMode=mode.value;forceAnalysis=true;render();};
    modeLabel.append(mode);
    strip.prepend(modeLabel);strip.append(coverage);
  }
  if(aligned){
    const host=make("div");
    pair.insertBefore(host,twins);
    const separate=[left,right].some(run=>run.header["x-order"]==="separate");
    if(separate) {
      pair.insertBefore(make("p","note",t("至少一侧将图和选择分开记录。只能比较选择次序，无法判断选句时的图。","Separate graph and choice lists. Only the choice order can be compared.")),host);
    }
    const load=async()=>{
      forceAnalysis=true;
      host.setAttribute("aria-busy","true");
      const loading=make("p","note",t("正在对齐选句与推导图…","Aligning choices and dependencies…"));
      host.append(loading);
      host.querySelectorAll("button").forEach(b=>b.disabled=true);
      let lanes;
      try{
        const done=[0,0],size=left.log.length+right.log.length;
        lanes=await Promise.all([left,right].map(async(r,i)=>{
          const result=await ProofTraceTurns.fromHistory(r,matchMode,n=>{
            done[i]=n;
            if(active())coverage.textContent=Math.floor(100*(done[0]+done[1])/size)+"%";
          });
          done[i]=r.log.length;return result;
        }));
      }catch(error){
        host.removeAttribute("aria-busy");loading.remove();
        host.querySelectorAll("button").forEach(b=>b.disabled=false);
        if(active())historyFailure(error);
        return;
      }
      if(!active())return;
      host.removeAttribute("aria-busy");
      const d=ProofTraceTurns.compare(...lanes);
      const report=PTExperiments.comparison(d,[left.header,right.header]);
      const total=d.a.rows.length+d.b.rows.length;
      const normalized=d.a.coverage.choices+d.b.coverage.choices;
      const text=n=>n.toLocaleString(en?"en":"zh-CN");
      coverage.textContent=matchMode==="structure"?t("结构解析 ","Parsed ")+text(normalized)+" / "+text(total)+
        t(" · 回退原文 "," · Text fallback ")+text(total-normalized):t("保留变量名和文字顺序","Preserve variable names and literal order");
      strip.append(button(t("对照数据 ↓","Comparison JSON ↓"),()=>download(
        new Blob([JSON.stringify(report,null,2)],{type:"application/json"}),"comparison.json"),"bare"));
      const paired=make("div","pt-follow");
      const charts=[make("div","pt-panel"),make("div","pt-panel")];
      paired.append(...charts);
      let revision=0;
      const names=[variant(left),variant(right)];
      const labels=names.every(Boolean)&&names[0]!==names[1]?names.map(x=>clip(x,18)):undefined;
      const headline=left.header.problem===right.header.problem?clip(titleOf(left),64):undefined;
      const outcome=[left,right].map((r,i)=>(labels?.[i]||[t("左轨","Left"),t("右轨","Right")][i])+" · "+stateLabel(r)+" · "+r.choices.length.toLocaleString(en?"en":"zh-CN")).join("     /     ");
      ProofTraceView.mount(host,d,{en,names:labels,headline,outcome,step:pairStep,onStep:step=>{
        pairStep=step;
        // mount() emits a step before the chart panels enter the DOM.
        const request=++revision,valid=()=>active()&&request===revision;
        [left,right].forEach((run,k)=>{
          const row=run.choices[step-1];
          charts[k].replaceChildren();
          if(row) run.archive.task(()=>pairDiagram(charts[k],run,row.id,row.pos),valid)
            .catch(err=>{if(valid())historyFailure(err);});
          else charts[k].textContent=t("此侧无对应选择","No corresponding choice");
        });
      },open:(side,row)=>{
        const run=side?right:left;
        const point=run.choices[row.step-1];
        change(run);
        if(point)move(point.pos);
        $("transport").scrollIntoView({block:"start"});
      }});
      host.querySelector(".pt-story")?.after(paired);
    };
    if(forceAnalysis||left.header.problem===right.header.problem) {
      if(!forceAnalysis&&new URLSearchParams(location.search).get("view")!=="compare"&&
        (left.archive.disk||right.archive.disk||Math.max(left.order.length,right.order.length)>32768))
        host.append(button(t("计算两条轨迹的分歧","Analyze divergence"),load,"bare"));
      else load();
    }
    else {
      host.append(make("p","note",t("题目名称不同。请核实两条记录是否可比。","Different problem names. Check whether the runs are comparable.")),
        button(t("仍按正文对照关键决策","Compare choices by formula text"),load));
    }
  }else{
    const differs=!!left.choices.length&&!!right.choices.length&&left.header.selection!==right.header.selection;
    coverage.textContent=differs?t("事件单位不同，未对齐步号","Different event units · no positional comparison"):
      t("至少一轨无选择事件，未对齐步号","At least one trace has no choice events · no positional comparison");
    if(!overlap)strip.append(coverage);
    else{
      const host=make("section","xp-proof",t("正在核对证明引用…","Checking proof citations…"));
      pair.insertBefore(host,twins);
      PTExperiments.proofView(host,[left,right],matchMode,t,(run,id)=>{
        change(run);at=endOf(run);pick(id);
        $("transport").scrollIntoView({block:"start"});
      },active).then(proof_overlap=>{
        if(!proof_overlap||!active())return;
        const report={schema:"prooftrace/comparison-v1",mode:matchMode,proof_overlap,
          alignment:differs?"selection_mismatch":"no_choices",
          audit:ProofTraceAudit.compareHeaders(left.header,right.header)};
        strip.append(button(t("对照数据 ↓","Comparison JSON ↓"),()=>download(
          new Blob([JSON.stringify(report,null,2)],{type:"application/json"}),"comparison.json"),"bare"));
      }).catch(err=>{if(active())host.textContent=err.message;});
    }
  }
  if(pairFocus) {
    const {side,id}=pairFocus;
    const r=side?right:left;
    pair.append($("detail"));
    explain(r,endOf(r),id,k=>setPick(side,k));
    $("detail").prepend(make("div","eyebrow",tabsLabel(r)));
  }
}

function auditRun(r,id){
  const audit=$("evidence"), h=r.header, e=r.log[at];
  const end=at===endOf(r), done=end&&!!r.end&&!r.broken;
  const fmt=n=>n.toLocaleString(en?"en":"zh-CN");
  const issues=[];
  if(h?.["x-order"]==="separate") issues.push(t("图和选择列表分开提供。可以看选句先后，无法还原当时已经生成的节点。","Graph and selections were supplied separately. The state at selection time is unknown."));
  if(r.incomplete) issues.push(t("缺少结束记录，仅展示已读部分，无法确认结论。","Missing finish. Only a prefix is available. Result unconfirmed."));
  if(r.broken) issues.push(t("输入中断或异常，结果未确认。","Invalid or interrupted data. Result unconfirmed."));
  if(end && r.analysis?.missing) issues.push(t("缺少 "+fmt(r.unknown.size)+" 个来源节点，只显示已知连接。","Missing parents: "+fmt(r.unknown.size)+". Showing known links only."));
  if(done && ["proved","unsatisfiable"].includes(e.status) && !e.root)
    issues.push(t("来源报告了结果，未指定结论节点，无法追溯完整证明。","The source reports a result without a designated conclusion. No proof ancestry can be highlighted."));
  const quality=$("quality");
  quality.hidden=!issues.length;
  quality.textContent=issues.join(" ");
  if(!expanded)return;
  $("audit").querySelector("summary").textContent=t("研究记录与数据完整性","Research record and integrity");
  const n=r.nodes.get(id);
  const lines=[
    [t("来源","Origin"),[r.filename,r.format,h?.prover,h?.schema].filter(Boolean).join(" · ")],
    [t("题目","Problem"),h?.problem],
    [t("顺序","Order"),h?.mode==="proof"?t("仅文件顺序，无搜索证据","File order only, no search evidence"):
      h?.["x-order"]==="separate"?t("分别记录图和选择序列，缺少两者的交错时间","Graph and choices supplied separately. Interleaving unknown."):
      t("来源提交的事件顺序","Order supplied by source")],
    [t("事件","Events"),fmt(r.log.length)],
    [t("结果","Result"),done?[e.status,e.detail].filter(Boolean).join(" · "):t("未显示","Not shown")],
    [t("结论节点","Conclusion"),done?e.root:null],
    [t("与结论相连","Result ancestry"),done&&r.used?fmt(r.used.size)+" / "+fmt(r.nodes.size):null],
    [t("缺少的来源编号","Missing IDs"),end&&r.unknown.size?Array.from(r.unknown).slice(0,20).join(", "):null]
  ];
  audit.replaceChildren(make("p","note",t("只检查记录格式与引用关系。结果由来源报告，未独立验证数学证明。","Only syntax and references are checked. Reported results have not been independently verified.")));
  const list=make("dl");
  for(const [key,value] of lines) if(value) list.append(make("dt","",key),make("dd","",value));
  audit.append(list);
  if(n) {
    const raw=make("details");
    raw.append(make("summary","",t("查看原始事件","Show raw event")));
    const position=activeSelection(r,id,at)?.pos??n.pos;
    raw.ontoggle=async()=>{
      const valid=()=>raw.open&&raw.isConnected&&!raw.querySelector("pre");
      if(!valid())return;
      try{
        const value=await r.archive.task(()=>JSON.stringify(r.archive.read(position),null,2),valid);
        if(value!==undefined&&valid())raw.append(make("pre","",value));
      }catch{
        if(valid())raw.append(make("pre","",t("历史读取失败","History unavailable")));
      }
    };
    audit.append(raw);
  }
}
function openLibrary() {
  const catalog=$("catalog");
  catalog.replaceChildren();
  const custom=runs.filter(x=>!x.demo);
  for(const r of custom) {
    const row=make("div","row");
    const b=button("",()=>{$("shelf").close();change(r);},"book");
    b.append(make("strong","",titleOf(r)),make("small","",tabsLabel(r)+" · "+stateLabel(r)));
    if(current===r)b.classList.add("chosen");
    row.append(b);
    if((r!==live&&!r.source)||r.end||r.broken)row.append(button(t("移除","Remove"),()=>{
      r.archive.close();
      if(reports.includes(r))reports.splice(reports.indexOf(r),1);
      runs.splice(runs.indexOf(r),1);
      if(live===r)live=null;
      if(left===r)left=null;
      if(right===r)right=null;
      if(current===r||compare)change(current===r?runs.find(x=>!x.demo):current);
      else render();
      openLibrary();
    },"bare"));
    catalog.append(row);
  }
  catalog.append(button(t("打开本地文件…","Open files…"),()=>{$("shelf").close();$("file").click();}));
  if(gallery.rows.length)catalog.append(button(gallery.collection.name+t(" 实跑示例"," recordings")+" · "+gallery.rows.length,
    ()=>{$("shelf").close();openGallery();},"book"));
  if(Object.keys(examples).length){
    const more=make("details","example-shelf");
    more.append(make("summary","",t("内置示例","Examples")));
    const seen=new Set();
    for(const [key,records] of Object.entries(examples)){
      if(gallery.byKey.has(key))continue;
      const h=records[0];
      if(seen.has(h.problem))continue;
      seen.add(h.problem);
      const b=button(note(h,"title")||h.problem,()=>{$("shelf").close();change(sample(key));},"book");
      more.append(b);
    }
    catalog.append(more);
  }
  sessions.library(runs);
  if(!$("shelf").open)$("shelf").showModal();
}
$("library").onclick=openLibrary;
$("dismiss").onclick=()=>$("shelf").close();

const sessions=PTSessions.bind({open:restoreSession,error:msg=>notice(msg)});
async function restoreSession(record,db,release){
  const r=trace(),{view:v}=record;
  try{
    await r.archive.attach(record.name,db,release,record,events=>ingestBatch(r,events));
    demand(r.header?.prover===record.prover&&r.header?.problem===record.title&&
      record.complete===!!r.end,"Saved trace does not match its checkpoint");
    const chosen=v.step?r.choices[v.step-1]:null;
    if(chosen)await r.archive.task(()=>demand(chosen.pos<=v.at&&(!v.id||chosen.id===v.id),"Invalid saved choice"));
    if(v.id)demand(r.nodes.has(v.id)&&r.nodes.get(v.id).pos<=v.at,"Invalid saved focus");
    if(!r.end&&record.resume)demand(record.resume.cursor===r.log.length,"Saved prefix is incomplete");
    if(!r.end&&!record.resume)r.incomplete=true;
    r.filename=record.title;
    stop();
    runs.unshift(r);current=left=r;right=peers(r).find(x=>x!==r);
    compare=false;expanded=!!v.expanded;pairFocus=null;
    PTScales.reset(r);PTResearch.reset(r);PTLens.reset(r);
    PTScales.open(r,new URLSearchParams({scale:v.level}),()=>{});
    at=v.at;focusId=v.id;inspected=chosen;
    decisionPage=Math.max(0,Math.floor(((v.step||countAt(r.choices,at))-1)/10));
    $("search").value="";
    follow=!r.end&&!!record.resume&&!!v.follow;
    if(!r.end&&record.resume){
      const old=live;
      live=r;
      if(old&&!old.end&&!old.archive.kept&&!old.source){
        old.archive.close();
        if(runs.includes(old))runs.splice(runs.indexOf(old),1);
      }
    }
    notice();render();
    if(viewWaiting)await viewWaiting;
    if(r===live&&!r.end)poll(record.resume);
  }catch(error){r.archive.close();throw error;}
}
let expanded=new URLSearchParams(location.search).get("evidence")==="1";
function inspect(where) {
  expanded=true;render();
  $(where).scrollIntoView({block:"start"});
  if(where==="lookup")$("search").focus({preventScroll:true});
}
$("evidence-switch").onclick=()=>{expanded=!expanded;render();};
$("drop-file").onclick=()=>$("file").click();
// Read container width once, before replacing any panels. A resize
// notification corrects the initial width if the session was hidden.
let sessionWidth=0;
new ResizeObserver(([entry])=>{
  const width=entry.contentRect.width;
  if(!width)return;
  const changed=sessionWidth&&Math.round(width)!==Math.round(sessionWidth);
  sessionWidth=width;
  if(changed&&current&&!compare){
    // Panel reflow can change the height of this same observed element.
    // Wait until notification delivery ends, coalescing with normal seeks.
    const version=viewRevision;
    requestAnimationFrame(()=>{
      if(version===viewRevision&&current&&!compare)render();
    });
  }
}).observe($("session"));
// Warm the working set in one read transaction. An asynchronous result
// belongs to one view revision, never to whichever step happens to be open.
let viewRevision=0,viewWaiting=null,paired=[];
function historyFailure(error){
  notice(t("未能读取本地历史，请重新打开原始记录。","History unavailable. Reopen the original trace.")+" "+error.message);
}
function warm(r,pos,id){
  if(!r.archive.disk)return;
  const need=new Set([pos]);
  const keep=(n,details=false)=>{
    if(!n || n.pos>pos)return;
    need.add(n.pos);
    const chosen=activeSelection(r,n.id,pos);
    if(chosen)need.add(chosen.pos);
    if(details)for(const k of n.parents){
      const p=r.nodes.get(k);if(p&&p.pos<=pos)need.add(p.pos);
    }
  };
  const node=r.nodes.get(id);
  keep(node,true);
  if(node){
    for(const k of node.parents)keep(r.nodes.get(k),true);
    const kids=r.children.get(id)||[];
    for(let j=0;j<Math.min(kids.length,10);j++)keep(kids[j],j<4);
    if(r.order.length<=24||r.order[24]?.pos>pos)for(const n of r.order.slice(0,24))keep(n);
    const series=r.choices.length?r.choices:r.order;
    const slot=activeSelection(r,id,pos)?.step-1;
    const atIndex=Number.isFinite(slot)?slot:countAt(series,node.pos);
    const adjacent=(i,deep=false)=>{
      const item=series[i];
      if(item&&item.pos<=pos){need.add(item.pos);keep(r.nodes.get(item.id),deep);}
    };
    for(let i=atIndex-4;i<=atIndex+4;i++)adjacent(i,i>atIndex);
    if(!compare&&expanded){
      for(let i=decisionPage*10;i<decisionPage*10+10;i++)adjacent(i);
    }
  }
  return r.archive.prefetch(need,true);
}
const isStreaming=r=>!!r&&r===live&&!r.end&&!r.incomplete&&!r.broken;
function publishFrame(){
  const v=$("scales").dataset,stream=isStreaming(current);
  const state={id:focusId,step:Number(v.step)||0,expanded,level:v.level,follow:stream&&follow,live:stream};
  sessions.show(compare?null:current,{...state,at,source:current?.source});
  PTObserver.commit({...state,run:compare?null:current,pos:at,compare});
}
function render(){
  const rev=++viewRevision,valid=()=>rev===viewRevision;
  viewWaiting=null;
  current?.archive.display();
  for(const lane of paired)if(!compare||lane!==left&&lane!==right)ProofTraceTurns.release(lane);
  paired=compare?[left,right]:[];
  const prepare=()=>{
    if(!current||!valid())return;
    if(compare){
      const waits=paired.map((lane,i)=>warm(lane,endOf(lane),
        pairFocus?.side===i?pairFocus.id:currentRoot(lane,endOf(lane)))).filter(Boolean);
      return waits.length?Promise.all(waits):undefined;
    }
    focusId??=currentRoot(current,at);
    if(current.pageFor){
      const step=activeSelection(current,current.pageFor,at)?.step;
      if(step)decisionPage=Math.floor((step-1)/10);
      current.pageFor=null;
    }
    return warm(current,at,focusId);
  };
  let pending;
  try{pending=prepare();}
  catch(err){
    if(!(err instanceof PTArchive.Miss))throw err;
    pending=err.owner.a?err.owner.a.task(prepare,valid):err.owner.task(prepare,valid);
  }
  const paint=()=>{
    if(!valid())return;
    const finish=()=>{
      paintView();
      if(!valid())return;
      publishFrame();
      // Publish readiness only after every panel has committed this revision.
      const scales=$("scales");
      if(!compare&&current&&!scales.hidden)scales.dataset.ready="true";
    };
    try{finish();}
    catch(error){
      if(!(error instanceof PTArchive.Miss))throw error;
      return (error.owner.a||error.owner).task(finish,valid);
    }
  };
  const work=pending?pending.then(paint):paint();
  const state=document.documentElement.dataset;
  if(work){
    state.historyBusy="1";
    viewWaiting=work.catch(err=>{if(valid())historyFailure(err);}).finally(()=>{
      if(valid()){viewWaiting=null;state.historyBusy="0";}
    });
  }else if(state.historyBusy==="1")state.historyBusy="0";
}

function paintView() {
  const panelWidth=sessionWidth||$("session").parentElement.clientWidth;
  // Materialize the two cold-reading panels off-screen before changing
  // the visible cursor. A page fault must not expose a half-built list.
  let details,history;
  if(expanded&&current&&!compare){
    details=document.createDocumentFragment();
    history=document.createDocumentFragment();
    explain(current,at,focusId,pick,details);
    decisions(current,at,history);
  }
  resize.disconnect();
  $("figures").replaceChildren();
  $("empty").hidden=!!current;
  delete $("scales").dataset.ready;
  $("session").hidden=!current;
  if(compare||!current)PTContribution.render($("contribution"),null);
  $("transport").hidden=compare||!current;
  $("sources").value=current?.source||"";
  $("sources").title=$("sources").selectedOptions[0]?.title||t("切换运行","Switch run");
  // Reattach the shared details panel before clearing any comparison.
  if($("detail").parentNode!==$("work"))$("work").append($("detail"));
  if(!current){
    ++lookupId;
    for(const k of ["level","focus","step","pos"])delete $("scales").dataset[k];
    for(const name of ["tabs","scales","rs-overview","lens","rs-rail","canvas","detail","decisions","results","evidence","pair"])$(name).replaceChildren();
    return;
  }
  $("inspection").hidden=!expanded||compare;
  $("evidence-switch").setAttribute("aria-expanded",String(expanded));
  $("evidence-switch").textContent=expanded?t("收起证据","Hide evidence"):t("完整证据","Evidence");
  $("find-choice").hidden=compare||!current.choices.length;
  $("desk-actions").classList.toggle("paired",compare);
  const actions=$("desk-actions");
  if(compare){
    if($("pair").nextElementSibling!==actions)$("pair").after(actions);
  }else if($("inspection").previousElementSibling!==actions)$("inspection").before(actions);
  // Inactive controls carry closures over the full run. Clear them even
  // when collapsed so removing that run can release the graph index.
  if(!expanded||compare){
    ++lookupId;
    for(const key of ["canvas","detail","decisions","results","evidence","lens"]){
      const panel=$(key);
      if(panel.firstChild)panel.replaceChildren();
    }
  }
  const r=current, h=r.header;
  const item=sources.get(r.source);
  runtime?.present($("native-run"),r,item,compare,kinds());
  if(item && (item.status==="running" || item.status==="archiving") &&
      (item.steps!==r.choices.length || r.end)){
    item.steps=r.choices.length;
    if(r.end)item.status="finished";
    r.sourceLabel=sourceLabel(item);
    const selected=$("sources").selectedOptions[0];
    if(selected)selected.textContent=sourceOption(item);
  }
  $("work").hidden=compare;
  $("pair").hidden=!compare;
  $("lookup").hidden=$("decisions").hidden=compare;
  $("quality").hidden=true;
  updateExport();
  $("rs-overview").hidden=$("rs-rail").hidden=$("rs-desk").hidden=compare;
  $("scales").hidden=$("lens").hidden=compare;
  if(compare) $("lens").replaceChildren();
  const related=peers(r);
  $("tabs").replaceChildren(...related.map(x=>{
    const selected=x===current&&!compare;
    const b=button(tabsLabel(x),()=>change(x),selected?"on":"");
    b.title=x.header?.problem||"";
    b.setAttribute("aria-pressed",String(selected));
    return b;
  }));
  $("compare").hidden=related.length<2;
  $("compare").className=compare?"on":"";
  $("compare").setAttribute("aria-pressed",String(compare));
  const coverage=$("coverage");
  coverage.hidden=compare||!h;
  if(!coverage.hidden){
    coverage.textContent=PTExperiments.coverageLabel(r,t,kinds())+" ⓘ";
    coverage.title=t("查看采集覆盖和证明依据","Inspect recorded capabilities");
  }
  $("caption").textContent=$("caption").title=compare?"":[h?.prover,r.demo?t("示例回放","Recording"):null].filter(Boolean).join(" · ");
  const title=compare?t("双轨对照","Compare")+(gallery.byKey.has(r.demo)?" · "+titleOf(r):""):titleOf(r);
  $("title").textContent=$("title").title=title;
  // A pinned run can outlive its original engine registration. Its terminal
  // event remains authoritative even when it can only be opened for reading.
  const label=$("outcome"),ended=at===endOf(r),native=!!r.source;
  label.hidden=compare;
  // A completed run has a single verdict, independent of the replay cursor.
  // Prefix views of imported files keep their existing evidence boundary.
  label.dataset.status=native?(r.broken||r.incomplete?"error":r.end?.status||"running"):
    ended&&!r.broken?r.end?.status||"":"";
  label.classList.toggle("pt-verdict",native);
  const result=native?(r.broken||r.incomplete?t("结果未确认","Unconfirmed"):r.end?
    t("证明结果 · ","Result · ")+stateLabel(r):t("运行中","Running")):
    r.broken||r.incomplete||ended?stateLabel(r):t("回放","Replay");
  if(label.textContent!==result)label.textContent=result;
  label.title=native?t("本次运行的最终记录，独立于回放位置","Final run record, independent of the replay position"):"";
  if(compare) {
    for(const key of ["rs-overview","rs-rail","scales"])$(key).replaceChildren();
    drawPair();prepareExports();return;
  }
  $("pair").replaceChildren();
  $("graphTitle").textContent=h?.["x-order"]==="separate"?t("静态引用图 · 生成次序未知","Static references · timing unknown"):h?.mode==="proof"?t("证明结构","Proof structure"):t("推导图","Derivations");
  $("range").max=endOf(r);$("range").value=at;
  $("event-position").textContent=at+" / "+endOf(r);
  const id=focusId??currentRoot(r,at);
  if(expanded)$("counts").textContent=graph($("canvas"),r,at,id,pick);
  $("mode").textContent=formulaMode?t("显示说明","Show labels"):t("显示公式","Formulas");
  $("mode").hidden=!r.order.length;
  $("mode").setAttribute("aria-pressed",String(formulaMode));
  $("trail").hidden=!(at===endOf(r) && r.used && r.used.size<r.nodes.size);
  $("trail").textContent=highlight?t("恢复旁支颜色","Show all equally"):t("突出结论的依据","Highlight result ancestry");
  const e=(follow&&r===live&&!r.end&&inspected)||r.log[at];
  const end=e?.type==="finish";
  const selected=r.nodes.get(e?.id);
  const eventName=end ? stateLabel(r) : e?.type==="select" ? kinds()[h.selection]+" #"+e.step :
    e?.type==="node" ? (h.mode==="proof"?t("文件记录","File entry"):t("记录节点","New node")) : t("开始","Start");
  const message=r.broken?t("输入异常，结果未确认","Input error. Result unconfirmed"):
    end ? (note(e,"result")||reading.outcome(e.status,en)) :
      (selected ? (r.demo?"":selected.id+" · ")+clip(nodeTitle(r,selected,e.type==="select"?e:null),86):t("等待推导","Waiting for derivations"));
  const stage=$("stage");
  stage.replaceChildren(make("strong","",eventName),make("span","",message));
  if(e?.forced) stage.append(make("b","chip goal",t("已干预","Forced")));
  if(!end && e?.at_ms!==undefined) stage.append(make("small","",e.at_ms+" ms"));
  if(end && r.used && r.used.size<r.nodes.size) {
    stage.append(make("small","",r.used.size+t(" 个节点连到结论，虚线为其余分支。"," nodes lead to the result. Dashed borders mark other branches.")));
  }
  $("save").disabled=!r.end||r.broken;
  const action=activeSelection(r,id,at);
  const scene=expanded&&PTLens.render($("lens"),r,{id,pos:at,en,action,seek:move,pick});
  PTResearch.render($("rs-overview"),$("rs-rail"),r,{id,pos:at,en,expanded,panelWidth,action,selection:activeSelection,pick,seek:move,refresh:render});
  PTScales.render($("scales"),r,{id,pos:at,en,inspect,scene,panelWidth,preferred:PTResearch.preferred(r),prefer:index=>PTResearch.prefer(r,index),action,pick,seek:move,refresh:render,
    hold:player.freeze,playing:player.playing,following:follow&&isStreaming(r),
    restore:(key,ev,pos=endOf(r))=>{at=Math.min(endOf(r),pos);pick(key,ev);}});
  PTContribution.render($("contribution"),r,{id,pos:at,en,action,pick,seek:move});
  player.display(r,at,id,action,isStreaming(r),follow,runtime?.action(r,item,gallery.byKey.get(r.demo)));
  prepareExports();
  auditRun(r,id);
  if(!expanded){$("lens").replaceChildren();return;}
  $("detail").replaceChildren(details);
  $("decisions").replaceChildren(history);
  lookup();
}
function language() {
  renderGallery();
  document.documentElement.lang=en?"en":"zh-CN";
  document.title=t("Proof Trace · 证明过程可视化","Proof Trace · Visual proof explorer");
  $("lang").textContent=t("EN","中文");
  $("lang").setAttribute("aria-label",t("English","中文版"));
  $("study").textContent=t("研究工作台 ↗","Workbench ↗");
  $("lens").setAttribute("aria-label",t("数学语义图解","Mathematical diagram"));
  $("library").textContent=t("记录","Records");
  $("find-choice").textContent=t("查找决策","Find choices");
  $("experiments").textContent=t("实验","Experiments");
  $("exports").textContent=t("导出 ↓","Export ↓");
  $("export-title").textContent=t("导出","Export");
  $("close-export").setAttribute("aria-label",t("关闭","Close"));
  $("sources").setAttribute("aria-label",t("切换运行","Switch run"));
  $("event-unit").textContent=t("原始事件","Raw event");
  $("drop-title").textContent=t("拖入轨迹或点击打开","Drop a trace or click to open");
  $("dismiss").setAttribute("aria-label",t("关闭","Close"));
  $("shelfTitle").textContent=t("记录","Records");
  $("cancel").textContent=t("取消","Cancel");
  $("guide").textContent="?";$("guide").title=t("接入与帮助","Help");$("guide").setAttribute("aria-label",$("guide").title);
  $("open").textContent=t("导入文件","Import");
  $("compare").textContent=t("⇄ 双轨对照","⇄ Compare");
  $("legend").replaceChildren(...Object.entries(roles()).map(([key,v])=>make("span",key,v)));
  $("range").setAttribute("aria-label",t("按记录顺序回放","Event timeline"));
  for(const [k,title] of [["prev",t("上一事件","Previous event")],["next",t("下一事件","Next event")],
      ["last",t("回到最新","Go to latest")],["close",t("关闭","Close")]]) {
    $(k).title=title;$(k).setAttribute("aria-label",title);
  }
  $("save").textContent=t("导出 JSONL ↓","Export JSONL ↓");
  $("findTitle").textContent=t("查找节点","Find a node");
  $("search").placeholder=t("输入编号、公式或规则名","ID, formula or rule");
  $("search").setAttribute("aria-label",$("search").placeholder);
  $("local").textContent=t("本地查看 · 轨迹不会上传 · 结果由证明器报告","Local only · No uploads · Solver-reported results");
  $("how").textContent=t("接入你的证明器","Connect your prover");
  const instructions=$("instructions");
  instructions.replaceChildren(make("p","",t("直接拖入文件，可一次打开多份。网页识别标准事件 JSONL、JSON 图、CSV 节点表及部分 TSTP，支持浏览器可解压的 gzip 文件。原始求解器日志请用命令行转换。","Drop multiple files here. Read v1 JSONL, JSON graphs, CSV tables, a TSTP subset and gzip in supported browsers. Convert raw solver logs via CLI.")));
  for(const [title,desc,cmd] of [
    ["CSV · JSON",t("最简接入只需要编号和公式。可加竖线分隔的父节点。没有记录的结果保持未知。","Start with IDs and formulas. Separate multiple parents with | in CSV. Omitted results remain unknown."),'id,formula,parents,label\n1,p,,P\n2,q,,Q\n3,p & q,1|2,P ∧ Q\n\n{"nodes":[{"id":"1","formula":"p"}]}'],
    [t("离线交互报告","Interactive offline report"),t("自动判断文件格式。生成的单个文件包含完整记录，分享前请检查隐私。","Auto-detect formats. Reports embed all data. Review before sharing."),"prooftrace formats\nprooftrace report proof.tstp -o report.html"],
    ["Z3Py",t("用启用证明输出的 Z3 实例读取最终反证。需要另装 z3-solver。","Use a proof-enabled solver. Requires optional z3-solver."),"from prooftrace import save_report\nfrom prooftrace.z3proof import from_z3\nsave_report(from_z3(solver.proof()), 'proof.html')"],
    ["Vampire",t("运行已安装的 Vampire，记录实际激活。","Record activations from a local Vampire binary."),"prooftrace run --prover vampire problem.p --serve -o vampire.jsonl"],
    ["iProver",t("使用支持交互模式的 iproveropt。也可跟读已有日志。","Use an interactive iproveropt build or follow an existing journal."),"prooftrace run --prover iprover problem.p --serve -o iprover.jsonl\nprooftrace serve events.jsonl --format iprover --follow"],
    [t("其他证明器","Other provers"),t("Python 可用 TraceWriter。其他语言逐行发送 start、node、select 和 finish，诊断写入 stderr。","Use TraceWriter in Python, or stream start, node, select and finish as JSON Lines. Log to stderr."),"my-prover | prooftrace serve - -o trace.jsonl\nprooftrace schema"],
    [t("只有最终证明","Final proof only"),t("支持一部分 TSTP 语法。只显示引用关系。","Read a subset of TSTP for dependencies only."),"python3 -m prooftrace serve proof.tstp --format tstp"]
  ]) instructions.append(make("h3","",title),make("p","",desc),make("pre","",cmd));
  instructions.append(make("p","note",t("端口占用时加 --port 8775。命令需要 Python 3.10 或更高版本。","Use --port 8775 if busy. Requires Python 3.10+.")));
}
$("lang").onclick=()=>{
  en=!en;
  const lang=en?"en":"zh";
  try{localStorage.setItem(languageKey,lang);}catch(_){}
  // Preserve run, view and match parameters. File URLs may reject history edits.
  try{
    const url=new URL(location.href);
    url.searchParams.set("lang",lang);
    history.replaceState(null,"",url);
  }catch(_){}
  language();render();
};
$("compare").onclick=()=>{
  if(!current||peers(current).length<2)return;
  stop();
  compare=!compare;pairStep=null;forceAnalysis=false;
  pairFocus=null;
  if(compare) {
    left=current;
    const candidates=peers(left).filter(x=>x!==left);
    right=candidates.find(x=>x.header?.problem===left.header?.problem)||candidates[0];
  }
  render();
};
player=PTTransport.bind({t,move,countAt,render,publishFrame,
  pause:()=>{follow=false;},resume:()=>{follow=true;followTail(current);},
  complete:()=>{inspected=null;follow=false;move(endOf(current));}});
$("trail").onclick=()=>{highlight=!highlight;render();};
$("mode").onclick=()=>{formulaMode=!formulaMode;render();};
$("range").oninput=e=>move(Number(e.target.value));
$("guide").onclick=()=>$("help").showModal();
$("close").onclick=()=>$("help").close();
$("search").oninput=lookup;
function download(blob,name) {
  const a=make("a");
  a.href=URL.createObjectURL(blob);a.download=name;a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),3000);
};
async function exportRows(r,html=false){
  const parts=[];
  let text="",first=true;
  for await(const e of r.archive.records()){
    const line=JSON.stringify(e);
    text+=html?(first?"":",")+line.replaceAll("<","\\u003c"):line+"\n";
    first=false;
    if(text.length>=524288){
      parts.push(new Blob([text]));text="";
      if(!(parts.length%8))await new Promise(resolve=>setTimeout(resolve,0));
    }
  }
  if(text)parts.push(new Blob([text]));
  return parts;
}
$("save").onclick=async()=>{
  try{download(new Blob(await exportRows(current),{type:"application/x-ndjson"}),"prooftrace.jsonl");}
  catch(error){historyFailure(error);}
};
const chosenRuns=()=>compare?[left,right]:[current];
const complete=r=>r.end && !r.broken && !r.incomplete;
function prepareExports(){
  const host=$("figures");
  const chart=$("scales").dataset.level==="branch"?t("当前分支","Branch"):t("全局图","Graph");
  if(!compare){
    const groups=[
      [chart,".sc-svg",".sc-data"],[t("统计图","Profile"),".rs-plot-save",".rs-save"]
    ];
    for(const [label,svg,data] of groups) {
      const row=make("div","row");
      row.append(make("b","",label));
      for(const [selector,format] of [[svg,"SVG"],[data,"JSON"]]){
        const b=document.querySelector(selector);
        if(b){b.textContent=format;row.append(b);}
      }
      if(row.children.length>1)host.append(row);
    }
  }
  $("save").hidden=compare||!complete(current);
  $("exports").hidden=!host.childElementCount&&$("publish").hidden&&$("save").hidden;
}
$("exports").onclick=()=>$("exporter").showModal();
$("close-export").onclick=()=>$("exporter").close();
$("exporter").addEventListener("click",e=>{
  if(e.target.closest("button")||e.target===$("exporter"))$("exporter").close();
});
function updateExport() {
  $("publish").hidden=!(($("layout")||location.protocol==="http:") && chosenRuns().every(complete));
  $("share").textContent=t("交互网页 · HTML","Interactive HTML");$("share").title=t("包含当前记录的公式和元数据","Includes formulas and metadata");
  $("privacy").textContent=t("网页包含所选记录的全部公式和元数据，分享前请检查。","Includes full traces and metadata. Review before sharing.");
}
$("share").onclick=async()=>{
  const selected=chosenRuns();
  const mode=matchMode;
  if(!selected.every(complete)) return;
  $("share").disabled=true;
  try {
    // Never serialize the current DOM or copy other embedded traces. The
    // template contains only the distribution shell and trusted viewer assets.
    let html;
    if($("layout")) {
      const assets=tag=>Array.from(document.querySelectorAll(tag+"[data-asset]"),s=>s.outerHTML).join("\n");
      html=JSON.parse($("layout").textContent)
        .replace("</head>",()=>assets("style")+"\n</head>")
        .replace("</body>",()=>$("layout").outerHTML+"\n"+assets("script")+"\n</body>");
    } else {
      const response=await fetch("/report.html",{cache:"no-store"});
      if(!response.ok) throw Error(t("无法读取离线模板","Cannot read offline template"));
      html=await response.text();
    }
    if(selected.length===2 && mode==="structure")html=html.replace("<body>",'<body data-match="structure">');
    const marker='<script id="layout"';
    const start=html.indexOf(marker);
    demand(start>0,"Missing report template");
    const chunks=[html.slice(0,start),'<script id="embedded" type="application/json">['];
    for(const [j,r] of selected.entries()) {
      chunks.push(j?",[":"[");
      for(const part of await exportRows(r,true))chunks.push(part);
      chunks.push("]");
    }
    chunks.push(']<\/script>',html.slice(start));
    download(new Blob(chunks,{type:"text/html;charset=utf-8"}),selected.length>1?"comparison.html":"proof.html");
  } catch(err) {notice(err.message);}
  finally {$("share").disabled=false;}
};
// Resolve an imported analysis by the hash of the exact file bytes. No
// network requests or path access from metadata. Commit complete pairs only.
const lab=PTExperiments.create({dialog:$("lab"),t,kinds,results,variant,
  source:()=>peers(current),
  select:(r,step)=>{
    $("lab").close();change(r);
    if(step)move(r.choices[step-1].pos);
  },
  pair:openPair,
  attach:async(expected,files,mode,valid,signal,progress)=>{
    const sources=new Map();
    for(const file of files){
      if(!valid())return;
      const hash=await PTChecksum.sha256(file,signal,n=>
        progress(t("核对来源 ","Checking source ")+file.name+" · "+Math.round(n*100)+"%"));
      if(!valid())return;
      sources.set(hash,file);
    }
    const pending=[];
    try{
      for(const row of expected){
        if(!valid())return;
        const file=sources.get(row.trace_sha256);
        demand(file,t("指纹不匹配或缺少原文件 · ","Digest mismatch or missing original · ")+row.source);
        const run=trace();
        pending.push(run);run.filename=file.name;
        const parsed=await importRun(run,file,n=>
          progress(t("读取轨迹 ","Reading trace ")+file.name+" · "+Math.round(n*100)+"%"),signal);
        if(!valid())return;
        await run.archive.pressure(true);
        run.format=parsed.format+(parsed.gzip?" · gzip":"");
        demand(run.end&&PTExperiments.agrees(run,row),
          t("原始事件与摘要不同，请先用命令行转换原始日志。","Trace differs from summary. Convert raw logs with the CLI first."));
      }
      if(!valid())return;
      const selected=pending.splice(0);
      runs.push(...selected);
      if(selected.length===2){matchMode=mode;openPair(...selected);}
      else{$("lab").close();change(selected[0]);}
    }finally{for(const r of pending)r.archive.close();}
  }
});
function openPair(a,b){
  $("lab").close();stop();follow=false;
  current=left=a;right=b;pairFocus=pairStep=null;forceAnalysis=compare=true;
  at=endOf(a);focusId=inspected=null;
  if(runtime&&a.source&&b.source&&sources.get(a.source)?.input_sha256&&
      sources.get(a.source).input_sha256===sources.get(b.source)?.input_sha256){
    const url=new URL(location.href);
    url.search=new URLSearchParams({run_id:a.source,against:b.source,match:matchMode,lang:en?"en":"zh"});
    history.replaceState(null,"",url);
  }
  render();
}
$("experiments").onclick=()=>{player.freeze();lab.show();};
$("find-choice").onclick=()=>{player.freeze();lab.decisions(current);};
$("coverage").onclick=()=>{player.freeze();lab.coverage(current);};
let importing;
async function loadFiles(files) {
  if(!files.length || importing) return;
  importing=new AbortController();
  const {signal}=importing;
  const errors=[];
  let selected, index=0;
  $("loading").hidden=false;
  $("open").disabled=true;
  $("cancel").hidden=false;
  $("cancel").onclick=()=>importing?.abort();
  notice();
  try {
    for(const file of files) {
      if(signal.aborted) break;
      index++;
      const run=trace();
      try {
        run.filename=file.name;
        $("progressNote").textContent=index+" / "+files.length+"  ·  "+file.name;
        $("progress").value=0;
        const parsed=await importRun(run,file,progress=>{
          $("progress").value=progress;
        },signal);
        await run.archive.pressure(true);
        if(signal.aborted){run.archive.close();break;}
        run.format=parsed.format+(parsed.gzip?" · gzip":"");
        if(!run.end) {
          demand(run.nodes.size,t("没有结束记录或推导节点。","Missing finish or derivation nodes."));
          run.incomplete=true;
          analyze(run);
        }
        runs.push(run);
        selected=run;
      } catch(err) {
        run.archive.close();
        if(!signal.aborted) errors.push(file.name+" · "+err.message);
      }
    }
    if(selected)change(selected);
    if(signal.aborted) errors.push(t("已取消。已读完的文件仍然可用。","Cancelled. Completed files remain available."));
    notice(errors.join(" / "));
  } finally {
    $("loading").hidden=true;
    $("open").disabled=false;
    importing=null;
  }
}
$("open").onclick=()=>$("file").click();
$("file").onchange=async e=>{await loadFiles(Array.from(e.target.files));e.target.value="";};
document.ondragover=e=>{e.preventDefault();document.body.classList.add("drop");};
document.ondragleave=e=>{if(!e.relatedTarget) document.body.classList.remove("drop");};
document.ondrop=e=>{e.preventDefault();document.body.classList.remove("drop");loadFiles(e.dataTransfer.files);};
// A selection and the newest registration are independent cursors.
// Render the newest visible graph with the most recent actual selection.
function followTail(run) {
  at=endOf(run);
  inspected=run.end?.root?null:run.lastChoice||null;
  focusId=inspected?.id??currentRoot(run,at);
  decisionPage=Math.max(0,Math.floor((run.choices.length-1)/10));
  render();
}
// Ingestion never waits for a paint. Only the view is coalesced, and a
// final, paused or superseded stream cannot race a pending animation frame.
function streamFrames(run) {
  let queued=null;
  function commit(){
    queued=null;
    if(current!==run || compare || run.broken)return;
    if(follow && live===run) {
      if(viewWaiting&&!run.end){queued=requestAnimationFrame(commit);return;}
      followTail(run);
    }
    else if(run.end)render();
    else player.extend();
  }
  return (flush=false)=>{
    if(flush){
      if(queued!==null)cancelAnimationFrame(queued);
      commit();
    }else if(queued===null && current===run && !compare){
      queued=requestAnimationFrame(commit);
    }
  };
}
// Keep HTTP overhead independent of the number of tiny prover updates.
// Each blank-line-delimited unit is one ordinary JSONL page. A partial
// unit is never handed to the event parser, even on a clean HTTP EOF.
const streamType="application/x-prooftrace-stream";
async function* streamedPages(body){
  const reader=body.getReader(),decoder=new TextDecoder("utf-8",{fatal:true});
  let text="",start=0;
  try{
    for(;;){
      const {value,done}=await reader.read();
      if(done)throw Error("truncated stream");
      const receivedMs=performance.timeOrigin+performance.now();
      text+=decoder.decode(value,{stream:true});
      let end;
      while((end=text.indexOf("\n\n",start))>=0){
        const page=text.slice(0,end+1);
        text=text.slice(end+2);start=0;
        yield {page,receivedMs};
      }
      start=Math.max(0,text.length-1);
    }
  }finally{
    reader.releaseLock();
  }
}
async function poll(resume={}) {
  const run=live, paint=streamFrames(run), state=document.documentElement.dataset;
  let {cursor=0,source,prefix}=resume, failures=0, reconnects=0;
  const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  // A network transition can happen halfway through a retry delay.
  const retry=ms=>new Promise(resolve=>{
    const timer=setTimeout(wake,ms);
    function wake(){
      clearTimeout(timer);
      window.removeEventListener("online",wake);
      resolve();
    }
    window.addEventListener("online",wake,{once:true});
  });
  const problem=t("轨迹前缀不符，已停止合并。","Trace prefix changed. No records merged.");
  function mark(status){
    state.connection=status;
    state.cursor=String(cursor);
    state.reconnects=String(reconnects);
  }
  function halt(msg,status="error"){
    mark(status);
    run.broken=true;
    if(current===run) {
      render();
      notice(msg+" "+t("已接收 ","Received ")+cursor+t(" 条。"," events."));
    }
  }
  let linesMode=typeof ReadableStream!=="undefined" &&
    new URLSearchParams(location.search).get("transport")!=="pages";
  let res,connection,controller;
  const abort=()=>controller?.abort();
  function close(){
    abort();
    connection?.return().catch(()=>{});
    res=connection=controller=null;
  }
  mark("following");
  window.addEventListener("offline",abort);
  try{
    while(live===run) {
      // Give every page its own deadline, including the first header.
      const deadline=setTimeout(abort,8000);
      const initial=!connection;
      let body,receivedMs;
      try {
        if(initial){
          controller=new AbortController();
          const url="/events?from="+cursor+"&wait_ms=900"+(prefix?"&prefix="+prefix:"");
          const headers=linesMode?{Accept:streamType}:{};
          res=await fetch(url,{cache:"no-store",headers,signal:controller.signal});
          if(live!==run)return;
          if(res.status===400 || res.status===409)return halt(problem,"conflict");
          if(linesMode&&(res.status===406||res.status===415)){
            linesMode=false;close();continue;
          }
          if(!res.ok)throw Error(String(res.status));
          if(res.headers.get("Content-Type")?.split(";")[0].trim()===streamType){
            if(!res.body?.getReader){linesMode=false;close();continue;}
            connection=streamedPages(res.body);
          }
        }
        if(connection){
          const packet=await connection.next();
          if(packet.done)throw Error("truncated stream");
          ({page:body,receivedMs}=packet.value);
        }else{
          body=await res.text();
          if(!body.endsWith("\n"))throw Error("truncated page");
        }
      } catch(err) {
        if(live!==run)return;
        clearTimeout(deadline);
        const rebuilding=res?.status===425;
        close();
        const wait=Math.min(1000,250*2**Math.min(failures++,2));
        mark(rebuilding?"rebuilding":"retrying");
        if(current===run)notice((rebuilding?t("等待重建","Rebuilding"):t("连接中断","Disconnected"))+
          " · "+t("已接收 ","Received ")+cursor+" · "+wait/1000+t(" 秒后重连"," s to retry"));
        await retry(wait);
        continue;
      } finally {
        clearTimeout(deadline);
      }
      if(live!==run)return;
      try {
        const session=res.headers.get("X-Proof-Trace");
        const lines=body.slice(0,-1).split("\n"), meta=JSON.parse(lines.shift());
        const token=connection?meta.prefix:res.headers.get("X-Proof-Prefix");
        if(connection)demand(typeof token==="string"&&token.length===64&&
          typeof meta.last==="boolean"&&(!meta.done||meta.last),"invalid stream metadata");
        // A fresh server may resume only after checking all committed bytes.
        // An older server, lacking digest support, can never change its ID.
        if(!session || (cursor && source!==session && !prefix) ||
            (prefix && initial && (res.headers.get("X-Proof-Resume")!==prefix || !token)))
          return halt(problem,"conflict");
        if(token)demand(/^[0-9a-f]{64}$/.test(token),"invalid prefix token");
        demand(Number.isSafeInteger(meta.count) && meta.count>=meta.next &&
          meta.next===cursor+lines.length && typeof meta.done==="boolean" &&
          (!meta.done || meta.next===meta.count) && (lines.length || meta.count===cursor) &&
          (meta.error===null || typeof meta.error==="string"),"cursor mismatch");
        if(!lines.length && prefix && prefix!==token)return halt(problem,"conflict");
        if(connection)window.dispatchEvent(new CustomEvent("prooftrace:page",
          {detail:{from:cursor,next:meta.next,receivedMs}}));
        if(connection&&meta.last)close();
        // Parse the whole packet before mutating the run. A protocol violation
        // is terminal, unlike a network error whose packet can be retried.
        const events=lines.map(line=>JSON.parse(line));
        await ingestBatch(run,events);
        if(live!==run)return;
        run.archive.receipt={cursor:meta.next,source:session,prefix:token};
        sessions.update(run);
        const busy=run.archive.pressure(meta.done);
        if(busy)await busy;
        if(live!==run)return;
        if(failures || (source && session!==source)){
          reconnects++;
          if(current===run)notice();
          failures=0;
        }
        cursor=meta.next;
        source=session;
        prefix=token;
        if(meta.done && (meta.error || !run.end)){
          if(meta.error==="source prefix changed")return halt(problem,"conflict");
          if(meta.error==="source was truncated")
            return halt(t("文件已截断，已停止跟随。","Source truncated. Follow stopped."),"conflict");
          return halt(t("输入异常或中断，请查看终端。","Invalid or interrupted input. Check the terminal."));
        }
        mark(meta.done?"finishing":"following");
        if(events.length || meta.done)paint(meta.done);
        if(meta.done&&viewWaiting)await viewWaiting;
        if(meta.done){mark("complete");return;}
        // Older servers may ignore wait_ms. Do not busy-loop on empty responses.
        if(!events.length)await sleep(20);
      } catch(err) {
        return halt(t("无法读取数据流 · ","Stream error · ")+err.message);
      }
    }
  }finally{
    window.removeEventListener("offline",abort);
    close();
  }
}
const sources=new Map();
function sourceOption(item){
  const result=runtime?.verdict(item);
  return [sourceLabel(item),item.engine?item.problem:item.title,result].filter(Boolean).join(" · ");
}
function finishReceipt(run){
  const item=sources.get(run.source);
  if(!runtime||!item)return;
  runtime.complete(item,run);
  const option=Array.from($("sources").options).find(o=>o.value===item.id);
  if(option)option.textContent=sourceOption(item);
}
function sourceLabel(item) {
  const started=new Date(item.started);
  if(item.engine)return item.prover+" · "+(Number.isFinite(+started)?started.toLocaleTimeString(undefined,{hour12:false}):item.id.slice(-8));
  const stamp=Number.isFinite(+started)?started.toLocaleString(undefined,{month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hour12:false}):item.id;
  return stamp+" · "+item.steps.toLocaleString()+" "+t("步","steps");
}
let checkingReceipts=false,receiptTimer=0;
async function refreshReceipts(){
  if(!runtime||checkingReceipts||document.hidden||current&&!$("example-picker").open)return;
  checkingReceipts=true;
  try{await fetchSources(true);}finally{checkingReceipts=false;}
}
document.addEventListener("visibilitychange",refreshReceipts);
async function fetchSources(refresh=false){
  if((!window.PTWorkbench?.sources&&!runtime)||location.protocol==="file:")return;
  try{
    const items=await window.PTWorkbench?.sources?.().catch(e=>{if(refresh)throw e;return [];})||[];
    const local=runtime?await runtime.load(refresh):[];
    items.push(...local);
    if(refresh&&(!items.length||current&&!$("example-picker").open))return;
    // A GET started before a local click may contain an earlier snapshot.
    if(runtime){
      const byID=new Map(items.map(item=>[item.id,item]));
      for(const info of runtime.started.values()){
        if(!byID.has(info.id)||info.status==="finished"||info.status==="interrupted")byID.set(info.id,info);
      }
      items.length=0;
      for(const item of byID.values())items.push(item);
      items.sort((a,b)=>Date.parse(b.started)-Date.parse(a.started));
      runtime.index(items);
      if(!refresh)renderGallery($("example-picker").open);
      clearTimeout(receiptTimer);
      if(items.some(i=>i.engine&&["running","archiving","unavailable"].includes(i.status)))
        receiptTimer=setTimeout(refreshReceipts,1500);
    }
    const select=$("sources");
    select.replaceChildren(new Option(t("选择运行","Choose run"),""));
    for(const item of items){
      sources.set(item.id,item);
      const option=new Option(sourceOption(item),item.id);
      option.title=item.id+" · "+item.detail;
      option.disabled=["interrupted","unavailable"].includes(item.status);
      select.append(option);
    }
    select.hidden=!items.length;
    select.value=current?.source||"";
  }catch(err){
    if(!refresh&&!sourceId&&document.body.dataset.latest)notice(t("未连接运行库","Run library unavailable"));
  }
}
$("sources").onchange=()=>{
  const key=$("sources").value;
  if(!key){$("sources").value=current?.source||"";return;}
  openSource(key,new URLSearchParams());
};
function openSource(key,params,options){
  notice();
  const existing=runs.find(r=>r.source===key&&!r.broken);
  if(existing) {live=existing;change(existing);return;}
  const item=sources.get(key);
  const run=trace();
  run.source=key;
  run.sourceLabel=item?sourceLabel(item):key;
  runs.push(run);
  live=run;
  change(run,options);
  return followSource(run,params,options?.peer);
}
async function followSource(run,params,peer=null) {
  const sourceId=run.source;
  let positioned=false;
  const paint=streamFrames(run);
  const cursor=Number(params.get("choice")||params.get("step"));
  const showProgress=value=>{
    $("progressNote").textContent=t("载入指定运行","Loading run")+" · "+value;
    $("loading").hidden=false;
    $("cancel").hidden=true;
  };
  try {
    showProgress(sourceId);
    const reader=runtime?.owns(sourceId)?runtime:window.PTWorkbench;
    demand(reader?.follow,t("记录来源未接入","No such provider"));
    await reader.follow(sourceId, async (events,done,info)=>{
      const seed=runtime?.started.get(sourceId);
      if(seed&&!run.header&&events.length){
        demand(events[0].problem===seed.problem&&events[0]["x-experiment"]?.input_sha256===seed.input_sha256,
          t("题目指纹不符","Input identity mismatch"));
      }
      await ingestBatch(run,events);
      sessions.update(run);
      const pending=run.archive.pressure(done);
      if(pending)await pending;
      demand(!done||run.end,"Missing finish");
      if(done)finishReceipt(run);
      if(current!==run||compare)return;
      const backlog=info.after<info.last_seq;
      if(backlog) {
        showProgress(info.after+" / "+info.last_seq);
        $("progress").value=info.after/info.last_seq;
      } else $("loading").hidden=true;
      if(!follow){paint(done);return;}
      // Loading an existing archive paints once. An active journal can
      // advance faster than its reader, so publish intermediate prefixes too.
      if(backlog&&info.status==="finished")return;
      const target=run.choices[cursor-1];
      if(!positioned && (done || !cursor || target)) {
        if(target) {
          if(params.has("step"))move(target.pos);
          else {at=endOf(run);pick(await run.archive.task(()=>target.id),target);}
        } else {
          const key=params.get("node");
          if(done&&key&&run.nodes.has(key)){at=endOf(run);pick(key);}
          else if(done)change(run);
          else followTail(run);
          if(cursor)notice(t("此记录没有该步号。","No such step in this trace."));
        }
        PTScales.open(run,params,render);
        positioned=true;
      } else paint(done);
    });
    if(peer&&current===run&&!compare&&runs.includes(peer)&&complete(peer)&&complete(run)&&
       peer.header["x-experiment"]?.input_sha256&&
       peer.header["x-experiment"].input_sha256===run.header["x-experiment"]?.input_sha256){
      matchMode=params.get("match")==="exact"?"exact":"structure";
      openPair(peer,run);
    }
  } catch(error) {
    run.broken=true;run.incomplete=true;
    finishReceipt(run);
    if(!run.header){
      run.archive.close();
      runs.splice(runs.indexOf(run),1);
      if(live===run)live=null;
    }
    if(current===run){
      if(!run.header)change(null);
      else{at=endOf(run);render();}
      notice(t("指定运行未能完整读取 · ","Pinned trace unavailable or incomplete · ")+error.message);
    }else render();
  } finally {if(!current||current===run||compare&&right===run)$("loading").hidden=true;}
}
async function start() {
  language();
  const params=new URLSearchParams(location.search);
  const packed=$("packed");
  if(packed && sourceId)packed.remove();
  if(packed && !sourceId) {
    $("loading").hidden=false;
    $("open").disabled=true;
    $("cancel").hidden=true;
    $("startup").hidden=true;
    const pending=[];
    try {
      const items=JSON.parse(packed.textContent);
      packed.textContent="";packed.remove();
      for(const [i,item] of items.entries()) {
        $("progressNote").textContent=t("正在解压轨迹","Reading compressed trace")+"  "+(i+1)+" / "+items.length;
        $("progress").value=0;
        const bytes=Uint8Array.from(atob(item),c=>c.charCodeAt(0));
        const run=trace();
        pending.push(run);
        run.filename="Report "+(i+1);
        const file=new File([bytes],"report.jsonl.gz");
        await importRun(run,file,fraction=>{$("progress").value=fraction;});
        await run.archive.pressure(true);
        demand(run.end,"Missing finish");
      }
      reports.push(...pending);
      runs.unshift(...pending);
    } catch(err) {
      for(const r of pending)r.archive.close();
      notice(t("压缩报告未载入。","Compressed report failed to open. ")+" "+err.message);
    } finally {
      $("loading").hidden=true;
      $("open").disabled=false;
      $("cancel").hidden=false;
    }
  }
  const preset=!live&&!sourceId&&sample(params.get("demo"));
  if(!live&&!reports.length) {
    await fetchSources();
    if(!current&&!preset&&(sourceId||params.get("view")!=="examples"||!gallery.rows.length)) {
      const key=sourceId||(document.body.dataset.latest&&[...sources.values()].find(x=>!["interrupted","unavailable"].includes(x.status))?.id);
      if(key){
        $("startup").hidden=true;
        await openSource(key,params,{initial:true});
        const other=params.get("against");
        if(runtime&&other&&other!==key&&current?.source===key&&complete(current)){
          const digest=sources.get(key)?.input_sha256;
          if(digest&&sources.get(other)?.input_sha256===digest)
            await openSource(other,params,{initial:true,peer:current});
          else notice(t("第二条记录缺失或输入不同。","Second run missing or input differs."));
        }
        return;
      }
    }
  }
  $("startup").hidden=true;
  const lane=reports[Number(params.get("lane"))-1];
  if(live)move(at,false);else change(lane||preset||current||runs[0]);
  if(params.get("view")==="experiments")lab.show("local");
  if(!current)return;
  if((params.get("view")==="compare"||!lane&&reports.length===2)&&!live&&peers(current).length>1)$("compare").click();
  if(!live && !compare && params.has("step")) {
    const row=current.choices[Number(params.get("step"))-1];
    if(row) move(row.pos);
    else notice(t("此记录没有该步号。","No such step in this trace."));
  }
  if(!live && !compare) {
    const choice=current.choices[Number(params.get("choice"))-1];
    const key=choice?await current.archive.task(()=>choice.id):params.get("node");
    if(key && current.nodes.get(key)?.pos<=at)pick(key,choice);
    PTScales.open(current,params,render);
  }
  if(live)poll();
  $("startup").hidden=true;
}
start();
})();
