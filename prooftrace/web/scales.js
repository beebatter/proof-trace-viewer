// Semantic zoom uses the same event cursor as the evidence, graph and timeline.
// A focus is (id, selection position), never just a clause name.
(() => {
"use strict";
const F=window.ProofTraceFigure, {svg}=F, P=window.PTProfile;
const levels=["global","branch","step","formula"], states=new WeakMap();
const el=(tag,cls="",value)=>{
  const e=document.createElement(tag);e.className=cls;
  if(value!==undefined)e.textContent=value;
  return e;
};
const box=cls=>el("div",cls);
const short=(x,n=20)=>x.length>n?x.slice(0,n-1)+"…":x;
const num=new Intl.NumberFormat("en-US",{maximumFractionDigits:2}).format;
const clamp=(n,a,b)=>Math.min(b,Math.max(a,n));
function btn(label,go,cls="",disabled=false) {
  const b=el("button","sc-btn "+cls,label);
  b.type="button"; b.disabled=disabled; b.onclick=go;
  return b;
}
function reset(run) {
  states.set(run,{level:0,history:[],offset:{},camera:null,token:""});
}
function open(run,params,refresh) {
  const s=states.get(run), level=levels.indexOf(params.get("scale"));
  if(!s||level<0)return;
  s.level=level;refresh();
}
function target(group,label,go) {
  group.setAttribute("role","button");
  group.setAttribute("aria-label",label);
  group.setAttribute("tabindex","0");
  group.append(svg("title",{},label));
  group.onclick=go;
  group.onkeydown=e=>{
    if(e.key==="Enter"||e.key===" "){e.preventDefault();go();}
  };
}
function diagram(width,height,label) {
  return svg("svg",{viewBox:"0 0 "+width+" "+height,"font-family":"Arial, PingFang SC, sans-serif",
    class:"sc-graph",role:"group","aria-label":label,preserveAspectRatio:"xMidYMid meet"});
}
// ViewBox pan & zoom is independent of semantic level. Never hijack page scroll.
function camera(chart,tools,state,t,title) {
  const v=chart.viewBox.baseVal, w=v.width, h=v.height;
  const c=state.camera??={z:1,x:0,y:0};
  const home=el("select","sc-fit");
  home.setAttribute("aria-label",t("视图缩放","Graph zoom"));
  home.title=t("缩放 · 按住 Ctrl 或 ⌘ 滚动","Zoom · Ctrl or ⌘ + wheel");
  for(const scale of [1,1.5,2,3,4,5])home.add(new Option(scale*100+"%",String(scale)));
  home.onchange=()=>zoom(Number(home.value)/c.z);
  const zoom=(factor,px=.5,py=.5)=>{
    const prev=c.z;
    c.z=clamp(prev*factor,1,5);
    c.x+=px*w*(1/prev-1/c.z);c.y+=py*h*(1/prev-1/c.z);
    draw();
  };
  const save=btn("SVG ↓",()=>{
    const copy=chart.cloneNode(true);
    copy.setAttribute("width",w);copy.setAttribute("height",h);
    copy.setAttribute("viewBox","0 0 "+w+" "+h);
    copy.prepend(svg("title",{},title));
    F.save(new Blob([new XMLSerializer().serializeToString(copy)],{type:"image/svg+xml;charset=utf-8"}),"graph.svg");
  },"sc-svg");
  tools.append(home,save);
  function draw() {
    c.x=clamp(c.x,0,w-w/c.z); c.y=clamp(c.y,0,h-h/c.z);
    chart.setAttribute("viewBox",[c.x,c.y,w/c.z,h/c.z].join(" "));
    if(home.lastElementChild.dataset.custom)home.lastElementChild.remove();
    if(!Array.from(home.options).some(o=>+o.value===c.z)){
      const temp=new Option(Math.round(c.z*100)+"%",String(c.z));
      temp.dataset.custom="1";home.add(temp);
    }
    home.value=String(c.z);
    chart.classList.toggle("sc-zoom",c.z>1);
  }
  draw();
  chart.addEventListener("wheel",e=>{
    if(!e.ctrlKey&&!e.metaKey)return;
    e.preventDefault();
    const p=new DOMPoint(e.clientX,e.clientY).matrixTransform(chart.getScreenCTM().inverse());
    zoom(Math.exp(-e.deltaY*.006),(p.x-c.x)*c.z/w,(p.y-c.y)*c.z/h);
  },{passive:false});
  let drag=null,suppress=false;
  chart.onpointerdown=e=>{
    suppress=false;
    if(c.z===1||e.button!==0)return;
    drag={x:e.clientX,y:e.clientY,sx:c.x,sy:c.y,scale:chart.getScreenCTM().a};
  };
  chart.onpointermove=e=>{
    if(!drag)return;
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
    if(!suppress&&Math.hypot(dx,dy)<4)return;
    if(!suppress)chart.setPointerCapture(e.pointerId);
    suppress=true;c.x=drag.sx-dx/drag.scale;c.y=drag.sy-dy/drag.scale;draw();
  };
  chart.onpointerup=chart.onpointercancel=()=>{drag=null;};
  chart.addEventListener("click",e=>{if(suppress){suppress=false;e.stopPropagation();}},true);
}
const palette={
  input:["#88590f","#fff4dc","#d6972c"], used:["#64449f","#f2edff","#876bc6"],
  selected:["#214da4","#eaf1ff","#4473cc"], derived:["#08746f","#e6f6f3","#29978d"]
};
// Labels stay inside the glyph even if the producer uses non-Latin IDs.
// Keep the full identifier in the accessible name and the semantic metadata.
function glyphText(value,space,size){
  const text=String(value);
  let width=0,label="",last=0;
  for(const ch of text){
    width+=ch.codePointAt(0)>255?size:size*.62;
    if(width>space)return label.slice(0,last)+"…";
    last=label.length;
    label+=ch;
  }
  return label;
}
function startFlow(chart,ui){
  if(ui.playing||ui.following&&!ui.final){
    // Preserve phase across redraws, including coalesced high-rate updates.
    chart.style.setProperty("--phase",-(performance.now()%1000)+"ms");
    chart.classList.add("sc-playing");
  }
}
function reference(g,d,x,y,sign,color){
  const path=g.path(d,color,"none",2.3);
  g.path("M"+x+" "+y+" l"+(-sign*7)+" -3.8 v7.6 Z",color,color,1);
  const flow=g.path(d,"none","none",1.7);
  flow.setAttribute("class","sc-pulse");
  return path;
}
function globalGraph(ui) {
  const {run,node,pos,narrow,t,id,main,tools,state,rail,visit,refresh}=ui;
  const index=PTSpace.build(run,pos,{columns:narrow?7:10});
  const active=index.tileFor(id);
  const labels={input:t("输入","Inputs"),used:t("结论依据","Ancestry"),
    selected:t("已选推论","Selected"),derived:t("其余推论","Other derived")};
  const {columns,bands}=index;
  const width=narrow?560:950, gap=(width-18)/columns, bw=Math.min(narrow?94:121,gap*.68);
  const height=narrow?266:292,chart=diagram(width,height,t("依赖图，选择一组查看成员","Dependency graph. Select a group for members."));
  const g=F.paint(chart), fs=narrow?12:13;
  startFlow(chart,ui);
  main.dataset.nodes=index.total;main.dataset.edges=index.edges;
  main.dataset.internal=index.self;
  // A group link can represent thousands of unrelated references. Derive
  // the focus overlay from the visible node references only. Do not enumerate
  // lazy tile memberships, which would scan the entire search on each frame.
  const sources=new Map();
  const refs=node.parents;
  for(const key of refs){
    if(!(run.nodes.get(key)?.pos<=pos))continue;
    const source=index.tileFor(key);
    if(!source)continue;
    const first=sources.get(source.id);
    if(first)first.count++;
    else sources.set(source.id,{key,count:1});
  }
  const legend=box("sc-row sc-legend");
  for(const band of bands) {
    const sum=index.tiles.filter(x=>x.band===band).reduce((n,x)=>n+x.count,0);
    const label=el("span","",labels[band]+" "+num(sum));
    label.style.setProperty("--swatch",palette[band][2]);
    legend.append(label);
  }
  main.append(legend,chart);
  const byId=new Map(),highest=Math.max(...index.tiles.map(x=>x.count));
  // Stable lanes by role. A depth with one derived group should line up
  // with the same role in its neighbors even as new groups appear.
  const lanes=bands.filter(k=>k!=="input");
  const ySpan=(height-70)/Math.max(1,lanes.length);
  for(let i=0;i<columns;i++) {
    const items=index.tiles.filter(x=>x.col===i);
    if(!items.length)continue;
    const x=9+(i+.5)*gap,lo=Math.min(...items.map(a=>a.lo)),hi=Math.max(...items.map(a=>a.hi));
    const caption=lo?"D"+lo+(lo!==hi?"–"+hi:""):t("未分层","Unplaced");
    g.text(x,19,caption,fs,"#526882",600);
    g.line(x,30,x,height-6,"#dae3ed",1,"2 5");
    const mixed=items.some(item=>item.band==="input");
    items.forEach((tile,j)=>{
      const lane=mixed?(height-70)/items.length:ySpan;
      const y=44+lane*((mixed?j:lanes.indexOf(tile.band))+.5);
      const h=Math.min(lane-23,30+24*Math.log1p(tile.count)/Math.log1p(highest));
      byId.set(tile.id,{x,y,h,tile});
    });
  }
  // A shared route keeps the exact parent overlay aligned with the
  // corresponding group flow. Route skip edges outside intervening layers.
  const lines=[],direct=[];
  for(const link of [...index.links].sort((a,b)=>a.count-b.count)){
    const a=byId.get(link.from),b=byId.get(link.to),n=b.tile.col-a.tile.col;
    const sign=Math.sign(n)||(b.x>width/2?1:-1);
    const sx=a.x+sign*bw/2,tx=b.x-sign*(bw/2+5),mid=(sx+tx)/2;
    let d;
    if(!n){
      const x=tx-sign*Math.min(gap-bw,32);
      d="M"+(a.x-sign*bw/2)+" "+a.y+" C"+x+" "+a.y+" "+x+" "+b.y+" "+tx+" "+b.y;
    }else if(Math.abs(n)>1){
      const bend=sign*(gap-bw)*.55, side=(a.y+b.y)>height+18;
      const y=side?height-9-Math.abs(n):29+Math.abs(n);
      d="M"+sx+" "+a.y+" C"+(sx+bend)+" "+a.y+" "+sx+" "+y+" "+(sx+2*bend)+" "+y+
        " H"+(tx-2*bend)+" C"+tx+" "+y+" "+(tx-bend)+" "+b.y+" "+tx+" "+b.y;
    }else d="M"+sx+" "+a.y+" C"+mid+" "+a.y+" "+mid+" "+b.y+" "+tx+" "+b.y;
    const path=g.path(d,palette[a.tile.band][2],"none",1+.58*Math.log2(1+link.count));
    path.dataset.count=link.count;
    path.append(svg("title",{},labels[a.tile.band]+" D"+a.tile.lo+" → "+labels[b.tile.band]+" D"+b.tile.lo+" · "+num(link.count)));
    lines.push({link,path});
    if(link.to===active?.id&&sources.has(link.from))direct.push({link,d,tx,y:b.y,sign});
  }
  function light(key) {
    for(const {link,path} of lines) {
      const hot=link.from===key||link.to===key;
      path.setAttribute("opacity",key ? (hot ? .72 : .1) : .24);
    }
  }
  light();
  for(const {link,d,tx,y,sign} of direct){
    const path=reference(g,d,tx,y,sign,"#2155c5");
    path.dataset.from=link.from;path.dataset.to=link.to;
    path.dataset.direct=sources.get(link.from).count;
    path.setAttribute("pointer-events","none");
  }
  const describe=tile=>labels[tile.band]+" · "+num(tile.count)+t(" 个节点"," nodes")+" · "+t("选过 ","selected ")+num(tile.selected)+(index.certified?t(" · 结论依据 "," · ancestry ")+num(tile.used):"")+" · "+t("组内引用 ","internal ")+num(tile.self);
  const readout=el("p","sc-caption");
  for(const {x,y,h,tile} of byId.values()) {
    const selected=tile===active, src=sources.get(tile.id), [ink,fill,border]=palette[tile.band];
    const group=svg("g",{"data-tile":tile.id,"data-count":tile.count,"aria-pressed":String(selected)});
    const paint=F.paint(group);
    if(selected)paint.rect(x-bw/2-4,y-h/2-4,bw+8,h+8,"#fff","#aec7fa",9).setAttribute("stroke-width",2);
    const rect=paint.rect(x-bw/2,y-h/2,bw,h,selected?"#2155c5":fill,selected||src?"#2155c5":border,6);
    if(src)rect.setAttribute("stroke-width",1.9);
    const size=Math.min(bw*1.45/num(tile.count).length,narrow?16:18,h*.62);
    paint.text(x,y+size*.34,num(tile.count),size,selected?"white":ink,650);
    let title=describe(tile);
    // Singleton labels are cheap when the entire projection fits in this
    // grid. Never invoke the lazy all-members getter on a large trace.
    const single=tile.count===1 && index.total<=columns*bands.length && !index.separate;
    if(selected||src||single){
      const name=selected?id:!src?tile.ids[0]:src.count===1?src.key:num(src.count)+t(" 条依据"," parents");
      const size=narrow?11:12;
      const text=paint.text(x,y+h/2+17,glyphText(name,bw+10,size),size,selected?"#173b8c":src?"#2d579d":"#54677d",630);
      text.setAttribute("font-family","ui-monospace, monospace");
      title+=" · "+name;
    }
    const reveal=()=>{light(tile.id);readout.textContent=describe(tile);};
    const leave=()=>{light();readout.textContent=hint;};
    group.onmouseenter=group.onfocus=reveal;
    group.onmouseleave=group.onblur=leave;
    target(group,title,()=>{
      state.list={tile:tile.id,offset:0,filter:""};
      const key=selected?id:src?.key??tile.ids[0];
      if(key!==id)visit(0,key,undefined,true);else refresh();
    });
    chart.append(group);
  }
  const same=sources.get(active?.id)?.count||0;
  const hint=t("依赖深度","Depth")+" "+num(index.depth)+
    (direct.length?t("  ·  蓝箭头为当前依据","  ·  Blue arrows show direct parents"):"")+
    (same?t("  ·  同组依据 ","  ·  Parents in focus group ")+num(same):"");
  chart.prepend(svg("desc",{},t("D 为依赖深度，数字为组内节点数。线宽按组间引用数对数缩放，蓝箭头仅标示当前节点的直接依据来源组。","D is dependency depth. Tiles count nodes. Edge width is log-scaled by group references. Blue arrows identify groups containing a direct parent of the focused node.")));
  readout.textContent=hint;
  readout.classList.add("sc-readout");
  legend.append(readout);
  camera(chart,tools,state,t,run.header.problem+" · "+num(index.total)+" / "+num(index.edges));
  if(index.missingEdges||index.self||index.blocked)main.append(el("p","sc-caption",[
    index.self&&t("组内引用 ","Internal ")+num(index.self),
    index.missingEdges&&t("未解析引用 ","Unresolved ")+num(index.missingEdges),
    index.blocked&&t("未分层 ","Unplaced ")+num(index.blocked)
  ].filter(Boolean).join(" · ")));
  const metadata={schema:"prooftrace/space-v1",problem:run.header.problem,prover:run.header.prover,
    position:pos,focus:id,step:ui.action?.step,complete:index.final,staticGraph:index.separate,
    nodes:index.total,edges:index.edges,internal:index.self,missing:index.missingEdges,
    focusSources:[...sources].map(([tile,{count}])=>({tile,count})),
    layers:index.depth,columns:index.columns,links:index.links,tiles:index.tiles.map(tile=>Object.fromEntries(
      Object.keys(tile).filter(k=>k!=="ids").map(k=>[k,tile[k]])))};
  chart.prepend(svg("metadata",{},JSON.stringify(metadata)));
  const data=btn(t("数据 ↓","Data ↓"),()=>{
    F.save(new Blob([JSON.stringify({...metadata,tiles:index.tiles})],{type:"application/json"}),"space.json");
  },"sc-data");
  data.title=t("下载各组节点编号与全部引用计数","Save group membership and reference counts");
  tools.append(data);
  if(!active||state.list?.tile!==active.id)return;
  const list=state.list;
  const head=box("sc-row");
  head.append(el("b","",labels[active.band]+" · "+num(active.count)),
    btn(t("收起","Close"),()=>{state.list=null;refresh();}));
  const search=el("input","sc-filter");
  search.type="search";search.value=list.filter;
  search.placeholder=t("查子句编号或公式","Filter ID / formula");search.setAttribute("aria-label",search.placeholder);
  const results=box("sc-hits"),pager=box("sc-row");
  rail.append(head,search,results,pager);
  let revision=0;
  function display(){
    const token=++revision;
    fill(token).catch(()=>{if(token===revision)results.textContent=t("历史读取失败","History unavailable");});
  }
  async function fill(token) {
    const q=list.filter.trim().toLowerCase(), archive=run.archive;
    const ids=q?[]:active.ids;
    const current=()=>token===revision && rail.isConnected;
    // Keep the batch pinned until its formulas are consumed. Sparse groups
    // can touch a page per row, and a single formula can exceed the cache.
    async function read(keys,consume){
      for(let i=0;i<keys.length && current();){
        const nodes=[],pages=new Set();
        let bytes=0;
        while(i<keys.length && nodes.length<256){
          const node=run.nodes.get(keys[i]);
          if(archive?.disk){
            const page=archive.find(node.pos);
            if(!pages.has(page)){
              if(nodes.length && bytes+page.size>4*1024*1024)break;
              pages.add(page);bytes+=page.size;
            }
          }
          nodes.push(node);i++;
        }
        if(archive?.disk)await archive.withPages(nodes.map(n=>n.pos),()=>{
          if(current())nodes.forEach(consume);
        });
        else nodes.forEach(consume);
      }
    }
    if(q)await read(active.ids,node=>{
      if(node.id.toLowerCase().includes(q)||node.formula.toLowerCase().includes(q))ids.push(node.id);
    });
    if(!current())return;
    const n=6;
    list.offset=clamp(list.offset,0,Math.max(0,Math.floor((ids.length-1)/n)*n));
    const i=list.offset;
    const visible=ids.slice(i,i+n);
    const rows=[];
    await read(visible,item=>{
      const key=item.id,formula=item.formula;
      const row=btn("",()=>visit(1,key),"sc-hit"+(key===id?" sc-on":""));
      row.title=formula;
      row.append(el("b","",short(key)),el("span","",short(formula,90)));
      rows.push(row);
    });
    if(!current())return;
    results.replaceChildren(...rows);
    pager.replaceChildren(btn("‹",()=>{list.offset-=n;display();},"",!i),
      el("span","",ids.length?(i+1)+"–"+Math.min(i+n,ids.length)+" / "+num(ids.length):t("没有匹配","No matches")),
      btn("›",()=>{list.offset+=n;display();},"",i+n>=ids.length));
  }
  search.oninput=()=>{list.filter=search.value;list.offset=0;display();};
  display();
}

// One-hop traversal has no degree cutoff. Pagination never changes the focus.
function branchGraph(ui) {
  const {run,node,id,action,pos,narrow,t,main,state,tools,visit,refresh,profile}=ui;
  const visible=n=>n&&n.pos<=pos;
  const parents=node.parents.map(k=>run.nodes.get(k)).filter(visible);
  const children=run.children.get(id)||[], count=P.count(children,pos);
  const selected=n=>{
    if(n===node&&action)return action;
    if(run.tier)return run.tier.latest(n.id,pos);
    const rows=run.byId.get(n.id)||[];
    return rows[P.count(rows,pos)-1];
  };
  const cohort=P.groupFor(profile,id,action?.step,ui.preferred);
  if(cohort) {
    const note=box("sc-row sc-cohort"), gap=cohort.firstGap;
    note.append(btn("#"+cohort.index+" · "+short(cohort.id),()=>visit(1,cohort.id,run.choices[cohort.index-1])),
      el("span","",t("同组","Cohort")+" "+cohort.observed+"/"+cohort.total+
        t(" 被选"," selected")+(gap===null?"":t("  ·  首次间隔 "," · first gap ")+num(gap)+t(" 次选择"," choices"))));
    const members=el("select","sc-siblings");
    const prompt=t("切换同组后继","Switch child");
    members.setAttribute("aria-label",prompt);
    if(cohort.id===id){
      const placeholder=el("option","",prompt);
      placeholder.disabled=true;placeholder.selected=true;members.append(placeholder);
    }
    for(const [index,m] of cohort.members.entries()) {
      const option=el("option","",m.id+"  ·  "+(m.step?"#"+m.step:t("未见选中","No selection")));
      option.value=index;option.selected=m.id===id;members.append(option);
    }
    members.onchange=()=>{
      const m=cohort.members[Number(members.value)];
      ui.prefer(cohort.index);
      visit(1,m.id,m.step?run.choices[m.step-1]:null);
    };
    note.append(members);main.append(note);
  }
  const width=narrow?560:950, height=302, bw=narrow?158:260;
  const chart=diagram(width,height,t("直接依据 → 当前节点 → 直接后继","Parents → focus → children"));
  const g=F.paint(chart), offsets=state.offset;
  startFlow(chart,ui);
  const xs=[bw/2+10,width/2,width-bw/2-10],limit=5;
  const columns=[[parents,parents.length],[ [node],1 ],[children,count]];
  const labels=[t("直接依据","Parents"),t("当前节点","Focus"),t("直接后继","Children")];
  const page=box("sc-row sc-pager");
  const cards=[];
  for(const [col,[items,total]] of columns.entries()) {
    const start=clamp(offsets[col]||0,0,Math.max(0,Math.floor((total-1)/limit)*limit));
    const x=xs[col],slice=items.slice(start,Math.min(total,start+limit));
    g.text(x,20,labels[col]+(col===1?"":"  "+num(total)),narrow?13:14,"#385573",640);
    if(!total)g.text(x,165,t("未见记录","No records"),14,"#63778e");
    slice.forEach((n,i)=>{
      const center=col===1,ev=selected(n), y=31+(i+.5)*264/slice.length;
      const card=svg("g",{"data-key":n.id,"data-col":col}),p=F.paint(card);
      const band=n.role==="input"||n.role==="goal"?"input":ev?"selected":"derived";
      const [ink,fill,border]=palette[band];
      const h=center?98:46;
      if(!center) {
        const left=col===0,a=(left?x:xs[1])+bw/2,b=(left?xs[1]:x)-bw/2-2;
        const centerY=163+(i-(slice.length-1)/2)*14;
        const startY=left?y:centerY,endY=left?centerY:y,m=(a+b)/2;
        reference(g,"M"+a+" "+startY+" C"+m+" "+startY+" "+m+" "+endY+" "+b+" "+endY,
          b,endY,1,left?"#2155c5":"#087e78");
      }
      const x0=x-bw/2+10, lineWidth=bw-20, tag=ev?"#"+ev.step:"";
      const size=center?16:14, inkColor=center?"white":ink;
      // Neighbors use their registered formulas. An activation can carry
      // a different spelling, shown only at the inspected selection.
      const formula=(center&&ev?.formula)||n.formula;
      p.rect(x-bw/2,y-h/2,bw,h,center?"#2155c5":fill,center?"#1b49aa":border,7);
      const name=glyphText(n.id,lineWidth-(tag?tag.length*7.5+10:0),size);
      p.text(x0,y-(center?24:4),name,size,inkColor,660,"start").setAttribute("font-family","ui-monospace, monospace");
      if(tag)p.text(x+bw/2-10,y-(center?24:4),tag,12,inkColor,600,"end");
      if(center){
        p.text(x0,y-3,glyphText(n.rule,lineWidth,13),13,"#dae6ff",510,"start");
        p.line(x0,y+6,x+bw/2-10,y+6,"#6990da",1);
      }
      // A long prenex variable list can otherwise consume the entire
      // excerpt. Keep the ellipsis explicit and the original in the inspector.
      const body=window.ProofTraceTurns.body(formula);
      const excerpt=body.length*7.5>lineWidth ? body.replace(/^[!?]\s*\[[^\[\]]+\]\s*:\s*/u,"…") : body;
      const text=glyphText(excerpt,lineWidth,12);
      p.text(x0,y+(center?29:14),text,12,center?"white":"#314b64",500,"start").setAttribute("font-family","ui-monospace, monospace");
      target(card,[n.id,tag,n.rule,short(formula,160)].filter(Boolean).join(" · "),
        ()=>visit(center?2:1,n.id,ev));
      cards.push(card);
    });
    if(total>limit) {
      const group=box("sc-row");
      const turn=by=>{offsets[col]=start+by;refresh();};
      group.append(el("span","",labels[col]),btn("‹",()=>turn(-limit),"",!start),
        el("span","",(start+1)+"–"+(start+slice.length)+" / "+num(total)),
        btn("›",()=>turn(limit),"",start+limit>=total));
      page.append(group);
    }
  }
  chart.append(...cards);
  chart.prepend(svg("metadata",{},JSON.stringify({schema:"prooftrace/branch-v1",problem:run.header.problem,
    prover:run.header.prover,position:pos,focus:id,step:action?.step,parents:parents.length,children:count,
    displayed:cards.map(g=>({col:Number(g.dataset.col),id:g.dataset.key}))})));
  camera(chart,tools,state,t,run.header.problem+" · "+id);
  main.append(chart,page);
  main.append(el("p","sc-caption",
    (parents.length<node.parents.length?t("部分依据未见。","Some references unresolved. "):"")+
    (run.header["x-order"]==="separate"?t("静态引用图与选句序列分开记录。","Static references, independent choice order. "):"")));
  main.dataset.parents=parents.length;main.dataset.children=count;
}
function stepView(ui) {
  const {run,id,ctx,action,node,pos,narrow,t,main,final,visit,seek,state}=ui;
  const proof=P.fileOrder(run);
  const series=proof?run.order:run.choices;
  const limit=P.count(series,pos);
  const current=proof?node.ordinal+1:action?.step;
  const n=current??clamp(P.count(series,node.pos)+1,1,limit);
  function go(index) {
    const next=series[index-1];
    if(!next||index>limit||index<1)return;
    if(!proof)seek(next.pos);
    else visit(2,next.id,null);
  }
  if(limit) {
    const strip=box("sc-strip"),size=Math.min(limit,narrow?4:7);
    const start=clamp(n-1-Math.floor(size/2),0,limit-size);
    for(let i=start;i<start+size;i++) {
      const e=series[i], b=btn("",()=>go(i+1),"sc-frame"+(current===i+1?" sc-on":""));
      b.dataset.index=i+1;b.title=e.formula||run.nodes.get(e.id).formula;
      b.append(el("b","",(proof?"№":"#")+(i+1)+(e.forced?" ◆":"")),el("span","",e.id));
      strip.append(b);
    }
    main.append(strip);
  }
  const title=box("sc-row sc-context");
  title.append(el("b","",id),el("span","",node.rule));
  if(action&&action.at_ms!==undefined)title.append(el("span","",num(action.at_ms)+" ms"));
  if(action?.forced)title.append(el("b","",t("实际干预","Intervened")));
  if(proof)title.append(el("span","",t("仅按文件顺序，无选句记录","File order only. No choices.")));
  else if(!action)title.append(el("span","",t("可见范围内未选中","No selection in view")));
  else if(ctx.separate)title.append(el("span","",t("独立序列，生成时刻未知","Independent sequence, timing unknown")));
  if(action?.formula&&action.formula!==node.formula)title.append(el("b","",t("选中时的版本","At selection")));
  const raw=el("pre","sc-formula",ctx.node.formula);
  main.append(title,raw);
  if(action?.formula&&action.formula!==node.formula) {
    const d=el("details","sc-original");
    d.append(el("summary","",t("对照登记原式","Compare registered formula")),el("pre","sc-formula",node.formula));
    main.append(d);
  }
  const queue=action?.queue;
  if(queue||action?.reason) {
    const why=box("sc-row sc-reason");
    if(queue)why.append(el("b","",[queue.name,queue.rank?"#"+num(queue.rank):null,queue.size?t("候选 ","Pool ")+num(queue.size):null,
      queue.score!==undefined?t("得分 ","Score ")+String(queue.score):null].filter(Boolean).join(" · ")));
    if(action?.reason)why.append(el("span","",action.reason));
    main.append(why);
  }
  if(action&&!ctx.separate) {
    const next=run.choices[action.step], through=Math.min(pos,(next?.pos??Infinity)-1);
    const kids=run.children.get(id)||[];
    const registered=P.count(run.order,through)-P.count(run.order,action.pos);
    const cited=P.count(kids,through)-P.count(kids,action.pos);
    const text=(next&&next.pos<=pos?t("至下一次选择前","Before the next choice"):t("截至当前记录","Through this cursor"))+
      t("新增 "," · new ")+num(registered)+t(" 个节点，其中 "," nodes, ")+num(cited)+t(" 个直接引用此句。"," directly reference it.");
    if(through>action.pos)main.append(el("p","sc-caption",text));
  }
  const more=box("sc-row");
  for(const p of ctx.parents.slice(0,4))more.append(btn("← "+short(p.id),()=>visit(1,p.id)));

  main.append(more);
}

function branch(run){
  const state=states.get(run);
  if(!state?.focus)return;
  state.history.push({...state.focus,level:state.level,token:state.token});
  if(state.history.length>100)state.history.shift();
  state.level=1;
  state.list=state.camera=null;
}
function glyph(index) {
  const icon=svg("svg",{viewBox:"0 0 20 20",width:17,height:17,"aria-hidden":"true",fill:"none",
    stroke:"currentColor","stroke-width":1.6,"stroke-linejoin":"round","stroke-linecap":"round"});
  const paths=["M2 3h6v5H2z M12 3h6v5h-6z M2 12h6v5H2z M12 12h6v5h-6z",
    "M3 8h4v4H3z M13 2h4v4h-4z M13 14h4v4h-4z M7 10h3V4h3 M10 10v6h3",
    "M3 4h1 M3 10h1 M3 16h1 M8 4h9 M8 10h9 M8 16h9",
    "M6 5l-4 5 4 5 M14 5l4 5-4 5 M12 3L8 17"];
  icon.append(svg("path",{d:paths[index]}));
  return icon;
}
// Keep the chosen candidate and its recorded competitor in the same order
// across all queues. A queue can be active even when its first rank is bypassed.
function choiceOrder(ui,action,evidence) {
  const {run,t,seek,state}=ui;
  const q=action.queue, d=PTEvolution.decision(action,evidence);
  if(!d)return null;
  const panel=box("ev-order"),{history,active,other,distinguish:k}=d;
  panel.dataset.step=action.step;panel.dataset.rank=active.rank;
  const row=box("ev-row");
  row.append(el("b","",q.name+"   "+num(active.rank)+(q.size?" / "+num(q.size):"")));
  if(d.entered)row.append(btn("#"+num(d.entered)+t(" 入队"," eligible")+" → #"+num(action.step),
    ()=>seek(run.choices[d.entered-1].pos),"ev-enter"));
  panel.append(row);
  if(other){
    const line=box("ev-duel");
    const mark=(rank,txt)=>{
      const b=el("span","",short(txt,17)+"   #"+num(rank));
      b.title=txt;line.append(b);
    };
    mark(active.rank,action.id);
    line.append(el("span","",t("对照","vs")));
    mark(active.other_rank,other);
    panel.append(line);
    if(k){
      const detail=box("ev-keydiff");
      detail.append(el("span","",t("首个不同项 ","First difference ") + k.name + (k.direction==="asc"?" ↑":" ↓")),
        el("b","",String(k.value)+"  /  "+String(k.other)));
      panel.append(detail);
    }
  }
  if(history.length>1){
    const end=history.at(-1),start=history[0];
    const width=310, height=34, plot=svg("svg",{viewBox:"0 0 "+width+" "+height,class:"ev-ranks",role:"img"});
    let max=1;
    for(const p of history)max=Math.max(max,p.rank);
    const x=p=>4+(width-8)*(p.step-start.step)/(end.step-start.step);
    const y=p=>4+(height-8)*(p.rank-1)/Math.max(1,max-1);
    const path=history.map(p=>x(p)+" "+y(p)).join(" L");
    const paint=F.paint(plot);
    paint.line(4,4,306,4,"#9db7cb",1,"2 4");
    paint.path("M"+path,"#2163ad","none",1.8);
    for(const p of [start,end])paint.circle(x(p),y(p),3,"#076c72","#fff");
    const label=q.name+t(" 名次 · 抽样"," rank · sampled")+"   "+num(start.rank)+" → "+num(end.rank);
    plot.setAttribute("aria-label",label);
    plot.append(svg("title",{},label+" · "+t("上方为第 1 名","First rank at top")));
    panel.append(plot,el("div","ev-label",label));
  }
  const details=el("details","ev-keys");
  const summary=el("summary","",t("各队列名次与排序键","Ranks and sort keys"));
  details.append(summary);
  const ranks=box("ev-columns");
  for(const v of d.queues){
    const item=el("span",v===active?"ev-active":"");
    item.append(el("b","",v.name),el("span","",num(v.rank)));
    if(other)item.append(el("small","",Number.isSafeInteger(v.other_rank)&&v.other_rank>0?num(v.other_rank):"—"));
    ranks.append(item);
  }
  if(other)details.append(el("div","ev-label",action.id+" / "+other));
  details.append(ranks);
  for(const v of d.keys){
    const item=box("ev-row");
    item.append(el("span","",v.name+(v.direction==="asc"?" ↑":" ↓")),
      el("b","",String(v.value)+(other&&["boolean","string","number"].includes(typeof v.other)?" / "+v.other:"")));
    details.append(item);
  }
  details.open=!!state.order;
  details.ontoggle=()=>{if(details.isConnected)state.order=details.open;};
  panel.append(details);
  return panel;
}
function summary(ui) {
  const {run,node,id,ctx,action,t,rail,state,en,pos,seek}=ui;
  const {model,chart}=ui.scene||F.render(ctx);
  rail.dataset.kind=model.kind;
  const row=box("sc-row sc-key");
  row.append(el("strong","",short(id,32)),el("span","",action?"#"+num(action.step)+(action.forced?t(" · 干预"," · Forced"):""):t("节点","Node")));
  row.title=id;
  const meta=box("sc-origin");
  meta.append(el("b","",node.rule));
  const changed=!!action&&ctx.node.formula!==node.formula;
  if(changed)meta.append(el("span","sc-version",t("选中时版本","Selection version")));
  if(ctx.parents.length&&state.level!==2){
    const sources=el("span","sc-parents","← "+ctx.parents.slice(0,3).map(p=>short(p.id,17)).join("  +  "));
    sources.title=ctx.parents.slice(0,3).map(p=>p.id+" · "+p.formula).join("\n");
    meta.append(sources);
  }
  if(ctx.parents.length>3&&state.level!==2)meta.append(el("small","","+"+num(ctx.parents.length-3)));
  rail.append(row);
  if(state.level!==2)rail.append(meta);
  if(state.level<2){
    const raw=el("pre","sc-raw",ctx.node.formula);
    raw.dir="auto";raw.tabIndex=0;
    rail.append(raw);
  }
  const queue=action?.queue;
  const order=queue&&choiceOrder(ui,action,(action.toJSON?.()||action)["x-decision"]);
  if(order)rail.append(order);
  else if(queue&&state.level!==2){
    const fields=[queue.name,queue.rank?t("排名 ","Rank ")+num(queue.rank):null,
      queue.size?t("候选 ","Candidates ")+num(queue.size):null,
      Number.isFinite(queue.score)?t("分数 ","Score ")+String(queue.score):null].filter(Boolean);
    if(fields.length)rail.append(el("div","sc-measure",fields.join("   ·   ")));
  }
  const view=btn("",()=>ui.inspect("lens"),"sc-thumb");
  view.title=model.title;
  view.setAttribute("aria-label",t("查看数学图解","See diagram"));
  view.append(ui.scene ? chart.cloneNode(true) : chart);
  rail.append(view);
  const facts=box("sc-gap");
  function stat(name,value,title){
    const cell=box("sc-stat");
    cell.append(el("b","",value),el("span","",name));
    if(title)cell.title=title;
    facts.append(cell);
  }
  if(!ctx.isolated){
    stat(t("直接依据","Parents"),num(ctx.parents.length));
    stat(t("直接后继","Children"),num(P.count(run.children.get(id)||[],pos)));
  }
  const d=ctx.interval;
  if(d){
    const when=d.registered_after?"#"+d.registered_after+t(" 后登记"," then registered"):t("首步前登记","Before first choice");
    stat(t("间隔步数","Gap"),num(d.between),when+" → #"+action.step);
    if(d.elapsed_ms!==undefined)stat(d.elapsed_ms>=1000?t("等待 · 秒","Gap · s"):t("等待 · ms","Gap · ms"),
      num(d.elapsed_ms>=1000?d.elapsed_ms/1000:d.elapsed_ms),when);
  }else if(!ctx.isolated&&ui.final&&run.analysis){
    stat(t("依赖深度","Depth"),num(run.analysis.level[run.analysis.index.get(id)]));
  }
  if(facts.childElementCount)rail.append(facts);
  if(state.level===3){
    const explain=el("p","sc-symbol");
    const update=k=>{state.token=k;explain.textContent=k?t("正在追踪 ","Tracking ")+k:"";};
    ui.token=update;update(state.token);rail.append(explain);
  }
  const actions=box("sc-row sc-foot");
  if(action&&pos!==action.pos&&!ctx.separate){
    actions.append(btn(t("选中时刻","At choice"),()=>seek(action.pos),"sc-rewind"));
  }
  if(!order&&queue&&run.header["x-archive"]&&window.PTWorkbench?.decision&&location.protocol!=="file:"){
    const request=btn(t("查排序轨迹","Inspect ranks"),async()=>{
      request.disabled=true;request.textContent=t("读取中…","Reading…");
      try{
        const data=await window.PTWorkbench.decision(run.header,action,node.formula);
        if(!request.isConnected)return;
        const result=choiceOrder(ui,action,data);
        if(!result)throw Error("Invalid decision context");
        request.remove();
        rail.querySelector(".sc-measure")?.remove();
        rail.insertBefore(result,view);
      }catch{
        if(request.isConnected){
          request.textContent=t("未取得已核对的排名","No verified ranks");
          request.disabled=false;
        }
      }
    },"ev-resolve");
    actions.append(request);
  }
  if(action&&window.PTWorkbench?.links){
    const archive=el("details","sc-source");
    window.PTWorkbench.links(archive,run.header,action,en);
    if(archive.childElementCount){
      archive.prepend(el("summary","",t("来源记录","Source")));
      archive.open=!!state.source;
      archive.ontoggle=()=>{if(archive.isConnected)state.source=archive.open;};
      actions.append(archive);
    }
  }
  if(actions.childElementCount)rail.append(actions);
}
function intervalDelta({run,action,ctx,t,main}){
  if(!action||action.step<2||ctx.separate||ctx.isolated)return;
  // Edge counts are cumulative in the registration directory. Differences
  // are measurements between activations, not inferred causal influence.
  const a=run.choices[action.step-2],b=action;
  const before=P.count(run.order,a.pos),after=P.count(run.order,b.pos);
  const links=(run.order[after-1]?.edges||0)-(run.order[before-1]?.edges||0);
  const row=box("sc-delta"),span=b.at_ms-a.at_ms;
  row.dataset.from=a.step;row.dataset.to=b.step;
  row.dataset.nodes=after-before;row.dataset.edges=links;
  const pair=el("span","sc-period","#"+num(a.step)+"  →  #"+num(b.step));
  row.append(pair,el("span","",t("期间新增","Between choices")));
  for(const [key,value] of [[t("节点","nodes"),after-before],[t("引用","links"),links]]){
    const cell=el("span","sc-increment");
    cell.append(el("b","","+"+num(value)),el("span","",key));row.append(cell);
  }
  if(Number.isFinite(span)&&span>=0)row.append(el("span","sc-duration","Δt  "+num(span)+" ms"));
  main.append(row);
}
function render(host,run,props) {
  const {pos,id,action,en,refresh,restore,pick}=props;
  const t=(cn,eng)=>en?eng:cn,node=run.nodes.get(id);
  if(!states.has(run))reset(run);
  const s=states.get(run);
  host.replaceChildren();
  host.hidden=!node||node.pos>pos;
  if(host.hidden){
    s.focus=null;
    delete host.dataset.focus;delete host.dataset.step;
    host.dataset.pos=pos;host.dataset.level=levels[s.level];
    return;
  }
  const narrow=(props.panelWidth??host.clientWidth)<800;
  const final=!!run.end&&!run.broken&&pos===run.log.length-1;
  const profile=final?P.profile(run):null;
  const proof=P.fileOrder(run);
  const last=s.focus;
  if(last?.id!==id||last?.action?.step!==action?.step||last?.pos!==pos) {
    s.offset={};s.camera=null;s.token="";
    if(!s.keepList)s.list=null;
  }
  s.keepList=false;
  s.focus={id,action,pos};
  const visit=(level,key,ev,keepList=false)=>{
    const next=run.nodes.get(key);
    if(!next)return;
    if(s.level!==level||id!==key||action!==ev) {
      s.history.push({...s.focus,level:s.level,token:s.token});
      if(s.history.length>100)s.history.shift();
    }
    s.camera=null;s.keepList=keepList;
    if(!keepList)s.list=null;
    s.level=level;
    if(next.pos>pos&&run.header["x-order"]==="separate")restore(key,ev,next.pos);
    else if(key===id && ev===action)refresh();
    else if(next.pos<=pos)pick(key,ev);
  };
  const names=[t("全局","Overview"),t("分支","Branches"),
    proof?t("逐个节点","Nodes"):run.header.selection==="activation"?t("逐次激活","Activations"):
      run.header.selection==="decision"?t("逐次决策","Decisions"):t("逐次选句","Choices"),t("公式与变量","Terms")];
  if(proof)names[0]=t("全局","Overview");
  const top=box("sc-top"),tabs=box("sc-tabs");
  tabs.setAttribute("role","group");tabs.setAttribute("aria-label",t("观察尺度","Scale"));
  for(const [i,name] of names.entries()) {
    const b=btn("",()=>visit(i,id,action),"sc-tab");
    b.append(glyph(i),el("b","",name));b.dataset.level=levels[i];
    b.setAttribute("aria-pressed",String(i===s.level));tabs.append(b);
  }
  const back=btn(t("↶ 返回","↶ Back"),()=>{
    const h=s.history.pop();
    s.level=h.level;s.list=s.camera=null;s.focus=h;s.offset={};s.token=h.token;
    restore(h.id,h.action,h.pos);
  },"sc-back",!s.history.length);
  const find=el("form","sc-find"),q=el("input","sc-query");
  q.placeholder=t("编号 / #步号","ID / #step");q.setAttribute("aria-label",q.placeholder);
  q.autocomplete="off";q.oninput=()=>q.setCustomValidity("");
  find.append(q);
  q.type="search";
  q.onfocus=props.hold;
  find.onsubmit=e=>{
    e.preventDefault();
    const key=q.value.trim(),ev=/^#\d+$/.test(key)?run.choices[Number(key.slice(1))-1]:undefined;
    if(ev?.pos<=pos)run.archive.task(()=>visit(2,ev.id,ev),()=>find.isConnected)
      .catch(()=>{q.setCustomValidity(t("历史读取失败","History unavailable"));q.reportValidity();});
    else if(run.nodes.get(key)?.pos<=pos)visit(1,key);
    else {q.setCustomValidity(t("当前范围未找到这条记录","No such record in view"));q.reportValidity();}
  };
  top.append(tabs,back,find);host.append(top);
  const body=box("sc-body"),left=box("sc-left"),rail=el("aside","sc-rail"),main=box("sc-main"),tools=box("sc-row sc-tools");
  const ctx=props.scene?.ctx||PTSemantics.makeContext(run,node,pos,en,action);
  const ui={...props,ctx,t,node,narrow,run,final,main,rail,tools,profile,visit,state:s};
  host.dataset.level=levels[s.level];host.dataset.focus=id;host.dataset.step=action?.step??"";host.dataset.pos=pos;
  const head=box("sc-row sc-head");
  const scope=run.header["x-order"]==="separate"?t("静态图 · 独立序列","Static graph · separate choices"):
    final?t("全程","Full trace"):run.end?t("历史截面","Prefix"):t("已记录","Recorded");
  const badge=el("span","sc-badge",scope);
  const chosen=P.count(run.choices,pos);
  head.append(badge);
  if(s.level===0) {
    head.append(el("b","sc-total",""));
  } else {
    head.append(btn(short(id,28)+(action?"  ·  #"+action.step:""),()=>visit(0,id,action),"sc-breadcrumb"));
    
  }
  head.append(tools);left.append(head,main);body.append(left,rail);host.append(body);
  if(s.level===0) {
    globalGraph(ui);
    intervalDelta(ui);
    head.querySelector(".sc-total").textContent=num(main.dataset.nodes)+t(" 节点"," nodes")+"  ·  "+
      num(main.dataset.edges)+t(" 引用"," edges")+(proof?"":"  ·  "+num(chosen)+
        (run.header.selection==="activation"?t(" 次激活"," activations"):t(" 次选择"," choices")));
  } else if(s.level===1)branchGraph(ui);
  else if(s.level===2)stepView(ui);
  if(!rail.childElementCount)summary(ui);
  if(s.level===3)PTMicro.render(main,ctx,{onPick:key=>visit(3,key),onToken:ui.token,token:s.token});
  host.dataset.narrow=String(narrow);
}
// The viewer observes the shared container once for the graph and timeline.
window.PTScales={reset,open,render,branch};
})();
