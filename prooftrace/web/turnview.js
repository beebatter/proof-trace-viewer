/* Shared by the viewer and standalone paired reports. Render text as text. */
(() => {
"use strict";
const T=window.ProofTraceTurns;
function el(tag,cls,text) {
  const e=document.createElement(tag);
  if(cls) e.className="pt-"+cls;
  if(text!==undefined) e.textContent=text;
  return e;
}
function button(label,fn,cls) {
  const b=el("button",cls,label);
  b.type="button";
  b.onclick=fn;
  return b;
}
const num=n=>Number(n).toLocaleString("en-US");
const pct=n=>n==null?"—":(100*n).toFixed(2)+"%";
const time=ms=>!Number.isFinite(ms)?"":(ms/1000).toFixed(3)+" s";
const sn=(tag,attrs)=>{
  const e=document.createElementNS("http://www.w3.org/2000/svg",tag);
  for(const [k,v] of Object.entries(attrs)) e.setAttribute(k,v);
  return e;
};
// Ranking a single trajectory needs no cross-trace formula index.
const decisions=new WeakMap();
function summary(run){
  if(run.tier)return {branches:run.tier.ranked.map(p=>({row:run.tier.ref(p.first,p.id),count:p.desc})),forced:run.forced};
  if(decisions.has(run))return decisions.get(run);
  const branches=[];
  for(const row of run.choices){
    if(run.byId.get(row.id)[0]!==row)continue;
    let count=0;
    for(const child of run.children.get(row.id)||[]){
      if(child.pos>row.pos && run.byId.has(child.id))count++;
    }
    if(count && (branches.length<3 || count>branches[2].count)){
      branches.push({row,count});
      branches.sort((a,b)=>b.count-a.count||a.row.step-b.row.step);
      branches.length=Math.min(3,branches.length);
    }
  }
  const result={branches,forced:run.forced};
  if(run.end)decisions.set(run,result);
  return result;
}
function single(box,r,jump,t) {
  const lane=summary(r);
  if(!lane.branches.length && !lane.forced.length) return;
  const group=el("div","short");
  group.append(el("b","",t("自动找到的决策","Detected decisions")));
  for(const m of lane.forced.slice(0,3)) group.append(button(t("实际干预","Forced")+" #"+m.step+" · "+m.id,()=>jump(m.step)));
  for(const {row,count} of lane.branches.slice(0,3)) {
    group.append(button("#"+row.step+" · "+row.id+t(" → 后续选中 "+count+" 个直接后继"," → "+count+" direct children selected later"),()=>jump(row.step)));
  }
  group.append(el("p","note",t("从完整记录回看，按后来生成并被选中的直接后继数列出前三项。一个子句可能有多个父句。","Retrospective top three by newly generated direct children selected later. A child may have several parents.")));
  box.append(group);
}
// Only the paired interval supports positional comparisons. Plot observed
// differences, never scores or a distance between the two proof states.
function divergence(box,d,t,names,go) {
  const {a,b,n,tracks,firstDiff,rejoin}=d;
  const bins=T.pathBins(a,b,240);
  const scale=s=>100*(s-.5)/n;
  const plot=el("div","plot"), axis=el("div","path-axis");
  const svg=sn("svg",{viewBox:"0 0 1000 100",preserveAspectRatio:"none","aria-hidden":true});
  const caption=el("div","plot-key"), read=el("b"), legend=el("small");
  caption.append(read,legend);
  const parts=[[],[]], matching=[];
  for(const bin of bins) {
    const fraction=bin.different/(bin.end-bin.start+1);
    const left=1000*(bin.start-1)/n,right=1000*bin.end/n;
    for(const i of [0,1]) {
      const y=50+(i?41:-41)*fraction;
      parts[i].push(left+","+y,right+","+y);
    }
    if(!bin.different) matching.push("M"+left+" 50H"+right);
  }
  for(const [i,points] of parts.entries()) {
    const tone=i?"var(--b)":"var(--a)";
    svg.append(sn("polygon",{points:"0,50 "+points.join(" ")+" 1000,50",fill:tone,opacity:".12"}),
      sn("polyline",{points:points.join(" "),fill:"none",stroke:tone,"stroke-width":"2","vector-effect":"non-scaling-stroke"}));
  }
  if(matching.length) svg.append(sn("path",{d:matching.join(" "),fill:"none",stroke:"#078171","stroke-width":"3","vector-effect":"non-scaling-stroke"}));
  const shade=el("div","shade"), head=el("i","head");
  plot.append(svg,shade);
  for(const s of new Set([firstDiff,rejoin,d.setRejoin,...(tracks||[]).map(tr=>tr?.root.step)])) {
    if(!s || s>n) continue;
    const pin=el("i","pin");
    pin.style.left=scale(s)+"%";
    plot.append(pin);
  }
  plot.append(head);
  // The adjacent native range control provides the same keyboard navigation.
  plot.onclick=e=>{
    const rect=plot.getBoundingClientRect();
    go(Math.min(n,1+Math.floor(n*(e.clientX-rect.left)/rect.width)));
  };
  plot.title=t("点击定位到对应步号","Click to seek to a choice");
  for(const s of new Set([1,Math.ceil(n/2),n])) {
    axis.append(button("#"+num(s),()=>go(s),"cross"));
  }
  const flow=el("div","flow");
  const counters=names.map((name,i)=>{
    const cell=el("div",i?"early":"native"), tr=tracks?.[i];
    const label=el("small","",name+t("独有"," only")), count=el("strong");
    const details=el("div","desc"), choice=el("div","choice");
    cell.append(choice,label,count,details);
    if(tr) {
      const jump=button(t("目标 ","Target ")+tr.root.id+" · #"+num(tr.root.step)+" ↗",()=>go(tr.root.step),"cell");
      jump.dataset.step=tr.root.step;
      jump.title=t("跳到目标正文的选择","Go to the tracked selection");
      details.append(jump);
    } else if(tracks) details.textContent=t("未选到目标正文","Target never selected");
    const total=el("span");
    if(tr) details.append(total);
    flow.append(cell);
    return {count,total,choice};
  });
  const common=el("div","common"), shared=el("strong"), ratio=el("div","desc");
  common.append(el("small","",t("共有正文","Shared")),shared,ratio);
  flow.firstChild.after(common);
  box.append(caption,plot,axis,flow);
  return step=>{
    const m=d.at(step);
    const x=scale(Math.min(step,n))+"%";
    head.hidden=step>n;
    shade.style.left=step>n?"100%":x;
    head.style.left=x;
    shared.textContent=num(m.both);
    ratio.textContent=t("累计重合 ","Overlap ")+pct(m.ratio);
    read.textContent=t("截至 #","Through #")+num(step)+" · "+(step>n?t("已超出共同步数","Beyond paired interval"):
      a.rows[step-1].key===b.rows[step-1].key?t("本步匹配","Matching choice"):t("本步未匹配","Different choices"));
    const bin=bins[Math.ceil(step*bins.length/n)-1];
    if(step>n) legend.textContent=t("两轨仅在前 "+num(n)+" 步可对齐","Paired through #"+num(n));
    else if(bins.length<n) legend.textContent="#"+num(bin.start)+"–"+num(bin.end)+
      t(" · 间距表示同位不同的比例 "," · Gap = mismatch rate ")+num(bin.different)+" / "+num(bin.end-bin.start+1);
    else legend.textContent=t("分开表示未匹配，重合表示匹配","Split for differences, joined for matches");
    counters.forEach(({count,total,choice},i)=>{
      const row=(i?b:a).rows[step-1];
      choice.replaceChildren();
      if(row) {
        const q=row.queue;
        const rank=q?.rank!=null?t("第 ","rank ")+num(q.rank)+(q.size!=null?" / "+num(q.size):""):
          q?.size!=null?num(q.size)+t(" 条候选"," candidates"):"";
        choice.append(el("b","",names[i]+" · "+row.id));
        if(row.forced===true) choice.append(el("b","flag",t("实际干预","Override")));
        else if(row.forced===false || (i?a:b).rows[step-1]?.forced)
          choice.append(el("b","default",row.forced===false?t("原生选择","Native"):t("未标干预","No override marked")));
        if(q?.name||rank) choice.append(el("span","queue",[q?.name,rank].filter(Boolean).join(" · ")));
      } else choice.append(el("b","",names[i]+t(" · 已结束"," · Ended")));
      count.textContent=num(i?m.onlyB:m.onlyA);
      const x=m.descendants?.[i];
      if(x) total.textContent=t("后代 ","Descendants ")+num(x.count)+t(" · 已选 "," · selected ")+num(x.chosen);
    });
  };
}
// A fixed evidence summary: it stays at the first split while the cursor moves.
function firstSplitCard(d,t,names,go) {
  const step=d.firstDiff;
  if(!step)return null;
  const box=el("section","split-evidence");
  const head=el("div","split-head");
  head.append(el("h3","",t("首次选句分歧","First selection divergence")+" · #"+num(step)),
    button(t("定位此步 ↗","Go to this step ↗"),()=>go(step,true),"cross"));
  box.append(head);
  const columns=el("div","split-columns");
  const lanes=[d.a,d.b];
  lanes.forEach((run,i)=>{
    const r=run.rows[step-1], q=r.queue, side=el("div",i?"early":"native");
    const title=el("div","split-title");
    title.append(el("b","lane",names[i]),el("code","",r.id));
    if(r.forced===true) title.append(el("small","split-override",t("实际干预","Override recorded")));
    const queue=[q?.name,q?.rank!=null?t("排名 ","Rank ")+num(q.rank)+(q.size!=null?" / "+num(q.size):""):
      q?.size!=null?num(q.size)+t(" 条候选"," candidates"):"",q?.score!=null?t("评分 ","Score ")+q.score:""].filter(Boolean);
    const formula=el("code","preview",r.exact??r.formula);
    formula.title=r.formula;
    side.append(title,formula,el("p","split-queue",queue.length?queue.join(" · "):t("未记录队列或排名","No queue or rank recorded")),
      el("p","split-reason",r.reason?t("日志依据：","Recorded reason: ")+r.reason:t("未记录选择原因","No selection reason recorded")));
    columns.append(side);
  });
  box.append(columns,el("p","note",t(
    "这是按当前匹配规则观察到的第一处选句差异。此前选句匹配不代表队列状态相同；此处不能证明改选造成最终结果，也不能据此判断哪条策略更好。",
    "First observed mismatch under the current matching rule. Earlier matching choices do not establish identical queue states. This does not show that the changed choice caused the final outcome or that either policy is better.")));
  return box;
}
function mount(box,d,opts={}) {
  const t=(zh,en)=>opts.en?en:zh;
  const {a,b,tracks,full,local,pivot,firstDiff,firstOnly,mixed,identical,n,end}=d;
  const structure=a.mode==="structure";
  const lanes=[a,b], names=opts.names||[t("左轨","Left"),t("右轨","Right")];
  const arm=d.target?.arm??1;
  const target=tracks?.[arm], important=target?.root;
  const sameRoots=tracks?.every(Boolean);
  const period=opts.seconds?t(opts.seconds+" 秒内","in "+opts.seconds+" s"):t("全记录","entire trace");
  const rangeLabel=(x,y)=>"#"+num(x)+"–"+num(y);
  const scope=el("div","turns");
  box.replaceChildren(scope);
  function card(cls,title,desc) {
    const c=el("section","pane");
    c.classList.add("pt-"+cls);
    if(title) c.append(el("h2","",title));
    if(desc) c.append(el("p","note",desc));
    scope.append(c);
    return c;
  }
  const graphTitle=important?t("跟踪 "+important.id+" 的后代","Following descendants of "+important.id):"";
  const ix=new Map();
  function mark(step,label,info) {
    if(!step||step>end) return;
    const old=ix.get(step);
    if(old) old.info+=" "+info;
    else ix.set(step,{step,label,info});
  }
  const same=firstDiff?firstDiff-1:n;
  if(same) mark(same,firstDiff?t("分岔前","Shared prefix"):t("共同前缀","Shared prefix"),t("前 "+num(same)+" 次选句按当前规则逐步匹配。","The first "+num(same)+" choices match in order and content."));
  if(structure && d.firstExact && d.firstExact!==firstDiff)mark(d.firstExact,t("原文首次不同","First text difference"),t("原文不同，按结构匹配。","Different printed bodies, matching structure."));
  if(d.firstInference)mark(d.firstInference,t("推导差异","Different derivation"),t("两侧选择匹配，记录的规则或直接父句不同。","The choices match but their recorded rules or direct premises differ."));
  if(firstDiff) mark(firstDiff,t("首次分岔","First split"),t("两边第一次在同一步未匹配。","First unmatched selection at the same position."));
  for(const m of d.marks) mark(m.step,t("实际干预","Override"),names[m.arm]+t("在这一步实际改选了 "," overrode the original choice with ")+m.id+"。");
  if(opts.pivotText) mark(pivot,t("干预","Override"),opts.pivotText);
  if(d.delayed) mark(d.delayed.step,t("选回原句","Picked later"),
    t("右轨选中了左轨在分岔时处理的同一公式。","The right run picked the left run’s original formula.")+(opts.resumeText||""));
  if(d.rejoin) mark(d.rejoin,t("同位再相同","Match again"),t("分岔后第一次在同一步选到相同正文。搜索状态未必相同。","First same-step match after the split. The search states may still differ."));
  if(d.setRejoin) mark(d.setRejoin,t("集合再相同","Sets match again"),t("双方累计选过的正文集合重新相同，顺序和次数可能不同。","Cumulative sets match again. Order and multiplicity may still differ."));
  if(target?.first) mark(target.first.step,t("首次选后继","Child selected"),
    t(names[arm]+"第一次选中 "+important.id+" 的新直接后继 "+target.first.id+"。",names[arm]+" first selected a new child of "+important.id+", "+target.first.id+"."));
  if(tracks) for(const [i,tr] of tracks.entries()) {
    if(tr && tr.root.step!==pivot) mark(tr.root.step,t("另一侧选到","Matching body"),names[i]+t("在此步选到相同正文，编号为 "," selected the matching body as ")+tr.root.id+"。");
    if(tr?.first && i!==arm) mark(tr.first.step,t("另一侧首个后继","First child there"),names[i]+t("首次处理该分支的新直接后继。"," selected a new direct child of its root for the first time."));
  }
  for(const [i,row] of d.unique.entries()) if(row) mark(row.step,names[i]+t("首条独有"," first exclusive"),
    names[i]+t("一侧首次选到对侧在整条轨迹中从未选过的正文。"," first selected a body the other run never selected."));
  if(firstOnly) for(const [i,row] of firstOnly.entries()) if(row) mark(row.step,t("分支独有","Branch exclusive"),
    t("这是该侧第一个只被本轨选中的目标后代。","First descendant selected only on this side.")+
    (lanes[1-i].bodies.has(row.key)?t("另一边有登记。"," Registered on the other side."):t("另一边没有登记该正文。"," Never registered on the other side.")));
  if(d.min) mark(d.min.step,t("累计重合最低","Lowest overlap"),t("从开头累计，至此已选正文集合的重合度降到 ","Cumulative set overlap reaches ")+pct(d.min.ratio)+"。");
  if(identical?.length>1) mark(identical.start,t("最长同序段","Longest match"),
    rangeLabel(identical.start,identical.end)+t(" 连续 "+num(identical.length)+" 步在相同位置选到相同公式。"," · "+num(identical.length)+" matching positions in a row."));
  const mixedStats=mixed&&d.range(mixed.start,mixed.end);
  if(mixed?.length>1) mark(mixed.start,t("最长错位段","Longest mismatch"),
    rangeLabel(mixed.start,mixed.end)+t(" 连续 "+num(mixed.length)+" 步没有一次同位相同，但这段的正文集合重合 "," · "+num(mixed.length)+" consecutive differences. The sets overlap by ")+pct(mixedStats.ratio)+"。");
  const best=opts.best||T.strongest(lanes[arm],target);
  if(best) {
    mark(best.root.step,t("后代最多的子分支","Largest child branch"),
      best.root.id+t(" 在已选直接后继中连接的后代最多，共 "," has the most descendants among the chosen direct children, ")+num(best.descendants.length)+"。");
    if(best.first) mark(best.first.step,t("子分支继续","One more hop"),best.first.id+t(" 由 "," follows from ")+best.first.parents.join(" + ")+"。");
  }
  for(const row of opts.extra||[]) mark(...row);
  mark(end,t("到达终点","End"),opts.outcome||t("两侧记录已读完。空白一侧没有对应步号。","End of the two records. A blank lane has no corresponding choice."));
  const points=[...ix.values()].sort((p,q)=>p.step-q.step);
  const top=card("lead",opts.headline||t("选句路径对比","Selection paths"),opts.summary);
  const readout=top;
  readout.classList.add("pt-inspect");
  const jump=s=>go(s,true);
  if(n) {
    const anchors=el("div","anchors");
    if(!firstDiff) anchors.append(el("small","",t("共同步数内选句始终相同","All paired choices match")));
    const links=[[firstDiff,t("首次分岔","First split")],
      [structure && d.firstExact!==firstDiff?d.firstExact:null,t("原文首次不同","First text difference")],
      [d.firstInference,t("推导首次不同","First derivation difference")],[d.rejoin,t("同位再相同","Next matching choice")],
      [d.setRejoin,t("集合再相同","Sets coincide again")],[end>n?n+1:null,t("单轨尾段","Unpaired tail")]];
    for(const [s,label] of links.filter(([s])=>s).sort(([x],[y])=>x-y)) {
      const link=button(label+" #"+num(s),()=>go(s),"cross");
      link.dataset.step=s;
      anchors.append(link);
    }
    top.append(anchors);
  }
  const evidence=firstSplitCard(d,t,names,go);
  if(evidence)top.append(evidence);
  const refresh=n?divergence(top,d,t,names,go):null;
  if(a.missing||b.missing) top.append(el("p","note",t("有父节点缺失，后代数只描述已知部分。","Missing parents. Descendant counts are partial.")));
  if(opts.outcome) top.append(el("div","outcome",opts.outcome));
  const totals=el("div","totals");
  for(const [label,m] of [[t("已选公式","Selected"),full],[t("全部登记","Registered"),d.generated],[t("目标分支后代","Descendants"),local],[t("证明引用公式","Proof ancestry"),d.proof]]) {
    if(!m?.union) continue;
    const line=el("div","bar");
    line.append(el("span","",label),el("b","",pct(m.ratio)));
    const bar=el("div","meter"),fill=el("div");
    fill.style.width=m.ratio*100+"%";
    bar.append(fill);
    line.append(bar,el("small","",num(m.both)+" / "+num(m.union)));
    totals.append(line);
  }
  const overlapNote=el("p","note",period+t(" · 重合度为共有正文数除以合并去重后的正文数。"," · Overlap is the intersection divided by the union of distinct bodies."));
  const chips=el("div","markers"), slider=el("div","slider"),field=el("input"),range=el("input");
  field.type="number";range.type="range";
  for(const input of [field,range]) {
    input.min=1;input.max=end;input.step=1;
    input.setAttribute("aria-label",t("步号","Step"));
  }
  let step=pivot,timer;
  const stop=()=>{clearInterval(timer);timer=null;play.textContent=t("▶ 关键步","▶ Highlights");};
  const prev=button("‹",()=>go(step-1)),next=button("›",()=>go(step+1));
  prev.title=t("上一步","Previous");next.title=t("下一步","Next");
  const play=button(t("▶ 关键步","▶ Highlights"),()=>{
    if(timer) return stop();
    let i=points.findIndex(p=>p.step>step);
    if(i<0 || step===pivot) i=0;
    play.textContent=t("Ⅱ 暂停","Ⅱ Pause");
    function tick(){
      if(!scope.isConnected || i>=points.length) return stop();
      go(points[i++].step,false,true);
      if(i>=points.length) stop();
    }
    timer=setInterval(tick,2200);
    tick();
  },"play");
  field.onchange=()=>go(+field.value);
  field.onkeydown=e=>{if(e.key==="Enter") go(+field.value);};
  range.oninput=()=>go(+range.value);
  slider.append(play,prev,range,next,field);
  for(const p of points) {
    const c=button("",()=>go(p.step),"mark");
    c.append(el("b","","#"+num(p.step)),el("span","",p.label));
    c.dataset.step=p.step;
    chips.append(c);
  }
  const story=el("div","story"), grid=el("div","grid"), formulas=el("details","raw");
  story.setAttribute("aria-live","polite");
  formulas.append(el("summary","",t("展开两边的完整公式和父句","Inspect both full formulas and premises")));
  const raw=el("div","grid");
  formulas.append(raw);
  readout.append(slider,chips,story,grid,formulas);
  const jumps=el("div","jump");
  const find=el("input");find.placeholder=t("子句编号或公式","ID or formula");
  find.setAttribute("aria-label",find.placeholder);
  const hit=el("span","note");
  function search(i) {
    const query=find.value.trim().toLowerCase();
    const row=query && (lanes[i].byId.get(find.value.trim())||lanes[i].rows.find(x=>x.id.toLowerCase()===query||x.formula.toLowerCase().includes(query)));
    if(row) {go(row.step);hit.textContent="";}
    else hit.textContent=t("该轨未选到匹配项","No matching selection");
  }
  find.onkeydown=e=>{if(e.key==="Enter") search(0);};
  jumps.append(find,...names.map((label,i)=>button(t("查","Find ")+label,()=>search(i))),hit);
  readout.append(jumps);
  function go(value,scroll=false,auto=false) {
    if(!auto) stop();
    step=Math.max(1,Math.min(end,Math.round(value)||1));
    prev.disabled=step===1;next.disabled=step===end;
    range.value=field.value=step;
    refresh?.(step);
    for(const item of scope.querySelectorAll("[data-step]")) {
      const active=Number(item.dataset.step)===step;
      item.setAttribute("aria-pressed",String(active));
      if(active && item.classList.contains("pt-mark") && chips.scrollWidth>chips.clientWidth) {
        chips.scrollLeft=item.offsetLeft-chips.offsetLeft-chips.clientWidth/2+item.offsetWidth/2;
      }
    }
    const sameKey=step<=n && a.rows[step-1].key===b.rows[step-1].key;
    const structured=sameKey && structure && a.rows[step-1].normalized;
    const label=step>n?t("一侧已结束","Only one lane"):!sameKey?t("选句未匹配","Different choices"):
      structured?t("结构匹配","Structural match"):t("同一正文","Matching bodies");
    story.replaceChildren(el("b","","#"+num(step)+" · "+label),el("span","",ix.get(step)?.info||""));
    if(sameKey){
      const agrees=T.derivation(a,a.rows[step-1],b,b.rows[step-1]);
      if(agrees!=null)story.append(el("small",agrees?"cited":"fallback",agrees?t("规则和直接父句匹配","Rule and direct premises match"):t("规则或直接父句不同","Different rule or direct premises")));
    }
    grid.replaceChildren();raw.replaceChildren();
    lanes.forEach((run,i)=>{
      const r=run.rows[step-1], c=el("div",i?"early":"native");
      grid.append(c);
      c.append(el("b","lane",names[i]));
      if(!r) {c.append(el("p","note",t("没有此步","No such step")));return;}
      c.append(el("strong","selected",r.id),el("span","time",time(r.at_ms)));
      if(!refresh && r.forced) c.append(el("b","flag",t("实际干预","Override")));
      if(opts.explain||opts.describe) c.append(el("p","",(opts.explain||opts.describe)(r,i,step)));
      const preview=el("code","preview",r.exact??r.key);
      preview.title=r.formula;
      c.append(preview);
      if(structure && !r.normalized)c.append(el("small","fallback",t("仅按原文比对","Text fallback")));
      if(r.cited!=null)c.append(el("span",r.cited?"cited":"uncited",r.cited?t("本次证明引用","Cited in this proof"):t("未见证明引用","No recorded proof citation")));
      if(r.queue?.score!=null) c.append(el("p","note",t("评分 ","Score ")+r.queue.score));
      const other=lanes[1-i];
      const first=other.byKey.get(r.key);
      const msg=first?t("对侧首次选中 #","First on other side #")+num(first.step)+" ↗":
        other.bodies.has(r.key)?t("对侧登记过，未选","Other side only registered"):t("对侧未见此正文","Not seen opposite");
      c.append(first?button(msg,()=>go(first.step),"cross"):el("small","",msg));
      if(opts.open) c.append(button(opts.openLabel||t("查看原图 ↗","Source graph ↗"),()=>opts.open(i,r),"cross"));
      const f=el("div");
      f.append(el("b","",names[i]+" · "+r.id),el("p","note",[r.rule,r.parents.join(" + "),r.reason].filter(Boolean).join(" · ")),
        el("pre","",r.formula));
      raw.append(f);
    });
    for(const cursor of scope.querySelectorAll(".pt-cursor")) {
      cursor.hidden=step>n;
      cursor.style.left=Math.min(1,(step-1)/Math.max(1,n-1))*100+"%";
    }
    if(scroll) readout.scrollIntoView({block:"start"});
    opts.onStep?.(step);
  }

  if(n>0) {
    const trajectory=card("path",t("全程重合度","Full-trace overlap"));
    trajectory.append(totals,overlapNote);
    if(d.comparedInferences)trajectory.append(el("p","note",
      t("同位匹配且双方均有完整直接父句的选择中，规则和父句也匹配的有 ","Matches with matching rule and parents among paired matches with known direct premises ")+
      num(d.matchingInferences)+" / "+num(d.comparedInferences)));
    if(structure){
      const known=lanes.reduce((sum,l)=>sum+l.coverage.nodes,0);
      const total=lanes.reduce((sum,l)=>sum+l.graph.length,0);
      trajectory.append(el("p","note",t("同位匹配 · 精确 ","Same position · exact ")+num(d.exactSame)+
        t("，结构模式 "," · structural mode ")+num(full.same)+" / "+num(n)+
        t("。登记节点中按原文回退 "," · registered nodes using text fallback ")+num(total-known)+" / "+num(total)));
    }
    const count=Math.min(72,n), bins=[];
    for(let j=0;j<count;j++) {
      const start=Math.floor(j*n/count)+1,finish=Math.floor((j+1)*n/count);
      bins.push({start,finish,...d.range(start,finish)});
    }
    const binNote=el("div","note");
    function heat(name,get,cls) {
      const line=el("div","heat"),strip=el("div","strip");
      line.append(el("b","",name),strip);
      for(const [i,x] of bins.entries()){
        const value=get(x);
        const c=button("",()=>{
          go(Math.round((x.start+x.finish)/2));
          binNote.textContent=rangeLabel(x.start,x.finish)+t(" · 同位相同 "," · same step ")+num(x.same)+" / "+num(x.count)+
            t(" · 共有正文 "," · shared bodies ")+num(x.both)+" / "+num(x.union)+" ("+pct(x.ratio)+")";
        },cls);
        c.style.opacity=.075+.925*value;
        c.title=rangeLabel(x.start,x.finish)+" · "+name+" "+pct(value);
        c.setAttribute("aria-label",c.title);
        c.onfocus=()=>{binNote.textContent=c.title;};
        c.onmouseenter=()=>{binNote.textContent=c.title;};
        strip.append(c);
      }
      strip.append(el("i","cursor"));
      trajectory.append(line);
    }
    heat(t("区间重合","Per interval"),x=>x.ratio,"green");
    const axis=el("div","axis");
    for(const s of new Set([1,Math.ceil(n/2),n])) axis.append(el("span","","#"+num(s)));
    trajectory.append(axis,binNote);
    if(mixed?.length>1) {
      binNote.textContent=rangeLabel(mixed.start,mixed.end)+t(" 是最长的连续错位段。"," is the longest mismatched span.");
      trajectory.append(button(t("连续 "+num(mixed.length)+" 步没有一次同位相同，这段仍共享 "+num(mixedStats.both)+" 条正文（"+pct(mixedStats.ratio)+"） ↗",
        num(mixed.length)+" mismatches in a row, yet "+num(mixedStats.both)+" shared bodies ("+pct(mixedStats.ratio)+") ↗"),()=>jump(mixed.start),"callout"));
    }
    const x=d.aligned;
    if(x) {
      trajectory.append(el("p","note",rangeLabel(pivot,n)+" · "+num(x.count)+t(" 对选择，同位相同占 "," pairs, same step ")+pct(x.same/x.count)+
        t("，集合重合 "," · set overlap ")+pct(x.ratio)+(x.lcs!=null?t("。保持先后顺序能对上的最长序列有 "," · longest order-preserving match ")+num(x.lcs):"")+
        (x.median!=null?t("，共有正文的步数差中位数为 "," · median absolute shift ")+num(x.median):"")+"。"));
    }
    trajectory.append(el("p","note",period+" · "+names[0]+" "+num(a.rows.length)+" / "+names[1]+" "+num(b.rows.length)+t(" 次选择。左右各自独有 "," choices. Exclusive bodies ")+num(full.onlyA)+" / "+num(full.onlyB)+t(" 条。",".")));
    if(end>n) trajectory.append(button(t("较长一轨还多选了 "+num(end-n)+" 次，查看额外区间 →","See "+num(end-n)+" additional selections →"),()=>jump(n+1),"cross"));
    // Partition by distinct selected body so this is meaningful even when a
    // producer reselects the same ID. Every item links back to an occurrence.
    if(target) {
      const mine=lanes[arm], other=lanes[1-arm];
      const branchKeys=keysOf(target.selected);
      function keysOf(rows){return new Set(rows.map(r=>r.key));}
      const groups=[[],[],[]];
      for(const [key,choice] of mine.byKey) {
        if(other.byKey.has(key)) continue;
        groups[!branchKeys.has(key)?2:other.bodies.has(key)?1:0].push(choice);
      }
      const total=groups.reduce((acc,g)=>acc+g.length,0);
      if(total) {
        const title=t("只有"+names[arm]+"选到的 "+num(total)+" 条公式",num(total)+" formulas unique to "+names[arm]);
        trajectory.append(el("h3","",title));
        const stack=el("div","stack");
        const descriptions=[t("目标后代 · 另一边未登记","Descendant · unseen opposite"),t("目标后代 · 另一边未选","Descendant · registered opposite"),t("其他分支","Other branches")];
        const colors=["#ad4a0b","#eea355","#94aacb"];
        const legend=el("div","legend");
        groups.forEach((group,i)=>{
          if(!group.length) return;
          const sample=group[0];
          const block=button("",()=>jump(sample.step));
          block.title=descriptions[i]+" · "+group.length;
          block.setAttribute("aria-label",block.title);
          block.style.backgroundColor=colors[i];
          block.style.flex=group.length;
          stack.append(block);
          const entry=button("",()=>jump(sample.step),"pick");
          const circle=el("i");
          circle.style.backgroundColor=colors[i];
          entry.append(circle,el("span","",descriptions[i]),el("b","",num(group.length)),el("small","","#"+num(sample.step)+" ↗"));
          legend.append(entry);
        });
        trajectory.append(el("p","note",t("其中 "+num(total-groups[2].length)+" 条可以沿父边追溯到 "+important.id+"。点击下方色带查看每组第一条。",
          num(total-groups[2].length)+" are descendants of "+important.id+". Pick a segment to jump to its first selection.")),stack,legend);
      }
    }
    if(opts.seconds && lanes.every(l=>l.rows.every(r=>Number.isFinite(r.at_ms)))) {
      const table=el("div","clocks");
      trajectory.append(el("h3","",t("从启动开始，两边分别选了多少次？","Choices over elapsed time")));
      const head=el("div");
      for(const text of [t("时刻","Time"),...names,t("累计集合重合","Set overlap")]) head.append(el("b","",text));
      table.append(head);
      for(const portion of [.25,.5,.75,1]) {
        const sec=opts.seconds*portion;
        const parts=lanes.map(l=>l.rows.filter(r=>r.at_ms<=1000*sec));
        const m=T.overlap(...parts.map(rows=>new Set(rows.map(r=>r.key))));
        const line=el("div");
        line.append(el("span","",num(sec)+" s"));
        for(const rows of parts) {
          const s=rows.length;
          line.append(s?button(num(s),()=>jump(s),"cross"):el("span","","0"));
        }
        line.append(el("span","",pct(m.ratio)));
        table.append(line);
      }
      trajectory.append(table);
    }
  }
  if(target) {
    const tree=card("tree",graphTitle,t("沿父子引用去重，不含根节点。后代可以有多个来源。","Follow parent links and count each descendant once, excluding the root. Causes can be shared."));
    const controls=el("div","modes"),stats=el("div","stats"),caption=el("p","note");
    const modes=[t("仅全程","Full only"),t("同样多的后续选择","Equal follow-up"),t("同一步截止","Same cutoff")];
    const paints=[];
    const metrics=[[t("直接后继","Children"),"direct"],[t("已选直接","Selected children"),"selectedDirect"],
      [t("全部后代","Descendants"),"count"],[t("已选后代","Selected descendants"),"chosen"]];
    function show(mode) {
      paints.forEach((b,i)=>b.setAttribute("aria-pressed",String(mode===i)));
      stats.replaceChildren();
      for(const [i,tr] of tracks.entries()) {
        const line=el("div",i?"early":"native");
        stats.append(line);
        const sample=d.followup?.[i], start=sample?.start??tr?.root.step;
        const heading=el("div","branch-label");
        heading.append(el("b","lane",names[i]));
        line.append(heading);
        if(!tr) {
          heading.append(el("small","",t("未选中同一正文","No matching choice")));
          continue;
        }
        heading.append(button(tr.root.id+" · #"+num(start)+" ↗",()=>jump(start),"cross"));
        for(const [label] of metrics) line.append(el("small","",label));
        function add(values,bound) {
          const title=bound?t("截至 #","Through #")+num(bound)+" ↗":period;
          line.append(bound?button(title,()=>jump(bound),"cross"):el("small","",title));
          for(const [,key] of metrics) line.append(el("strong","metric",num(values[key])));
          if(values.partial) line.append(el("small","partial",t("次序缺失，仅计可核对的部分。","Missing order. Partial counts.")));
        }
        if(mode===1) add(sample.equal,sample.end);
        if(mode===2) add(tr.at(n),n);
        add(sample?.full||tr.at());
      }
      caption.textContent=mode===1?t("各自首次选中目标后再选 "+num(d.window)+" 次，在该次选句处截断。全程含末次选句后登记的节点。",
        "Cut at the "+num(d.window)+"th selection after each first pick. Full totals include nodes registered after the last selection."):
        mode===2?t("两侧都截到第 "+num(n)+" 次选句。","Both cut at choice "+num(n)+"."):
        !sameRoots?t("另一侧未选中目标正文，无法对齐后续。","The other run never selected the target body. Follow-up cannot be aligned."):"";
    }
    modes.forEach((label,i)=>{
      if(i && !sameRoots || i===2 && d.followup.some(x=>x.start>n)) return;
      const b=button(label,()=>show(i));
      paints.push(b);controls.append(b);
    });
    if(sameRoots) tree.append(controls);
    tree.append(stats,caption);
    show(sameRoots?1:0);
    if(lanes.some(run=>run.missing||!run.status||["error","incomplete","timeout","unknown","stopped"].includes(run.status)))
      tree.append(el("p","note",t("仅统计现有记录中可追溯的分支，未记录的后续与缺失父边不可推断。","Only recorded, traceable branches count. Missing edges and unobserved future choices are unknown.")));
    const exclusive=target.selected.filter(r=>!lanes[1-arm].byKey.has(r.key));
    if(exclusive.length) {
      const newCount=exclusive.filter(r=>!lanes[1-arm].bodies.has(r.key)).length;
      tree.append(el("p","note",names[arm]+t("的已选后代中，有 "," selected ")+num(exclusive.length)+
        t(" 个后代的正文没被另一边选中。其中 "," descendants whose bodies were not chosen on the other side. ")+num(newCount)+
        t(" 个对侧未登记，"," were not registered and ")+num(exclusive.length-newCount)+t(" 个已登记但未选。"," were registered only.")));
    }
    if(opts.seconds && tracks.every(Boolean)) {
      const duration=opts.seconds*1000;
      let incomplete=false;
      const series=tracks.map(tr=>Array.from({length:201},(_,j)=>{
        const sample=tr.at(Infinity,duration*j/200);
        if(sample.partial)incomplete=true;
        return sample.count;
      }));
      if(incomplete)tree.append(el("p","note",t("部分节点缺少时间，曲线只覆盖有时间依据的路径。","Missing timestamps limit this curve to time-resolved paths.")));
      const max=Math.max(1,...series.flat());
      const chart=el("div","chart");
      const svg=sn("svg",{viewBox:"0 0 1000 150",preserveAspectRatio:"none",role:"img","aria-label":graphTitle});
      svg.append(sn("rect",{x:900,y:0,width:100,height:150,fill:"#fff1da"}));
      for(const [i,arr] of series.entries()) {
        const points=arr.map((v,j)=>(j*5)+","+(145-140*v/max)).join(" ");
        svg.append(sn("polyline",{points,fill:"none",stroke:i?"#be580e":"#2856bf","stroke-width":2.8,"vector-effect":"non-scaling-stroke"}));
      }
      chart.append(svg);
      const legend=el("div","axis-legend");
      for(const [i,arr] of series.entries()){
        const l=el("b",i?"early":"native",names[i]+" · "+num(arr[200]));
        legend.append(l);
      }
      chart.append(legend);
      const ticks=el("div","times");
      for(const f of [0,.25,.5,.75,1]) ticks.append(el("small","",f*opts.seconds+" s"));
      const last=series[arm][200]-series[arm][180];
      tree.append(el("h3","",t("累计生成的目标后代 · 两轨各自从启动计时","Cumulative descendants by elapsed time")),chart,ticks,
        el("p","note",names[arm]+t("最后 "+num(opts.seconds/10)+" 秒新增 "," in the final "+num(opts.seconds/10)+" s added ")+num(last)+t(" 个后代，占该轨全部目标后代的 "," descendants, a share of ")+pct(series[arm][200]?last/series[arm][200]:null)+"。"));
    }
    if(best) {
      const other=lanes[1-arm],born=lanes[arm].nodes.get(best.root.id)[2]-1;
      const sub=el("div","chain");
      for(const r of [important,best.root,best.first].filter(Boolean)) {
        if(sub.children.length) sub.append(el("span","","→"));
        sub.append(button(r.id+" · #"+num(r.step),()=>jump(r.step)));
      }
      tree.append(el("h3","",t("哪条直接后继后来展开最多？","Which selected child expanded most?")),sub,
        el("p","note",best.root.id+t(" 在第 "+num(born)+" 步后登记，等到第 "+num(best.root.step)+" 步才被选中。沿父边可达 ",
          " was registered after step "+num(born)+" and selected at "+num(best.root.step)+". Descendants ")+num(best.descendants.length)+
          t(" 个后代，其中选中 "," · selected ")+num(best.selected.length)+t(" 个。",". ")+
          (other.bodies.has(best.root.key)&&!other.byKey.has(best.root.key)?t("对侧相同正文的 ","The matching ")+other.bodies.get(best.root.key)+t(" 已登记，未被选中。"," was registered but never selected."):"")));
    }
    opts.branchNote?.(tree);
  }
  if(opts.boards) opts.boards(card("boards"),jump);
  const methods=el("details","methods");
  methods.append(el("summary","",t("如何自动识别 · 统计边界","Detection method & limits")),
    el("p","note",t("上图按选句步号对齐。分岔是同一步选句正文不同，间距按每段不同步数的占比绘制。两轨独有和共有按截至当前步的已选正文去重。后代沿此时已登记的父边计数，末次选句后登记的节点仅纳入全程统计。","Align by choice number. The gap shows the fraction of positions with different bodies per interval. Shared and exclusive totals count distinct selections through the cursor. Descendants follow registered edges only. Nodes registered after the last choice appear only in full-trace statistics.")),
    el("p","note",t("逐步比较实际处理的公式，定位首次分岔、首次再相同、首次只在一侧选到的正文和最长连续错位。分支跟踪优先取最早实际干预，否则取右侧首次分岔的选择。重复正文以首次出现定位，对齐比较保留每次选择。","Compares actual choices for the first split, next match, exclusive choices and longest mismatch. Trace the first override, otherwise the right choice at the first split. Repeated bodies link to the first occurrence.")),
    el("p","note",structure?t("支持的子句按变量一致改名与文字重排匹配。其他公式单独按正文匹配。不能据此判断逻辑等价、状态一致或干预收益。","Structural mode permits consistent variable renaming and literal permutations in supported clauses. Other bodies use a separate exact-text fallback. Matches imply neither state identity nor causal utility."):t("只按正文精确匹配。去除识别出的 TPTP 标注外壳及首尾空白，保留变量名和文字顺序。相同正文不代表状态相同。标记为全程回看，未证明因果或获证收益。","Exact body text after stripping recognized TPTP annotations and outer whitespace. Matching text need not mean matching states. Retrospective markers do not establish causal utility.")));
  methods.append(el("p","note",t("对推导的比较限于规则名和直接父句正文，保留重复次数。证明引用仅在完整引用可追溯到成功结论根时标出。","Derivation checks use recorded rule names and direct premise bodies with multiplicity. Proof citations require a successful root and complete references.")));
  if(opts.evidence) opts.evidence(methods);
  scope.append(methods);
  go(opts.step||pivot);
  return {jump,stop};
}
window.ProofTraceView={single,mount};
})();
