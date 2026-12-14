// The innermost zoom level. Only immediate, visible premises and the selected
// formula participate. A structural difference alone is never a substitution.
(() => {
"use strict";
const browser=typeof window!=="undefined";
const struct=browser?window.PTSemStruct:require("./sem_struct.js");
const turns=browser?window.ProofTraceTurns:require("./turns.js");
const key=x=>x.scope?x.scope+"."+x.name:x.name;
const symbol=k=>String(k||"").replace(/^[A-Z]\./,"");
const children=x=>x.args.length;
const show=x=>x.name+(children(x)?"("+x.args.map(show).join(",")+")":"");
const scoped=x=>key(x)+(children(x)?"("+x.args.map(scoped).join(",")+")":"");
function walk(x,fn) {
  fn(x);
  for(const y of x.args) walk(y,fn);
}

// A small prefix syntax reader for unbound SMT expressions. Case does not
// introduce variables in this syntax. Decline binders and annotations rather
// than accidentally linking two distinct occurrences of a bound name.
function prefix(text) {
  if(text==="false" || text==="true") return [{atom:{name:text,args:[]},neg:false}];
  if(!text.startsWith("(")||text.length>4096) return null;
  const ts=text.match(/\(|\)|[^\s()]+/gu);
  if(!ts||ts.length>384) return null;
  let i=0;
  const fail=()=>{throw new SyntaxError();};
  function parse(d) {
    if(d>24) fail();
    const list=ts[i]==="(";
    if(list) i++;
    const name=ts[i++],args=[];
    if(!name || !/^(?:[\p{L}_$][\p{L}_$\d!?-]*|[-+*/<=>~^]+|\d+(?:\.\d+)?)$/u.test(name)
      || ["let","forall","exists","match","lambda","as","_","~"].includes(name)) fail();
    if(list) {
      while(i<ts.length && ts[i]!==")") args.push(parse(d+1));
      if(!args.length || ts[i++]!==")") fail();
    }
    return {name,args};
  }
  try {
    const atom=parse(0);
    return i===ts.length?[{atom,neg:false}]:null;
  } catch {return null;}
}
// A directional, simultaneous instantiation of an entire first-order clause.
// Every occurrence of a parent variable must yield the same result term.
// No simplification, variable capture, or literal permutation is assumed.
function instance(a,c) {
  if(a.syntax!=="clause" || c.syntax!=="clause" || a.parts.length!==c.parts.length) return null;
  const env=new Map();
  function matches(x,y) {
    if(x.scope) {
      if(!env.has(x)) env.set(x,y);
      return scoped(env.get(x))===scoped(y);
    }
    return !y.scope && x.name===y.name && children(x)===children(y) && x.args.every((p,i)=>matches(p,y.args[i]));
  }
  if(!a.parts.every((part,i)=>part.neg===c.parts[i].neg && matches(part.atom,c.parts[i].atom))) return null;
  if(![...env].some(([x,y])=>x.name!==y.name || !y.scope)) return null;
  const rename=[],bindings=[];
  const bijective=[...env.values()].every(x=>x.scope) && new Set(env.values()).size===env.size;
  for(const [x,y] of env) {
    if(bijective) rename.push([key(x),y.name]);
    else bindings.push({parent:x.scope,variable:x.name,term:scoped(y)});
  }
  return {operation:"instance",rename,bindings};
}
// In ground prefix syntax, accept one exact replacement under an explicit
// equality premise. Do not treat a recorded rule name as an equality proof.
function prefixRewrite(a,b,c) {
  if([a,b,c].some(x=>x.syntax!=="prefix")) return null;
  for(const [eq,src] of [[a,b],[b,a]]) {
    const atom=eq.parts[0].atom;
    if(atom.name!=="=" || children(atom)!==2) continue;
    const pair=atom.args.map(show);
    function match(before,after,path) {
      const left=show(before),right=show(after);
      if(left===right) return null;
      if(pair.includes(left) && pair.includes(right)) return {operation:"equality-rewrite",path,
        before:left,after:right,equality:eq.scope,bindings:[],rename:[]};
      if(before.name!==after.name || children(before)!==children(after)) return null;
      let edit=null;
      for(const [i,x] of before.args.entries()) {
        const y=after.args[i];
        if(show(x)===show(y)) continue;
        if(edit) return null;
        edit=match(x,y,[...path,i]);
        if(!edit) return null;
      }
      return edit;
    }
    const proof=match(src.parts[0].atom,c.parts[0].atom,[]);
    if(proof) return proof;
  }
  return null;
}
function entry(item,scope,ctx) {
  const body=item.body??turns.body(item.formula||"");
  const raw=item.formula||body;
  const first=struct?.structure(body,scope);
  const parts=first||(!ctx.tptp && prefix(body))||null;
  const syntax=first?"clause":parts?"prefix":"raw";
  return {scope,id:item.id,raw,body,syntax,parts};
}
function bodyOffset(row) {
  if(!row.parts) return -1;
  const header=/^\s*(?:cnf|tcf|fof|tff|thf)\s*\(\s*(?:'(?:[^'\\]|\\.)*'|[\w$]+)\s*,\s*\w+\s*,\s*/i.exec(row.raw);
  const index=header?.[0].length??row.raw.indexOf(row.body);
  return index>=0 && row.raw.startsWith(row.body,index)?index:-1;
}
function delta(parents,current) {
  if(current.parts?.length!==1) return null;
  const [out]=current.parts;
  if(!children(out.atom)) return null;
  let closest=null;
  for(const p of parents) {
    if(p.parts?.length!==1 || p.syntax!==current.syntax) continue;
    const [source]=p.parts;
    if(source.neg!==out.neg || source.atom.name!==out.atom.name ||
      children(source.atom)!==children(out.atom)) continue;
    const edits=[];
    source.atom.args.forEach((arg,i)=>{
      const next=out.atom.args[i];
      if(show(arg)!==show(next)) edits.push({at:i+1,before:arg,after:next});
    });
    if(!closest || edits.length<closest.edits.length) closest={scope:p.scope,edits};
  }
  return closest;
}
function inspect(ctx) {
  // A short graph stays readable for wide inferences. Keep every other
  // citation available in the raw section. C is reserved for the conclusion.
  const refs=ctx.parents||[];
  const parents=refs.slice(0,8).map((p,i)=>entry(p,"ABDEFGHI"[i],ctx));
  const current=entry({...ctx.node,body:ctx.body},"C",ctx);
  const rows=[...parents,current];
  let proof=null;
  if(!ctx.isolated && !ctx.missing?.length) {
    if(refs.length===1) proof=instance(parents[0],current);
    if(refs.length===2) proof=struct?.read(ctx)?.proof||prefixRewrite(...rows);
  }
  const occurrences=new Map();
  function record(x,at) {
    const id=key(x);
    if(!occurrences.has(id)) occurrences.set(id,{name:x.name,scope:x.scope,count:0,positions:new Set()});
    const hit=occurrences.get(id);
    hit.count++;
    if(at) hit.positions.add(at);
  }
  for(const row of rows) for(const {atom} of row.parts||[]) {
    record(atom);
    atom.args.forEach((x,i)=>walk(x,y=>record(y,i+1)));
  }
  return {rows,current,proof,occurrences,extra:refs.slice(parents.length),
    diff:refs.length===parents.length?delta(parents,current):null};
}

function render(host,ctx,{onPick,onToken,token=""}={}) {
  const t=(zh,en)=>ctx.en?en:zh;
  const {rows,current,proof,occurrences,extra,diff}=inspect(ctx);
  function el(tag,cls,text) {
    const n=document.createElement(tag);
    n.className="mx-"+cls;
    if(text!==undefined) n.textContent=text;
    return n;
  }
  function btn(cls,text,fn) {
    const b=el("button",cls,text);
    b.type="button";
    b.onclick=fn;
    return b;
  }
  const root=el("div","root"),diagram=el("div","diagram");
  const status=el("div","status");
  status.setAttribute("aria-live","polite");
  const highlights=[];
  const compact=[];
  let expanded=false;
  const toggle=btn("expand","",()=>{expanded=!expanded;fold();});
  function fold() {
    toggle.textContent=expanded?t("折叠子项","Fold terms"):t("展开子项","Expand terms");
    toggle.setAttribute("aria-expanded",String(expanded));
    for(const [n,keys,tail] of compact) {
      const nested=keys.has(selected);
      const open=expanded||nested;
      tail.hidden=!open;
      n.textContent=n.dataset.token+(open?"":"…");
    }
  }
  const aliases=new Map();
  const substitutes=new Map();
  function connect(a,b) {
    if(!occurrences.get(a)?.scope || !occurrences.get(b)?.scope) return;
    for(const [u,v] of [[a,b],[b,a]]) {
      if(!aliases.has(u)) aliases.set(u,[]);
      aliases.get(u).push(v);
    }
  }
  for(const b of proof?.bindings||[]) {
    const k=b.parent+"."+b.variable;
    if(occurrences.get(b.term)?.scope) connect(k,b.term);
    else substitutes.set(k,b.term);
  }
  for(const [a,b] of proof?.rename||[])connect(a,"C."+b);
  let selected="";
  function select(k,notify=false) {
    const hit=occurrences.get(k);
    selected=hit?k:"";
    const linked=new Set([selected]);
    for(const id of linked)for(const alias of aliases.get(id)||[]) linked.add(alias);
    linked.delete(selected);
    for(const n of highlights) {
      n.setAttribute("aria-pressed",String(!!selected && n.dataset.token===selected));
      n.classList.toggle("mx-linked",linked.has(n.dataset.token));
    }
    fold();
    status.replaceChildren();
    if(hit) {
      const count=hit.count;
      const trail=[...linked].join(", ");
      const term=substitutes.get(k);
      const positions=hit.positions.size<=10?[...hit.positions].sort((a,b)=>a-b).join(", "):"";
      status.append(btn("clear",k+" ×",()=>select("",true)),el("span","note",hit.scope?
        t("句内用到 "+count+" 次",count+" term occurrences in this clause")+
        (positions?t(" · 参数位 "," · Argument positions ")+positions:"")+
        (term?t(" · 可代入 "," · Possible substitution ")+term:
          trail?t(" · 可行映射 ", " · Possible mapping ")+trail:t(" · 同名变量按句区分。"," · Variables are local to each clause.")):
        t("图中同名符号共 "+count+" 处。",count+" occurrences by spelling in the diagram.")));
    } else if(!occurrences.size) status.append(el("span","note",t("保留原式，未识别可展开的项。","Source retained. No expandable terms recognized.")));
    else status.append(el("span","note",
      (rows.length>1?t("C 为当前式。","C is the current formula. "):"")+
      t("点符号追踪位置，变量按句区分。","Pick a symbol to trace it. Variables are local to a clause. ")+
      (diff?.edits.length?t("橙色为参数差异。","Amber marks argument differences."):"")));
    if(notify) onToken?.(selected);
  }
  function chip(k,text=k) {
    const b=btn("token",text,()=>select(selected===k?"":k,true));
    b.dataset.token=k;
    b.title=k;
    b.setAttribute("aria-label",k);
    if(occurrences.get(k)?.scope) b.classList.add("mx-var");
    highlights.push(b);
    return b;
  }
  function annotated(text) {
    const out=el("code","value");
    let from=0;
    for(const m of text.matchAll(/(?:[A-C]\.)?[\p{L}_$][\p{L}_$\d!?-]*|[-+*/<=>~^]+|\d+(?:\.\d+)?/gu)) {
      if(!occurrences.has(m[0]))continue;
      out.append(text.slice(from,m.index),chip(m[0]));
      from=m.index+m[0].length;
    }
    out.append(text.slice(from));
    return out;
  }
  function term(parent,x,short=false) {
    const b=chip(key(x),x.name);
    parent.append(b);
    if(!children(x)) return;
    if(short) {
      const keys=new Set();
      let variable=false;
      walk(x,y=>{keys.add(key(y));if(y.scope)variable=true;});
      if(!variable && show(x).length>7) {
        b.title=show(x);
        const tail=el("span","tail");
        compact.push([b,keys,tail]);
        parent.append(tail);
        parent=tail;
      }
    }
    parent.append("(");
    x.args.forEach((arg,i)=>{if(i)parent.append(",");term(parent,arg);});
    parent.append(")");
  }
  function source(row,tag) {
    const box=el("div","source");
    const label=tag+" · "+row.id;
    if(row.scope!=="C" && onPick) {
      const b=btn("pick",label+" ↗",()=>onPick(row.id));
      b.title=t("查看前提 ","Open premise ")+row.id;
      box.append(b);
    } else box.append(el("b","ref",label));
    return box;
  }
  const heading=el("div","heading");
  const vars=[...occurrences.values()].filter(s=>s.scope).length;
  heading.append(el("b","title",t("公式结构","Term structure")));
  if(vars) {
    const count=el("span","count",t(vars+" 个变量",vars+" variables"));
    count.title=t("一阶子句中按大写首字母识别变量，各句分别计数。","Initial capitals mark variables under first-order clause syntax. Counts are clause-local.");
    heading.append(count);
  }
  if(ctx.node.rule) heading.append(el("span","rule",ctx.node.rule));
  root.append(heading,status,diagram);
  const changed=new Set(diff?.edits.map(x=>x.at));
  for(const row of rows) {
    const line=el("div","row"),tree=el("div","tree");
    if(row===current) line.classList.add("mx-result");
    line.append(source(row,row.scope),tree);
    if(!row.parts) tree.append(el("code","unknown",row.raw));
    else if(!row.parts.length) tree.append(el("b","bottom","⊥"));
    else for(const [j,l] of row.parts.entries()) {
      const part=el("div","part"),head=el("span","head");
      const rowIndex=rows.indexOf(row);
      if(proof?.removed?.[rowIndex]===j) {
        head.classList.add("mx-pivot");
        head.title=t("这对文字可消去","This literal pair can cancel");
      }
      if(j) head.append("∨ ");
      if(l.neg) head.append("¬");
      head.append(chip(key(l.atom),l.atom.name));
      part.append(head);
      if(children(l.atom)) {
        const args=el("div","args"),wide=children(l.atom)>=6;
        if(wide) args.classList.add("mx-wide");
        for(const [i,x] of l.atom.args.entries()) {
          const box=el("span","arg");
          if((row===current || row.scope===diff?.scope) && changed.has(i+1)) box.classList.add("mx-changed");
          if(wide) box.append(el("sup","index",i+1));
          term(box,x,wide);
          args.append(box);
        }
        part.append(args);
      }
      tree.append(part);
    }
    diagram.append(line);
  }
  if(compact.length) heading.insertBefore(toggle,heading.querySelector(".mx-rule"));
  if(extra.length) root.append(el("div","note",t("其余 "+extra.length+" 条前提见原式。",extra.length+" more premises under Source.")));
  if(ctx.missing?.length||ctx.isolated) root.append(el("div","note",
    t("该时刻前提不可见或不完整，无法核对代入。","Premises missing or unavailable here. No reconstruction.")));
  if(diff?.edits.length) {
    const strip=el("div","diff");
    strip.append(el("b","label",diff.scope+" → C · "+t("参数差异","Argument differences")));
    for(const e of diff.edits) {
      const item=el("span","edit");
      item.append(el("b","ordinal","#"+e.at));
      term(item,e.before);
      item.append(" → ");
      term(item,e.after);
      strip.append(item);
    }
    root.append(strip);
  }
  if(proof) {
    const p=el("div","proof"),rewrite=proof.operation==="equality-rewrite";
    const lead=el("div","lead");
    const kind=rewrite?t("等式替换","Equality rewrite"):proof.operation==="instance"?
      t("整句匹配","Whole clause match"):t("归结消元","Resolution");
    lead.append(el("b","label",kind));
    if(rewrite) lead.append(annotated(proof.before)," → ",annotated(proof.after));
    else if(proof.pivot?.length<=60) lead.append(annotated(proof.pivot));
    else if(proof.removed) lead.append(el("span","removed",t("红色项相消","Red pair cancels")));
    lead.append(el("span","note",t("按整句核对的一种重建，求解器实际代入未知。","One reconstruction matches the entire clause. Actual substitution unknown.")));
    p.append(lead);
    const maps=el("div","maps");
    for(const {parent,variable,term} of proof.bindings) {
      const pair=el("span","pair"),k=parent+"."+variable;
      pair.append(chip(k)," ↦ ",annotated(term));
      maps.append(pair);
    }
    for(const [a,b] of proof.rename) {
      const pair=el("span","pair");
      pair.append(chip(a),t(" 改名为 "," renamed "),chip("C."+b));
      maps.append(pair);
    }
    p.append(maps);
    root.append(p);
  } else if(rows.length>1 && !ctx.missing?.length) root.append(el("div","note",
    t("仅对照语法结构，未核对出代入关系。","Syntax comparison only. No verified substitution.")));
  const raw=el("details","raw");
  raw.append(el("summary","toggle",t("查看完整原式","Full source")));
  function full(row) {
    const block=el("div","rawline"),code=el("code","formula");
    block.append(source(row,row.scope||t("前提","Premise")),code);
    const start=bodyOffset(row);
    // Keep source whitespace, annotations and binder spelling intact. Only
    // attach highlights in the recognized body, never in file metadata.
    if(start<0) code.textContent=row.raw;
    else {
      code.append(row.raw.slice(0,start));
      let from=0;
      const pattern=row.syntax==="prefix"?/[^\s()]+/gu:/\$?\w+|!=|=>|=/gu;
      for(const m of row.body.matchAll(pattern)) {
        const name=m[0],local=row.scope+"."+name;
        const k=occurrences.has(local)?local:name;
        if(!occurrences.has(k)) continue;
        code.append(row.body.slice(from,m.index),chip(k,name));
        from=m.index+name.length;
      }
      code.append(row.body.slice(from),row.raw.slice(start+row.body.length));
    }
    raw.append(block);
  }
  for(const row of rows) full(row);
  raw.ontoggle=()=>{
    if(!raw.open||!extra.length)return;
    for(const p of extra)full({...p,raw:p.formula||p.body});
    raw.ontoggle=null;
  };
  root.append(raw);
  select(token);
  host.replaceChildren(root);
}
const api={render,inspect,symbol};
if(browser) window.PTMicro=api;
else module.exports=api;
})();
