// Single-focus observations are projections of the committed cursor. Reading
// the recording or the comparison lanes is outside this page API.
const PTObserver=(()=>{
"use strict";
const schema="prooftrace/observation-v1";
const freeze=Object.freeze;
const raw=item=>typeof item.toJSON==="function"?item.toJSON():item;
function fields(record,keys){
  const out={};
  for(const key of keys)if(Object.hasOwn(record,key))out[key]=record[key];
  return out;
}
function vacant(revision,view){
  return freeze({schema,revision,view,trace:null,cursor:null,level:null,focus:null,
    choice:null,live:false,following:false,expanded:false});
}
function snapshot(run,frame,instance){
  const {revision,pos,id,step,level,expanded,live,follow}=frame;
  const h=run.header,event=run.log[pos];
  const order=h["x-order"]==="separate"?"separate":h.mode==="proof"?"proof":"events";
  const trace=freeze({instance,prover:h.prover,problem:h.problem,mode:h.mode,selection:h.selection,order});
  // Only registrations and selections intervene between start and finish in v1.
  const profile=typeof window==="undefined"?require("./profile.js"):window.PTProfile;
  const nodes=profile.count(run.order,pos);
  const selections=pos-nodes-Number(event.type==="finish");
  const cursor={pos,type:event.type,nodes,selections};
  if(event.at_ms!==undefined)cursor.at_ms=event.at_ms;
  if(event.type==="finish")cursor.status=event.status;
  const node=run.nodes.get(id);
  let focus=null,choice=null;
  if(node&&node.pos<=pos){
    // Use the raw declaration and activation. Index projections can omit
    // extensions, deduplicate parents or conflate absent and false flags.
    const source=raw(node);
    let formula=source.formula;
    const selected=step>0&&step<=selections&&h.selection!=="none"?run.choices[step-1]:null;
    if(selected&&selected.pos<=pos&&selected.id===id&&selected.step===step){
      const row=raw(selected);
      const changed=row.formula===undefined?null:row.formula!==formula;
      formula=row.formula??formula;
      const detail={step,pos:selected.pos,formula_changed:changed,
        ...fields(row,["at_ms","forced","reason"])};
      if(row.queue)detail.queue=freeze(fields(row.queue,["name","size","rank","score"]));
      choice=freeze(detail);
    }
    focus=freeze({id,pos:node.pos,formula,registered_formula:source.formula,
      parents:freeze([...source.parents]),...fields(source,["at_ms","rule","role"])});
  }
  return freeze({schema,revision,view:"trace",trace,cursor:freeze(cursor),
    level:focus?level??null:null,focus,choice,live:!!live,following:!!follow,expanded:!!expanded});
}

function create(){
  const listeners=new Set(),instances=new WeakMap();
  let current=null,revision=0,nextInstance=0,pending=false;
  function commit({run,pos,id,step,level,compare,live,follow,expanded}){
    // No archive access unless someone subscribes. Keep just the cursor.
    const view=compare?"compare":!run?"empty":!run.header?"waiting":"trace";
    if(view==="trace"&&!instances.has(run)){
      const ref=typeof WeakRef==="function"?new WeakRef(run):{deref:()=>run};
      instances.set(run,{ref,number:++nextInstance});
    }
    const instance=view==="trace"?instances.get(run):null;
    current={instance,revision:++revision,view,pos,id,step,level,live,follow,expanded};
    schedule();
  }
  function schedule(){
    if(!pending&&current&&listeners.size){
      pending=true;
      queueMicrotask(deliver);
    }
  }
  async function deliver(){
    const frame=current;
    const valid=()=>current===frame&&listeners.size>0;
    let value=vacant(frame.revision,frame.view);
    try{
      if(valid()&&frame.instance){
        const run=frame.instance.ref.deref();
        const read=()=>snapshot(run,frame,frame.instance.number);
        if(run)value=run.archive?.task?await run.archive.task(read,valid):read();
        if(!run||!value)value=vacant(frame.revision,"unavailable");
      }
    }catch{
      value=vacant(frame.revision,"unavailable");
    }
    pending=false;
    if(!valid())return schedule();
    // A callback may unsubscribe, add another listener, or cause a new render.
    for(const item of [...listeners]){
      if(!valid())break;
      if(!listeners.has(item)||item.seen===frame.revision)continue;
      item.seen=frame.revision;
      try{
        const result=item.callback(value);
        if(result?.then)Promise.resolve(result).catch(failed);
      }catch{failed();}
    }
  }
  function failed(){console.warn("Proof Trace observer callback failed");}
  function subscribe(callback,{signal}={}){
    if(typeof callback!=="function")throw new TypeError("Expected an observer function");
    if(signal?.aborted)return ()=>{};
    const item={callback};
    const stop=()=>{
      listeners.delete(item);
      signal?.removeEventListener("abort",stop);
    };
    signal?.addEventListener("abort",stop,{once:true});
    listeners.add(item);
    schedule();
    return stop;
  }
  return {commit,subscribe};
}

if(typeof window==="undefined")module.exports={create};
else{
  const {commit,subscribe}=create();
  window.ProofTraceObserver=freeze({subscribe});
  return freeze({commit});
}
})();
