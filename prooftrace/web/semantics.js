/* Formula → explanatory model. No lookup by problem name, node ID or annotation.
 * Each reader can decline. No reader has the ability to set the solver status.
 */
(() => {
"use strict";
const browser=typeof window!=="undefined";
const global=browser?window:{ProofTraceTurns:require("./turns.js"),
  PTSemBoard:require("./sem_board.js"),PTSemMath:require("./sem_math.js"),
  PTSemRelations:require("./sem_relations.js"),PTSemChain:require("./sem_chain.js"),PTSemStruct:require("./sem_struct.js")};
const body=s=>global.ProofTraceTurns.body(s);
const trim=(s,n=35)=>s.length>n?s.slice(0,n-1)+"…":s;
const families={
  board:["棋局与移动","Board states"],bounds:["数值范围","Bounds"],equality:["等式关系","Equality"],
  algebra:["代数变换","Algebra"],geometry:["坐标几何","Geometry"],sets:["集合关系","Sets"],
  graph:["路径与可达性","Reachability"],logic:["逻辑推理","Logic"],structure:["引用关系","Dependencies"]
};
const name=(kind,en=false)=>(families[kind]||families.structure)[en?1:0];

// The interval counts intervening choice events, without assuming the
// formula was eligible or present in any particular queue during the gap.
function interval(run,node,action) {
  if(!action || !run.choices || run.header?.["x-order"]==="separate" || run.header?.mode!=="search") return;
  let lo=0,hi=action.step-1;
  while(lo<hi) {
    const mid=(lo+hi)>>>1;
    if(run.choices[mid].pos<node.pos) lo=mid+1;
    else hi=mid;
  }
  const ms=action.at_ms-node.at_ms;
  return {registered_after:lo,between:action.step-1-lo,
    elapsed_ms:Number.isFinite(ms)&&ms>=0?+ms.toFixed(3):undefined};
}
const coordinateInput=/\b(?:point|pt|point2d|coord|coordinates)\s*\(/i;
const knownLimit=128;
function indexInput(index,node,formula){
  if(index.length<knownLimit&&coordinateInput.test(formula))index.push(node);
  if(node.role==="input"&&formula.includes(","))global.PTSemBoard?.indexInput(index,node,body(formula));
}
function makeContext(run,node,pos,en=false,action=null) {
  const selected=action?.id===node.id && action.pos<=pos?action:null;
  const formula=selected?.formula||node.formula;
  const entry=n=>({id:n.id,body:body(n.formula),formula:n.formula,role:n.role,rule:n.rule});
  const separate=run.header?.["x-order"]==="separate";
  const isolated=separate && !!selected && run.log?.[pos]?.type==="select";
  const visible=n=>!isolated && n && n.pos<=pos;
  const parents=[],missing=[];
  for(const key of node.parents) {
    const parent=run.nodes.get(key);
    if(!visible(parent)) missing.push(key);
    else parents.push(entry(parent));
  }
  const inputs=[], known=[], query=body(formula);
  // Inferred layouts require independent evidence from visible input rules.
  // A separate sequence has no trustworthy relation to that input clock.
  const profile=run.header?.["x-board"];
  const tptp=run.header?.["x-syntax"]==="tptp" || /^\s*(?:cnf|fof|tcf|tff|thf)\s*\(/i.test(formula);
  const boardIndex=isolated?undefined:run.coordinates;
  const boardState=global.PTSemBoard?.decode(query,profile,boardIndex,pos);
  let partial=false;
  if(!boardState?.layout && !isolated) {
    const seen=new Set([node.id]);
    for(const key of seen) {
      if(seen.size>4096 || inputs.length>=256) {partial=true;break;}
      const n=run.nodes.get(key);
      if(!visible(n)) {partial=true;continue;}
      if(n.role==="input"||n.role==="goal") inputs.push(entry(n===node?{...n,formula}:n));
      for(const ref of n.parents) seen.add(ref);
    }
    if(coordinateInput.test(query)) for(const n of run.coordinates||run.inputs) {
      if(!visible(n)||known.length>=knownLimit) break;
      if(run.coordinates||coordinateInput.test(n.formula)) known.push(entry(n===node?{...n,formula}:n));
    }
  }
  return {en,node:{...node,parents:node.parents,formula},body:query,parents,inputs,known,missing,partial,selected,profile,tptp,separate,isolated,
    boardState,inferredBoard:boardState?.inferred,interval:interval(run,node,selected)};
}

// Conservative, flat CNF reader. No interpretation of user predicates or
// implicit substitution. Lexical evidence is used only under these guards.
function literals(text,tptp=false) {
  if(text.length>4000) return null;
  let s=text.trim();
  if(s==="$false"||(s==="false"&&!tptp)||s==="⊥") return [];
  if(!s||/["'\[\]{}:$=<>!&^\\]/.test(s)) return null;
  const parts=[];
  let depth=0,start=0;
  for(let i=0;i<s.length;i++) {
    const ch=s[i];
    if(ch==="(") depth++;
    if(ch===")"&&--depth<0) return null;
    if(ch==="|") {
      if(depth) return null;
      parts.push(s.slice(start,i));
      start=i+1;
    }
  }
  if(depth) return null;
  parts.push(s.slice(start));
  const out=[];
  for(const p of parts) {
    const m=/^([~¬]?)\s*([a-z][\w]*(?:\([\w,()\s]+\))?)$/u.exec(p.trim());
    if(!m || /\w\s+\w/.test(m[2])) return null;
    const atom=m[2].replace(/\s/g,"");
    if(/[(,][),(]|\)[\w(]/.test(atom)) return null;
    out.push({atom,neg:!!m[1]});
  }
  return out;
}
const literal=l=>(l.neg?"¬":"")+l.atom;
function plain(parts,en) {
  if(!parts.length) return en?"Contradiction":"矛盾";
  const pos=parts.filter(p=>!p.neg), neg=parts.filter(p=>p.neg);
  if(neg.length && pos.length===1) return neg.map(p=>p.atom).join(" ∧ ")+" → "+pos[0].atom;
  return parts.map(literal).join(" ∨ ");
}
function resolve(a,b,c) {
  if(!a||!b||!c||a.length*b.length>256) return;
  const key=ls=>JSON.stringify([...new Set(ls.map(literal))].sort());
  for(const x of a) for(const y of b) {
    if(x.atom!==y.atom||x.neg===y.neg) continue;
    if(key([...a.filter(l=>l!==x),...b.filter(l=>l!==y)])===key(c)) return x.atom;
  }
}
function logic(ctx) {
  const {node,en,parents,body:src}=ctx, t=(a,b)=>en?b:a;
  const current=literals(src,ctx.tptp);
  const incoming=parents.map(p=>literals(p.body,ctx.tptp));
  const pivot=parents.length===2 && !ctx.missing.length && /resolution|resolve|归结/i.test(node.rule)
    ? resolve(incoming[0],incoming[1],current):null;
  const closed=current?.length===0;
  const symbolic=current!==null;
  const rule=current?.length>1;
  const result=symbolic?plain(current,en):src;
  const source=parents.length===0 && !ctx.missing.length;
  const denied=node.role==="goal";
  const tag=pivot?t("消去相反项","Elimination"):closed?t("矛盾","Conflict"):
    denied?t("目标或假设","Goal or assumption"):rule?t("条件关系","Condition"):
    source?(node.role==="input"?t("给定条件","Given"):t("记录起点","Source")):t("合并依据","Dependencies");
  let title=trim(result,74),explain,basis;
  if(pivot) {
    title=closed?t("同一个条件同时被肯定和否定","The same claim is required and denied"):
      t("消去 "+trim(pivot)+"，得到 "+trim(result),"Eliminate "+trim(pivot)+" to get "+trim(result));
    explain=closed?t("两条依据只剩这一对相反的说法。它们不能同时为真，所以得到空子句。","Only two opposing statements remain. Together they yield the empty clause."):
      t("一边出现 "+trim(pivot)+"，另一边出现 ¬"+trim(pivot)+"。消去这一对，保留两边剩下的条件。","One clause contains "+trim(pivot)+" and the other ¬"+trim(pivot)+". Remove that pair and keep the remaining terms.");
    basis=t("逐字核对了两个相反项和消去后的剩余文字。","Both complementary literals and the syntactic remainder match.");
  } else if(symbolic) {
    const neg=current.filter(l=>l.neg),pos=current.filter(l=>!l.neg);
    if(closed) explain=t("这一步出现空子句，表示这些条件不能同时满足。","This step produced an empty clause. The conditions cannot all hold.");
    else if(neg.length && pos.length===1) explain=t("只要 "+trim(neg.map(l=>l.atom).join(" 和 "),66)+" 成立，就能推出 "+trim(pos[0].atom)+"。","If "+trim(neg.map(l=>l.atom).join(" and "),66)+" hold, then "+trim(pos[0].atom)+" follows.");
    else if(rule) explain=t("这些说法中至少有一条必须成立。","At least one of these alternatives must hold.");
    else if(neg.length) explain=t("这条式子要求 "+trim(neg[0].atom)+" 不成立。","This statement requires "+trim(neg[0].atom)+" to be false.");
    else explain=t("这里断言 "+trim(pos[0].atom)+" 成立。","Here "+trim(pos[0].atom)+" is asserted.");
    basis=t("按正负号和析取符号读取。谓词沿用原名。","Read from signs and disjunctions. Predicate names are retained.");
  } else {
    title=source?t("这条公式没有列出上游依据","No premises listed for this formula"):
      t("沿引用回看这一步的来源","Trace the premises of this step");
    explain=t("没有可靠识别出专门的数学图。保留公式与已记录的引用，避免猜测符号的含义。",
      "No specialized reading was established. The formula and its recorded references are preserved.");
    basis=t("仅展示引用关系，未解释公式含义。","Dependencies only. No semantic interpretation.");
  }
  if(!pivot && parents.length && symbolic) basis+=" "+t("只说明当前式的含义，未重建代入。","Substitutions were not reconstructed.");
  const draw=g=>{
    const card=(x,y,w,h,label,value,hot=false)=>{
      const tone=hot?"#ab3b35":"#205093";
      g.rect(x,y,w,h,hot?"#fff2ec":"#edf4ff",hot?"#f0b9aa":"#bfceed",12);
      g.text(x+15,y+24,trim(label,30),14,tone,600,"start");
      g.text(x+w/2,y+h/2+14,trim(value,Math.floor(w/11)),18,"#142d4c",630);
    };
    if(parents.length || ctx.missing.length) {
      const parts=parents.slice(0,2);
      if(!parts.length) card(24,71,271,94,t("未记录","Missing"),ctx.missing.slice(0,2).join(", "));
      for(const [i,p] of parts.entries()) {
        const top=parts.length===1?70:18+i*111;
        card(20,top,275,88,p.id,incoming[i]?plain(incoming[i],en):p.body);
        g.arrow(302,top+44,425,120);
      }
      if(pivot) {
        g.rect(296,98,129,43,"#ffefe6","#f3b18a");
        g.text(361,124,trim(pivot,12),15,"#994113",640);
      }
      card(432,62,268,116,node.id,result,closed);
      if(parents.length>2||ctx.missing.length) g.text(548,205,t("完整引用见下方","See references below"),14,"#566985");
    } else if(rule&&current.filter(l=>!l.neg).length===1) {
      card(22,59,281,119,t("如果","If"),current.filter(l=>l.neg).map(x=>x.atom).join(" ∧ "));
      g.arrow(315,120,402,120);
      card(416,59,281,119,t("那么","Then"),current.find(l=>!l.neg).atom);
    } else {
      card(65,53,590,130,tag,result,closed||denied);
    }
  };
  return {kind:symbolic?"logic":"structure",tag,title,explain,basis,draw,
    flags:[closed?"conflict":denied?"goal":rule?"rule":source?"fact":"derived"]};
}

function read(ctx) {
  const reserved=ctx.tptp && /^\(*\s*(?:true|false)\s*\)*$/.test(ctx.body);
  const readers=reserved?[]:[global.PTSemBoard,global.PTSemRelations,global.PTSemMath,global.PTSemChain,global.PTSemStruct];
  let model;
  if(ctx.body.length<32768 && ctx.parents.length<=64) {
    for(const plugin of readers) {
      try {model=plugin?.read(ctx);}
      catch {model=null;}
      if(model) break;
    }
  }
  if(!model) model=logic(ctx);
  const {en,partial,missing}=ctx;
  const warning=ctx.isolated?(en?"Separate choice list. Only this formula is interpreted. The reference graph below is static.":"选择列表独立记录。此处只读当前公式，下方引用图为静态全图。"):
    missing.length?(en?"Unresolved premises":"部分依据尚不可见"):
    partial?(en?"Partial ancestry":"仅分析了部分祖先"):"";
  const basis=ctx.boardState?.unresolved?model.basis+(en?
    " Visible input constraints do not establish a unique grid layout.":
    "当前输入约束不足以确定唯一布局。"):model.basis;
  return {...model,warning,basis};
}

function group(m) {
  const flags=m.flags||[];
  if(m.kind==="board") return flags.includes("conflict")?"overlap":flags.includes("swap")?"swap":
    flags.includes("position")?"position":flags.includes("goal")?"negative":flags.includes("compound")?"compound":"move";
  if(m.kind==="structure") return "structure";
  for(const f of ["conflict","chain","aggregate","rewrite","goal","rule","fact","checked"]) if(flags.includes(f)) return f;
  return "derived";
}
const categories={
  position:["正局面","Positive state","#007c6d"],negative:["否定条件","Negative state","#8582b6"],
  overlap:["占位冲突","Cell conflict","#ce532e"],move:["移动规则","Move rule","#2260b0"],
  compound:["组合规则","Combined","#148fb0"],swap:["空格换名","Relabel","#9f6f2d"],
  conflict:["冲突","Conflict","#b83c30"],chain:["等式链","Chain","#6155a7"],
  aggregate:["合计","Aggregate","#0e766c"],rewrite:["改写","Rewrite","#73839e"],
  goal:["假设或目标","Assumption","#784db2"],rule:["条件规则","Rule","#4477bd"],
  fact:["给定条件","Given","#284796"],derived:["推论","Derived","#0b7b68"],
  checked:["坐标核对","Coordinates","#19634f"],structure:["仅引用","References","#778091"]
};
const api={indexInput,makeContext,read,group,categories,name,logic,literals};
if(browser) window.PTSemantics=api;
else module.exports=api;
})();
