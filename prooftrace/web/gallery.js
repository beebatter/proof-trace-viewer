// Public recordings are validated at build time. Keep their previews separate
// from the run list, storage and playback until a reader chooses a problem.
(() => {
"use strict";
const {ancestry}=typeof module!=="undefined"?require("./contribution.js"):window.PTContribution;

function preview(records){
  const header=records[0],end=records.at(-1);
  const nodes=new Map(), steps=[], references=new Set();
  for(const row of records){
    if(row.type==="node"){
      nodes.set(row.id,row);
      for(const p of row.parents)references.add(p);
    }else if(row.type==="select")steps.push(row);
  }
  let missing=0;
  for(const id of references)if(!nodes.has(id))missing++;
  const proof=end.type==="finish"&&["proved","unsatisfiable"].includes(end.status)
    ? ancestry(nodes,end.root) : null;
  const cited=proof&&!proof.missing?proof.used:null;
  return {prover:header.prover,selection:header.selection,status:end.status,
    count:steps.length,nodes:nodes.size,missing,proof:cited?.size??null,
    marks:steps.map(row=>cited?cited.has(row.id):null),
    steps:steps.map(({step,id,formula})=>({step,id,formula:formula??nodes.get(id).formula}))};
}

function prepare(collection,examples){
  const byKey=new Map(),columns=new Map(),rows=[];
  let longest=0;
  for(const item of collection?.cases||[]){
    const lanes=new Map(),seen=new Map();
    for(const {key} of item.traces){
      const data=preview(examples[key]);
      const kind=JSON.stringify([data.prover,data.selection]);
      const number=(seen.get(kind)||0)+1;
      seen.set(kind,number);
      const column=kind+number;
      if(!columns.has(column))columns.set(column,{prover:data.prover,selection:data.selection,number,column});
      lanes.set(column,{key,...data});
      byKey.set(key,item);
      longest=Math.max(longest,data.count);
    }
    const words=[item.id,...item.title,...item.topic,item.original_title,...Array.from(lanes.values(),x=>x.prover)];
    rows.push({item,lanes,words:words.join(" ").toLowerCase()});
  }
  return {collection,rows,columns:[...columns.values()],byKey,longest};
}

function element(tag,cls="",text){
  const e=document.createElement(tag);
  if(cls)e.className=cls;
  if(text!==undefined)e.textContent=text;
  return e;
}
function action(cls,label,click){
  const e=element("button",cls,label);
  e.type="button";e.onclick=click;
  return e;
}
// Width encodes event count on one common scale. Taller ticks also mark proof
// citations so that the distinction does not depend on colour perception.
function ticks(lane,longest){
  const chart=element("span","eg-chart");
  chart.setAttribute("aria-hidden","true");
  const stride=Math.max(1,Math.ceil(longest/64));
  for(let i=0;i<lane.count;i+=stride){
    const end=Math.min(lane.count,i+stride);
    const used=lane.marks.slice(i,end).includes(true);
    const bar=element("i",used?"eg-used":"");
    bar.style.width=(100*(end-i)/longest)+"%";
    if(stride===1){
      const {step,id,formula}=lane.steps[i];
      bar.dataset.step=step;
      bar.title="#"+step+" · "+id+"\n"+formula;
    }
    chart.append(bar);
  }
  return chart;
}

function render(host,model,{t,kinds,results,open,save,close}){
  const {collection,rows,columns,byKey,longest}=model;
  if(!rows.length)return;
  host.hidden=false;
  host.classList.remove("eg-native");
  host.style.setProperty("--tracks",columns.length);
  host.classList.toggle("eg-wide",columns.length>2);
  const toolbar=element("div","eg-top");
  const heading=element("div","eg-heading");
  const h=element("h2","",collection.name+" "+collection.version);
  h.id="gallery-title";
  const total=element("span","eg-total");
  total.setAttribute("role","status");
  heading.append(h,total);
  const search=element("input","eg-search");
  search.type="search";
  search.placeholder=t("查找题号、题名或领域","Find an ID, title or topic");
  search.setAttribute("aria-label",search.placeholder);
  toolbar.append(heading,search);
  if(close){
    const exit=action("eg-close bare","×",close);
    exit.setAttribute("aria-label",t("关闭","Close"));
    toolbar.append(exit);
  }
  const label=col=>col.prover+(col.number>1?" "+col.number:"")+" · "+kinds[col.selection];
  const header=element("div","eg-grid eg-header");
  const body=element("div","eg-body");
  const list=[],sorters=[];
  let sort=null,dir=0;
  function update(){
    const tokens=search.value.trim().toLowerCase().split(/\s+/);
    const ordered=list.slice();
    if(dir)ordered.sort((a,b)=>{
      const x=a.lanes.get(sort),y=b.lanes.get(sort);
      return !x||!y?Number(!x)-Number(!y):dir*(x.count-y.count);
    });
    let shown=0;
    for(const row of ordered){
      row.el.hidden=!tokens.every(word=>row.words.includes(word));
      if(!row.el.hidden)shown++;
      body.append(row.el);
    }
    for(const {col,button} of sorters){
      const order=col.column===sort?dir:0;
      button.textContent=label(col)+(order===1?" ↑":order===-1?" ↓":" ↕");
      button.setAttribute("aria-pressed",String(!!order));
    }
    empty.hidden=!!shown;
    const count=shown===rows.length?String(shown):shown+" / "+rows.length;
    total.textContent=t(count+" 道示例",count+" examples")+(shown===rows.length?
      t(" · "+byKey.size+" 条实跑轨迹"," · "+byKey.size+" recorded runs"):"");
  }
  header.append(element("span","",t("题目","Problem")));
  for(const col of columns){
    const b=action("bare","",()=>{
      dir=sort!==col.column||!dir?-1:dir===-1?1:0;
      sort=col.column;update();
    });
    b.title=t("按事件数排序","Sort by recorded count");
    sorters.push({col,button:b});header.append(b);
  }
  const legend=element("div","eg-legend");
  legend.append(element("span","",longest<=64?t("点数字看全程，点柱看当步","Count for full run · Tick for one step"):t("点击数字回放","Select a count to replay")),
    element("span","eg-key",t("高柱为最终证明引用的子句","Tall ticks mark clauses cited in the proof")));
  const empty=action("eg-reset",t("没有匹配题目，清除筛选","No matches. Clear filter"),()=>{
    search.value="";update();search.focus();
  });
  for(const row of rows){
    const {item,lanes}=row;
    const el=element("div","eg-grid eg-row");
    const keys=[...lanes.values()].map(l=>l.key);
    el.dataset.problem=item.id;
    const title=action("eg-title","",()=>open(keys[0]));
    title.title=item.original_title||t(...item.title);
    const detail=element("span","eg-meta");
    detail.append(element("code","",item.id),element("span","",t(...item.topic)));
    title.append(element("strong","",t(...item.title)),detail);
    el.append(title);
    for(const col of columns){
      const lane=lanes.get(col.column);
      if(!lane){el.append(element("span","eg-absent","—"));continue;}
      const b=action("eg-lane","",event=>open(lane.key,null,Number(event.target.dataset.step)));
      b.dataset.key=lane.key;
      const events=lane.count+" "+kinds[lane.selection];
      const evidence=lane.proof===null?t("证明引用不可用","Proof citations unavailable"):
        t("证明引用 "+lane.proof+" 个节点",lane.proof+" proof nodes");
      const warning=lane.missing?(lane.proof?
        t("旁支缺 "+lane.missing+" 个父节点",lane.missing+" missing parents outside the proof"):
        t("缺 "+lane.missing+" 个父节点",lane.missing+" missing parents")):"";
      const desc=[item.id,col.prover,events,results[lane.status],evidence,warning].filter(Boolean).join(" · ");
      b.title=desc;b.setAttribute("aria-label",desc);
      b.append(element("span","eg-mobile",label(col)),element("b","",String(lane.count)));
      if(lane.count)b.append(ticks(lane,longest));
      else b.append(element("span","eg-zero",t("仅看图 · "+lane.nodes+" 节点","Graph · "+lane.nodes+" nodes")));
      if(warning){
        const note=element("span","eg-warning","!");
        note.title=warning;
        b.append(note);
      }
      el.append(b);
    }
    const actions=element("div","eg-actions");
    if(keys.length===2){
      const compare=action("eg-compare",t("对照","Compare"),()=>open(...keys));
      compare.setAttribute("aria-label",t("双轨对照 ","Compare ")+item.id);
      actions.append(compare);
    }
    const source=action("eg-file bare",t("原题 ↓","File ↓"),()=>save(item.input));
    source.title=t("下载原题 ","Download ")+item.input.file;
    source.setAttribute("aria-label",source.title);
    actions.append(source);
    el.append(actions);
    list.push({...row,el});
  }
  const credit=element("div","eg-credit",collection.credit);
  host.replaceChildren(toolbar,legend,header,body,empty,credit);
  search.onkeydown=e=>{
    if(e.key==="Enter"&&!e.isComposing){
      // Enter in the search field is a preview, never launch a solver on filtering.
      const hits=body.querySelectorAll(".eg-row:not([hidden])");
      if(hits.length===1)hits[0].querySelector(".eg-lane")?.click();
    }
  };
  search.oninput=update;update();
}
const api={preview,prepare,render};
if(typeof window!=="undefined")window.PTGallery=api;
if(typeof module!=="undefined")module.exports=api;
})();
