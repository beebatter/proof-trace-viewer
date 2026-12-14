// Infer a directed chain from the wiring of universally quantified Horn
// rules. Predicate names carry no domain meanings. All supporting formulas
// must be visible input ancestors, never arbitrary nearby graph nodes.
(() => {
"use strict";
const variable=s=>/^[A-Z]\w*$/.test(s);
const stop=()=>{throw new SyntaxError("not a binary Horn clause");};
const invert=l=>({...l,negative:!l.negative});
function parse(body) {
  if(typeof body!=="string" || !body || body.length>2048) stop();
  const tokens=body.match(/[A-Za-z]\w*|\d+|\$i\b|=>|\S/gu);
  if(!tokens || tokens.length>120) stop();
  let i=0;
  const names=new Set();
  const take=x=>tokens[i]===x && ++i;
  const need=x=>{if(!take(x)) stop();};
  function ident() {
    const token=tokens[i++];
    if(!token || !/^(?:[a-zA-Z]\w*|\d+)$/.test(token)) stop();
    return token;
  }
  function part(depth,outer) {
    if(depth>12) stop();
    if(take("(")) {
      const e=expression(depth+1,outer);
      need(")");
      return e;
    }
    if(take("!")) {
      if(!outer || names.size) stop();
      need("[");
      do {
        const v=ident();
        if(!variable(v) || names.has(v)) stop();
        names.add(v);
        if(take(":")) need("$i");
      } while(take(","));
      need("]");need(":");
      return {all:part(depth+1,false)};
    }
    if(take("~") || take("¬")) {
      const atom=part(depth+1,false);
      if(!atom.p || atom.negative) stop();
      return invert(atom);
    }
    const p=ident();
    if(!/^[a-z]/.test(p)) stop();
    need("(");
    const x=ident();
    need(",");
    const y=ident();
    need(")");
    return {p,x,y,negative:false};
  }
  function expression(depth,outer) {
    const first=part(depth,outer),op=tokens[i];
    if(!["|","&","=>"].includes(op)) return first;
    const list=[first];
    while(take(op)) list.push(part(depth,false));
    return {op,list};
  }
  const ast=expression(0,true),root=ast.all||ast;
  if(i!==tokens.length) stop();
  function flat(node,op) {
    if(node.p) return [node];
    if(node.op!==op) stop();
    return node.list.flatMap(n=>flat(n,op));
  }
  let lits;
  if(root.op==="=>" && root.list.length===2 && root.list[1].p) {
    const pre=flat(root.list[0],"&");
    if(pre.some(n=>n.negative)) stop();
    lits=[...pre.map(invert),root.list[1]];
  } else lits=flat(root,"|");
  const args=lits.flatMap(l=>[l.x,l.y]);
  if(names.size && (args.some(x=>!names.has(x)) || names.size!==new Set(args).size)) stop();
  return lits;
}
function unit(body) {
  const a=parse(body);
  return a.length===1 && !variable(a[0].x) && !variable(a[0].y)?a[0]:null;
}
function shape(lits,id) {
  const heads=lits.filter(l=>!l.negative), body=lits.filter(l=>l.negative);
  if(heads.length!==1 || !lits.every(l=>variable(l.x)&&variable(l.y))) return null;
  const {p,x,y}=heads[0];
  if(x===y) return null;
  if(body.length===1) {
    const [r]=body;
    return r.x===x && r.y===y && r.p!==p?{id,kind:"lift",p,edge:r.p}:null;
  }
  if(body.length!==2) return null;
  for(const [l,r] of [body,[body[1],body[0]]]) {
    if(l.x!==x || r.y!==y || l.y!==r.x || l.y===x || l.y===y) continue;
    if(l.p===p && r.p===p) return {id,kind:"transitive",p,edge:p};
    if(l.p===p) return {id,kind:"append",p,edge:r.p};
    if(r.p===p) return {id,kind:"prepend",p,edge:l.p};
  }
  return null;
}
function path(facts,p,a,b) {
  const next=new Map(),prev=new Map([[a,null]]),queue=[a];
  for(const e of facts) if(e.p===p) {
    if(!next.has(e.x)) next.set(e.x,[]);
    next.get(e.x).push(e);
  }
  for(const x of queue) {
    for(const e of next.get(x)||[]) {
      if(prev.has(e.y)) continue;
      prev.set(e.y,e);
      if(e.y===b) {
        const edges=[];
        for(let at=b;at!==a;at=prev.get(at).x) edges.push(prev.get(at));
        return edges.reverse();
      }
      queue.push(e.y);
    }
  }
  return null;
}
function witness(c) {
  if(c.partial || c.isolated || (c.separate && c.selected) || c.missing?.length || !c.parents?.length ||
      !c.inputs?.length || c.inputs.length>256 || ["input","goal"].includes(c.node?.role)) return null;
  const conflict=/^(?:\$false|⊥)$/.test(c.body.trim()) || (!c.tptp && c.body.trim()==="false");
  let goal,positive,negative;
  if(conflict) {
    if(c.parents.length!==2) return null;
    const parents=c.parents.map(p=>({id:p.id,l:unit(p.body)}));
    const yes=parents.find(x=>x.l&&!x.l.negative),no=parents.find(x=>x.l?.negative);
    if(!yes || !no || yes.l.p!==no.l.p || yes.l.x!==no.l.x || yes.l.y!==no.l.y ||
       yes.id===no.id || c.parents.find(x=>x.id===yes.id).role==="goal") return null;
    goal=yes.l;positive=yes.id;negative=no.id;
  } else {
    goal=unit(c.body);
    if(!goal || goal.negative) return null;
    positive=c.node?.id;
  }
  const {p,x,y}=goal;
  if(x===y) return null; // no reflexive closure inferred
  const rules=[],facts=[],seen=new Set();
  for(const row of c.inputs) {
    if(row.role && row.role!=="input") continue;
    if(row.id==null || seen.has(row.id) || row.id===c.node?.id) return null;
    seen.add(row.id);
    const ls=parse(row.body);
    if(ls.length===1) {
      const [edge]=ls;
      if(edge.negative) continue;
      if(variable(edge.x) || variable(edge.y)) return null;
      if(edge.p===p && edge.x===x && edge.y===y) return null;
      facts.push({...edge,id:row.id});
    } else if(ls.some(l=>l.p===p && !l.negative)) {
      const r=shape(ls,row.id);
      if(!r) return null;
      rules.push(r);
    }
  }
  const lift=rules.filter(r=>r.kind==="lift"),step=rules.filter(r=>r.kind!=="lift");
  if(step.length!==1 || lift.length>1) return null;
  if(step[0].kind!=="transitive" && step[0].edge!==lift[0]?.edge) return null;
  const predicate=lift[0]?.edge||p;
  const edges=path(facts,predicate,x,y);
  if(!edges || edges.length<2) return null;
  return {operation:"relation-chain",relation:p,predicate,positive,negative,conflict,
    nodes:[x,...edges.map(e=>e.y)],edges:edges.map(({x,y,id})=>({from:x,to:y,id})),rules};
}

function diagram(c,proof) {
  const t=(zh,en)=>c.en?en:zh;
  const {nodes,edges,conflict,relation,predicate,rules}=proof;
  const goal=relation+"("+nodes[0]+","+nodes.at(-1)+")";
  const n=edges.length;
  const short=(s,len)=>s.length>len?s.slice(0,len-1)+"…":s;
  const line=nodes.length>6?[...nodes.slice(0,3),"…",...nodes.slice(-2)]:nodes;
  const route=line.map(s=>short(s,16)).join(" → ");
  const tag=conflict?t("关系冲突","Relation conflict"):t("关系串联","Relation chain");
  const title=conflict?t("这条链推出 "+short(goal,40)+"，另一前提却否定它","The chain gives "+short(goal,40)+" but a premise denies it"):
    t("把 "+n+" 段关系接起来，可推出 "+short(goal,40),"Join "+n+" links to obtain "+short(goal,40));
  const operation=rules.find(r=>r.kind!=="lift").kind;
  const a=short(predicate,18),b=short(relation,18);
  const method=operation==="transitive"?
    (predicate===relation?"":t("先将每段 "+a+" 转成 "+b+"。","Convert each "+a+" link to "+b+". "))+
    t("按传递规则把相邻两段合成一段，直到两端相连。","Use transitivity to combine consecutive links until the ends are joined."):
    operation==="append"?t("先把第一段 "+a+" 转成 "+b+"，再从右边接入其余各段。",
      "Convert the first "+a+" link to "+b+", then append the others on the right."):
      t("先把最后一段 "+a+" 转成 "+b+"，再从左边依次接入前面的各段。",
        "Convert the last "+a+" link to "+b+", then prepend the earlier links on the left.");
  const explain=t("沿 "+route+" 看，前一段的终点是下一段的起点。",
    "Follow "+route+". Each link ends where the next starts. ")+method;
  const basis=t("仅按变量衔接和已引用的正向事实重建一条可行链。不能据此断定符号的现实含义、路径唯一性或证明器实际采用的步骤。",
    "One witness from linked variables and cited positive facts. This does not establish domain meanings, uniqueness or the solver's actual steps.")+
    t(" 规则 "," Rules ")+rules.map(r=>r.id).join(", ")+t("。各段依据 ",". Edge sources ")+edges.map(e=>e.id).join(" → ");
  function draw(g) {
    const teal="#086f60",blue="#2454a1",red="#ae382a";
    function label(x,y,value,width,size,color) {
      const text=String(value);
      const cost=ch=>/[ifjltr.,() ]/.test(ch)?0.58:/[a-ln-vxyz0-9]/.test(ch)?0.8:1.08;
      const units=[...text].reduce((v,ch)=>v+cost(ch),0);
      const px=Math.max(13,Math.min(size,Math.floor(width/Math.max(units,1))));
      let used=0,part="";
      for(const ch of text) {
        used+=cost(ch)*px;
        if(units*px>width && used>width-1.1*px) {part+="…";break;}
        part+=ch;
      }
      g.text(x,y,part,px,color,620);
    }
    label(360,28,t("每段都来自同一种关系 ","Each link is a fact of ")+predicate,664,17,blue);
    const step=584/(line.length-1),w=Math.min(100,step*0.55);
    for(const [i,name] of line.entries()) {
      const x=68+i*step,omitted=name==="…";
      if(i) {
        const gap=omitted || line[i-1]==="…";
        const start=x-step+w/2+5,end=x-w/2-5;
        if(gap) g.line(start,97,end,97,"#7790b0",2,"4 4");
        else {
          g.arrow(start,97,end,97,blue);
          const edge=edges[line.length!==nodes.length && i===line.length-1?n-1:i-1];
          label(x-step/2,76,edge.id,step-w-4,14,blue);
        }
      }
      if(!omitted) g.rect(x-w/2,72,w,50,i===line.length-1?"#def5ec":"#eef4ff",i===line.length-1?"#78b7a5":"#a6bfec",13);
      label(x,103,name,w-8,19,i===line.length-1?teal:blue);
    }
    label(360,153,line.length!==nodes.length?t("虚线省略部分中间段","Dashed gaps omit intermediate links"):
      t("箭头上的编号来自输入事实","Arrow labels identify input facts"),650,14,"#516985");
    g.rect(32,168,656,55,conflict?"#fff0ed":"#e6f6f1",conflict?"#f1bfae":"#b8e0d2",10);
    label(360,202,conflict?goal+"   ×   ¬"+goal:t("可推出  ","Therefore  ")+goal,620,20,conflict?red:teal);
  }
  return {kind:"graph",tag,title,explain,basis,proof,draw,flags:conflict?["chainWitness","conflict"]:["chainWitness"]};
}
function read(c) {
  try {
    const proof=witness(c);
    return proof?diagram(c,proof):null;
  } catch {return null;}
}
const api={read};
if(typeof window!=="undefined") window.PTSemChain=api;
if(typeof module!=="undefined") module.exports=api;
})();
