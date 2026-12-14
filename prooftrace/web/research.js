/* Evidence links for the research desk. No problem-specific routes or ids. */
(() => {
"use strict";
const F=window.ProofTraceFigure, P=window.PTProfile, S=window.PTSemantics;
const states=new WeakMap();
// Reuse locale formatters across every label of every timeline redraw.
const formats=["zh-CN","en"].map(lang=>new Intl.NumberFormat(lang,{maximumFractionDigits:3}).format);
const el=(tag,cls,label)=>{
  const e=document.createElement(tag);
  if(cls)e.className=cls;
  if(label!==undefined)e.textContent=label;
  return e;
};
const clip=(s,n=30)=>s.length>n?s.slice(0,n-1)+"…":s;
function button(text,fn,cls="rs-btn"){
  const b=el("button",cls,text);b.type="button";b.onclick=fn;return b;
}
const palette={newInferences:"#2d61bc",gap:"#6548b2",elapsed_ms:"#87569e",size:"#007f78",parents:"#457693",width:"#2862b7",support:"#008477",joins:"#7250aa"};
const E=window.PTEvolution;
const labels={
  evolution:["搜索空间演化","Graph growth"],
  newInferences:["选后新推论","Inferences after choice"],gap:["相隔选择次数","Intervening choices"],elapsed_ms:["登记至选中 · ms","Registration to choice · ms"],
  size:["队列规模","Queue size"],parents:["引用数","References"],width:["每层节点","Layer width"],support:["结论所用","Result ancestry"],joins:["合并节点","Joins"]
};
const marks={
  growth:["单步扩张最多","Largest expansion"],
  forced:["首次干预","First intervention"],revisited:["全部选过","All revisited"],partial:["部分选过","Some revisited"],unseen:["均未选到","None revisited"],
  peak:["登记高峰","Most registrations"],gap:["最长间隔","Largest gap"],queue:["队列峰值","Largest queue"],join:["最多依据","Most premises"],
  root:["结论依据","Result ancestry"],widest:["最宽层","Widest layer"],fork:["最多分支","Most children"]
};
const seen=(row,pos)=>row&&row.pos<=pos;
function render(host,rail,run,{pos,id,en,action,selection,pick,seek,refresh,expanded,panelWidth}) {
  host.replaceChildren();rail.replaceChildren();
  host.hidden=rail.hidden=true;
  if(!run.header||run.broken||!id||!run.nodes.has(id))return;
  const t=(z,e)=>en?e:z;
  const fmt=formats[en?1:0];
  const final=!!run.end&&pos===run.log.length-1;
  const mode=P.order(run),separate=mode==="separate",layers=mode==="layers";
  const index=layers?(final?run.analysis.level[run.analysis.index.get(id)]:null):action?.step;
  const units=layers?t("层 ","D"): "#";
  // Stream and replay use only sealed intervals and the open prefix.
  // Current evidence and local links always respect the visible prefix.
  const overview=final?P.profile(run,pos):!layers&&run.header.mode==="search"?P.prefix(run,pos):null;
  let state=states.get(run);
  if(!state){state={};states.set(run,state);}
  const node=run.nodes.get(id);
  const choose=(key,ev)=>{
    if(ev && !final)seek(ev.pos);else pick(key,ev);
  };
  const revisit=(s)=>{if(s)seek(s.pos);};
  const sel=key=>selection(run,key,pos);
  const actionWord=({given:t("选句","Choice"),activation:t("激活","Activation"),decision:t("决策","Decision")})[run.header.selection];
  const groups=overview?.groups||[];
  const group=P.groupFor(overview,id,action?.step,state.group);
  const inspect=(target,s,from)=>{
    state.group=from?.index;state.local=null;
    choose(target,s);
  };
  const showPin=async(p)=>{
    if(!p.id){
      // Landmark indices contain no identifiers from evicted pages.
      try{
        const current=host.firstChild;
        const id=await run.archive.task(()=>run.choices[p.index-1].id,()=>current?.isConnected);
        if(!current?.isConnected)return;
        p={...p,id};
      }catch{return;}
    }
    PTScales.branch(run);
    const key=p.group?.members[0]?.id||p.id;
    const step=p.group?p.group.members[0].step:p.index;
    state.lo=state.hi=null;
    const metric={gap:"gap",queue:"size",peak:"newInferences",root:"support",widest:"width",revisited:"gap",partial:"gap"}[p.kind];
    if(metric&&state.key!=="evolution")state.key=metric;
    inspect(key,!layers&&step?run.choices[step-1]:null,p.group);
  };
  host.hidden=false;
  const analyze=()=>{
    const start=button(t("计算全程统计","Compute full profile"),()=>{
      start.disabled=true;
      start.textContent=t("计算中…","Computing…");
      // Let the pending state paint before the explicit full pass.
      requestAnimationFrame(()=>setTimeout(()=>{
        if(!start.isConnected)return;
        const compute=()=>P.profile(run,pos,{full:true});
        const result=run.tier?run.tier.full(compute):compute();
        Promise.resolve(result).then(()=>{if(start.isConnected)refresh();}).catch(()=>{
          start.disabled=false;start.textContent=t("读取失败，重试","Read failed, retry");
        });
      },0));
    });
    return start;
  };
  if(!overview?.rows.length) {
    const line=el("div","rs-return");
    const st=separate?t("静态全图与单独的选择序列","Static graph and separate choices"):
      run.header.mode==="proof"?t("文件中的推导顺序","File order"):
      t("当前可见记录","Visible prefix");
    line.append(el("b","",st),el("span","",fmt(P.count(run.order,pos))+t(" 个节点"," nodes")));
    if(overview?.deferred)line.append(analyze());

    host.append(line);
  } else {
    const d=overview,rows=d.rows;
    const options=(layers?["width","support","joins"]:separate?["parents","size"]:["newInferences","gap","elapsed_ms","size","parents"])
      .filter(k=>P.hasMetric(rows,k));
    if(mode==="sequence"&&E.available(run,rows.length))options.unshift("evolution");
    if(!options.includes(state.key))state.key=options[0];
    const key=state.key,growth=key==="evolution";
    const pivots=growth?E.landmarks(run,rows.length):d.pivots;
    const focusPoint=growth&&index?E.point(run,index):null;
    let lo=state.lo||1,hi=state.hi||rows.length;
    if(hi>rows.length || index && (index<lo||index>hi)) {lo=1;hi=rows.length;state.lo=state.hi=null;}
    const width=panelWidth||900;
    const binCount=Math.min(96,Math.max(14,Math.floor(width/12)));
    const stamp=[key,lo,hi,binCount].join("/");
    // Prefix rows are mutable. Only the finalized series is safe to reuse.
    const bins=final && state.binKey===stamp?state.bins:growth?E.sample(run,lo,hi,binCount):P.bins(rows,key,lo,hi,binCount);
    if(final){state.binKey=stamp;state.bins=bins;}
    const title=el("div","rs-top");
    title.append(el("h2","",layers?t("推导层次","Derivation layers"):separate?t("选择序列","Choice order"):t("搜索过程","Search profile")));
    const metric=el("select","rs-metric");
    metric.setAttribute("aria-label",t("切换统计指标","Profile metric"));
    for(const k of options){
      const opt=el("option","",t(...labels[k]));opt.value=k;opt.selected=k===key;metric.append(opt);
    }
    metric.onchange=()=>{state.key=metric.value;refresh();};
    title.append(metric);
    if(d.deferred)title.append(analyze());
    const msg=el("span","rs-note");
    title.append(msg);
    const reset=()=>{state.lo=state.hi=null;refresh();};
    const zoom=button(t("放大","Zoom"),()=>{
      const mid=index??Math.floor((lo+hi)/2),radius=Math.max(2,Math.floor((hi-lo)/8));
      state.lo=Math.max(1,mid-radius);state.hi=Math.min(rows.length,mid+radius);
      refresh();
    });
    zoom.disabled=hi-lo<=5;
    const resetBtn=button(t("全段","Reset"),reset);
    resetBtn.disabled=lo===1&&hi===rows.length;
    if(rows.length>5)title.append(resetBtn.disabled?zoom:resetBtn);
    const payload=()=>({schema:"prooftrace/profile-v1",prover:run.header.prover,problem:run.header.problem,
      mode,selection:run.header.selection,status:final?run.end.status:undefined,root:final?run.end.root:undefined,missing:final?run.analysis?.missing:undefined,
      through:pos,completed:final,
      focus:{id,index},metric:key,aggregation:growth?"sampled at exact choice positions":"max, first tie",range:[lo,hi],bins,
      rule:layers?"longest known path, sources at depth 1":separate?"static graph plus independent selection order":
        "intervening choices from registration, registrations before next choice including final tail; direct child requires reference",
      scope:d.deferred?"timeline only (fork and landmark analysis deferred)":final?"post-run descriptive statistics":"visible prefix only",
      rows,initial:d.initial,groups,pivots:pivots.map(({group,...p})=>p)});
    const save=button(t("数据 ↓","Data ↓"),async()=>{
      save.disabled=true;
      try{
        const result=payload(),parts=[];
        delete result.rows;
        parts.push(JSON.stringify(result).slice(0,-1),',"rows":[');
        for(let i=0;i<rows.length;i+=512){
          const chunk=()=>JSON.stringify(rows.slice(i,i+512)).slice(1,-1);
          if(i)parts.push(",");
          parts.push(rows.bins?await run.archive.task(chunk):chunk());
        }
        parts.push("]}");
        F.save(new Blob(parts,{type:"application/json"}),"profile.json");
      }catch{msg.textContent=t("历史读取失败","History unavailable");}
      finally{save.disabled=false;}
    },"rs-btn rs-save");
    const observation=rows[index-1];
    const span=mode==="sequence" && observation && observation.gap>0 && observation.after>=lo && index>observation.after;
    const X=42,Y=span?25:13,h=span?62:74,W=Math.max(290,width-32),dx=(W-X-10)/bins.length;
    const plot=F.svg("svg",{viewBox:"0 0 "+W+" 116",class:"rs-plot","font-family":"system-ui, sans-serif",
      width:W,height:116,role:"group","aria-label":t(...labels[key])});
    const g=F.paint(plot);
    const peak=Math.max(0,...bins.map(b=>b.peak||0));
    if(!final && !separate && !run.end)title.firstChild.textContent=run.incomplete?t("部分记录","Partial trace"):t("实时过程","Live profile");
    const formatAxis=v=>v>=1e6?(v/1e6).toFixed(1)+"M":v>=1e4?(v/1e3).toFixed(1)+"k":fmt(+v.toPrecision(3));
    for(const a of [0,.5,1]) {
      const top=Y+h*(1-a);
      g.line(X,top,W-8,top,"#d8e1ee",1);
      if(a===.5)plot.lastChild.setAttribute("stroke-dasharray","3 4");
      else plot.lastChild.removeAttribute("stroke-dasharray");
      if(peak||!a)g.text(X-6,top+4,formatAxis(peak*a),10.7,"#526880",500,"end");
    }
    // Distinguish the exact event from its display bin. Keep endpoints on
    // the discrete choice axis even when the bin height is a different peak.
    const xAt=k=>X+(k-lo+.5)*(W-X-10)/(hi-lo+1);
    if(span) {
      const a=xAt(observation.after),b=xAt(index);
      if(b-a>4) {
        g.line(a,11,b,11,"#c66a2a",1.5);
        g.circle(a,11,3.5,"#fff","#98461f");
        g.line(a,17,a,Y+h,"#b95a23",1,"2 4");
        const text=t("#"+fmt(observation.after)+" 后登记  →  #"+fmt(index)+" 选中",
          "Registered after #"+fmt(observation.after)+"  →  selected #"+fmt(index));
        if(b-a>text.length*8+12) {
          g.rect((a+b)/2-text.length*4,1,text.length*8,19,"white","none",4);
          g.text((a+b)/2,15,text,11.5,"#914216",650);
        }
      }
    }
    const describe=p=>"#"+fmt(p.index)+"    "+t("登记 ","Registered ")+fmt(p.nodes)+"  ·  "+t("已有后继 ","Extended ")+fmt(p.extended)+"  ·  "+t("暂无后继 ","Tips ")+fmt(p.tips);
    const hint=bin=>{
      if(growth)return describe(bin);
      const section=units+fmt(bin.from)+(bin.to>bin.from?"–"+fmt(bin.to):"");
      const value=bin.peak===null?t("未记录","Missing"):(bin.to>bin.from?t("最高 ","Max "):"")+fmt(bin.peak);
      return section+" · "+value+(bin.to>bin.from&&bin.peak!==null?"  ("+units+fmt(bin.index)+")":"");
    };
    let currentBin;
    const legend=()=>{
      if(growth){
        const p=focusPoint||bins.at(-1);
        msg.textContent=describe(p);
        Object.assign(plot.dataset,{step:p.index,nodes:p.nodes,tips:p.tips,extended:p.extended,edges:p.edges});
        return;
      }
      const exact=rows[index-1];
      const val=key==="size"?exact?.queue?.size:exact?.[key];
      const open=key==="newInferences"&&!final&&action&&action.step===rows.length;
      const display=open&&action.pos===pos?t("选中瞬间","At selection"):
        Number.isFinite(val)?fmt(val)+(open?t(" · 截至当前"," · so far"):""):t("无记录","N/A");
      msg.textContent=currentBin?(t("当前 ","Focus ")+units+fmt(index)+" · "+display+
        (currentBin.to>currentBin.from?t("   区间峰值 ","   Bin max ")+(currentBin.peak===null?"—":fmt(currentBin.peak)+" @ "+units+fmt(currentBin.index)):"")):
        t("点击柱形查看依据","Select a bar for evidence");
    };
    // Keep the finished histogram independent of the focus cursor. The two
    // geometries (with/without a registration span) share one viewport key.
    // No historical frame is ever looked up in this cache.
    const chartKey=[stamp,W,en].join("/");
    if(final&&state.chartKey!==chartKey){state.chartKey=chartKey;state.layers=new Map();}
    let layer=final&&state.layers.get(Y);
    if(!layer){
      const base=F.svg("g"),bars=F.paint(base),stride=Math.max(1,Math.ceil(76/dx));
      layer={base,fills:[]};
      if(growth){
        const floor=Y+h,px=b=>xAt(b.index),py=v=>floor-h*v/peak;
        for(const [field,ink,fill] of [["nodes","#2862b7","#deebff"],["extended","#00766e","#99d8cb"]]){
          const first=px(bins[0]),last=px(bins.at(-1));
          const coords=bins.map(b=>px(b)+" "+py(b[field])).join(" L");
          bars.path("M"+first+" "+floor+" L"+coords+" L"+last+" "+floor+" Z","none",fill,0);
          bars.path("M"+coords,ink,"none",2);
          bars.circle(last,py(bins.at(-1)[field]),2.7,ink,ink);
        }
      }
      bins.forEach((bin,i)=>{
        const left=X+dx*i,x=left+dx/2;
        const bh=peak&&bin.peak?bin.peak/peak*h:0;
        const bar=Math.min(dx*.81,65);
        if(growth){ /* shared axis and hit targets below */ }
        else if(bin.peak!==null)layer.fills[i]=bars.rect(x-bar/2,Y+h-Math.max(bh,1.5),bar,Math.max(bh,1.5),palette[key],"none",Math.min(2,bh/3));
        else bars.text(x,Y+h-5,"·",15,"#a5b4c8");
        if(layers && key==="width" && rows[bin.index-1].support){
          const level=rows[bin.index-1].support/peak*h;
          bars.rect(x-bar/2,Y+h-level,bar,level,"#008578","none",0);
        }
        if(!i||i===bins.length-1||i%stride===0 && i+stride<bins.length)
          bars.text(dx>55?x:!i?left:i===bins.length-1?left+dx:x,106,fmt(i===bins.length-1?bin.to:bin.from),11,"#526780",500,dx>55?"middle":!i?"start":i===bins.length-1?"end":"middle");
        const tooltip=hint(bin);
        const hit=F.svg("rect",{x:left,y:1,width:dx,height:96,fill:"transparent",role:"button",tabindex:0,
          "aria-label":tooltip,"class":"rs-hit","data-index":bin.index});
        hit.append(F.svg("title",{},tooltip));
        base.append(hit);
      });
      if(final)state.layers.set(Y,layer);
    }
    const current=bins.findIndex(bin=>index>=bin.from && index<=bin.to);
    layer.fills[layer.active]?.setAttribute("fill",palette[key]);
    layer.active=current;
    if(current>=0){
      currentBin=bins[current];
      const left=X+dx*current;
      layer.fills[current]?.setAttribute("fill","#e57231");
      g.rect(left,Y-6,dx,h+10,"#e1ecff","none",3);
      const px=currentBin.to===currentBin.from?left+dx/2:xAt(index);
      g.path("M"+(px-4)+" "+(Y-11)+" l8 0 -4 6z","#b44b15","#b44b15",1);
    }
    plot.append(layer.base);
    if(focusPoint&&index>=lo&&index<=hi){
      const fx=xAt(index);
      const cursor=F.svg("g",{"pointer-events":"none"}),c=F.paint(cursor);
      c.line(fx,Y-3,fx,Y+h+1,"#b24d14",1.4,"4 2");
      c.circle(fx,Y+h*(1-focusPoint.nodes/peak),4,"#c75b21","#fff");
      plot.append(cursor);
    }
    const target=e=>e.target.closest(".rs-hit");
    plot.onmouseover=e=>{
      const hit=target(e);
      if(hit)msg.textContent=hit.getAttribute("aria-label");
    };
    plot.onmouseout=legend;
    plot.addEventListener("focusin",plot.onmouseover);
    plot.addEventListener("focusout",legend);
    plot.onclick=e=>{
      const hit=target(e);
      if(!hit)return;
      const i=Number(hit.dataset.index)-1;
      run.archive.task(()=>inspect(rows[i].id,layers?null:run.choices[i]),()=>plot.isConnected)
        .catch(()=>{msg.textContent=t("历史读取失败","History unavailable");});
    };
    plot.onkeydown=e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();plot.onclick(e);}};
    legend();
    title.append(button("SVG ↓",()=>{
      const doc=F.svg("svg",{viewBox:"0 0 "+W+" 200",width:W,height:200,"font-family":"system-ui,sans-serif"});
      const painter=F.paint(doc);
      painter.rect(0,0,W,200,"#ffffff","none",0);
      painter.text(14,22,clip(run.header.prover+" · "+run.header.problem,Math.floor(W/15)),14,"#1b304a",650,"start");
      painter.text(14,44,t(...labels[key])+"    "+units+fmt(lo)+" – "+units+fmt(hi),13,"#425777",600,"start");
      const figure=plot.cloneNode(true);
      figure.querySelectorAll(".rs-hit").forEach(e=>e.remove());
      figure.setAttribute("y",50);
      doc.append(figure);
      painter.text(14,185,clip(foot.textContent,Math.floor(W/12)),11,"#425777",500,"start");
      const {rows,groups,...meta}=payload();
      doc.append(F.svg("metadata",{},JSON.stringify(meta)));
      F.save(new Blob([new XMLSerializer().serializeToString(doc)],{type:"image/svg+xml"}),"profile.svg");
    },"rs-btn rs-plot-save"),save);
    host.append(title,plot);
    const foot=el("p","rs-foot");
    const explanation={
      evolution:t("选中时的累计登记数。绿色为已有后继的节点，浅蓝为暂未被引用的节点。","At selection. Teal nodes have children and light blue nodes have none yet."),
      newInferences:t("每次选择后到下次选择前的新推论，含最后收尾。时间接近不代表引用。","Inferences until the next choice, including the final tail. Timing does not imply dependence."),
      gap:t("从登记到本次选中，中间经历的选择次数。","Choices between registration and this selection."),
      elapsed_ms:t("两次记录都有时间戳时计算。","Only pairs with both timestamps."),
      size:t("按日志记录的队列规模。","Queue sizes as reported."),
      width:t("按最长已知引用路径分层。","Layers by longest known path. ")+(run.used?t("绿色为结论引用的节点。","Green marks result ancestry."):""),
      parents:t("选中公式的直接引用数。","Direct references of the selected formula."),
      support:t("各层中通向结论的节点数。","Nodes per layer contributing to the reported result."),
      joins:t("各层引用至少两个前提的节点数。","Nodes with at least two parents per layer.")
    };
    foot.textContent=growth?explanation[key]:explanation[key]+" "+(bins.length<hi-lo+1?t("每柱取区间峰值，点击跳到最早的峰值。","Bin maximum. Click for the first peak."):t("点击柱形定位。","Click a bar to inspect."))+
      (bins.some(b=>b.samples<b.to-b.from+1)?t("缺测已排除。","Missing entries excluded."):"");
    metric.title=foot.textContent; plot.append(F.svg("desc",{},foot.textContent));
    const activeGroup=group;
    if(growth){
      const line=el("div","ev-key");
      line.append(el("span","ev-used",t("已有后继","With children")),el("span","ev-tip",t("暂无后继","No children yet")));
      line.title=explanation[key];
      title.insertBefore(line,msg);
    }
    if(pivots.length){
      // Exact locations, independent of the sampled bar under each marker.
      const cursor=F.svg("g",{"pointer-events":"none"});
      plot.append(cursor);
      const place=point=>{
        cursor.replaceChildren();
        if(point<lo||point>hi)return;
        const px=xAt(point),painter=F.paint(cursor);
        painter.line(px,Y-2,px,Y+h+3,"#162f5c",1.3,"3 3");
        painter.circle(px,Y-2,4,"#162f5c","#fff");
      };
      const list=el("div","rs-marks");list.setAttribute("aria-label",t("关键位置","Landmarks"));
      for(const p of pivots) {
        const group=p.group;
        const value=group?group.observed+"/"+group.total:p.kind==="forced"?"":p.kind==="growth"?"+"+fmt(p.value):fmt(p.value);
        const b=button("",()=>showPin(p),"rs-mark");
        b.dataset.kind=p.kind;
        b.onmouseenter=b.onfocus=()=>place(p.index);
        b.onmouseleave=b.onblur=()=>cursor.replaceChildren();
        b.append(el("span","",t(...marks[p.kind])),el("b","",units+fmt(p.index)),
          el("small","",value));
        b.title=group?t("首条直接后继被选中之前的间隔","Intervening choices before the first observed child selection")+" · "+(group.firstGap??"—"):p.id;
        if(!p.id)b.title=p.kind==="growth"?t("上一次至本次选择之间的新增登记数","New nodes since the previous selection"):t(...marks[p.kind]);
        if(group?p.group===activeGroup:index===p.index&&(!p.id||p.id===id))b.setAttribute("aria-pressed","true");
        list.append(b);
      }
      host.append(list);
    }
  }
  // Evidence rail. For independent selection lists, the graph is a static source only.
  if(!expanded)return;
  rail.hidden=false;
  const head=el("div","rs-top");
  const groupView=group && state.local!==id;
  head.append(el("h2","",groupView?t("同源分支","Sibling branches"):t("相邻推导","Dependencies")));
  const own=groups.find(g=>g.index===index&&g.id===id);
  if(own && group!==own)head.append(button(t("下一组","Next fork"),()=>{state.group=own.index;state.local=null;refresh();}));
  if(group)head.append(button(groupView?t("直接引用","References"):t("同源分支","Branches"),()=>{
    state.local=groupView?id:null;refresh();
  }));
  if(action && final)head.append(button(t("回看 #","Replay #")+action.step,()=>revisit(action)));
  rail.append(head);
  const rowNode=(n,s,cls="")=>{
    const item=button("",()=>inspect(n.id,s,groupView?group:null),"rs-edge "+cls);
    if(n.id===id)item.setAttribute("aria-pressed","true");
    const ctx=S.makeContext(run,n,pos,en,s);
    const model=S.read(ctx);
    const semantic=model.kind==="structure"?ctx.body:model.title;
    const label=el("div","rs-item");
    label.append(el("b","",clip(n.id,21)),el("span","",clip(semantic,58)));
    const when=s?"#"+fmt(s.step):final&&layers?units+run.analysis.level[run.analysis.index.get(n.id)]:
      run.choices.length?t("未见选择","Unselected"):clip(n.rule,16);
    item.append(el("small","",when),label);
    item.title=n.id+" · "+n.rule+"\n"+ctx.node.formula;
    return item;
  };
  const pageList=(rows,get,group)=>{
    let shown=0;
    const more=()=>{
      const list=el("div","rs-list");
      const stop=Math.min(shown+(group?4:3),rows.length);
      for(let j=shown;j<stop;j++){
        const row=get(rows[j]);
        if(row)list.append(row);
      }
      shown=stop;
      rail.append(list);
      if(shown<rows.length){
        const b=button(t("再看 ","More ")+Math.min(rows.length-shown,group?4:3)+" ↓",()=>{
          b.remove();
          if(run.archive?.disk)run.archive.task(more,()=>list.isConnected&&list.parentNode===rail).catch(()=>list.append(t("历史读取失败","History unavailable")));
          else more();
        });
        list.append(b);
      }
    };
    more();
  };
  if(groupView) {
    const root=run.nodes.get(group.id);
    const value=group.observed+" / "+group.total;
    const lag=group.firstGap;
    rail.append(rowNode(root,run.choices[group.index-1],"rs-parent"));
    const lead=el("p","rs-lead",t("在下一次选择前登记、且直接引用它的子句中，"+value+" 后来被选中。",
      value+" direct children registered before the next choice were later selected."));
    if(lag!==null)lead.append(el("b","rs-delay",t("相隔 "+fmt(lag)+" 次选择后，首次选到其中一条。",fmt(lag)+" intervening choices before the first was selected.")));
    rail.append(lead);
    pageList(group.members,m=>rowNode(run.nodes.get(m.id),m.step?run.choices[m.step-1]:null),true);
  } else {
    const ps=node.parents.map(k=>run.nodes.get(k)).filter(n=>seen(n,pos));
    const kids=run.children.get(id)||[];
    const total=P.count(kids,pos);
    const count=el("div","rs-path");
    count.append(el("span","",t("前提 ","From ")+fmt(ps.length)),el("span","","→"),el("b","",clip(node.id,25)),el("span","","→"),el("span","",t("后继 ","To ")+fmt(total)));
    rail.append(count);
    if(separate)rail.append(el("p","rs-lead",t("静态引用关系，不含生成时刻。","Static dependencies. Registration times are unknown.")));
    if(ps.length) {
      rail.append(el("strong","rs-cap",t("直接依据","Direct premises")));
      pageList(ps,n=>rowNode(n,sel(n.id)));
    }
    if(total) {
      rail.append(el("strong","rs-cap",t("直接引用它","Direct children")));
      pageList(kids.slice(0,total),n=>rowNode(n,sel(n.id)));
    }
    if(!total && !ps.length)rail.append(el("p","rs-lead",t("当前记录里没有可展开的相邻节点。","No adjacent nodes in the visible record.")));
  }
  if(action && (action.queue||action.reason)) {
    const q=action.queue;
    const extra=[q?.name,q?.size!=null?t("队列 ","Queue ")+fmt(q.size):"",
      q?.rank!=null?t("排名 ","Rank ")+fmt(q.rank):"",q?.score!=null?t("评分 ","Score ")+q.score:""].filter(Boolean);
    const footer=el("div","rs-source");
    footer.append(el("b","",(actionWord||"")+" #"+action.step+" · "+t("日志依据","Recorded basis")));
    if(extra.length)footer.append(el("span","",extra.join("  ·  ")));
    if(action.reason)footer.append(el("span","",action.reason));
    rail.append(footer);
  }
  if(overview?.groups.length) {
    const details=el("details","rs-groups");
    details.append(el("summary","",t("分支索引与计算方法","Fork index & method")+" · "+fmt(groups.length)));
    details.append(el("p","",t("每组至少两个新节点，在同一次选择后、下一次选择前登记，且直接引用被选公式。按到首次选到其中任一子句的间隔降序排。同类首项显示在上方。未选到的子句不估算等待时间。此排序不衡量策略优劣。",
      "At least two new children in one choice interval must cite the selected formula. Sorted by intervening choices before the first observed child selection. One entry per class is highlighted. Unobserved delays are unknown. This is not a quality measure.")));
    details.ontoggle=()=>{
      if(!details.open||details.childElementCount>2)return;
      const select=el("select","rs-catalog");
      select.setAttribute("aria-label",t("所有分支组","All branch groups"));
      select.append(new Option(t("定位一个分支组…","Inspect a fork…"),""));
      for(const [i,g] of groups.entries())select.append(new Option("#"+g.index+" · "+clip(g.id,20)+" · "+g.observed+"/"+g.total+" · "+(g.firstGap??"—"),String(i)));
      select.onchange=()=>{
        if(select.value==="")return;
        const g=groups[Number(select.value)];
        showPin({kind:"revisited",group:g,index:g.index,id:g.id});
      };
      details.append(select);
    };
    rail.append(details);
  }
}
window.PTResearch={render,reset:run=>states.delete(run),
  preferred:run=>states.get(run)?.group,
  prefer:(run,index)=>{const state=states.get(run);if(state)state.group=index;}};
})();
