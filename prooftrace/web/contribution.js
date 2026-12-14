// A recorded dependency is a citation in this particular proof. Selection
// order, queue scores and overlap in time are never treated as proof edges.
(() => {
"use strict";
const proofs=new WeakMap();
function eligible(r){
  return r?.end && !r.broken && !r.incomplete && !r.analysis?.cyclic &&
    ["proved","unsatisfiable"].includes(r.end.status) && r.nodes.has(r.end.root);
}

// Traverse only the references of the reported conclusion. Shared by the
// full view and compact previews, without expanding unrelated search paths.
function ancestry(nodes,root,visit,link){
  if(!nodes.has(root))return null;
  const used=new Set([root]);
  let missing=0;
  for(const id of used){
    const node=nodes.get(id);
    visit?.(node);
    for(const key of node.parents){
      if(used.has(key))continue;
      const parent=nodes.get(key);
      if(!parent){missing++;continue;}
      used.add(key);
      link?.(parent,node);
    }
  }
  return {used,missing};
}
// First discovery in the reverse BFS gives a shortest witness from each
// cited node to the result. Keep only ordinals, no copies of formulas.
function index(r){
  if(!eligible(r))return null;
  if(proofs.has(r))return proofs.get(r);
  const root=r.end.root,next=new Uint32Array(r.nodes.size);
  let inferences=0;
  const {used,missing}=ancestry(r.nodes,root,
    node=>{if(r.analysis.incoming[node.ordinal])inferences++;},
    (parent,node)=>{next[parent.ordinal]=node.ordinal;});
  // Link each cited identity to its first selection. This does not
  // attribute credit to repeated choices or to later formula variants.
  const count=r.tier?.posts.size??r.byId?.size??0;
  let first;
  if(count){
    const steps=[];
    for(const key of used){
      const step=r.byId.get(key)?.[0]?.step;
      if(step)steps.push(step);
    }
    first=Uint32Array.from(steps).sort();
  }
  const proof={used,root,next,missing,inferences,first,count};
  proofs.set(r,proof);
  return proof;
}

// Keep both endpoints and the neighborhood of the focus. A gap is a jump
// to an actual midpoint. No edge is drawn across omitted nodes.
function compact(length,focus,at){
  if(length<=7)return Array.from({length},(_,i)=>({id:at(i),skip:0}));
  const center=Math.min(Math.max(focus,1),length-2);
  const cells=[];
  let previous=-1;
  for(const i of [0,center-1,center,center+1,length-1]){
    if(i<=previous)continue;
    const gap=i-previous-1;
    if(gap>0)cells.push({id:at(previous+Math.ceil(gap/2)),skip:gap===1?0:gap});
    cells.push({id:at(i),skip:0});
    previous=i;
  }
  return cells;
}

function view(r,{pos,id}){
  if(!r || pos!==r.log.length-1 || !eligible(r))return null;
  const proof=index(r), {root,used,next}=proof;
  id??=root;
  const cited=used.has(id), focus=r.nodes.get(cited?id:root);
  const a=r.analysis, path=a.path, i=a.level[focus.ordinal]-1;
  const main=path[i]===focus.id && path[path.length-1]===root;
  let cells,hops;
  if(main){
    hops=path.length-1-i;
    cells=compact(path.length,i,k=>path[k]);
  }else{
    // A very deep side branch does not allocate a second full path.
    const end=r.nodes.get(root).ordinal;
    hops=0;
    for(let j=focus.ordinal;j!==end;j=next[j])hops++;
    let offset=0,j=focus.ordinal;
    cells=compact(hops+1,0,k=>{
      while(offset<k){j=next[j];offset++;}
      return r.order[j].id;
    });
  }
  const parents=cited?focus.parents:[];
  let children=[];
  if(cited&&id!==root&&a.outgoing[focus.ordinal]>1){
    children=r.children.get(id)||[];
    if(used.size<r.nodes.size)children=children.filter(n=>used.has(n.id));
  }
  return {proof,id,cited,main,cells,hops,parents,children};
}

function el(tag,cls,text){
  const node=document.createElement(tag);
  node.className=cls;
  if(text!==undefined)node.textContent=text;
  return node;
}
function button(cls,label,go){
  const b=el("button",cls,label);
  b.type="button";b.onclick=go;
  return b;
}
// Many producers use a common prefix and a distinct numeric suffix. Keep
// both ends readable when space is tight without splitting surrogate pairs.
function identifier(node,id){
  if(id.length<11){node.textContent=id;return;}
  const tail=/[\s\S]{5}$/u.exec(id.slice(-10))[0];
  node.append(el("span","pc-stem",id.slice(0,id.length-tail.length)),el("span","pc-end",tail));
}
function render(host,r,options={}){
  const v=view(r,options);
  if(!v){
    if(!host.hidden||host.firstChild){host.hidden=true;host.replaceChildren();}
    return;
  }
  const {en,pick,action,seek,pos}=options;
  const {proof,id,cited,main,cells,hops,parents,children}=v;
  const {root,missing,used,inferences}=proof;
  const t=(zh,english)=>en?english:zh;
  const fmt=n=>n.toLocaleString(en?"en":"zh-CN");
  const head=el("div","pc-head"), path=el("div","pc-path"), links=el("div","pc-links");
  const count=fmt(used.size)+(used.size===r.nodes.size?"":" / "+fmt(r.nodes.size));
  head.append(el("h2","",t("证明依赖","Proof dependencies")),
    el("span","",count+t(" 个节点",r.nodes.size===1?" node":" nodes")+" · "+fmt(inferences)+t(" 次推导",inferences===1?" inference":" inferences")));
  if(missing)head.append(el("span","pc-missing",t("引用不完整 · 缺 "+fmt(missing)+" 条","Partial · "+fmt(missing)+(missing===1?" unresolved reference":" unresolved references"))));
  else if(r.unknown?.size)head.append(el("span","pc-missing",
    t("证明引用齐全 · 旁支缺 "+fmt(r.unknown.size)+" 个父节点",
      "Proof references complete · "+fmt(r.unknown.size)+" missing parents on other branches")));
  const state=!cited?t("未发现当前节点通向结论的引用链","No recorded path from this node to the result"):
    id===root?t("当前为结论","At the result"):
    t("沿此链距结论 "+fmt(hops)+" 跳",fmt(hops)+(hops===1?" link":" links")+" to the result on this path");
  head.append(el("strong",cited?"pc-state":"pc-state pc-outside",state));
  if(!cited)head.append(button("pc-shortcut",t("看结论","Show result"),()=>pick(root)));
  if(action?.id===id && action.pos<=pos && seek){
    head.append(button("pc-shortcut",t("回看 ","Replay ")+"#"+action.step,()=>seek(action.pos)));
  }
  const label=main?t("最长已知链","Longest known path"):t("最短引用链","Shortest citation path");
  path.setAttribute("role","group");
  path.setAttribute("aria-label",label);
  path.append(el("span","pc-label",label));
  let current;
  for(const [i,cell] of cells.entries()){
    const key=cell.id,n=r.nodes.get(key);
    if(i&&!cells[i-1].skip&&!cell.skip)path.append(el("span","pc-arrow","→"));
    if(cell.skip){
      const b=button("pc-gap","+"+fmt(cell.skip),()=>pick(key));
      b.title=t("省略 "+fmt(cell.skip)+" 个节点，跳至 "+key,fmt(cell.skip)+" hidden nodes. Jump to "+key);
      b.setAttribute("aria-label",b.title);
      path.append(b);
      continue;
    }
    const b=button("pc-node",undefined,()=>pick(key));
    const role=key===root?t("结论","Result"):n.role==="input"?t("输入","Input"):n.role==="goal"?t("目标","Goal"):"";
    const name=el("b","");
    identifier(name,key);
    b.append(name,el("span","pc-rule",role||n.rule));
    b.title=key+" · "+n.rule;
    if(key===id){b.setAttribute("aria-current","true");current=b;}
    path.append(b);
  }

  // Native buttons and fixed-size pages keep very wide joins navigable.
  function neighbors(label,items,key){
    if(!items.length)return;
    const group=el("div","pc-group"), list=el("div","pc-items");
    group.append(el("span","pc-label",label+" "+fmt(items.length)),list);
    const size=4;
    let start=0;
    const prev=button("pc-page","‹",()=>{start-=size;page();});
    const next=button("pc-page","›",()=>{start+=size;page();});
    prev.setAttribute("aria-label",label+t("，上一组",", previous group"));
    next.setAttribute("aria-label",label+t("，下一组",", next group"));
    if(items.length>size)group.append(prev,next);
    function page(){
      prev.disabled=start===0;
      next.disabled=start+size>=items.length;
      list.replaceChildren();
      for(let j=start;j<Math.min(items.length,start+size);j++){
        const k=key(items[j]), n=r.nodes.get(k);
        const b=n?button("pc-id",undefined,()=>pick(k)):el("span","pc-id pc-missing",k+t("（缺失）"," (missing)"));
        if(n)identifier(b,k);
        b.title=n?k+" · "+n.rule:b.textContent;
        list.append(b);
      }
    }
    page();
    links.append(group);
  }
  neighbors(t("直接依据","Direct premises"),parents,k=>k);
  if(children.length>1)neighbors(t("证明中直接用于","Cited in this proof by"),children,n=>n.id);
  if(used.size===1&&!missing)links.append(el("span","pc-label",t("仅记录结论，没有直接依据","Result only. No premises recorded.")));
  const restoreFocus=host.contains(document.activeElement);
  host.replaceChildren(head,path);
  if(links.firstChild)host.append(links);
  host.hidden=false;
  if(proof.first?.length&&r.header["x-order"]!=="separate"){
    const steps=proof.first;
    const row=el("div","pc-choices");
    const label=el("span","pc-label",t("选过且进入证明 ","Selected and cited ")+fmt(steps.length)+" / "+fmt(proof.count));
    label.title=t("按不同节点统计，步号取首次选中。","Distinct selected IDs, shown at first selection.");
    row.append(label);
    let i=0,j=steps.length;
    while(i<j){const k=(i+j)>>>1;if(steps[k]<(action?.step||1))i=k+1;else j=k;}
    const group=el("div","pc-sequence");
    const size=10;
    let start=Math.min(Math.max(i-4,0),Math.max(steps.length-size,0));
    const back=button("pc-page","‹",()=>{start=Math.max(0,start-size);show();});
    const more=button("pc-page","›",()=>{start=Math.min(steps.length-1,start+size);show();});
    back.setAttribute("aria-label",t("之前的选择","Earlier choices"));
    more.setAttribute("aria-label",t("之后的选择","Later choices"));
    function show(){
      group.replaceChildren();
      for(const step of steps.subarray(start,start+size)){
        const b=button("pc-step","#"+fmt(step),()=>{
          const row=r.choices[step-1];
          // A disk miss might complete after a different run is opened.
          r.archive.task(()=>row.id,()=>b.isConnected).then(key=>{
            if(b.isConnected)pick(key,row);
          }).catch(()=>{b.textContent=t("读取失败","Unavailable");});
        });
        if(step===action?.step)b.setAttribute("aria-current","true");
        group.append(b);
      }
      back.disabled=!start;more.disabled=start+size>=steps.length;
    }
    if(steps.length>size)row.append(back,group,more);else row.append(group);
    show();host.append(row);
  }
  if(restoreFocus)current?.focus({preventScroll:true});
}
const api={index,view,render,ancestry};
if(typeof window!=="undefined")window.PTContribution=api;
if(typeof module!=="undefined")module.exports=api;
})();
