// Optional authored annotations are data. Unannotated records get conservative
// descriptions of syntax, rule families and recorded references only.
(() => {
"use strict";
const text = v => typeof v === "string" && v.trim() ? v : "";
function note(event,key,en) {
  const value=event?.["x-reading"]?.[key];
  return text(Array.isArray(value)?value[en?1:0]:value);
}
const names=new Map([
  ["resolution", ["归结：消去一对相反的说法", "Resolution eliminates complementary literals"]],
  ["subsumption resolution", ["用包含关系简化子句", "Simplify a clause by subsumption resolution"]],
  ["superposition", ["叠加推理：用相等的项替换", "Superposition replaces an equal term"]],
  ["instantiation", ["给变量代入具体的项", "Substitute terms for variables"]],
  ["subsumption", ["用较强的条件覆盖较弱的条件", "The stronger clause subsumes the weaker one"]],
  ["rewriting", ["把表达式改写成等价形式", "Rewrite into an equivalent form"]],
  ["rewrite", ["把表达式改写成等价形式", "Rewrite into an equivalent form"]],
  ["prop impl just", ["根据命题之间的关系推理", "Reason about the propositions"]],
  ["th lemma", ["使用当前理论中的引理", "Use a lemma from the underlying theory"]],
  ["mp", ["把已知条件代入蕴含或等价关系", "Apply an implication or equivalence to a premise"]],
  ["trans", ["用传递性连接前后的关系", "Chain relations using transitivity"]],
  ["symm", ["用对称性交换关系的两端", "Reverse a symmetric relation"]],
  ["monotonicity", ["把相等关系用到更大的表达式中", "Lift equalities into a larger expression"]],
  ["unit resolution", ["用单个条件排除相反的可能", "Use a unit clause to eliminate an alternative"]],
  ["forward chaining", ["把一条规则用在已知事实上", "Apply a rule to known facts"]]
]);
function meaning(n,en) {
  const key=n.rule.trim().toLowerCase().replace(/[_-]+/g," ").replace(/^(forward|backward) /,"");
  const item=names.get(key)||names.get(n.rule.toLowerCase());
  return item?.[en?1:0];
}
function caption(n,en) {
  const title=note(n,"label",en)||n.label;
  if(title) return title;
  if(n.role==="contradiction") return en?"Contradiction":"出现矛盾";
  // Formula display is intentionally narrow. Never translate the semantics of
  // an unknown predicate or a quantified formula from its spelling.
  const body=window.ProofTraceTurns.body(n.formula);
  if(body.length<=160) {
    const cmp=/^\((<=|>=|=|<|>) ([\w.]+) ([\w.]+)\)$/.exec(body);
    if(cmp) return cmp[2]+" "+({">=":"≥","<=":"≤"}[cmp[1]]||cmp[1])+" "+cmp[3];
    const atom=/^~\s*([a-z]\w*(?:\([\w, ]+\))?)\s*\|\s*([a-z]\w*(?:\([\w, ]+\))?)$/.exec(body);
    if(atom) return atom[1]+" → "+atom[2];
  }
  if(body.length<=72) return body;
  const rule=meaning(n,en);
  return (rule?rule+" · ":"")+body.slice(0,64)+"…";
}
function story(n,en) {
  const t=(zh,english)=>en?english:zh;
  const annotation=note(n,"story",en);
  if(annotation) return annotation;
  const clues=n.parents.slice(0,3).map(s=>s.length>28?s.slice(0,28)+"…":s).join(t("、",", "))+(n.parents.length>3?"…":"");
  const rule=meaning(n,en);
  const from=clues?t("这一步引用了 "+clues+"。","This step cites "+clues+". "):"";
  if(n.role==="contradiction") return from+t("这些条件不能同时成立。点下方的依据，查看冲突从哪来。","These conditions conflict. Follow the premises below to locate the conflict.");
  if(rule) return from+rule+t("。",".");
  if(clues) return from+t("沿着箭头往回看，可以找到它依赖的说法。","Follow incoming arrows to inspect the supporting statements.");
  if(n.role==="input") return t("这是作为起点给出的条件。沿着箭头往后看，能找到它参与的推理。","This starting condition is given. Follow outgoing arrows to see its uses.");
  if(n.role==="goal") return t("这条记录标为目标或假设，检查它是否与其他条件冲突。","This record marks a goal or assumption. Check how it interacts with other statements.");
  return t("记录没有列出这一步引用的来源。","This record lists no premises for this step.");
}
function outcome(status,en) {
  const descriptions={
    proved:["记录报告目标成立。","The source reports the goal was proved."],
    unsatisfiable:["这些条件不能同时成立。","The conditions cannot all hold at once."],
    satisfiable:["这些条件可以同时成立。","The conditions can all hold together."],
    timeout:["时间用完了，问题仍未判定。","The time limit was reached. The question remains open."],
    unknown:["没有确定结论，不能据此判断真假。","No definite result was reported."],
    cancelled:["运行被取消，没有得到结论。","The run was cancelled without a conclusion."],
    error:["运行出错，结果未确认。","The run failed. The result is unconfirmed."]
  };
  return descriptions[status]?.[en?1:0]||"";
}
window.ProofTraceReading={note,caption,story,outcome};
})();
