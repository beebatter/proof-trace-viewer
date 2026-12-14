// Conservative, local readings of first-order relations. Formula text alone
// selects a renderer. An input about an unrelated object cannot close a path.
(() => {
"use strict";

const defs = new Map();
function family(domain, type, arities, names) {
  for (const name of names.split(" ")) defs.set(name,{domain,type,arities});
}
family("sets","member",[2],"member member_of in belongs belongs_to element element_of elem is_member");
family("sets","subset",[2],"subset subseteq subset_of included_in is_subset");
family("sets","strict",[2],"proper_subset strict_subset psubset");
family("sets","disjoint",[2],"disjoint disjoint_sets");
family("graph","edge",[2],"edge link arc directed_edge");
family("graph","reach",[1,2],"reachable reach path can_reach");
family("geometry","point",[3],"point point2d pt coord coordinates");
family("geometry","perp",[3,4],"perpendicular perp");
family("geometry","perp",[3],"right_angle");
family("geometry","parallel",[4],"parallel para");
family("geometry","col",[3],"collinear col");
family("geometry","dist",[3],"distance dist");
family("geometry","mid",[3],"midpoint");
// Atomic relation arguments only. Compound terms, nested connectives and
// syntax with ambiguous scope should be handled by the generic viewer.
const nameToken = /^(?:[\p{L}_$][\p{L}\p{N}_$]*|'[^,'()|&\\]{1,60}'|[+-]?\d+(?:\.\d+|\/\d+)?)$/u;
const numberToken = /^[+-]?\d+(?:\.\d+|\/[1-9]\d*)?$/;
const infix = new Map([["∈","member"],["∉","member"],["⊆","subset"],["⊈","subset"],["⊊","strict"]]);
function unwrap(text) {
  let s=text.trim();
  for (let k=0;k<8 && s.startsWith("(") && s.endsWith(")");k++) {
    let depth=0;
    for(let i=0;i<s.length;i++) {
      if(s[i]==="(") depth++;
      if(s[i]===")" && --depth===0 && i!==s.length-1) return s;
      if(depth<0) return s;
    }
    if(depth) return s;
    s=s.slice(1,-1).trim();
  }
  return s;
}
function atom(raw) {
  let s=unwrap(raw), neg=/^[~¬]/.test(s);
  if(neg) s=unwrap(s.slice(1));
  const fn=/^([a-zA-Z_]\w*)\s*\(([^()]*)\)$/.exec(s);
  const op=fn?null:/^([^∈∉⊆⊈⊊]+)([∈∉⊆⊈⊊])([^∈∉⊆⊈⊊]+)$/.exec(s);
  if(!fn && !op) return null;
  const name=fn?fn[1]:infix.get(op[2]);
  if(op && ["∉","⊈"].includes(op[2])) neg=!neg;
  const d=defs.get(name.toLowerCase());
  if(!d) return null;
  const a=(fn?fn[2].split(","):[op[1],op[3]]).map(s=>s.trim());
  if(!d.arities.includes(a.length) || a.some(x=>!nameToken.test(x))) return null;
  const {type,domain}=d;
  if(type==="point" && !a.slice(1).every(n=>numberToken.test(n)&&n.length<=16)) return null;
  if(type==="dist" && (!numberToken.test(a[2]) || a[2].length>16)) return null;
  return {type,domain,a,name,neg};
}
function parse(raw) {
  if(typeof raw!=="string" || raw.length>4096) return null;
  let s=unwrap(raw);
  s=unwrap(s.replace(/^!\s*\[[\w$:, \t\r\n]+\]\s*:\s*|^forall\s+[\w, ]+\.\s*/i,""));
  if(["$false","false","⊥"].includes(s)) return [];
  const implication=s.split(/\s*(?:=>|->|→)\s*/);
  let lits;
  if(implication.length===2) {
    const pre=unwrap(implication[0]).split(/[&∧]/).map(atom);
    if(pre.some(x=>!x || x.neg)) return null;
    lits=[...pre.map(x=>({...x,neg:true})),atom(implication[1])];
  } else if(implication.length===1) lits=s.split(/[|∨]/).map(atom);
  else return null;
  if(lits.length>4 || lits.some(x=>!x || x.domain!==lits[0].domain)) return null;
  if(lits.filter(x=>!x.neg).length>1) return null;
  return lits;
}
const unit=c=>c?.length===1?c[0]:null;
function describe(x) {
  const [a,b,c,d]=x.a;
  if(x.type==="member") return a+(x.neg?" ∉ ":" ∈ ")+b;
  if(x.type==="subset") return a+(x.neg?" ⊈ ":" ⊆ ")+b;
  const value={
    strict:a+" ⊊ "+b, disjoint:a+" ∩ "+b+" = ∅",
    edge:a+" → "+b, reach:b?a+" ⇢ "+b:"⇢ "+a,
    point:a+" ("+b+", "+c+")",
    perp:a+b+" ⟂ "+(d?c+d:b+c), parallel:a+b+" ∥ "+c+d,
    col:x.name+"("+x.a.join(", ")+")",dist:"d("+a+", "+b+") = "+c,
    mid:a+" = ("+b+" + "+c+") / 2"
  }[x.type];
  return x.neg?"¬("+value+")":value;
}
const positive=x=>({...x,neg:false});
const ink="#183354",blue="#2859b6",green="#087769",plum="#7647a2",red="#b53b3e",
  muted="#536984",line="#d2deed",ice="#ecf3ff",mint="#e2f6ef",rose="#fff0ee",white="#ffffff";
function fit(g,x,y,value,width,size=18,color=ink,bold=600,anchor="middle") {
  const s=String(value), units=t=>[...t].reduce((a,c)=>a+(c.charCodeAt(0)>127?1.05:/[MW@]/.test(c)?.95:.64),0);
  const em=Math.max(13,Math.min(size,Math.floor(width/Math.max(1,units(s)))));
  const label=units(s)*em>width?[...s].slice(0,Math.max(1,Math.floor(width/em)-1)).join("")+"…":s;
  g.text(x,y,label,em,color,bold,anchor);
}
function panel(g,top,from,lower,to,conflict=false) {
  g.rect(450,10,262,220,"#f8fafd",line,13);
  fit(g,581,39,top,241,16,muted,500);
  fit(g,581,75,from,240,24,blue);
  const color=conflict?red:green;
  g.line(475,112,551,112,line);
  g.line(611,112,687,112,line);
  g.circle(581,112,15,conflict?rose:mint);
  g.text(581,118,conflict?"×":"↓",19,color,700);
  fit(g,581,155,lower,239,16,muted,500);
  fit(g,581,194,to,240,23,color);
}
function ruleCard(c) {
  const {lits,t}=c;
  const pre=lits.filter(x=>x.neg).map(positive), q=lits.find(x=>!x.neg);
  if(!pre.length || pre.length>3) return null;
  const then=q?describe(q):"⊥";
  return {
    tag:t("条件规则","Conditional rule"),flags:["rule"],
    title:q?t("把条件合起来","Combine the conditions"):t("这些条件不能同时成立","These conditions conflict"),
    explain:t("如果 "+pre.map(describe).join(" 且 ")+"，"+(q?"就有 "+then+"。":"就会发生矛盾。"),
      "If "+pre.map(describe).join(" and ")+(q?", then "+then+".":", a contradiction follows.")),
    basis:t("将同一子句里的否定项移到箭头左侧。这里显示的是条件。","Negative literals become premises. This is a conditional statement."),
    draw(g) {
      const dy=166/pre.length;
      g.text(197,30,t("若同时成立","If all hold"),17,blue,600);
      pre.forEach((x,i)=>{
        const y=46+dy*(i+.5), h=Math.min(64,dy-6);
        g.rect(16,y-h/2,362,h,ice,line,10);
        fit(g,197,y+6,describe(x),340,21,blue);
      });
      g.arrow(397,128,461,128,blue);
      g.rect(480,76,226,104,q?mint:rose,"none",12);
      fit(g,593,112,q?t("则可推出","Then"):t("导致矛盾","Conflict"),206,17,muted);
      fit(g,593,156,then,208,23,q?green:red);
    }
  };
}
// One path in positive ancestor facts. No reverse edges, inferred reflexivity,
// or use of unrelated nodes from the rest of the graph.
function path(edges,start,end) {
  if(start===end) return [start];
  const adj=new Map();
  for(const {a:[p,q]} of edges) {
    if(!adj.has(p)) adj.set(p,[]);
    adj.get(p).push(q);
  }
  const prev=new Map([[start,null]]), queue=[start];
  for(let i=0; i<queue.length;i++) for(const next of adj.get(queue[i])||[]) {
    if(prev.has(next)) continue;
    prev.set(next,queue[i]);
    if(next===end) {
      const out=[];
      for(let node=end;node!==null;node=prev.get(node)) out.push(node);
      return out.reverse();
    }
    queue.push(next);
  }
  return null;
}

function setView(c) {
  const {lits,t,conflict,goal,facts,parentUnits,flag}=c;
  const pre=lits.filter(x=>x.neg).map(positive);
  const u=unit(lits)||lits.find(x=>!x.neg);
  if(!u) return ruleCard(c);
  let [a,b]=u.a, chain=[], dot, outside=false, title, explain, from, to=describe(u);
  const incl=x=>x.type==="subset"||x.type==="strict";
  let top=t("条件","Condition"), lower=t("换句话说","In words"), conditional=false;
  let basis=t("按成员关系 ∈ 和包含关系 ⊆ 解读。框只表示包含，不表示集合大小。","The boxes encode containment, without implying cardinality.");
  if(lits.length>1) {
    const mem=pre.find(x=>x.type==="member" && x.a[0]===a);
    const link=pre.find(x=>incl(x) && x.a[0]===mem?.a[1] && x.a[1]===b);
    if(u.type==="member" && mem && (pre.length===1 || (pre.length===2 && link))) {
      const inner=mem.a[1];
      chain=[inner,b]; dot=a; from=describe(mem);
      title=t("从 "+inner+" 传到 "+b,"From "+inner+" to "+b);
      explain=link
        ?t("假如 "+a+" 在 "+inner+" 内，而 "+inner+" 整体在 "+b+" 内，那么 "+a+" 也在 "+b+" 内。",
          "If "+a+" belongs to "+inner+" and this set lies inside "+b+", then "+a+" also belongs to "+b+".")
        :t("只要 "+a+" 是 "+inner+" 的成员，就能推出它也是 "+b+" 的成员。现在还需要满足前面的条件。",
          "Any "+a+" in "+inner+" must also be in "+b+". The premise still has to hold.");
      if(!link) {
        const support=parentUnits.find(x=>incl(x)&&x.a[0]===inner&&x.a[1]===b&&!x.neg);
        if(support) explain=t("这一步用到 "+describe(support)+"。","Here we use "+describe(support)+". ")+explain;
        if(!support && !/^[A-Z]/.test(a)) return ruleCard(c);
      }
    } else if(incl(u) && pre.length===2 && pre.every(incl)) {
      const left=pre.find(x=>x.a[0]===a);
      const right=pre.find(x=>x!==left && x.a[0]===left?.a[1] && x.a[1]===b);
      if(!left || !right) return ruleCard(c);
      chain=[a,left.a[1],b];
      from=describe(left)+" · "+describe(right);
      title=t("把两层包含关系接起来","Compose two inclusions");
      explain=t("沿着中间集合 "+left.a[1]+"，把内层 "+a+" 和外层 "+b+" 联系起来。",
        "The middle set "+left.a[1]+" links the inner set "+a+" to the outer set "+b+".");
    } else return ruleCard(c);
    conditional=true;
    top=t("如果","If"); lower=t("那么","Then");
    basis=t("嵌套框是条件图解，不断言元素存在。","Conditional illustration only. It does not assert existence.");
  } else if(u.type==="member") {
    dot=a;
    chain=[b]; outside=u.neg;
    if(!u.neg) {
      const edges=facts.filter(incl);
      for(const x of facts) if(x.type==="member" && x.a[0]===a) {
        const route=path(edges,x.a[1],b);
        if(route && route.length>chain.length) chain=route;
      }
    }
    const prev=parentUnits.find(x=>x.type==="member" && !x.neg && x.a[0]===a && x.a[1]!==b);
    if(chain.length>1) {
      const source=chain.at(-2);
      top=t("内层已知","Known inside"); lower=t("外层也成立","Inherited");
      from=a+" ∈ "+source;
      title=t(a+" 也属于 "+b,a+" is also in "+b);
      explain=t(a+" 在 "+chain[0]+" 内。依次经过 "+chain.slice(1).join("、")+"，外层集合也都包含它。",
        a+" belongs to "+chain[0]+". Follow the inclusions through "+chain.slice(1).join(", ")+" to carry membership outward.");
    } else {
      top=goal?t("假设","Assumption"):t("成员关系","Membership");
      from=describe(u);
      to=u.neg?t("在集合外","Outside"):t("在集合内","Inside");
      title=t(a+(u.neg?" 不属于 ":" 属于 ")+b,a+(u.neg?" is outside ":" belongs to ")+b);
      explain=t((goal?"先假设":"这一句说")+a+(u.neg?" 不在 ":" 在 ")+b+" 内。"+(goal?"如果后来能推出相反的结论，这个假设就会被排除。":"圆点表示一个成员候选，框表示集合。"),
        (goal?"Assume that ":"This says that ")+title+". "+(goal?"An opposite result would rule out that assumption.":"The dot stands for an object and the box for a set."));
      if(prev && !u.neg) {
        top=t("引用","Given"); lower=t("推出","Derived"); from=describe(prev); to=describe(u);
        explain=t("引用了 "+from+"，这一步写出 "+to+"。","This step cites "+from+" and reports "+to+".");
      }
    }
  } else if(incl(u) && !u.neg) {
    chain=[a,b];
    const strict=u.type==="strict";
    title=t(a+(strict?" 真包含于 ":" 包含于 ")+b,a+" is a "+(strict?"proper ":"")+"subset of "+b);
    explain=t("只要一个对象属于 "+a+"，它就一定属于 "+b+"。"+(strict?"外层还有内层没有的成员。":"仅凭这一句不能判断两个集合是否相等。"),
      "Every member of "+a+" also belongs to "+b+". "+(strict?"The outer set also has a member outside the inner one.":"The two sets could be equal."));
    from=describe(u); to=t(strict?"内小于外":"内层都在外层","All members carry over");
  } else {
    const disjoint=u.type==="disjoint";
    title=disjoint?(u.neg?t("两组有共同成员","Some members overlap"):t("两组没有共同成员","No shared members"))
      :t("否定包含关系","Negated inclusion");
    from=describe(u);
    to=disjoint?(u.neg?a+" ∩ "+b+" ≠ ∅":a+" ∩ "+b+" = ∅"):
      u.type==="strict"?t("可相等或不包含","Equal or not a subset"):t("有成员落在外面","A member lies outside");
    explain=disjoint?t("检查 "+a+" 与 "+b+" 是否有共同的元素。","Compare "+a+" and "+b+" for a common element."):
      t("否定一个集合包含在另一个集合里，不能推出两者完全没有交集。","Negated inclusion does not imply the two sets are disjoint.");
    basis=t("按集合关系的常用含义解读。","Read using standard set notation.");
  }
  if(conflict) {
    top=t("已经推出","Established"); lower=t("相反的条件","Opposite premise");
    from=describe(u); to=describe({...u,neg:true});
    title=t("同一个关系出现了相反结论","The same relation is affirmed and denied");
    explain=t("一条前提给出 "+from+"，另一条给出 "+to+"。同一个对象不可能同时满足这两个条件。",
      "One premise gives "+from+" and the other gives "+to+". They cannot hold together.");
    if(u.type==="member") {
      title=t(a+" 不可能既在 "+b+" 里，又在它外面",a+" cannot be both inside and outside "+b);
      explain=chain.length>1?t("从 "+chain[0]+" 开始，沿着 "+chain.join(" ⊆ ")+" 逐层向外看，"+a+" 也属于 "+b+"。这与“不属于”的前提冲突。",
        "Follow "+chain.join(" ⊆ ")+" outward. Membership in "+chain[0]+" places "+a+" inside "+b+", contradicting the negative premise."):
        t("同一组前提既说 "+a+" 属于 "+b+"，又说它不属于 "+b+"。这两句无法同时成立。",
          "The premises both assert and deny membership of "+a+" in "+b+". They cannot hold together.");
    }
  }
  return {
    tag:conflict?t("集合冲突","Set conflict"):conditional?t("包含规则","Inclusion rule"):u.type==="member"?t("集合成员","Membership"):t("集合关系","Set relation"),
    title,explain,basis,flags:[flag],
    draw(g) {
      if(chain.length) {
        const boxes=(chain.length>3?[chain[0],chain.at(-2),chain.at(-1)]:chain).slice().reverse();
        const X=outside?180:14,W=outside?250:420;
        boxes.forEach((name,i)=>{
          const x=X+i*26, y=11+i*42, h=218-i*52;
          g.rect(x,y,W-52*i,h,["#ebf3ff","#dcf2ee","#ffffff"][i],["#84a9de","#59ad9b","#67bda8"][i],15);
          fit(g,X+W/2,y+27,name,W-52*i-15,20,i===0?blue:green);
        });
        if(dot!=null) {
          const x=outside?86:X+W/2,y=outside?106:125+18*(boxes.length-1);
          g.circle(x,y,16,outside?"#ebe3f6":mint);
          g.circle(x,y,8,outside?plum:green);
          fit(g,x,y+39,dot,outside?152:255,20,outside?plum:ink);
        } else {
          fit(g,X+W/2,boxes.length===2?159:176,describe(u),240,20,green);
        }
        if(chain.length>3) fit(g,222,224,t("部分层次已省略","Some levels omitted"),320,14,muted);
      } else {
        g.rect(18,15,409,210,ice,line,15);
        fit(g,222,108,describe(u),382,32,blue);
        fit(g,222,154,title,371,19,ink);
      }
      panel(g,top,from,lower,to,conflict);
    }
  };
}


function graphView(c) {
  const {lits,t,flag,conflict,facts,parentUnits,goal}=c;
  const u=unit(lits)||lits.find(x=>!x.neg);
  if(!u) return ruleCard(c);
  const [a,b]=u.a, edges=facts.filter(x=>x.type==="edge");
  let route=u.a, labels=[], title, explain, tag, conditional=false;
  let result=describe(u),basis=t("实线表示题给的有向边。虚线表示条件或未展开的关系。",
    "Solid arrows are recorded directed edges. Dashes mark conditions or unexpanded relations.");
  if(lits.length>1) {
    if(u.type!=="reach" || !b) return ruleCard(c);
    const pre=lits.filter(x=>x.neg).map(positive);
    const same=(x,p,q)=>x.a[0]===p&&x.a[1]===q;
    const edge=pre.find(x=>x.type==="edge");
    const prefix=parentUnits.find(x=>x.type==="reach"&&!x.neg&&same(x,a,edge?.a[0]));
    if(pre.length===1 && edge && same(edge,a,b)) {
      title=t("一条边就能连通两端","A single edge gives a route");
      explain=t("如果有一条从 "+a+" 指向 "+b+" 的边，就可以沿它直接到达 "+b+"。",
        "If an edge points from "+a+" to "+b+", then that edge itself is a route.");
      labels=[t("若有这条边","If linked")];
    } else {
      let first=prefix, second=edge;
      if(pre.length===2) {
        first=pre.find(x=>x.a[0]===a && x.a.length===2);
        second=pre.find(x=>x!==first && x.a.length===2 && x.a[0]===first?.a[1] && x.a[1]===b);
      }
      if(pre.length>2 || !first || !second || !same(second,first.a[1],b)) return ruleCard(c);
      const mid=first.a[1], supplied=pre.length===1;
      route=[a,mid,b];
      const what=x=>x.type==="edge"?t("一条边","Edge"):t("一段路径","Route");
      labels=[supplied?t("已有路径","Known route"):what(first),supplied?t("若有这条边","If linked"):what(second)];
      title=t("在 "+mid+" 处把两段接起来","Join the two parts at "+mid);
      explain=t((supplied?"已经能":"如果能")+"从 "+a+" 到 "+mid+"，再从 "+mid+" 到 "+b+"，就能从 "+a+" 到 "+b+"。",
        (supplied?"We can reach ":"If we can reach ")+mid+" from "+a+". A further link from "+mid+" to "+b+" would connect "+a+" to "+b+".");
    }
    conditional=true;
    tag=t("接续规则","Route rule");
    basis=t("虚线表示这条规则涉及的条件，终点不一定已经到达。","Dashes show the rule's conditions. This need not be an established route.");
    result=t("满足条件时  ","If conditions hold  ")+describe(u);
  } else if(u.type==="edge") {
    tag=t("有向边","Directed edge");
    title=t(a+(u.neg?" 没有边直达 ":" 有边直达 ")+b,a+(u.neg?" has no direct edge to ":" has a direct edge to ")+b);
    explain=t("箭头方向由参数顺序给出。"+(u.neg?"没有直达的边，仍可能通过别处到达。":"沿着箭头可以走这一步。反方向需要另有依据。"),
      "The arguments set the direction. "+(u.neg?"There might still be an indirect route.":"Going in reverse would need its own evidence."));
    labels=[u.neg?t("否定直达","No edge"):t("一条有向边","Directed edge")];
  } else {
    const start=b?a:facts.find(x=>x.type==="reach"&&x.a.length===1)?.a[0];
    const dest=b||a;
    const witness=!u.neg && start && start!==dest ? path(edges,start,dest):null;
    if(witness) {
      route=witness;
      tag=t("路径拼接","Path witness");
      title=t("从 "+start+" 到 "+dest+"，沿途 "+(route.length-1)+" 条边",
        "From "+start+" to "+dest+" in "+(route.length-1)+" edge(s)");
      const via=route.length>7?route.slice(0,3).concat(["…",...route.slice(-2)]):route;
      explain=t("在这一步的依据里能找到一条路线，"+via.join(" → ")+"。"+(route.length>2?"前一段的终点正好是下一段的起点。":"仅需走一条边。"),
        "The supporting edges give a route, "+via.join(" → ")+". "+(route.length>2?"Each part starts where the previous part ends.":"One edge suffices."));
      basis=t("仅沿已引用的正向边重建一条路线。箭头顺序表示路怎么走，与证明器的选句顺序不同。",
        "One route reconstructed from cited edges. Its direction describes travel independently of solver order.");
      labels=route.slice(1).map((_,i)=>t("第 "+(i+1)+" 段","Edge "+(i+1)));
    } else {
      tag=goal?t("待排除的假设","Assumption"):t("可达关系","Reachability");
      title=t((goal?"假设":"")+(b?"从 "+a+" ":"")+(u.neg?"不能到达 ":"能到达 ")+dest,
        (goal?"Assume ":"")+dest+(u.neg?" is unreachable":" is reachable")+(b?" from "+a:""));
      explain=t(goal?"如果能沿着给出的边走到这里，就与假设冲突。":"当前表达式只说明可达关系。单凭它看不出经过了哪些边。",
        goal?"Finding a route here would contradict the assumption.":"This statement alone does not specify the edges of a route.");
      labels=[u.neg?t("否定可达","Reachability denied"):t("路径未展开","Route unspecified")];
    }
  }
  if(conflict) {
    title=t("两条前提说法相反","The two premises disagree");
    const yes=describe(u), no=describe({...u,neg:true});
    const trace=u.type==="reach"&&labels.length===route.length-1&&route.length>1&&route.length<=7 ? route.join(" → "):yes;
    explain=t("一条前提给出 "+trace+"，另一条却否定了同一关系。两条前提无法同时成立。",
      "One premise gives "+trace+". The other denies the same relation. They cannot both hold.");
    tag=t("关系冲突","Relation conflict"); result=yes+"     ×     "+no;
  }
  if(conflict && u.type==="reach" && b && route.length>2) {
    title=t("找到了一条从 "+a+" 到 "+b+" 的路线","There is a route from "+a+" to "+b);
    explain=t("沿着前面给出的 "+(route.length-1)+" 条边，可以从 "+a+" 走到 "+b+"。这与“从 "+a+" 到不了 "+b+"”的前提冲突。",
      "Follow the "+(route.length-1)+" edges from "+a+" to "+b+". This contradicts the premise that "+b+" is unreachable from "+a+".")+
      (route.length<=7?" "+route.join(" → "):"");
    result=t("可以到达 "+b+"   ×   到不了 "+b,"Can reach "+b+"   ×   Cannot reach "+b);
  }
  const omit=route.length>6;
  const shown=omit?[0,1,2,route.length-2,route.length-1]:route.map((_,i)=>i);
  return {
    title,explain,tag,basis,flags:[flag],
    draw(g) {
      const n=shown.length, r=n>4?26:32, dx=532/Math.max(1,n-1);
      const x=i=>n===1?360:94+i*dx, y=102;
      const tone=u.neg?plum:blue;
      fit(g,360,26,conditional?t("条件成立时的连接","Conditional links"):u.neg?t("当前否定的关系","Relation being denied"):
        n===1?t("所指节点","Referenced node"):t("沿箭头读方向","Follow the arrows"),675,16,muted,500);
      for(let j=1;j<n;j++) {
        const index=shown[j], skipped=index-shown[j-1]-1;
        const from=x(j-1)+r+4,to=x(j)-r-5, mid=(from+to)/2;
        const dashed=skipped || conditional || u.neg || (!edges.length && u.type==="reach") ||
          (u.type==="reach" && !edges.some(e=>e.a[0]===route[index-1] && e.a[1]===route[index]));
        if(dashed) {
          g.line(from,y,to,y,tone,2,"6 5");
          g.path("M "+(to-9)+" 96 L "+to+" 102 L "+(to-9)+" 108",tone,"none",2);
        } else g.arrow(from,y,to,y,tone);
        if(u.neg) {
          g.circle(mid,y,14,rose);
          g.text(mid,y+7,"×",22,red,700);
        }
        fit(g,mid,77,skipped?t("略 "+skipped+" 点",skipped+" skipped"):labels[index-1]||"",Math.min(dx-25,256),16,muted,500);
      }
      shown.forEach((i,j)=>{
        const last=j===n-1;
        const color=last?(u.neg?plum:green):blue;
        g.circle(x(j),y,r,last?color:ice,color);
        fit(g,x(j),y+7,route[i],r*2-6,21,last?white:blue,700);
        const label=n===1?t("节点","Node"):j===0?t("起点","Start"):last?t("终点","End"):t("中间点","Via");
        fit(g,x(j),158,label,dx-6,16,muted,500);
      });
      g.rect(44,179,632,49,conflict?rose:u.neg?"#f7f0ff":mint,"none",11);
      fit(g,360,210,result,609,22,conflict?red:u.neg?plum:green);
    }
  };
}

// Exact rational arithmetic for the small coordinate language. Only screen
// positions use floating point. A zero vector does not define an angle.
function rat(n,d=1n) {
  let p=n<0n?-n:n,q=d;
  while(q) [p,q]=[q,p%q];
  return {n:n/p,d:d/p};
}
function number(s) {
  if(s.includes("/")) { const [p,q]=s.split("/"); return rat(BigInt(p),BigInt(q)); }
  return rat(BigInt(s.replace(".","")),10n**BigInt(s.split(".")[1]?.length||0));
}
const add=(a,b)=>rat(a.n*b.d+b.n*a.d,a.d*b.d);
const sub=(a,b)=>rat(a.n*b.d-b.n*a.d,a.d*b.d);
const mul=(a,b)=>rat(a.n*b.n,a.d*b.d);
const eq=(a,b)=>a.n===b.n && a.d===b.d;
const str=a=>a.d===1n?String(a.n):a.n+"/"+a.d;
const val=a=>Number(a.n)/Number(a.d);
const vec=(p,q)=>[sub(q[0],p[0]),sub(q[1],p[1])];
const tuple=p=>"("+p.map(str).join(", ")+")";
function coordinates(list) {
  const map=new Map();
  for(const p of list) {
    if(!p || p.type!=="point" || p.neg) continue;
    const [name,x,y]=p.a, pair=[number(x),number(y)], old=map.get(name);
    if(!map.has(name)) map.set(name,pair);
    else if(!old || !old.every((r,i)=>eq(r,pair[i]))) map.set(name,null);
  }
  return map;
}
function plot(g,names,points,segments,square=false) {
  const data=points.map(p=>p.map(val)), xs=data.map(v=>v[0]),ys=data.map(v=>v[1]);
  if(points.length===1) { xs.push(0); ys.push(0); }
  const xmin=Math.min(...xs),xmax=Math.max(...xs),ymin=Math.min(...ys),ymax=Math.max(...ys);
  const span=Math.max((xmax-xmin)/224,(ymax-ymin)/142)||1;
  const xy=data.map(([x,y])=>[222+(x-(xmin+xmax)/2)/span,116-(y-(ymin+ymax)/2)/span]);
  g.rect(10,10,424,220,"#f6faff",line,13);
  const scale=10**Math.floor(Math.log10(span*29));
  const step=[1,2,5,10].find(k=>scale*k>=span*29)*scale;
  const cx=(xmin+xmax)/2,cy=(ymin+ymax)/2;
  // Grid lines and axes follow the same coordinate transform as the points.
  for(let j=-8;j<=8;j++) {
    const x=(Math.round(cx/step)+j)*step, y=(Math.round(cy/step)+j)*step;
    const px=222+(x-cx)/span,py=116-(y-cy)/span;
    if(px>20 && px<424) g.line(px,18,px,222,x?"#e5edf6":"#abc1da",x?1:1.5);
    if(py>18 && py<222) g.line(20,py,424,py,y?"#e5edf6":"#abc1da",y?1:1.5);
  }
  for(const [a,b] of segments) g.line(...xy[a],...xy[b],blue,3.5);
  if(square) {
    const [a,b,c]=xy;
    const get=(p)=>Math.hypot(p[0]-b[0],p[1]-b[1]);
    const side=Math.min(16,get(a)/3,get(c)/3);
    if(side>4) {
      const unit=p=>p.map((x,i)=>side*(x-b[i])/get(p));
      const u=unit(a),v=unit(c),lineTo=(x,y)=>x+" "+y;
      g.path("M "+lineTo(b[0]+u[0],b[1]+u[1])+" L "+lineTo(b[0]+u[0]+v[0],b[1]+u[1]+v[1])+
        " L "+lineTo(b[0]+v[0],b[1]+v[1]),green,"none",2.7);
    }
  }
  const labels=[];
  xy.forEach(([x,y],i)=>{
    const color=names.length===1||i===names.length-1?green:blue;
    g.circle(x,y,7,color,white);
    // Place each short name beside its point, preferring the outer margin.
    const dx=x<222?-1:1;
    let [tx,ty]=[x+dx*55,y+5];
    for(const [cx,cy] of [[tx,ty],[x,y-15],[x,y+26],[x-dx*55,y+5]]) {
      if(labels.every(([a,b])=>Math.abs(a-cx)>82 || Math.abs(b-cy)>19) &&
         xy.every(([a,b])=>Math.abs(a-cx)>50 || Math.abs(b-cy+5)>14)) {tx=cx;ty=cy;break;}
    }
    labels.push([tx,ty]);
    const full=names[i]+" "+tuple(points[i]);
    fit(g,tx,ty,full.length<=9?full:names[i],82,16,color,650);
  });
}
function geoView(c) {
  const {lits,t,flag,facts,known}=c, u=unit(lits);
  if(!u) return ruleCard(c);
  const {type,a}=u, label=describe(u);
  const basis=t("按给出的平面坐标等比例绘制。图中向上为正 y 方向。","Equal scales for both coordinates. Positive y points up.");
  if(type==="point") {
    if(u.neg) return null;
    const map=coordinates([u,...known]);
    const point=[number(a[1]),number(a[2])];
    const others=[...map].filter(([name,p])=>name!==a[0] && p).slice(-3);
    const names=others.map(v=>v[0]).concat(a[0]), points=others.map(v=>v[1]).concat([point]);
    return {
      title:t("标出点 ","Locate ")+a[0]+" "+tuple(point),
      tag:t("点的位置","Point coordinates"),flags:[flag],
      explain:t("第一个数表示横坐标，第二个数表示纵坐标。绿色标记本步的点。","The first number is horizontal, the second vertical. Green marks this point."),
      basis:basis+t("其余点仅作参照。"," Other points are for context only."),
      draw(g) {
        plot(g,names,points,[]);
        g.rect(449,10,262,220,"#f8fafd",line,13);
        fit(g,580,52,a[0]+" "+tuple(point),240,24,green);
        fit(g,580,111,t("横坐标","Horizontal")+"    x = "+str(point[0]),239,20,blue);
        fit(g,580,168,t("纵坐标","Vertical")+"    y = "+str(point[1]),239,20,blue);
      }
    };
  }
  const map=coordinates(facts);
  const names=type==="dist"?a.slice(0,2):a, points=names.map(x=>map.get(x));
  const tag={perp:t("垂直","Perpendicular"),parallel:t("平行","Parallel"),
    col:t("共线","Collinearity"),mid:t("中点","Midpoint"),dist:t("距离","Distance")}[type];
  const convention=type==="mid"?t("按第一个参数为中点解读。","The first argument names the midpoint."):
    type==="perp" && a.length===3?t("按第二个点为顶点解读。","The second point is the vertex."):"";
  const noCheck=reason=>({
    tag,title:t("核对","Inspect ")+label,flags:[flag,"underdefined"],basis:convention+reason,
    explain:reason,draw(g) {
      g.rect(10,11,700,218,"#f6faff",line,14);
      fit(g,360,67,t("当前关系","Relation"),670,18,muted);
      fit(g,360,122,label,670,32,blue);
      fit(g,360,180,reason,670,17,ink);
    }
  });
  if(points.some(p=>!p)) return noCheck(t("依据里缺少唯一确定的坐标，无法据此计算。","Missing or conflicting premise coordinates. No coordinate check."));
  const [A,B,C,D]=points;
  let ok, calculation, formula, explanation, segments, square=false;
  if(type==="dist") {
    const [x,y]=vec(A,B),d=number(a[2]), dist2=add(mul(x,x),mul(y,y));
    ok=eq(dist2,mul(d,d)) && d.n>=0n;
    calculation="("+str(x)+")² + ("+str(y)+")² = "+str(dist2);
    formula=t("距离平方","Squared distance");
    explanation=t("把两个方向的坐标差分别平方再相加，得到距离的平方。","Square the horizontal and vertical differences and add them.");
    segments=[[0,1]];
  } else if(type==="mid") {
    const expected=B.map((x,i)=>mul(add(x,C[i]),rat(1n,2n)));
    ok=expected.every((x,i)=>eq(x,A[i]));
    calculation="("+a[1]+" + "+a[2]+") / 2 = "+tuple(expected);
    formula=t("两点的平均坐标","Mean coordinates");
    explanation=t("两端点横、纵坐标分别取平均，与 "+a[0]+" 的坐标比较。",
      "Average the two endpoints coordinate by coordinate, then compare with "+a[0]+".");
    segments=[[1,2]];
  } else {
    const v=D?vec(A,B):vec(B,A),w=D?vec(C,D):vec(B,C);
    if([v,w].some(pair=>pair.every(n=>!n.n))) return noCheck(t("有线段长度为零，无法确定这个方向。","A zero-length segment has no direction."));
    const dot=type==="perp";
    const z=dot?add(mul(v[0],w[0]),mul(v[1],w[1])):sub(mul(v[0],w[1]),mul(v[1],w[0]));
    ok=z.n===0n;
    formula=tuple(v)+(dot?" · ":" × ")+tuple(w);
    calculation=str(v[0])+" × "+str(w[dot?0:1])+(dot?" + ":" − ")+str(v[1])+" × "+str(w[dot?1:0])+" = "+str(z);
    explanation=dot?t("把两条非零向量对应的分量相乘再相加，点积为零表示两条线段成直角。","Multiply matching components of the two nonzero vectors, then add. Zero means a right angle."):
      t("两个方向的行列式为零表示方向平行，也允许反向。","A zero determinant means parallel directions, including opposite directions.");
    segments=D?[[0,1],[2,3]]:[[1,0],[1,2]];
    square=dot && ok && !D;
  }
  const match=ok!==u.neg;
  const verdict=match?t("与坐标一致","Matches the coordinates"):t("与坐标不符","Coordinate mismatch");
  return {
    tag,flags:[flag,match?"checked":"mismatch"],title:label+" · "+verdict,
    explain:explanation+" "+calculation+t("。","."),
    basis:convention+basis+t("仅此关系按有理数精确复算。"," Only this relation is checked with exact rational arithmetic."),
    draw(g) {
      plot(g,names,points,segments,square);
      g.rect(449,10,262,220,"#f8fafd",line,13);
      fit(g,580,52,label,236,21,ink);
      fit(g,580,98,formula,237,19,blue);
      fit(g,580,140,calculation,240,18,ink);
      g.rect(463,165,234,46,match?mint:rose,"none",9);
      fit(g,580,194,verdict,215,17,match?green:red);
    }
  };
}

function read(ctx) {
  let lits=parse(ctx.body);
  if(!lits) return null;
  const parents=ctx.parents||[],parentUnits=parents.map(p=>unit(parse(p.body))).filter(Boolean);
  const conflict=lits.length===0;
  if(conflict) {
    const u=parentUnits.find(x=>!x.neg && parentUnits.some(y=>y.neg && y.name===x.name &&
      y.a.length===x.a.length && y.a.every((v,i)=>v===x.a[i])));
    if(!u || u.domain==="geometry") return null;
    lits=[u];
  }
  const domain=lits[0].domain, goal=ctx.node?.role==="goal";
  const flag=conflict?"conflict":lits.length>1?"rule":goal?"goal":parents.length?"derived":"fact";
  const collect=rows=>rows.filter(p=>p.role!=="goal").map(p=>unit(parse(p.body)))
    .filter(x=>x && !x.neg && x.domain===domain);
  const facts=collect([...(ctx.inputs||[]),...parents]);
  const known=domain==="geometry"?collect(ctx.known||[]):[];
  const c={lits,domain,conflict,goal,parentUnits,flag,facts,known,en:ctx.en,t:(zh,en)=>ctx.en?en:zh};
  const view=(domain==="geometry"?geoView:domain==="sets"?setView:graphView)(c);
  return view && {kind:domain,...view};
}
const api={read};
if(typeof module!=="undefined" && module.exports) module.exports=api;
if(typeof window!=="undefined") window.PTSemRelations=api;
})();
