// Native, scalable diagrams. All user-controlled content is written to text nodes.
(() => {
"use strict";
const S=window.PTSemantics, ns="http://www.w3.org/2000/svg";
const clean=x=>String(x).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g,"�");
const short=(s,n=52)=>s.length>n?s.slice(0,n-1)+"…":s;
const el=(tag,cls,value)=>{
  const e=document.createElement(tag); e.className=cls;
  if(value!==undefined) e.textContent=value;
  return e;
};
function svg(tag,attrs={},content) {
  const e=document.createElementNS(ns,tag);
  for(const [k,v] of Object.entries(attrs)) if(v!==undefined) e.setAttribute(k,v);
  if(content!==undefined) e.textContent=clean(content);
  return e;
}
function paint(canvas) {
  const add=(name,attrs,value)=>{const child=svg(name,attrs,value);canvas.append(child);return child;};
  function line(x1,y1,x2,y2,color="#8296b2",width=2,dash="") {
    return add("line",{x1,x2,y1,y2,stroke:color,"stroke-width":width,
      "stroke-linecap":"round","stroke-dasharray":dash||undefined});
  }
  function path(d,stroke,fill="none",width=2,dash="") {
    return add("path",{d,stroke,fill,"stroke-linecap":"round","stroke-linejoin":"round",
      "stroke-width":width,"stroke-dasharray":dash||undefined});
  }
  function arrow(x,y,X,Y,color="#2457ba") {
    const len=Math.hypot(X-x,Y-y);
    if(len<1) return;
    const size=Math.min(len*.35,9), u=(X-x)*size/len,v=(Y-y)*size/len;
    line(x,y,X-u*.5,Y-v*.5,color,2.3);
    path("M"+(X-u-v*.58)+" "+(Y-v+u*.58)+" L"+X+" "+Y+" L"+(X-u+v*.58)+" "+(Y-v-u*.58),color,color,1);
  }
  return {line,path,arrow,
    rect:(x,y,width,height,fill,stroke="none",r=8)=>add("rect",{x,y,width,height,rx:r,fill,stroke}),
    circle:(cx,cy,r,fill,stroke="none")=>add("circle",{cx,cy,r,fill,stroke}),
    text:(x,y,str,size=16,color="#172e4a",weight=500,anchor="middle")=>
      add("text",{x,y,"font-size":size,"font-weight":weight,fill:color,"text-anchor":anchor},str)};
}
function render(ctx) {
  const chart=svg("svg",{viewBox:"0 0 720 240","font-family":"Arial, 'PingFang SC', 'Microsoft YaHei', sans-serif",
    "class":"sm-visual",role:"img"});
  let model=S.read(ctx);
  try {model.draw(paint(chart));}
  catch {chart.replaceChildren();model=S.logic(ctx);model.draw(paint(chart));}
  chart.setAttribute("aria-label",model.title+" · "+model.explain);
  return {model,chart,ctx};
}
function save(blob,name) {
  const url=URL.createObjectURL(blob),link=document.createElement("a");
  link.download=name;link.href=url;link.click();
  setTimeout(()=>URL.revokeObjectURL(url),5000);
}
// Export a white plate with its own fonts, legend, and machine-readable sources.
// Hard-wrap Unicode even in long identifier strings without truncating the SVG evidence.
function lines(s,max) {
  let n=0,row="",out=[];
  for(const ch of s) {
    const size=ch.charCodeAt(0)>255?1:/[WMA-Z]/.test(ch)?.78:.59;
    if(n+size>max||ch==="\n") {out.push(row);row="";n=0;}
    if(ch!=="\n"){row+=ch;n+=size;}
  }
  return out.concat(row);
}
function plate(scene,origin) {
  const {model:m,chart,ctx}=scene,{node,en,parents}=ctx;
  const main=svg("svg",{width:800,"font-family":chart.getAttribute("font-family"),role:"img"});
  main.append(svg("title",{},m.title),svg("desc",{},m.explain));
  const refs={version:"prooftrace/semantic-v1",source:origin,kind:m.kind,flags:m.flags,
    id:node.id,rule:node.rule,role:node.role,formula:node.formula,parents,inputs:ctx.inputs,
    missing:ctx.missing,partial:ctx.partial,basis:m.basis,warning:m.warning,witness:m.proof,board:ctx.profile,inferredBoard:ctx.inferredBoard,
    order:ctx.separate?"separate":undefined,interval:ctx.interval,step:ctx.selected?.step,
    registration_ms:node.at_ms,at_ms:ctx.selected?ctx.selected.at_ms:node.at_ms};
  main.append(svg("metadata",{},JSON.stringify(refs)));
  const g=paint(main);
  let y=34;
  function paragraph(text,size=15,tone="#38506a",weight=450) {
    for(const row of lines(text,710/size)) {
      g.text(40,y,row,size,tone,weight,"start");y+=size*1.52;
    }
  }
  paragraph("PROOF TRACE    /    "+S.name(m.kind,en)+"    ·    "+m.tag,14,"#2057ae",700);
  y+=8;paragraph(m.title,22,"#112941",700);
  g.rect(39,y-6,722,244,"#f8fafc","#d6e0ec",12);
  const figure=chart.cloneNode(true);
  figure.removeAttribute("class");
  for(const [key,value] of Object.entries({x:40,y:y-4,width:720,height:240})) figure.setAttribute(key,value);
  main.append(figure);
  y+=269;paragraph(m.explain,17,"#17304c",530);
  y+=8;paragraph(m.basis,14);
  if(m.warning) paragraph(m.warning,14,"#ad4723");
  y+=3;g.line(40,y,760,y,"#d5dfeb",1);y+=24;
  paragraph([short(origin,75),node.id,node.rule,ctx.selected?"#"+ctx.selected.step:""].filter(Boolean).join("  ·  "),14,"#31547a",600);
  paragraph(node.formula,13);
  paragraph((en?"Premises  ":"引用  ")+(node.parents.join(", ")||"—"),13);
  main.insertBefore(svg("rect",{width:800,height:Math.ceil(y+18),fill:"white"}),main.firstElementChild);
  main.setAttribute("height",Math.ceil(y+18));
  main.setAttribute("viewBox","0 0 800 "+Math.ceil(y+18));
  return new XMLSerializer().serializeToString(main);
}
function exportButton(scene,origin) {
  const b=el("button","sm-save",scene.ctx.en?"Save SVG ↓":"导出矢量图 ↓");
  b.type="button";
  b.title=scene.ctx.en?"Contains formula and supporting evidence":"包含当前公式与引用信息";
  b.onclick=()=>save(new Blob([plate(scene,origin)],{type:"image/svg+xml;charset=utf-8"}),
    "proof-"+scene.ctx.node.id.replace(/[^\w-]+/g,"-").slice(0,60)+".svg");
  return b;
}
// Compact renderer shared by a live instrument, pair inspector, and third-party pages.
function inline(host,{node,parents=[],inputs=[],origin="",step,en=false,profile,context}) {
  host.replaceChildren();
  host.hidden=!node?.formula;
  if(host.hidden) return;
  const item=n=>({...n,id:String(n.id),body:window.ProofTraceTurns.body(n.formula)});
  const given=parents.filter(n=>n?.formula).map(item), known=inputs.filter(n=>n?.formula).map(item);
  const data=item(node),refs=node.parents?Array.from(node.parents,String):given.map(p=>p.id);
  data.parents=refs;
  const missing=refs.filter(id=>!given.some(n=>n.id===id));
  const scene=render(context||{node:data,profile,parents:given,inputs:known,known,body:data.body,en,missing,
    selected:step?{step,at_ms:node.at_ms}:null,partial:false});
  const {model:m,chart}=scene;
  const header=el("div","sm-strip");
  header.append(el("span","sm-type",S.name(m.kind,en)+"  /  "+m.tag),exportButton(scene,origin));
  const text=el("div","sm-inline-copy");
  text.append(el("strong","",m.title),el("p","",m.explain),el("small","",m.basis));
  if(m.warning) text.append(el("small","sm-warning",m.warning));
  const body=el("div","sm-inline-body");
  body.append(chart,text);
  host.classList.add("sm-inline");host.dataset.kind=m.kind;
  host.append(header,body);
}
window.ProofTraceFigure={paint,render,plate,exportButton,inline,save,svg};
})();
