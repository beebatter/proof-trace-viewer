/* Syntactic clause identity. Keep in sync with prooftrace/formulakey.py. */
(() => {
"use strict";
const header = /^(tcf|cnf|fof|thf|tff)\s*\(/i;
const roles = new Set(["axiom","hypothesis","definition","assumption","lemma",
  "theorem","corollary","conjecture","negated_conjecture","plain","type","fi_domain",
  "fi_functors","fi_predicates","unknown","interpretation","logic"]);
function body(text) {
  const src=text.trim();
  const match=header.exec(src);
  if(!match || !src.endsWith(".")) return src;
  let start=match[0].length, field=0, quote="", formula="";
  const close=[], pairs={"(":")","[":"]","{":"}"};
  for(let i=start;i<src.length;i++) {
    const c=src[i];
    if(quote) {
      if(c==="\\") i++;
      else if(c===quote) quote="";
    } else if(c==="'"||c==='"') quote=c;
    else if(Object.hasOwn(pairs,c)) close.push(pairs[c]);
    else if(!close.length && (c===","||c===")")) {
      const arg=src.slice(start,i).trim();
      if(!arg || field>4) return src;
      if(field===1 && !roles.has(arg.toLowerCase())) return src;
      if(field===2) formula=arg;
      if(c===")") return formula && src.slice(i+1).trim()==="." ? formula : src;
      field++;
      start=i+1;
    } else if(")]}".includes(c) && close.pop()!==c) return src;
  }
  return src;
}

const unsupported = Symbol("unsupported"), limit = Symbol("limit");
const variable = name => !!name && name[0]>="A" && name[0]<="Z";
// A sticky scanner consumes *all* source characters, preserving quoted
// objects, signed numbers and escapes. Printable ASCII keeps sorting portable.
const tokenRE = /[ \t\n\r\v\f]+|[A-Za-z][A-Za-z_0-9]*|\$\$?[a-z][A-Za-z_0-9]*|[+-]?(?:0|[1-9][0-9]*)(?:\/[1-9][0-9]*|(?:\.[0-9]+)?[eE][+-]?[0-9]+|\.[0-9]+)?|'(?:[ -&(-\[\]-~]|\\['\\])+'|"(?:[ -!#-\[\]-~]|\\["\\])*"|!=|[=~|(),!\[\]:]/y;
function parse(src) {
  if(src.length>16384) throw limit;
  const tokens=[];
  tokenRE.lastIndex=0;
  while(tokenRE.lastIndex<src.length) {
    const match=tokenRE.exec(src);
    if(!match) throw unsupported;
    if(match[0][0]>" ") {
      tokens.push(match[0]);
      if(tokens.length>2048) throw limit;
    }
  }
  const literals=[], used=new Set();
  let pos=0;
  function take(token) {
    if(tokens[pos]!==token) return false;
    pos++;
    return true;
  }
  function expect(token) {
    if(!take(token)) throw unsupported;
  }
  function term(depth) {
    if(depth>64) throw limit;
    const name=tokens[pos++];
    if(!name) throw unsupported;
    if(variable(name)) {
      used.add(name);
      return false;
    }
    if('"0123456789+-'.includes(name[0])) return false;
    if(!/^[a-z'$]/.test(name)) throw unsupported;
    if(take("(")) {
      term(depth+1);
      while(take(",")) term(depth+1);
      expect(")");
    }
    return true;
  }
  function part(depth,negative=false) {
    if(depth>64) throw limit;
    if(!negative) negative=take("~");
    if(take("(")) {
      part(depth+1,negative);
      while(!negative && take("|")) part(depth+1);
      expect(")");
      return;
    }
    const start=pos;
    const atom=term(depth);
    if(take("=")||take("!=")) term(depth);
    else if(!atom) throw unsupported;
    let shape=negative?"~":"";
    const names=[];
    for(let i=start;i<pos;i++) {
      if(variable(tokens[i])) {
        names.push(tokens[i]);
        shape+="@";
      } else shape+=tokens[i];
    }
    literals.push([shape,names]);
    if(literals.length>96) throw limit;
  }
  // Accept only a single default-sort universal binding the entire clause.
  const declared=new Set();
  if(take("!")) {
    expect("[");
    do {
      const name=tokens[pos++];
      if(!variable(name)||declared.has(name)) throw unsupported;
      declared.add(name);
      if(take(":")) expect("$i");
    } while(take(","));
    expect("]");
    expect(":");
  }
  part(0);
  while(!declared.size && take("|")) part(0);
  if(pos!==tokens.length) throw unsupported;
  if(declared.size && (declared.size!==used.size || [...used].some(name=>!declared.has(name))))
    throw unsupported;
  return literals;
}

// Sort by variable-free literal shape, then try *all* ties at the minimal
// first-use prefix. A greedy tie break can destroy shared-variable structure.
// On budget exhaustion discard the whole candidate, including any partial key.
function canonical(literals) {
  const groups=new Map();
  for(const [shape,names] of literals) {
    if(!groups.has(shape)) groups.set(shape,[]);
    groups.get(shape).push(names);
  }
  const ordered=[...groups.keys()].sort();
  let budget=32768;
  function visit(index,pending,mapping) {
    let prefix="";
    if(!pending.length) {
      if(index===ordered.length) return "";
      const shape=ordered[index++];
      pending=groups.get(shape);
      prefix=shape.length+":"+shape+":";
    }
    const seen=new Set();
    let best=null, alternatives=[];
    for(let i=0;i<pending.length;i++) {
      const names=pending[i];
      budget-=1+names.length+mapping.size;
      if(budget<0) throw limit;
      const identity=names.join(",");
      if(seen.has(identity)) continue;
      seen.add(identity);
      const assigned=new Map(mapping);
      const label=names.map(name=>{
        if(!assigned.has(name)) assigned.set(name,assigned.size);
        return assigned.get(name);
      }).join(",");
      if(best===null||label<best) {
        best=label;
        alternatives=[];
      }
      if(label===best) alternatives.push([i,assigned]);
    }
    let suffix=null;
    for(const [i,assigned] of alternatives) {
      const rest=pending.slice();
      rest.splice(i,1);
      const candidate=visit(index,rest,assigned);
      if(suffix===null||candidate<suffix) suffix=candidate;
    }
    return prefix+best+";"+suffix;
  }
  // Materialize the key once. Retained ropes can otherwise keep every token
  // and its source string alive for the lifetime of the full graph index.
  return ["cnf1:",visit(0,[],new Map())].join("");
}

function analyze(formula,mode="exact") {
  const text=body(formula);
  if(mode==="exact") return {key:text,normalized:false,reason:"exact"};
  if(mode!=="structure") throw new RangeError("mode must be 'exact' or 'structure'");
  const src=formula.trim(), match=header.exec(src);
  try {
    if(match && (!/^(cnf|tcf)$/i.test(match[1]) || text===src)) throw unsupported;
    return {key:canonical(parse(text)),normalized:true,reason:"cnf"};
  } catch(error) {
    if(error!==limit && error!==unsupported) throw error;
    return {key:"text:"+text,normalized:false,reason:error===limit?"limit":"unsupported"};
  }
}
function key(formula,mode="exact") {
  return mode==="exact"?body(formula):analyze(formula,mode).key;
}
const api=Object.freeze({body,key,analyze});
if(typeof module!=="undefined" && module.exports) module.exports=api;
else globalThis.ProofTraceFormula=api;
})();
