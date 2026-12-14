# 逐步数学图解 · Semantic diagrams

[中文快速开始](../README.md) · [English quick start](README.en.md) · [事件协议 / Event protocol](protocol.md)

## 先看一个问题

在本机运行 `python3 -m prooftrace serve`，打开 [a 能到达 d 吗？](http://127.0.0.1:8774/?demo=route) 或把 [route.jsonl](../examples/semantic/route.jsonl) 拖入离线网页。展开“完整证据”，在图解下方选择“沿证明读”，按序号浏览。图中实线是记录里的有向边，虚线可以表示一条待满足的条件。某一步只说“如果能从 b 再走到某处，a 也能到那里”。下一步补入一条实际的边，才得到对应的可达结论。读到末尾，沿 a → b → c → d 可以到达终点，和起初的否定假设相冲突。

切到“逐步选择”，能看到通向 e 的另一条分支也被处理。连续两次选中并不意味着彼此有推导关系。回到“全程”再看处理类别的变化，点击色块或图例可跳到对应的第一次出现。对一个新文件，先展开“为什么这样画 · 对照原式”，核对本工具对符号的理解是否适合你的理论。

## 样例与约定 · Examples and conventions

The viewer chooses a diagram for each formula and its visible evidence. No preassigned topic, node labels or external inference service are required. Add `&lang=en` to a demo query for English. The example files are sufficient for offline playback.

| 示例 / Demo query | 应该观察什么 | What to inspect |
| --- | --- | --- |
| [`?demo=route`](../examples/semantic/route.jsonl) | 正向边如何连成路线，哪些分支没有通向目标 | Directed edges and the difference between routes and search branches |
| [`?demo=sets`](../examples/semantic/sets.jsonl) | 从内层到外层传递成员关系 | Membership follows containment. Box size has no cardinality meaning. |
| [`?demo=geometry`](../examples/semantic/geometry.jsonl) | 以中间点为顶点，两条非零向量点积为零 | The middle point is the vertex. The nonzero vectors have zero dot product. |
| [`?demo=bounds`](../examples/semantic/bounds.jsonl) | 同一数要至少为 75 且至多为 60 | An empty interval between incompatible bounds |
| [`?demo=budget`](../examples/semantic/budget.jsonl) | 由两个下界得到 2 × 6 + 3 × 4 = 24，超过 23 | Weighted lower bounds exceed the allowed total |
| [`?demo=equality`](../examples/semantic/equality.jsonl) | 两个等号连起来，与两端不等相冲突 | An equality chain conflicts with a disequality |
| [`?demo=logic`](../examples/semantic/logic.jsonl) | 相反的文字如何消去，剩下什么 | Complementary literals and the remaining clause |

表中的链接是源文件。将第一列的网址参数接在本机工作台地址后即可交互浏览。三份 Vampire 轨迹包含激活记录，三份 Z3 记录只有最终证明，坐标题由整数点积程序计算。已有轨迹无需安装求解器。重新生成这七份输入时，需要独立安装 Vampire 和可选的 `z3-solver`，并使用尚不存在的输出目录。

The table links to source files. Append the query to the local viewer URL to navigate directly. Vampire supplies activations for route, sets and logic. Z3 supplies proof DAGs only. A separate integer calculation supplies the geometry example. Only regeneration requires Vampire and the optional Z3Py package. Run the following from the source root with a fresh directory.

```sh
python3 -m examples.semantic new-traces
python3 -m prooftrace check new-traces/route.jsonl
python3 -m prooftrace report new-traces/geometry.jsonl -o geometry.html
```

## 图能说明什么 · Scope

- 关系链可以用变量之间的衔接辨认。例如同时给出 `r(X,Y) → t(X,Y)` 和 `t(X,Y) ∧ r(Y,Z) → t(X,Z)` 时，可沿具体 r 关系拼出 t 的一个见证。核对依赖同一路径上可见的规则和事实。此时不假设 r 表示真实路线，也不声称这是唯一推法。
- 路线图解把 `edge(a,b)`、`link(a,b)` 等按参数方向读取。只从已引用的正向边重建一条路线。集合图解按 `member(x,S)` 和 `subset(S,T)` 的常用含义读取，包含允许相等。若谓词在你的理论里另有含义，请以原式为准。
- 坐标图按 `point(p,x,y)` 读取。支持部分垂直、平行方向、共线、中点和距离式。给定明确坐标时用有理数复算当前关系。缺失或冲突的坐标、没有方向的零向量无法支撑相应判定。图中用于参照的其他已知点不会自动成为证明前提。
- 数值和等式图解适用于受支持的中缀式及 S 表达式子集。命题归结只在相反文字和剩余项确实匹配时显示消去项。部分一阶子句可通过局部变量代入与单处等式替换进行完整结果核对。重建出一种可行的操作不保证还原了实际内部操作。
- [棋盘布局](boards.md)优先读取 `x-board`。省略声明时，查看器用已出现的整面铺满条件与交换规则核对矩形尺寸及空位，保留推断依据。信息不足时回到公式或引用。选句与几何冲突均不能确定证明价值。
- 缺少引用或只读取了部分祖先时，检查图解中的提示。无法稳妥识别的记录退回逻辑图或引用图。工具保留原始报告状态，局部计算无法证明整份证明正确。

Predicate meanings are conventions. Routes use cited positive edges. Nested boxes assume ordinary set inclusion. Coordinates allow exact rational checks of supported individual relations. The arithmetic reader covers a subset of linear expressions and equalities. The resolution view checks syntactic complements and remainders without reconstructing general first-order unification. Local first-order witnesses can establish one possible resolution or replacement. An explicit `x-board` declaration takes priority. Automatic grid inference requires consistent edge-exchange rules and a complete tiling witness. A symbolic rule is conditional, and a detected collision is a physical constraint. Neither a choice nor a geometry flag measures search utility. Missing sources and partial ancestry limit interpretation. Unknown formulas fall back to logic or references. A diagram cannot certify a proof.

## 论文图与分类数据 · Research exports

**导出矢量图 / Save SVG** 保存当前图解、说明、原式和引用。SVG 中的 `metadata` 包含来源、公式和可见证据等字段。图上可能只展示一部分长名称或路线，复查时请用原式。**分类数据 / Categories** 下载 `prooftrace/categories-v1` JSON。每个位置仅计一个主类，`flags` 可包含多种性质。色带最多分成 96 个相邻区间，高度表示区间内的类别占比。超过 20,000 个位置时可手动开始全量分析。

Exported SVG files contain visible labels and machine-readable source evidence. Review both before sharing. Category JSON indexes choices if present, otherwise nodes in file order. One display category per position avoids double counting. Several secondary flags can coexist. The colored band groups consecutive positions, with height showing the within-bin share. A dependency-ordered proof walk does not reorder this dataset. For reproducible comparisons keep the original event files, viewer version, solver settings and the meaning of each event type alongside the exported figure.

## 添加一种图解 · Add a reader

数据导入和数学解读是两层独立接口。已有记录格式的转换见[适配器文档](adapters.md)。增加图解时，在源码中提供同步的 `read(ctx)` 函数。只在能可靠识别的情况下返回模型，其余情况返回 `null`。不要把数据文件当脚本运行。

The [dispatcher](../prooftrace/web/semantics.js) tries board, relation and arithmetic readers and structural witnesses before the generic logic fallback. A reader is a trusted source module. It can decline a formula by returning `null`. The first matching model supplies the picture and explanation. Keep classification language-independent.

| Input | Contract |
| --- | --- |
| `ctx.body`, `ctx.node` | Formula body with a recognized annotation wrapper removed, plus the node. An available selection formula takes precedence. |
| `ctx.parents`, `ctx.inputs` | Visible direct premises and reachable inputs or assumptions. Ancestor work is bounded. Board terms use immediate context. |
| `ctx.profile`, `ctx.inferredBoard` | Declared `x-board` or a conditional layout with its method and visible input IDs. These are separate from proof ancestry. |
| `ctx.known` | Optional visible reference points for orientation. Do not use these as proof ancestry. |
| `ctx.en`, `ctx.selected` | Language and optional selection event |
| `ctx.missing`, `ctx.partial` | Unavailable references and an incomplete ancestry indicator |

The example below recognizes a single predicate by syntax. It illustrates the declared relationship without claiming to verify it.

```js
function read(ctx) {
  const hit = /^same_group\(([a-z]\w*),\s*([a-z]\w*)\)$/.exec(ctx.body);
  if (!hit) return null;
  const [, a, b] = hit;
  const title = ctx.en ? "Same group" : "属于同一组";
  return {
    kind: "sets", title, tag: title,
    explain: ctx.en ? "The formula places both objects in a group." : "公式把两个对象放在同一组里。",
    basis: ctx.en ? "Reading of same_group only." : "仅按 same_group 的约定解读。",
    flags: [ctx.parents.length ? "derived" : "fact"],
    draw(g) {
      g.rect(60, 30, 600, 180, "#eaf3ff", "#83aedf", 24);
      g.text(240, 127, a, 20);
      g.text(480, 127, b, 20);
    }
  };
}
```

1. 在 `prooftrace/web` 中提供模块。与 [sem_relations.js](../prooftrace/web/sem_relations.js) 一样暴露浏览器对象和 CommonJS 导出。将它接入 `semantics.js` 的加载列表与读取顺序。新类别还需要显示名称和分类规则。读取器不应改变节点或求解结果。
2. Draw on the 720 × 240 canvas using [figure.js](../prooftrace/web/figure.js). Its helpers include `rect`, `circle`, `line`, `arrow`, `path` and `text`. Use text nodes for supplied strings. Keep node identities and captions out of recognition logic.
3. 在 `index.html` 和 `prooftrace/report.py` 的脚本顺序中先加载专用模块，再加载分发器。将新文件及测试加入 `tools/bundle.py` 的发布清单。使用 `node --test tests/*.test.js` 核对正常、缺失、不支持及容易误识别的输入，并检查网页与离线 SVG 的显示。

