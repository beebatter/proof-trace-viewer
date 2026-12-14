/* Inspect a single statement and its evidence, then place it in the trace.
 * No dependency on a particular prover or problem.
 */
(() => {
"use strict";
const S=window.PTSemantics,F=window.ProofTraceFigure;
const el=(tag,cls,value)=>{
  const e=document.createElement(tag);e.className=cls;
  if(value!==undefined) e.textContent=value;
  return e;
};
const short=(s,n=38)=>s.length>n?s.slice(0,n-1)+"…":s;
function button(value,fn,cls="sm-btn") {
  const b=el("button",cls,value);b.type="button";b.onclick=fn;return b;
}
const summaries=new WeakMap();
const modes=new WeakMap();
const orders=new WeakMap();
function ordered(run) {
  if(!orders.has(run)) {
    const a=run.analysis;
    const items=Array.from(run.used,id=>run.nodes.get(id));
    items.sort((p,q)=>a.level[a.index.get(p.id)]-a.level[a.index.get(q.id)]||p.pos-q.pos);
    orders.set(run,{items,index:new Map(items.map((n,i)=>[n.id,i]))});
  }
  return orders.get(run);
}
function series(run,slot) {
  const event=run.choices.length?run.choices[slot]:run.order[slot];
  const node=run.nodes.get(event.id);
  // Archived proof order can have forward references. Search summaries use
  // only the prefix available at the actual choice.
  const pos=run.header.mode==="proof"?run.log.length-1:event.pos;
  return S.makeContext(run,node,pos,false,event.type==="select"?event:null);
}
// A bounded series of short tasks gives the browser time to paint a large run.
function scan(run,host,done,failed) {
  const items=run.choices.length?run.choices:run.order;
  const count=items.length, prefix=host.textContent;
  let data=summaries.get(run);
  if(!data) {
    data={groups:new Map(),rows:[],total:count};
    summaries.set(run,data);
  }
  // Batch nearby choices, but keep random seeks to a fraction of the
  // cache. This is a prefetch hint only. Context may need other ancestors.
  function windowAt(first) {
    const positions=new Set(), pages=new Set();
    const archive=run.archive,budget=archive.maxPages?Math.ceil(archive.maxPages/2):20;
    let end=first,bytes=0;
    const add=pos=>{
      const page=archive.find(pos);
      if(!pages.has(page)){
        if(bytes+page.size>4*1024*1024)return false;
        pages.add(page);bytes+=page.size;
      }
      positions.add(pos);
      return true;
    };
    batch: while(end<count && end-first<256 && pages.size<budget) {
      const action=items[end++], node=run.nodes.get(action.id);
      // An oversized page is read on demand by task(), one row at a time.
      if(!add(action.pos)||!add(node.pos))break;
      for(const id of node.parents) {
        if(pages.size>=budget)break;
        const parent=run.nodes.get(id);
        if(parent && (parent.pos<=action.pos || run.header.mode==="proof") && !add(parent.pos))break batch;
      }
    }
    return {positions:[...positions],end};
  }
  function classify(end) {
    if(!host.isConnected)return;
    const start=performance.now();
    while(data.rows.length<end) {
      const i=data.rows.length,ctx=series(run,i);
      const m=S.read(ctx),k=S.group(m);
      // A page fault retries at the first uncommitted row. Finish reading
      // every field before exposing either the row or its category count.
      const row={index:i+1,id:ctx.node.id,kind:m.kind,category:k,flags:m.flags||[],
        missing:ctx.missing.length,partial:ctx.partial,interval:ctx.interval,at_ms:ctx.selected?ctx.selected.at_ms:ctx.node.at_ms,registration_ms:ctx.node.at_ms,forced:ctx.selected?.forced};
      if(!data.groups.has(k)) data.groups.set(k,[]);
      data.groups.get(k).push(i);
      data.rows.push(row);
      if((i&15)===15 && performance.now()-start>9) break;
    }
  }
  async function readBatch() {
    const batch=await run.archive.task(()=>windowAt(data.rows.length),()=>host.isConnected);
    if(!batch)return;
    await run.archive.prefetch(batch.positions);
    await run.archive.task(()=>classify(batch.end),()=>host.isConnected);
  }
  function chunk() {
    if(!host.isConnected)return;
    if(run.archive?.disk && data.rows.length<count) {
      readBatch().then(progress,()=>{if(host.isConnected)failed();});
    } else {
      classify(count);
      progress();
    }
  }
  function progress() {
    if(!host.isConnected)return;
    if(data.rows.length<count) {
      host.setAttribute("aria-busy","true");
      host.textContent=prefix+"  "+data.rows.length+" / "+count;
      setTimeout(chunk,0);
    } else {
      host.removeAttribute("aria-busy");
      done(data);
    }
  }
  if(count<80||data.rows.length===count) chunk(); else setTimeout(chunk,0);
}
function survey(host,run,en,go) {
  const t=(z,e)=>en?e:z, rows=run.choices.length?run.choices:run.order;
  if(!run.end||run.broken||!rows.length) return;
  const choices=!!run.choices.length, n=rows.length;
  const wrap=el("div","sm-survey");
  host.append(wrap);
  const start=()=>{
    wrap.textContent=t("按公式分析中","Reading formulas");
    scan(run,wrap,stats=>{
      const fmt=n=>n.toLocaleString(en?"en":"zh-CN");
      const title=el("div","sm-strip");
      const sequence=choices?t("选句","choices"):t("节点","nodes");
      title.append(el("h3","",choices?t("搜索在处理什么？","What did the search process?"):t("推导由什么组成？","What makes up this derivation?")),
        el("span","sm-dim",fmt(n)+" "+sequence));
      const exp=button(t("分类数据 ↓","Categories ↓"),()=>{
        const data={schema:"prooftrace/categories-v1",problem:run.header.problem,prover:run.header.prover,
          order:choices?run.header.selection:"node in file order",labels:"structural diagnostics, not proof utility",
          counts:Object.fromEntries(Array.from(stats.groups,([k,ids])=>[k,ids.length])),rows:stats.rows};
        F.save(new Blob([JSON.stringify(data)],{type:"application/json"}),"categories.json");
      },"sm-save");
      title.append(exp);
      const bins=Math.min(n,96);
      const graph=F.svg("svg",{viewBox:"0 0 960 45",preserveAspectRatio:"none","class":"sm-timeband",
        role:"img","aria-label":t("各阶段的类型占比","Category shares over the trace")});
      const colors=S.categories;
      for(let j=0;j<bins;j++) {
        const a=Math.floor(j*n/bins),b=Math.floor((j+1)*n/bins);
        const groups=new Map();
        for(let i=a;i<b;i++) {
          const k=stats.rows[i].category;
          if(!groups.has(k)) groups.set(k,[]);
          groups.get(k).push(i);
        }
        let y=0;
        for(const [k,[zh,english,color]] of Object.entries(colors)) {
          if(!groups.has(k)) continue;
          const slots=groups.get(k),h=45*slots.length/(b-a);
          const rect=F.svg("rect",{x:j*960/bins,y,width:960/bins-(n<35?3:0.9),height:h,fill:color});
          rect.append(F.svg("title",{},"#"+(a+1)+(b>a+1?" – "+b:"")+"  "+t(zh,english)+"  "+slots.length+" / "+(b-a)));
          rect.onclick=()=>go(rows[slots[0]]);
          graph.append(rect);y+=h;
        }
      }
      const label=el("div","sm-strip sm-dim");
      label.append(el("span","","1"),el("span","",choices?t("按实际选择顺序","Choice order"):t("按记录顺序","File order")),el("span","",fmt(n)));
      const keys=el("div","sm-keys");
      for(const [key,slots] of stats.groups) {
        const [zh,eng,color]=colors[key];
        const chip=button("",()=>go(rows[slots[0]]),"sm-key");
        const colorKey=F.svg("svg",{width:11,height:11,"aria-hidden":"true"});
        colorKey.append(F.svg("rect",{width:11,height:11,fill:color,rx:2}));
        chip.append(colorKey,el("span","",t(zh,eng)),el("b","",fmt(slots.length)));
        chip.title=t("查看首次出现","Jump to first occurrence")+" #"+(slots[0]+1);
        keys.append(chip);
      }
      const detail=el("details","sm-method");
      detail.append(el("summary","",t("如何读这张图","How to read the chart")),
        el("p","",t("从左到右等分为 "+bins+" 段。色块高度代表段内比例，点击可跳到该段此类的第一步。每步仅计一个主类，详细标记可下载。颜色不衡量推理价值。",
          bins+" consecutive bins. Height indicates the share in each bin. Click to visit the first example of a category in a bin. Each entry has one display class and can carry several flags. Color does not measure utility.")));
      if(stats.rows.some(r=>r.kind==="board")) detail.append(el("p","",t(
        "棋盘优先标注占位冲突，再按空位换名、正局面、否定条件、组合和一般规则分类。占位冲突含实体重叠、空位冲突或越界，检查规则两侧。次数不等于真实走棋次数。",
        "Board priority is conflict, relabeling, positive state, negative condition, compound and single rule. Geometry checks include overlap, holes or bounds on either side. Counts are not moves.")));
      wrap.replaceChildren(title,graph,label,keys,detail);
      const concrete=stats.rows.filter(r=>r.flags.includes("position") && r.flags.includes("ground"));
      if(concrete.length) {
        const change=concrete.filter(r=>r.flags.includes("swap")).length;
        const line=el("div","sm-keys sm-states");
        line.append(el("b","",t("完整正局面","Ground positive states")+" · "+fmt(concrete.length)));
        const shown=concrete.length>12?[...concrete.slice(0,6),...concrete.slice(-6)]:concrete;
        shown.forEach((r,i)=>{
          if(i===6 && concrete.length>12) line.append(el("span","","…"));
          const suffix=r.flags.includes("swap")?t(" 换名"," relabel"):r.flags.includes("conflict")?t(" 冲突"," conflict"):"";
          line.append(button("#"+r.index+suffix,()=>go(rows[r.index-1]),"sm-ref"));
        });
        wrap.insertBefore(line,detail);
        wrap.insertBefore(el("p","sm-dim",t("列出位置全部给定的正向局面，含 "+change+" 次仅交换空位名称。按出现次数计数，不能当作走棋步数。",
          "All coordinates are given. Includes "+change+" blank relabelings. Counts occurrences, not moves.")),detail);
      }
      wrap.dataset.complete="true";
    },()=>{
      wrap.removeAttribute("aria-busy");
      wrap.replaceChildren(el("span","sm-dim",t("历史读取失败。","History unavailable.")),
        button(t("重试","Retry"),start));
    });
  };
  if(n>20000 && !summaries.has(run))
    wrap.append(button(t("分析全部 "+n+" 条记录的语义分布","Analyze all "+n+" records"),start));
  else start();
  return wrap;
}
// A finished run's category band is invariant across all choices. Only
// reuse a completed band: a disconnected, interrupted scan must be resumed.
const bands=new WeakMap();
function render(host,run,{id,pos,en,action,seek,pick}) {
  const node=run.nodes.get(id);
  host.hidden=!node||node.pos>pos;
  host.replaceChildren();
  if(host.hidden) return;
  const t=(zh,eng)=>en?eng:zh;
  const ctx=S.makeContext(run,node,pos,en,action);
  const scene=F.render(ctx),{model:m,chart}=scene;
  const done=pos===run.log.length-1 && !!run.end && !run.broken;
  const origin=run.header.prover+"  ·  "+run.header.problem;
  const head=el("div","sm-top");
  const kind=el("span","sm-type",S.name(m.kind,en));
  kind.title=t("从公式结构和可见依据自动识别","Detected from syntax and visible premises");
  host.dataset.kind=m.kind;
  const evidenceType=m.kind==="structure"?t("仅引用","References only"):m.proof?t("结构核对","Structural witness"):
    m.kind==="board"?ctx.inferredBoard?t("按输入推断","Inferred layout"):t("轨迹声明","Declared layout"):
    m.flags?.includes("checked")?t("坐标复算","Coordinates checked"):
    ["graph","sets","geometry"].includes(m.kind)?t("符号约定","Notation"):
    t("自动识别","Detected");
  head.append(kind,el("span","sm-auto",evidenceType),
    el("span","sm-code",short(id,32)),F.exportButton(scene,origin));
  const body=el("div","sm-body"),left=el("div","sm-image"),copy=el("div","sm-copy");
  left.append(chart);
  const lead=el("div","sm-strip");
  const actionLabel=({activation:t("激活","Activation"),given:t("选句","Choice"),decision:t("决策","Decision")})[run.header.selection];
  lead.append(el("span","sm-tag",m.tag));
  if(action) lead.append(el("span","sm-dim",actionLabel+" #"+action.step+(action.forced?t(" · 干预"," · Forced"):"")));
  else lead.append(el("span","sm-dim",short(node.rule,36)));
  copy.append(lead,el("h2","sm-title",m.title),el("p","sm-text",m.explain));
  if(action?.pos===pos && !ctx.separate && run.log[pos]?.type==="select") copy.append(el("p","sm-dim",t(
    "此刻选中这条已有公式。它的生成依据列在下方。","This existing statement was selected here. Its derivation is shown below.")));
  if(m.warning) copy.append(el("p","sm-warning",m.warning));
  if(ctx.parents.length) {
    const refs=el("div","sm-chips");
    refs.append(el("span","sm-dim",t("依据","From")));
    for(const p of ctx.parents.slice(0,6)) {
      const b=button(short(p.id,22),()=>pick(p.id),"sm-ref");
      b.title=p.formula;refs.append(b);
    }
    if(ctx.parents.length>6) refs.append(el("small","",t("另有 ","Plus ")+(ctx.parents.length-6)));
    copy.append(refs);
  }
  body.append(left,copy);
  const evidence=el("details","sm-method sm-raw");
  const label=el("summary","",t("为什么这样画 · 对照原式","How this was read · Source formulas"));
  evidence.append(label);
  evidence.ontoggle=()=>{
    if(!evidence.open||evidence.children.length>1) return;
    evidence.append(el("p","",m.basis),el("b","",node.id+" · "+node.rule),el("pre","",ctx.node.formula));
    if(ctx.node.formula!==node.formula) evidence.append(el("small","",t("生成时","At registration")),el("pre","",node.formula));
    for(const p of ctx.parents) evidence.append(el("b","",p.id+" · "+p.rule),el("pre","",p.formula));
    if(m.proof) evidence.append(el("b","",t("结构核对","Structural witness")),el("pre","",JSON.stringify(m.proof,null,2)));
    if(ctx.missing.length) evidence.append(el("p","sm-warning",t("未见来源 ","Missing sources ")+ctx.missing.join(", ")));
  };
  const controls=el("div","sm-controls");
  const mode=el("select","sm-mode");
  const proof=done&&run.used&&run.used.has(id)?ordered(run):null;
  const options=[["node",t("逐条推导","Nodes")]];
  if(run.header.selection!=="none" && run.choices.length) options.unshift(["select",t("逐步选择","Choices")]);
  if(proof) options.unshift(["proof",t("沿证明读","Proof order")]);
  let selected=modes.get(run);
  if(!options.some(([key])=>key===selected) || (selected==="select" && !action))
    selected=proof?"proof":action?"select":"node";
  for(const [id,value] of options) {
    const opt=el("option","",value);opt.value=id;opt.selected=id===selected;mode.append(opt);
  }
  mode.setAttribute("aria-label",t("选择阅读顺序","Reading order"));
  const items=selected==="proof"?proof.items:selected==="select"?run.choices:run.order;
  const slot=selected==="proof"?proof.index.get(id):selected==="select"?(action?.step||0)-1:node.ordinal;
  const at=i=>{
    if(i<0 || i>=items.length) return;
    modes.set(run,selected);
    if(selected==="proof") pick(items[i].id); else seek(items[i].pos);
  };
  mode.onchange=()=>{
    const value=mode.value;
    modes.set(run,value);
    if(value==="proof") pick(proof.items[0].id);
    else if(value==="select") seek(run.choices[(ctx.selected?.step||1)-1].pos);
    else seek(node.pos);
  };
  const no=el("input","sm-index");no.type="number";no.min=1;no.max=items.length;
  no.setAttribute("aria-label",t("跳到图解序号","Jump to diagram"));
  if(slot>=0) no.value=slot+1;
  no.onchange=()=>{if(no.checkValidity() && no.value) at(no.valueAsNumber-1);};
  no.onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();no.blur();}};
  controls.append(mode,no,el("span","sm-dim","/ "+items.length));
  const foot=el("div","sm-caption",selected==="proof"?
    t("沿结论引用，从前提读到结果。这里按推导深度排列。","Read the result ancestry in dependency order."):
    selected==="select"?run.header["x-order"]==="separate"?t("已提供选择先后，选择时的图未知。","Choice order only. Graph timing unknown."):
      t("按实际处理顺序。连续选中的两条公式未必互相推导。","Processing order. Consecutive selections need not be related."):
      t("按记录中的节点顺序。箭头只表示引用。","Node order in the file. Arrows indicate dependencies."));
  host.append(head,body);
  if(ctx.interval && (action.pos===pos || done && selected==="select")) {
    const {registered_after:k,between,elapsed_ms:ms}=ctx.interval;
    const bar=el("div","sm-lag");
    const mark=k?t("第 "+k+" 次选择后登记","Recorded after #"+k):t("首次选择前登记","Before first choice");
    const elapsed=ms!=null?" · "+(ms>1000?(ms/1000).toFixed(2)+" s":ms.toFixed(1)+" ms"):"";
    const jump=button(mark,()=>{modes.set(run,"node");seek(node.pos);},"sm-ref");
    jump.title=t("回到这条公式第一次登记时","Return to registration");
    const middle=el("span","",t("相隔 "+between.toLocaleString("zh-CN")+" 次选择","Intervening choices: "+between.toLocaleString("en"))+elapsed);
    middle.title=t("按事件顺序统计，不能说明每一步都能选它。","Based on the event order. Eligibility during the interval is unknown.");
    bar.append(jump,middle,el("b","",actionLabel+" #"+action.step));
    host.append(bar);
  }
  host.append(controls,foot,evidence);
  if(done) {
    let band=bands.get(run);
    if(band?.en===en && band.wrap?.dataset.complete==="true")host.append(band.wrap);
    else {
      band={en};
      band.wrap=survey(host,run,en,row=>band.visit(row));
      bands.set(run,band);
    }
    band.visit=row=>{
      modes.set(run,row.type);
      seek(row.pos);
      host.scrollIntoView({block:"start"});
    };
  }
  return scene;
}
window.PTLens={render,survey,reset:r=>modes.delete(r)};
})();
