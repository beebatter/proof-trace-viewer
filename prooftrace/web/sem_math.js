/* Local, syntax-directed illustrations. No solver calls, authored captions or
 * example identifiers. Only the supplied derivation prefix is visible here. */
(() => {
"use strict";
const ink="#172e4a", muted="#4a6179", blue="#2256ad", teal="#087265", red="#b3373b";
const sky="#e6effe", mint="#def5ec", rose="#ffedeb", edge="#d2dfea";
const glyph={"<=":"≤",">=":"≥","!=":"≠",distinct:"≠","=":"=","<":"<",">":">"};
const swap={"<":">",">":"<","<=":">=",">=":"<=","=":"=","!=":"!="};
const invert={"<":">=",">":"<=","<=":">",">=":"<","=":"!=","!=":"="};
const rel=op=>Object.hasOwn(glyph,op);
const num=v=>typeof v==="string" && /^\d+(?:\.\d+)?$/.test(v);
const atomic=a=>typeof a==="string";
const bool=a=>atomic(a)?a==="true"||a==="false":rel(a[0])||["or","and","not"].includes(a[0]);
const symbol=a=>atomic(a)&&!num(a)&&!bool(a);
const strict=op=>op==="<" || op===">";
const fail=()=>{throw new SyntaxError("unsupported term");};
const clip=(x,max=22)=>x.length>max?x.slice(0,max-1)+"…":x;

// A bounded grammar for linear arithmetic and equality. Do not interpret a
// recognized substring inside an unknown predicate, disjunction or quantifier.
function parse(body,tptp=false) {
  if(typeof body!=="string" || !body || body.length>3072) return null;
  const source=body.replace(/[≤≥≠−×]/gu,ch=>({"≤":"<=","≥":">=","≠":"!=","−":"-","×":"*"})[ch]);
  const tok=source.match(/(?:\$?(?:true|false)\b|[A-Za-z_][A-Za-z0-9_]*|\d+(?:\.\d+)?|<=|>=|!=|==|[^\s])/gu);
  if(!tok || tok.length>384) return null;
  // In TPTP only the dollar-prefixed words are built-in truth constants.
  if(tptp && tok.some(x=>x==="true" || x==="false")) return null;
  let i=0;
  function atom(s) {
    if(s==="$false"||s==="$true") return s.slice(1);
    if(!s || s.length>64 || !(num(s)||/^[A-Za-z_]\w*$/.test(s)) || (num(s)&&s.length>18)) fail();
    return s;
  }
  function prefix(d) {
    if(d>24) fail();
    if(tok[i]!=="(") return atom(tok[i++]);
    i++;
    const op=tok[i++], a=[op];
    if(!rel(op) && !["+","-","*","not","or","and"].includes(op)) fail();
    while(i<tok.length && tok[i]!==")") a.push(prefix(d+1));
    if(tok[i++]!==")" || a.length<2 || (rel(op)&&a.length!==3) || (op==="not"&&a.length!==2)) fail();
    return a;
  }
  function operand(d) {
    if(d>24) fail();
    const s=tok[i++];
    if(s==="(") {
      const a=infix(d+1);
      if(tok[i++]!==")") fail();
      return a;
    }
    if(s==="-"||s==="~"||s==="¬") return [s==="-"?"-":"not",operand(d+1)];
    return atom(s);
  }
  function infix(d,min=0) {
    let a=operand(d);
    while(i<tok.length) {
      const op=tok[i]==="=="?"=":tok[i];
      const p=op==="*"?3:op==="+"||op==="-"?2:rel(op)?1:0;
      if(p<=min) break;
      if(p===1 && bool(a)) fail();
      i++;
      a=[op,a,infix(d,p)];
    }
    return a;
  }
  if(tok[0]==="(") {
    try { const a=prefix(0); if(i===tok.length) return a; }
    catch(e) { if(!(e instanceof SyntaxError)) throw e; }
  }
  i=0;
  try { const a=infix(0); return i===tok.length?a:null; }
  catch(e) { if(e instanceof SyntaxError) return null; throw e; }
}

function show(a,group=false) {
  if(atomic(a)) return a;
  const [op,...args]=a;
  if(op==="not") return "¬("+show(args[0])+")";
  if(op==="-" && args.length===1) return "−"+show(args[0],true);
  const sign=rel(op)?glyph[op]:({"+":"+","-":"−","*":"×",or:"∨",and:"∧"})[op];
  const s=args.map(b=>show(b,op==="*"||op==="-"||bool(b))).join(" "+sign+" ");
  return group?"("+s+")":s;
}

// Fractions keep strict endpoints and cancellation exact. Floating point
// arithmetic is used for pixel coordinates only.
function ratio(n,d=1n) {
  if(!d) fail();
  if(d<0n) {d=-d;n=-n;}
  let a=n<0n?-n:n, b=d;
  while(b) [a,b]=[b,a%b];
  return {n:n/a,d:d/a};
}
function number(s) {
  const [a,b=""]=s.split(".");
  return ratio(BigInt(a+b),10n**BigInt(b.length));
}
const one=ratio(1n),zero=ratio(0n),negative=ratio(-1n);
const add=(x,y)=>ratio(x.n*y.d+y.n*x.d,x.d*y.d);
const sub=(x,y)=>ratio(x.n*y.d-y.n*x.d,x.d*y.d);
const mul=(x,y)=>ratio(x.n*y.n,x.d*y.d);
const div=(x,y)=>ratio(x.n*y.d,x.d*y.n);
const same=(x,y)=>x.n===y.n && x.d===y.d;
const fmt=x=>x.d===1n?String(x.n):x.n+"/"+x.d;
const abs=x=>x.n<0n?mul(x,negative):x;

function linear(a) {
  if(atomic(a)) {
    if(num(a)) return {vars:new Map(),c:number(a)};
    return symbol(a)?{vars:new Map([[a,one]]),c:zero}:null;
  }
  if(!["+","-","*"].includes(a[0])) return null;
  let vars=new Map(), c=a[0]==="*"?one:zero;
  for(let i=1;i<a.length;i++) {
    const b=linear(a[i]);
    if(!b) return null;
    let scale=one;
    if(a[0]==="*") {
      if(vars.size && b.vars.size) return null;
      scale=c;
      for(const [key,v] of vars) vars.set(key,mul(v,b.c));
      c=mul(c,b.c);
    } else {
      if(a[0]==="-" && (i>1||a.length===2)) scale=negative;
      c=add(c,mul(scale,b.c));
    }
    for(const [key,v] of b.vars) vars.set(key,add(vars.get(key)||zero,mul(scale,v)));
  }
  for(const [key,v] of vars) if(!v.n) vars.delete(key);
  return {vars,c};
}
function relation(a) {
  if(!a || atomic(a)) return null;
  if(a[0]==="not") {
    const r=relation(a[1]);
    return r?{...r,op:invert[r.op]}:null;
  }
  if(!rel(a[0])||bool(a[1])||bool(a[2])) return null;
  const [op,left,right]=a;
  return {op:op==="distinct"?"!=":op,left,right};
}
function term(k,v) {
  return same(v,one)?k:fmt(v)+"·"+k;
}
function expression(vars) {
  return [...vars].map(([k,v],i)=>(v.n<0n?(i?" − ":"−"):(i?" + ":""))+term(k,abs(v))).join("");
}
function constraint(a) {
  const r=relation(a);
  if(!r || r.op==="!=") return null;
  const f=linear(["-",r.left,r.right]);
  if(!f || !f.vars.size) return null;
  let op=r.op, value=mul(f.c,negative);
  if(f.vars.size===1) {
    const [k,v]=f.vars.entries().next().value;
    value=div(value,v);
    if(v.n<0n) op=swap[op];
    f.vars.set(k,one);
  }
  return {op,value,vars:f.vars,name:expression(f.vars),formula:show(a)};
}

function describe(r,en) {
  const phrase=({
    ">=":["至少为","must be at least"], ">":["必须大于","must exceed"],
    "<=":["最多为","must be at most"], "<":["必须小于","must be below"],
    "=":["必须等于","must equal"], "!=":["不能等于","must differ from"]
  })[r.op];
  return r.name+" "+phrase[en?1:0]+" "+fmt(r.value);
}

function fit(g,x,y,s,w,size=20,color=ink,weight=600) {
  const units=Array.from(s).reduce((n,c)=>n+(/[^\u0000-\u00ff]/.test(c)?1:.64),0);
  const font=Math.min(size,Math.max(15,Math.floor(w/Math.max(units,1))));
  g.text(x,y,units*font>w?clip(s,Math.floor(w/font)):s,font,color,weight);
}
function caption(g,left,right) {
  fit(g,173,27,left,300,16,muted,550);
  fit(g,547,27,right,300,16,muted,550);
}
function lineCard(g,x,y,w,h,text,bg,fg) {
  g.rect(x,y,w,h,bg,"none",12);
  fit(g,x+w/2,y+h/2+7,text,w-24,23,fg);
}
function mapPair(g,a,b,sign,foot) {
  caption(g,a.caption,b.caption);
  lineCard(g,18,52,306,98,a.text,sky,blue);
  lineCard(g,396,52,306,98,b.text,b.invalid?rose:mint,b.invalid?red:teal);
  g.text(360,108,sign,26,ink,650);
  fit(g,360,202,foot,680,20,ink);
}

function numberLine(g,r,t) {
  const left=r.op.startsWith("<"), open=strict(r.op);
  const x=left?486:234;
  fit(g,360,36,showTerm(r),660,24,ink);
  const y=115;
  g.line(57,y,663,y,edge,3);
  g.line(left?57:x,y,left?x:663,y,teal,8);
  g.path(left?"M70 104 L52 115 L70 126":"M650 104 L668 115 L650 126",teal,"none",3);
  g.circle(x,y,9,open?"#ffffff":teal,teal);
  fit(g,x,158,fmt(r.value),270,21,ink);
  g.text(left?265:455,87,t("允许范围","Allowed values"),17,teal,600);
  fit(g,360,209,open?t("空心点不包含边界","Open point excludes the endpoint"):
    t("实心点包含边界","Solid point includes the endpoint"),660,17,muted);
}
function showTerm(r) {return r.name+" "+glyph[r.op]+" "+fmt(r.value);}


// Find a small witness from the already visible references. This handles
// separable affine bounds, not arbitrary systems of linear constraints.
function boundWitness(records) {
  const lows=new Map(), highs=new Map(), totals=[];
  for(const {a,id} of records) {
    const r=constraint(a);
    if(!r) continue;
    r.id=id;
    if(r.vars.size>1) { totals.push(r);continue; }
    for(const lower of [true,false]) {
      if(r.op!=="=" && lower!==r.op.startsWith(">")) continue;
      const dest=lower?lows:highs;
      const old=dest.get(r.name);
      const diff=old?sub(r.value,old.value).n:0n;
      if(!old || (lower?diff>0n:diff<0n) || (!diff&&strict(r.op))) dest.set(r.name,r);
    }
  }
  for(const [name,lo] of lows) {
    const hi=highs.get(name);
    if(!hi) continue;
    const gap=sub(lo.value,hi.value);
    if(gap.n>0n || (!gap.n&&(strict(lo.op)||strict(hi.op)))) return {lo,hi,gap};
  }
  for(const total of totals) {
    if(total.vars.size>8) continue;
    for(const lower of [true,false]) {
      if(total.op!=="=" && (lower!==total.op.startsWith("<"))) continue;
      let sum=zero, excluded=false;
      const parts=[];
      for(const [k,coef] of total.vars) {
        const support=(lower===(coef.n>0n)?lows:highs).get(k);
        if(!support) break;
        const amount=mul(coef,support.value);
        sum=add(sum,amount);
        excluded ||= strict(support.op);
        parts.push({k,coef,amount,support});
      }
      if(parts.length!==total.vars.size) continue;
      const gap=lower?sub(sum,total.value):sub(total.value,sum);
      if(gap.n>0n || (gap.n===0n && (excluded || strict(total.op)))) {
        return {total,sum,lower,parts,excluded,gap};
      }
    }
  }
  return null;
}
function conflictPlot(g,w,t) {
  const {lo,hi,gap}=w;
  const l=gap.n?238:360, r=720-l;
  const y=115;
  caption(g,showTerm(hi),showTerm(lo));
  g.line(50,y,670,y,edge,3);
  if(hi.op!=="=") {
    g.line(52,y,l,y,blue,8);
    g.path("M64 104 L46 115 L64 126",blue,"none",3);
  }
  if(lo.op!=="=") {
    g.line(r,y,668,y,teal,8);
    g.path("M656 104 L674 115 L656 126",teal,"none",3);
  }
  if(gap.n) {
    g.line(l+3,y,r-3,y,red,2,"5 5");
    g.circle(l,y,9,strict(hi.op)?"#fff":blue,blue);
    g.circle(r,y,9,strict(lo.op)?"#fff":teal,teal);
    fit(g,360,84,t("相差 ","Gap ")+fmt(gap),213,19,red);
    fit(g,l,159,fmt(hi.value),200,21,ink);
    fit(g,r,159,fmt(lo.value),200,21,ink);
  } else {
    g.circle(l,y,10,"#fff",red);
    g.text(l,83,t("边界不能共用","Endpoint excluded"),18,red,650);
    fit(g,l,159,fmt(hi.value),250,21,ink);
  }
  g.text(360,211,t("没有同时满足两项的数","No value lies in both ranges"),19,red,600);
}
function aggregatePlot(g,w,t) {
  const {total,sum,lower,parts}=w;
  const amount=parts.map(p=>fmt(p.amount)).join(" + ");
  const equation=amount+" = "+fmt(sum);
  const bounded=parts.every(p=>p.amount.n>0n) && total.value.n>0n &&
     [sum,total.value,...parts.map(p=>p.amount)].every(v=>fmt(v).length<=16);
  fit(g,360,32,showTerm(total),655,22,ink);
  if(bounded && parts.length<=4) {
    // Geometric scale, anchored at zero. Tiny segments share the equation below.
    const wide=lower?sum:total.value;
    const length=x=>{const f=div(x,wide);return 584*Number(f.n)/Number(f.d);};
    const limit=68+length(total.value);
    let x=68;
    g.rect(x,91,584,48,"#f0f3f9","none",0);
    for(const [i,p] of parts.entries()) {
      const width=length(p.amount);
      g.rect(x,91,width,48,[blue,teal,"#604ba6","#9e5924"][i],"#fff",0);
      const relation=p.coef.n<0n?swap[p.support.op]:p.support.op;
      if(width>75) fit(g,x+width/2,122,term(p.k,p.coef)+" "+glyph[relation]+" "+fmt(p.amount),width-16,18,"#fff");
      x+=width;
    }
    g.line(limit,68,limit,149,red,3,"5 4");
    fit(g,Math.max(156,Math.min(563,limit)),64,
      t(lower?"上限 ":"下限 ",lower?"Ceiling ":"Floor ")+fmt(total.value),254,17,red);
  } else {
    fit(g,360,86,parts.map(p=>showTerm(p.support)).join("    ·    "),666,19,blue);
    g.arrow(360,101,360,131,teal);
  }
  fit(g,360,172,equation,678,21,ink);
  fit(g,360,214,w.gap.n?t(lower?"至少超出 ":"至少还差 ",lower?"Over by at least ":"Short by at least ")+fmt(w.gap):
    t("唯一交点被排除","Only possible endpoint excluded"),666,18,red);
}

function explainConflict(w,t,en,basis,lemma) {
  const flags=lemma?["rule"]:["conflict"];
  if(w.total) {
    const {total,sum,parts,lower,gap,excluded}=w;
    const op=lower?(excluded?">":">="):(excluded?"<":"<=");
    const bound=describe({name:total.name,value:sum,op},en);
    const details=parts.map(p=>showTerm(p.support)).join(t("、",", "));
    const consequence=t("由 "+details+" 可知，"+bound+"。但另一条条件要求 "+showTerm(total)+"。",
        "From "+details+", "+bound+". Another constraint requires "+showTerm(total)+".");
    const title=gap.n?t(lower?"合计至少超出 ":"合计至少还差 ",lower?"The total exceeds its limit by at least ":"The total falls short by at least ")+fmt(gap):
      t("两边在边界处仍有冲突","A strict endpoint prevents equality");
    return {kind:"bounds",tag:t("加权合计","Weighted sum"),flags:[...flags,"aggregate"],
      title:lemma?t("引理排除了一组边界","This lemma rules out a combination of bounds"):title,
      explain:(lemma?t("假如同时采用这些条件。","Consider these conditions together. "):"")+consequence,
      basis:basis([total.id,...parts.map(p=>p.support.id)],t("按系数方向选择上下界，再逐项相加","Sum the bounds with the correct coefficient signs")),
      draw:g=>aggregatePlot(g,w,t)};
  }
  const {lo,hi,gap}=w;
  const text=t("一条条件要求 "+describe(hi,en)+"，另一条要求 "+describe(lo,en)+"。","One condition says "+describe(hi,en)+", while the other says "+describe(lo,en)+". ");
  const diff=gap.n?t("两道边界相差 "+fmt(gap)+"，没有共同取值。","Their endpoints are "+fmt(gap)+" apart, with no overlap."):
    t("唯一可能的交点 "+fmt(hi.value)+" 被严格不等号排除了。","At least one strict inequality excludes "+fmt(hi.value)+".");
  return {kind:"bounds",tag:lemma?t("互斥引理","Exclusion lemma"):t("边界冲突","Incompatible bounds"),flags,
    title:lemma?t("引理排除两项同时成立","The lemma excludes this pair of bounds"):t(lo.name+" 没有可选的值","No value works for "+lo.name),
    explain:(lemma?t("先看引理排除的情况。","Suppose both conditions held. "):"")+text+diff,
    basis:basis([hi.id,lo.id],lemma?t("引理中两个否定条件构成析取","Disjunction of two negated bounds"):t("比较同一变量的上下界","Compare bounds on the same variable")),
    draw:g=>conflictPlot(g,w,t)};
}

// Equality is undirected. A contradiction needs a path *and* an explicit
// conflicting inequality, never just an unmatched node or a guessed relation.
function equalityPath(eqs,from,to) {
  if(from===to) return {path:[from,to],ids:[]};
  const links=new Map();
  for(const {a,id} of eqs) {
    const r=relation(a);
    if(!r || r.op!=="=" || !atomic(r.left)||!atomic(r.right)) continue;
    for(const [start,end] of [[r.left,r.right],[r.right,r.left]]) {
      if(!links.has(start)) links.set(start,[]);
      links.get(start).push({end,id});
    }
  }
  const prev=new Map([[from,null]]);
  for(const k of prev.keys()) {
    for(const {end,id} of links.get(k)||[]) {
      if(prev.has(end)) continue;
      prev.set(end,{k,id});
      if(end===to) {
        const path=[to],ids=[];
        let here=to;
        while(here!==from) {
          const p=prev.get(here);
          path.push(p.k);ids.push(p.id);here=p.k;
        }
        return {path:path.reverse(),ids:ids.reverse()};
      }
    }
  }
  return null;
}
function equalityPicture(g,path,conflict,neq,t) {
  const displayed=path.length<=6?path:[...path.slice(0,2),"…",...path.slice(-2)];
  const n=displayed.length, x0=n===2?197:91, x1=720-x0;
  const dx=(x1-x0)/(n-1), y=99;
  g.text(360,29,neq?t("不同的值","Different values"):t("连起来的相等关系","Connected equalities"),17,muted,600);
  displayed.forEach((v,i)=>{
    const x=x0+i*dx;
    if(i) g.text(x-dx/2,y+8,neq?"≠":"=",26,neq?red:teal,650);
    const shade=i===0||i===n-1?sky:mint;
    g.circle(x,y,36,neq&&i?rose:shade,"none");
    fit(g,x,y+7,v,64,23,neq&&i?red:i===0||i===n-1?blue:teal);
  });
  const color=conflict||neq?red:teal;
  g.path("M"+x0+" 144 v18 H"+x1+" v-18",color,"none",2,conflict?"6 4":"");
  const expr=displayed[0]+(conflict||neq?" ≠ ":" = ")+displayed[n-1];
  fit(g,360,203,(conflict?t("与要求冲突  ","Conflicting requirement  "):"")+expr,648,21,color);
}


function interpret(ctx) {
  const {en=false,node={},inputs=[],parents=[]}=ctx;
  const wrapped=formula=>typeof formula==="string" && /^\s*(?:cnf|fof|tcf|tff|thf)\s*\(/i.test(formula);
  const tptp=ctx.tptp===true || wrapped(node.formula);
  const a=parse(ctx.body,tptp);
  if(!a) return null;
  const t=(zh,eng)=>en?eng:zh;
  const rule=(typeof node.rule==="string"?node.rule:"").toLowerCase();
  const basis=(ids,method)=>{
    const names=[...new Set(ids.filter(id=>typeof id==="string"&&id))];
    return method+(names.length?" · "+names.slice(0,6).join(", ")+(names.length>6?" …":""):"");
  };
  const entries=items=>items.slice(0,128).map(r=>({id:r.id,a:parse(r.body,tptp||wrapped(r.formula))})).filter(r=>r.a);
  const refs=parents.slice(0,6).map(p=>p.id);
  if(a==="false") {
    const sources=entries(inputs), direct=entries(parents);
    const witness=boundWitness(sources)||boundWitness(direct);
    if(witness) return explainConflict(witness,t,en,basis,false);
    for(const list of [sources,direct,[...sources,...direct]]) {
      for(const {a:fact,id} of list) {
        const r=relation(fact);
        if(!r || r.op!=="!=" || !atomic(r.left)||!atomic(r.right)) continue;
        const chain=equalityPath(list,r.left,r.right);
        if(!chain) continue;
        const {path,ids}=chain;
        const eq=path.join(" = "), neq=r.left+" ≠ "+r.right;
        return {kind:"equality",tag:t("等式冲突","Equality conflict"),flags:["chain","conflict"],
          title:t("等式把两个要分开的值连到了一起","Equalities connect values required to differ"),
          explain:t("沿着等式得到 "+eq+"。另一条条件却要求 "+neq+"，两者无法同时成立。",
            "Following the equalities gives "+eq+". This conflicts with "+neq+"."),
          basis:basis([...ids,id],t("沿相等关系查找到两端之间的路径","Path through equalities with a conflicting disequality")),
          draw:g=>equalityPicture(g,path,true,false,t)};
      }
    }
    return null;
  }
  if(a==="true" && rule==="th-lemma") {
    return {kind:"algebra",tag:t("恒真式","Tautology"),flags:[],
      title:t("这条引理本身不限制取值","This lemma adds no restriction"),
      explain:t("这里的 true 对任何取值都成立。它可以被后续步骤引用，单独看不会淘汰任何取值。",
        "The statement true holds for every assignment. By itself it rules out no values."),
      basis:t("理论引理的结论是常量 true","The theory lemma concludes with true"),
      draw:g=>mapPair(g,{caption:t("起点","Before"),text:t("任意取值","Any value")},
        {caption:t("加入 true 后","After adding true"),text:t("任意取值","Any value")},"→",t("范围保持不变","The range stays unchanged"))};
  }
  if(atomic(a)) return null;
  if(a[0]==="or" && a.length===3 && a.slice(1).every(b=>b[0]==="not")) {
    const w=boundWitness(a.slice(1).map(b=>({a:b[1],id:node.id})));
    return w?explainConflict(w,t,en,basis,true):null;
  }
  const [op,left,right]=a;
  const equiv=op==="=" && bool(left) && bool(right);
  const replacement=rule==="monotonicity"||rule==="congruence";
  const rewrite=node.role!=="input" && node.role!=="goal" &&
    (rule==="rewrite" || replacement || rule==="trans");
  // A Boolean equation may itself restrict the model. Without a reported
  // proof transformation, do not present it as a universally valid rewrite.
  if(equiv && !rewrite) {
    const lhs=show(left),rhs=show(right);
    return {kind:"algebra",tag:t("真假约束","Truth constraint"),flags:["biconditional"],
      title:t("两个条件的真假必须相同","Both conditions must have the same truth value"),
      explain:t("要满足这个等式，左右两边需要同时成立或同时不成立。一真一假就不满足。",
        "The equation holds when both sides are true or both are false. A mixed pair fails the constraint."),
      basis:basis(refs,t("按布尔等式读取，未验证两个条件总是等价","Boolean equality. Universal equivalence has not been verified.")),
      draw:g=>mapPair(g,{caption:t("左边的条件","Left condition"),text:lhs},
        {caption:t("右边的条件","Right condition"),text:rhs},"⇔",
        t("相同才满足　真与真　或　假与假","Both true or both false"))};
  }
  if(op==="=" && rewrite && (equiv ||
      (rule==="rewrite" && linear(left) && linear(right)))) {
    const lhs=show(left),rhs=show(right),identical=lhs===rhs;
    const l=relation(left),r=relation(right);
    const statement=identical?t("左右两边的可见表达式相同。这一步记录了改写依据，没有额外缩小范围。",
      "Both sides display the same expression. This records a rewrite without imposing a tighter constraint."):
      left[0]==="not" && left[1]==="true" && right==="false"?
        t("给真命题加上否定号 ¬，结果为假。","Negating a true statement with ¬ makes it false."):
      l?.op==="=" && l.left===l.right && right==="true"?
        t("任何值都等于它自己。所以 "+lhs+" 为真。","Every value equals itself. This makes "+lhs+" true."):
      l?.op==="!=" && r?.op==="!=" && l.left===r.left && l.right===r.right?
        t("符号 ¬ 表示否定。要求两个值不同，等价于否定它们相等。","The symbol ¬ negates a claim. Requiring two values to differ means denying that they are equal."):
      l?.op==="!=" && right==="false"?
        t("沿等价关系代换后，“"+show(l.left)+" 和 "+show(l.right)+" 不相等”变成假。也就是说，这两个值必须相等。",
          "After substitution, the claim that "+show(l.left)+" and "+show(l.right)+" differ reduces to false. Their values must agree."):
      replacement?t("把相等的部分放回原来的表达式，可将 "+lhs+" 换成 "+rhs+"。",
                    "Substitute equal parts inside the expression to replace "+lhs+" with "+rhs+"."):
      rule==="trans"?t("沿前面的等价关系，把 "+lhs+" 一步步改写为 "+rhs+"。","The earlier equivalences connect "+lhs+" to "+rhs+"."):
      t("记录给出了从 "+lhs+" 到 "+rhs+" 的等价改写。","The record rewrites "+lhs+" as "+rhs+".");
    const title=identical?t("写法未变，保留改写依据","The visible expression stays the same"):
      right==="false"?t("这条条件被化为假","This condition simplifies to false"):
      right==="true"?t("这条条件被化为真","This condition simplifies to true"):
      replacement?t("用相等的部分替换","Substitute an equal part"):t("换一种等价的写法","Rewrite in an equivalent form");
    return {kind:"algebra",tag:t("等价改写","Rewrite"),title,explain:statement,flags:["rewrite"],
      basis:basis(refs,t("取当前等式的左右两边","Both sides of this equation")),
      draw:g=>mapPair(g,{caption:t("改写前","Before"),text:lhs},{caption:t("改写后","After"),text:rhs,invalid:right==="false"},
        equiv?"⇔":"=",identical?t("没有增加新条件","No new condition"):t("按记录，此步保留原意","The record marks the expressions as equivalent"))};
  }

  const r=relation(a);
  if(!r) return null;
  if((r.op==="=" || r.op==="!=") && atomic(r.left)&&atomic(r.right)) {
    const neq=r.op==="!=", from=r.left,to=r.right;
    const chain=neq?null:equalityPath(entries(parents),from,to);
    const path=chain?.path||[from,to], link=path.length>2;
    const expr=from+" "+glyph[r.op]+" "+to;
    const lead=rule==="mp"&&parents.length?t("按等价式代换。","Apply the equivalence. "):"";
    const explain=link?t("沿着 "+path.join(" = ")+"，两端也相等。因此得到 "+expr+"。",
                           "The chain "+path.join(" = ")+" gives "+expr+"."):
      neq?t("这条条件要求 "+from+" 与 "+to+" 取不同的值。","This condition requires "+from+" and "+to+" to have different values."):
      t("这条等式说 "+from+" 与 "+to+" 表示同一个值。","The equation says that "+from+" and "+to+" have the same value.");
    return {kind:"equality",tag:link?t("等式传递","Transitivity"):neq?t("不等关系","Disequality"):t("相等关系","Equality"),
      title:expr,explain:lead+explain,basis:basis(chain?.ids||refs,link?t("沿直接前提中的相等关系连接","Equalities in the direct premises"):
        t("比较等式两端的符号","Read the two terms of the relation")),flags:link?["chain"]:[],
      draw:g=>equalityPicture(g,path,false,neq,t)};
  }

  const bound=constraint(a);
  if(!bound) return null;
  const aggregate=bound.vars.size>1;
  const original=bound.formula, normal=showTerm(bound);
  const title=describe(bound,en), changed=original!==normal;
  const mp=rule==="mp", lemma=rule==="th-lemma";
  const previous=entries(parents).map(p=>constraint(p.a)).find(b=>b &&
    b.op===bound.op && same(b.value,bound.value) && b.vars.size===bound.vars.size &&
    [...b.vars].every(([k,v])=>bound.vars.has(k) && same(v,bound.vars.get(k))));
  const lead=previous && changed && /(^|[^0-9.])1 × /.test(original)?t("乘以 1 不会改变数值。","Multiplying by 1 leaves the value unchanged. "):
    previous && aggregate && previous.formula!==original?t("合并同类项后，各项的系数和总限制与前提一致。","Collecting like terms gives the same coefficients and limit as the premise. "):
    mp && previous?t("按等价式代换，取值限制不变。","The rewrite preserves the same restriction. "):
    lemma && parents.length?t("这一步引用了前面的理论条件。","The theory step cites earlier conditions. "):"";
  const meaning=aggregate?t("这个限制约束的是合计值，不能单独确定每一项。","The bound applies to the total, and does not fix each term."):
    bound.op==="="?t("等号固定了这个值。","The equation fixes the value."):
    t((bound.op.startsWith(">")?"数轴上向右的一侧":"数轴上向左的一侧")+"满足条件，"+(strict(bound.op)?"边界本身除外。":"包含边界本身。"),
      "Take the region to the "+(bound.op.startsWith(">")?"right":"left")+", "+(strict(bound.op)?"excluding":"including")+" the endpoint.");
  return {kind:"bounds",tag:aggregate?t("合计限制","Sum constraint"):t("数值边界","Numeric bound"),
    title,explain:lead+(changed?t("把 "+original+" 整理为 "+normal+"。","Rearrange "+original+" as "+normal+". "):"")+meaning,
    basis:basis(refs,t("按线性项合并系数，保留严格边界","Collect linear coefficients and preserve strict inequalities")),
    flags:aggregate?["aggregate"]:[],
    draw:g=>{
      if(!aggregate && r.op!=="=") return numberLine(g,bound,t);
      const total=expression(bound.vars);
      mapPair(g,{caption:aggregate?t("合计","Total"):t("变量","Variable"),text:total},
        {caption:bound.op.startsWith("<")?t("上界","Upper bound"):bound.op.startsWith(">")?t("下界","Lower bound"):t("固定值","Fixed value"),text:fmt(bound.value)},
        glyph[bound.op],normal);
    }};
}

function read(ctx) {
  const model=interpret(ctx);
  if(model && ctx.node?.role==="input") model.flags.push("fact");
  if(model && ctx.node?.role==="goal") model.flags.push("goal");
  return model;
}
const api={read};
if(typeof window!=="undefined") window.PTSemMath=api;
if(typeof module!=="undefined"&&module.exports) module.exports=api;
})();
