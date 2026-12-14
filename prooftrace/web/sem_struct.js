// Local first-order witnesses. No predicate vocabulary, labels, or solver names.
// Uppercase variables in distinct clauses have distinct identities. Parse only
// the universal, first-order fragment. Reconstruct one sufficient operation,
// without claiming the prover used that operation or validating its proof.
(() => {
"use strict";
const decline=()=>{throw new SyntaxError("unsupported or over budget");};
const flip=l=>({...l,neg:!l.neg});

function clause(text,scope) {
  if(typeof text!=="string" || text.length>4096) decline();
  const ts=text.match(/[A-Za-z]\w*|[0-9]+|\$(?:i|false)\b|!=|=>|\S/gu);
  if(!ts || ts.length>384) decline();
  const vars=new Map(), binder=new Set();
  let i=0;
  const take=s=>ts[i]===s && ++i;
  const need=s=>{if(!take(s)) decline();};
  function term(depth) {
    if(depth>24) decline();
    const name=ts[i++];
    if(!name || !/^(?:[A-Za-z]\w*|\d+)$/.test(name)) decline();
    if(/^[A-Z]/.test(name)) {
      if(binder.size && !binder.has(name)) decline();
      if(!vars.has(name)) vars.set(name,{scope,name,args:[]});
      return vars.get(name);
    }
    const args=[];
    if(take("(")) {
      if(/^\d/.test(name)) decline();
      do args.push(term(depth+1)); while(take(","));
      need(")");
    }
    return {name,args};
  }
  function part(depth,outer) {
    if(depth>24) decline();
    if(take("(")) {
      const node=expression(depth+1,outer);
      need(")");
      return node;
    }
    if(take("~") || take("¬")) {
      const literal=part(depth+1,false);
      if(!literal.atom) decline();
      return flip(literal);
    }
    if(take("!")) {
      if(!outer || binder.size) decline();
      need("[");
      do {
        const name=ts[i++];
        if(!name || !/^[A-Z]\w*$/.test(name) || binder.has(name)) decline();
        binder.add(name);
        if(take(":")) need("$i");
      } while(take(","));
      need("]");need(":");
      // A quantified body must be grouped when it contains a connective.
      return {universal:part(depth+1,false)};
    }
    if(take("$false") || take("⊥")) return {empty:true};
    const lhs=term(0);
    if(take("=") || take("!=")) {
      const neg=ts[i-1]==="!=";
      return {atom:{name:"=",args:[lhs,term(0)]},neg};
    }
    if(lhs.scope || /^\d/.test(lhs.name) || lhs.name==="false" || lhs.name==="true") decline();
    return {atom:lhs,neg:false};
  }
  function expression(depth,outer) {
    const first=part(depth,outer), op=ts[i];
    if(!["|","&","=>"].includes(op)) return first;
    const parts=[first];
    while(take(op)) parts.push(part(depth,false));
    return {op,parts};
  }
  const ast=expression(0,true);
  if(i!==ts.length) decline();
  const root=ast.universal||ast;
  function group(node,op) {
    if(node.atom) return [node];
    if(node.op!==op) decline();
    return node.parts.flatMap(p=>group(p,op));
  }
  if(root.empty) return [];
  const list=root.op==="=>" && root.parts.length===2?
    [...group(root.parts[0],"&").map(flip),...group(root.parts[1],"|")]:group(root,"|");
  if(list.length>12) decline();
  return list;
}

function reconstruct(a,b,target) {
  // Charge both traversal of shared terms and the unordered comparison.
  // A substitution can denote an exponentially larger expanded term.
  let remaining=12000,chars=16000;
  function spend(depth=0) {if(--remaining<0 || depth>48) decline();}
  function deref(x,env) {
    while(env.has(x)) {spend(); x=env.get(x);}
    return x;
  }
  function occurs(v,x,env,d=0) {
    spend(d);
    const y=deref(x,env);
    return y===v || y.args.some(p=>occurs(v,p,env,d+1));
  }
  function unify(x,y,env,d=0) {
    spend(d);
    x=deref(x,env);y=deref(y,env);
    if(x===y) return true;
    if(x.scope || y.scope) {
      if(!x.scope) [x,y]=[y,x];
      if(occurs(x,y,env)) return false;
      env.set(x,y);
      return true;
    }
    return x.name===y.name && x.args.length===y.args.length &&
      x.args.every((v,j)=>unify(v,y.args[j],env,d+1));
  }
  function instantiate(x,env,d=0) {
    spend(d);
    const y=deref(x,env);
    chars-=y.name.length;
    if(chars<0) decline();
    return y.scope?y:{...y,args:y.args.map(v=>instantiate(v,env,d+1))};
  }
  // Match modulo literal order and a bijection of free variables, with
  // one shared map for the entire conclusion. No implicit instantiation.
  function alpha(x,y,map,d=0) {
    spend(d);
    if(x.scope || y.scope) {
      if(!x.scope || !y.scope) return false;
      if(map.has(x)) return map.get(x)===y;
      if(map.has(y)) return false;
      map.set(x,y);map.set(y,x);
      return true;
    }
    return x.name===y.name && x.args.length===y.args.length &&
      x.args.every((v,j)=>alpha(v,y.args[j],map,d+1));
  }
  function same(list,map=new Map(),used=0,j=0) {
    spend();
    if(list.length!==target.length) return false;
    if(j===list.length) return map;
    const x=list[j];
    for(let k=0;k<target.length;k++) {
      const y=target[k];
      if((used>>k)&1 || x.neg!==y.neg || x.atom.name!==y.atom.name) continue;
      const copy=new Map(map);
      if(alpha(x.atom,y.atom,copy)) {
        const match=same(list,copy,used|(1<<k),j+1);
        if(match) return match;
      }
    }
    return false;
  }
  function bindings(env) {
    return [...env.keys()].map(x=>({parent:x.scope,variable:x.name,term:show(instantiate(x,env))}));
  }
  const rename=map=>[...map].filter(([x])=>x.scope!=="C").map(([x,y])=>[show(x),y.name]);
  if(a.length+b.length===target.length+2) {
    for(const x of a) for(const y of b) {
      if(x.neg===y.neg || x.atom.name!==y.atom.name) continue;
      const env=new Map();
      // Purely textual eliminations already have a propositional reader.
      if(!unify(x.atom,y.atom,env) || env.size===0) continue;
      const rest=[...a.filter(l=>l!==x),...b.filter(l=>l!==y)]
        .map(l=>({...l,atom:instantiate(l.atom,env)}));
      const match=same(rest);
      if(match) return {
        operation:"binary-resolution", positive:x.neg?"B":"A",
        terms:[literal(x),literal(y)],removed:[a.indexOf(x),b.indexOf(y)],pivot:show(instantiate(x.atom,env)),
        bindings:bindings(env),rename:rename(match)
      };
    }
  }

  // One equality premise can rewrite exactly one subterm of the other
  // clause. Bind only variables of the equality, never those of the subject.
  function* positions(term,path=[]) {
    spend();
    for(let i=0;i<term.args.length;i++) {
      const child=term.args[i],at=[...path,i];
      yield [child,at];
      yield* positions(child,at);
    }
  }
  function replace(x,path,value) {
    if(!path.length) return value;
    const args=x.args.slice(),[idx,...rest]=path;
    args[idx]=replace(args[idx],rest,value);
    return {...x,args};
  }
  for(const [eq,source,scope] of [[a,b,"A"],[b,a,"B"]]) {
    if(eq.length!==1 || eq[0].neg || eq[0].atom.name!=="=" || source.length!==target.length) continue;
    for(const side of [0,1]) {
      const lhs=eq[0].atom.args[side],rhs=eq[0].atom.args[1-side];
      if(lhs.scope) continue;
      for(const [i,l] of source.entries()) for(const [subject,path] of positions(l.atom)) {
        if(subject.scope || lhs.name!==subject.name) continue;
        const env=new Map();
        if(!unify(lhs,subject,env) || [...env.keys()].some(k=>k.scope!==scope)) continue;
        const next=instantiate(rhs,env);
        if(next.scope===scope || [...positions(next)].some(([x])=>x.scope===scope)) continue;
        const old=show(subject),value=show(next);
        if(old===value) continue;
        const rest=source.slice();
        rest[i]={...l,atom:replace(l.atom,path,next)};
        const match=same(rest);
        if(match) return {
          operation:"equality-rewrite",equality:scope,side,literalIndex:i,path,
          before:old,after:value,bindings:bindings(env),rename:rename(match)
        };
      }
    }
  }
  return null;
}

function show(x) {
  if(x.scope) return (x.scope==="C"?"":x.scope+".")+x.name;
  if(x.name==="=") return x.args.map(show).join(" = ");
  return x.name+(x.args.length?"("+x.args.map(show).join(",")+")":"");
}
const literal=l=>l.neg?(l.atom.name==="="?"¬("+show(l.atom)+")":"¬"+show(l.atom)):show(l.atom);
const clip=(s,n)=>s.length>n?s.slice(0,n-1)+"…":s;

function diagram(ctx,proof,clauses) {
  const t=(zh,en)=>ctx.en?en:zh,closed=!clauses[2].length;
  const resolved=proof.operation==="binary-resolution";
  const [a,b,out]=clauses.map(c=>c.map(literal).join(" ∨ ")||"⊥");
  const changes=proof.bindings.map(v=>v.parent+"."+v.variable+" ↦ "+v.term);
  const mapping=changes.join(", ");
  const edit=resolved?proof.pivot:proof.before+" → "+proof.after;
  const tag=resolved?t("代入与消元","Unification"):t("等式替换","Equality rewrite");
  const title=resolved?(closed?t("代入后，一条肯定，另一条否定","Substitution exposes a contradiction"):
    t("消去 "+clip(edit,28)+"，得到 "+clip(out,29),"Eliminate "+clip(edit,28)+" to get "+clip(out,29))):
    t("用等式将 "+clip(proof.before,21)+" 换成 "+clip(proof.after,21),"Replace "+clip(proof.before,21)+" with "+clip(proof.after,21));
  const first=proof.bindings[0];
  const sub=changes.length===1?t(
    "把前提 "+first.parent+" 中的 "+clip(first.variable,18)+" 换成 "+clip(first.term,50)+"。",
    "Replace "+clip(first.variable,18)+" in premise "+first.parent+" with "+clip(first.term,50)+". "):
    mapping?t("先作代入 "+clip(mapping,90)+"。","Substitute "+clip(mapping,90)+". "):"";
  const explain=sub+(resolved?t(
    "两条前提中出现一正一反的 "+clip(edit,44)+"。"+(closed?"去掉这一对后什么也没剩下，说明这两个前提不能同时成立。":"去掉这一对，合并其余条件。"),
    "The premises contain opposite signs of "+clip(edit,44)+". "+(closed?"Nothing remains, so the premises conflict.":"Remove that pair and combine what remains.")):
    t("在另一个前提中只替换这一处，其他部分保留。","Change that one occurrence in the other premise and keep everything else."));
  const basis=t("A 和 B 按引用顺序区分变量。按一阶子句语法重建一种可行推法，已核对整条结果，允许换序和变量改名。",
    "A and B scope variables by premise. One reconstruction under first-order clause syntax matches the whole result up to literal order and variable renaming.")+
    (mapping?" "+mapping:"")+(proof.rename.length?"  "+t("结果变量 ","Result variables ")+proof.rename.map(pair=>pair.join(" ↦ ")).join(", "):"");
  function draw(g) {
    const ink="#153451",blue="#2053a3",teal="#0b7464",red="#a9382b";
    // Bound text in estimated ems, including wide Latin letters and CJK.
    function fit(x,y,s,w,sz,color,bold=600) {
      const cost=c=>/[^\x00-\x7f]|[WM]/.test(c)?1.08:/[a-z0-9.,()]/.test(c)?0.8:0.92;
      s=String(s);
      const size=Math.max(13,Math.min(sz,Math.floor(w/Math.max(1,[...s].reduce((n,c)=>n+cost(c),0)))));
      let width=0,txt="";
      for(const ch of s) {
        width+=cost(ch)*size;
        if(width>w-1.1*size){txt+="…";break;}
        txt+=ch;
      }
      g.text(x,y,txt,size,color,bold);
    }
    for(const [i,s] of [a,b].entries()) {
      const y=14+i*111;
      g.rect(12,y,247,99,"#edf4ff","#bfd2ef",10);
      fit(135,y+28,(i?"B":"A")+" · "+ctx.parents[i].id,224,14,blue);
      if(resolved) {
        const kept=clauses[i].filter((_,j)=>j!==proof.removed[i]).map(literal).join(" ∨ ");
        fit(135,y+59,proof.terms[i],226,18,red);
        fit(135,y+84,kept?t("剩余  ","Rest  ")+kept:t("无其他项","No other terms"),218,14,ink,520);
      } else {
        fit(135,y+60,s,226,17,ink);
        fit(135,y+85,(i?"B":"A")===proof.equality?t("等式依据","Equality"):t("待替换","Subject"),220,14,teal);
      }
      g.arrow(264,y+49,301,120,blue);
    }
    g.rect(306,27,190,186,"#f4f8fb","#d1dfed",11);
    fit(401,55,tag,170,15,blue);
    if(changes.length) {
      fit(401,85,changes[0],172,16,ink);
      if(changes.length>1) fit(401,109,changes.length>2?t("另有 "+(changes.length-1)+" 处","+"+(changes.length-1)+" more"):changes[1],172,14,ink);
    }
    if(resolved) {
      fit(401,137,t("消去相反项","Cancel pair"),169,14,red);
      fit(401,164,proof.pivot,170,17,red);
      fit(401,189,proof.pivot.includes(" = ")?"¬("+proof.pivot+")":"¬"+proof.pivot,170,17,red);
    } else {
      fit(401,136,proof.before,170,16,ink);
      g.arrow(401,147,401,169,teal);
      fit(401,195,proof.after,170,16,teal);
    }
    g.arrow(500,120,530,120,teal);
    g.rect(535,49,173,142,closed?"#fff1ed":"#e9f7f2",closed?"#edc7bf":"#b7dfd6",11);
    fit(621,85,closed?t("矛盾","Contradiction"):t("得到","Result"),154,16,closed?red:teal);
    fit(621,126,out,155,22,closed?red:ink);
    fit(621,166,ctx.node?.id||"",154,14,closed?red:teal);
  }
  return {kind:"logic",tag,title,explain,basis,proof,draw,
    flags:resolved?(closed?["unification","conflict"]:["unification"]):["rewrite"]};
}
function read(ctx) {
  if(ctx?.parents?.length!==2 || ctx.missing?.length) return null;
  try {
    const clauses=[...ctx.parents.map((p,i)=>clause(p.body,i?"B":"A")),clause(ctx.body,"C")];
    const proof=reconstruct(...clauses);
    return proof?diagram(ctx,proof,clauses):null;
  } catch {return null;}
}

// The term viewer uses the same bounded parser and normal form as read.
function structure(text,scope) {
  try {return clause(text,scope);}
  catch {return null;}
}
const api={read,structure};
if(typeof window!=="undefined") window.PTSemStruct=api;
if(typeof module!=="undefined") module.exports=api;
})();
