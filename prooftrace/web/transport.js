// One cursor for all scales. Choices use their actual event offsets. A file
// containing only a proof falls back to registration order, never a mock search.
(()=>{
"use strict";
const $=id=>document.getElementById(id);
function bind({t,move,countAt,render,publishFrame,pause,resume,complete}){
  const bar=$("transport"),play=$("play"),replay=$("replay"),prev=$("prev"),next=$("next"),end=$("last"),
    index=$("position"),range=$("scrub"),rate=$("rate"),stamp=$("stamp");
  let context=null,clock=null,epoch=0;
  const stop=()=>{
    clearTimeout(clock);clock=null;context=null;epoch++;
    // Do not accept edits against a detached choice list while the new
    // run is warming disk pages. A normal seek retains its current context.
    bar.inert=true;
    index.disabled=true;
  };
  const hold=()=>{
    clearTimeout(clock);clock=null;epoch++;
    pause();
    if(context)context.tracking=false;
  };
  const show=(element,text)=>{if(element.textContent!==text)element.textContent=text;};
  function showPlay(tracking,active){
    bar.dataset.state=tracking?"live":active?"playing":"idle";
    const start=context?.start;
    const toggle=start?replay:play;
    replay.hidden=!start||!context.total;
    play.classList.toggle("pt-repeat",!!start);
    play.dataset.action=start?"run":"replay";
    if(start){
      const run=t("开始运行","Start run");
      show(play.lastElementChild,run);
      play.setAttribute("aria-label",run);
      play.removeAttribute("aria-pressed");
      play.removeAttribute("aria-keyshortcuts");
      play.title=start.title;
    }
    const word=tracking?t("暂停跟随","Pause live"):active?t("暂停","Pause"):
      start||context.stream?t("回放","Replay"):t("开始运行","Play");
    show(toggle.lastElementChild,word);
    toggle.setAttribute("aria-pressed",String(active));
    toggle.setAttribute("aria-label",word);
    toggle.setAttribute("aria-keyshortcuts","Space");
    toggle.title=(!start&&!active&&!tracking?t("运行回放，不启动证明器","Play the trace only"):word)+t("  ·  空格","  ·  Space");
  }
  // Pausing to type must preserve the live search field and its focus.
  function freeze(){
    if(!context||clock===null&&!context.tracking)return;
    hold();
    showPlay(false,false);
    for(const g of document.querySelectorAll("#scales .sc-playing"))g.classList.remove("sc-playing");
    rate.disabled=false;
    if(context.stream){
      show(end,t("跟随最新","Follow"));
      end.disabled=false;
    }
    publishFrame();
  }
  function display(run,pos,id,action,stream,following,start=null){
    const decisions=!window.PTProfile.fileOrder(run);
    const series=decisions?run.choices:run.order;
    const total=series.length;
    const n=decisions?action?.step:run.nodes.get(id)?.ordinal+1;
    const focused=Number.isFinite(n)&&n>0;
    const cursor=focused?n:countAt(series,pos);
    const tracking=stream&&following;
    context={series,total,cursor,tracking,focused,stream,start};
    bar.inert=false;
    bar.hidden=!total&&!stream&&!start;
    bar.dataset.empty=String(!total&&!stream);
    if(bar.hidden)return;
    const label=decisions?run.header?.selection==="activation"?t("激活","Activation"):
      run.header?.selection==="given"?t("选句","Choice"):t("决策","Decision"):
      t("文件节点","File node");
    showPlay(tracking,clock!==null||tracking);
    const setLabel=(el,value)=>{
      if(el.title!==value){el.title=value;el.setAttribute("aria-label",value);}
    };
    setLabel(bar,t("同步回放","Linked playback"));
    setLabel(prev,t("上一个","Previous")+"  ←");setLabel(next,t("下一个","Next")+"  →");
    setLabel(index,label);setLabel(range,label+t("位置"," position"));
    setLabel(rate,t("回放速度，1× 每步 1.25 秒","Playback speed, 1.25 s per step at 1×"));
    setLabel(end,stream?t("跟随最新记录","Follow stream"):t("查看完整记录","View full trace"));
    show($("unit"),label);show($("length"),"/ "+total.toLocaleString());
    if(index.max!==String(total))index.max=range.max=String(total);
    if(document.activeElement!==index)index.value=focused?String(cursor):"";
    index.placeholder=focused?"":String(cursor);
    range.value=String(Math.max(1,cursor));
    range.style.setProperty("--progress",(Math.max(0,cursor-1)/Math.max(1,total-1)*100).toFixed(3)+"%");
    prev.disabled=cursor<=(focused?1:0);
    next.disabled=cursor>=total;
    rate.disabled=tracking;
    range.disabled=index.disabled=!total;
    const ms=decisions?action?.at_ms:run.nodes.get(id)?.at_ms;
    show(stamp,Number.isFinite(ms)?(ms/1000).toFixed(3)+" s":"");
    stamp.hidden=!Number.isFinite(ms);
    if(!stamp.hidden)setLabel(stamp,t("来源记录的相对时间","Relative timestamp from source"));
    show(end,stream?(tracking?t("实时","Live"):t("跟随最新","Follow")):t("全程","Full trace"));
    end.disabled=tracking||!stream&&pos===run.log.length-1&&cursor===total&&clock===null;
  }
  // A paused view remains pinned to its prefix. Newly received steps
  // become navigable without replacing the focused form or current graph.
  function extend(){
    const c=context;
    if(!c?.stream||c.tracking||c.total===c.series.length)return;
    c.total=c.series.length;
    show($("length"),"/ "+c.total.toLocaleString());
    index.max=range.max=String(c.total);
    range.disabled=index.disabled=play.disabled=false;
    next.disabled=c.cursor>=c.total;
    range.style.setProperty("--progress",(Math.max(0,c.cursor-1)/Math.max(1,c.total-1)*100).toFixed(3)+"%");
  }
  function jump(n){
    const c=context;
    if(!c||!Number.isSafeInteger(n)||n<1||n>c.total)return;
    move(c.series[n-1].pos);
  }
  function toggle(){
    const c=context;
    if(!c)return;
    if(clock!==null||c.tracking){hold();render();return;}
    if(!c.total)return;
    hold();
    const token=epoch;
    let i=c.cursor<c.total?c.cursor:0;
    function tick(){
      if(token!==epoch)return;
      // Wait for a cold frame to commit before advancing again.
      if(document.documentElement.dataset.historyBusy==="1"){
        clock=setTimeout(tick,32);return;
      }
      const row=c.series[i++];
      clock=i===c.total?null:setTimeout(tick,Number(rate.value));
      move(row.pos,false);
    }
    tick();
  }
  prev.onclick=()=>{if(context)jump(context.cursor-(context.focused?1:0));};
  next.onclick=()=>{if(context)jump(context.cursor+1);};
  end.onclick=()=>{const stream=context?.stream;hold();if(stream)resume();else complete();};
  range.oninput=()=>jump(range.valueAsNumber);
  index.onfocus=freeze;
  let commits=0;
  index.onchange=()=>{
    commits++;
    if(index.value&&index.checkValidity())jump(index.valueAsNumber);
    else if(context)index.value=context.cursor||"";
  };
  index.onkeydown=e=>{
    if(e.key==="Enter"){
      e.preventDefault();
      if(index.reportValidity()){
        // A proof or branch pick can already show this choice number
        // while still inspecting the final graph. Enter always seeks to
        // the actual selection. Most edits also fire change on blur.
        const before=commits;
        index.blur();
        if(before===commits)index.onchange();
      }
    }
  };
  play.onclick=()=>{
    if(context?.start){freeze();context.start.execute();}
    else toggle();
  };
  replay.onclick=toggle;
  document.addEventListener("keydown",e=>{
    if(e.defaultPrevented||!context||bar.hidden||e.altKey||e.metaKey||e.ctrlKey||e.shiftKey||
       e.isComposing||document.querySelector("dialog[open]")||e.target.closest("input,select,textarea,button,a,summary,[contenteditable],[role=button]"))return;
    // Playback shortcuts never launch a provider.
    const control={"ArrowLeft":prev,"ArrowRight":next," ":context.start?replay:play}[e.key];
    if(control&&!control.disabled){
      e.preventDefault();
      if(!e.repeat||e.key!==" ")control.click();
    }
  });
  return {display,stop,hold,freeze,extend,get playing(){return clock!==null;}};
}
window.PTTransport={bind};
})();
