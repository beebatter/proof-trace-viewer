# 从公式读懂棋盘 · Board profiles

## 一次声明，逐步复用

坐标项本身不能确定棋子的形状。例如，两个棋子左上角的位置相邻，是否重叠取决于它们各自占了哪些格。证明器适配器可在 `start` 事件中附带一个 `x-board` 对象，说明整条轨迹使用的几何约定。无需逐步标注，也不需要修改绘图代码。导入下面这份 JSONL 即可查看一个两行、四列的例子。

A coordinate term alone does not determine a piece's footprint. A producer can declare the layout once, in the start event. The viewer then reads coordinates and movement directly from the formulas. Save this example as UTF-8 JSONL.

```jsonl
{"type":"start","schema":"prooftrace/v1","mode":"search","selection":"given","prover":"Example","problem":"Two arrangements","x-board":{"predicate":"arrange","rows":2,"cols":4,"integers":true,"successor":"inc","zero":"base","pieces":[{"id":"space","hole":true},{"id":"rod","w":2},{"id":"token"},{"id":"corner","cells":[[0,0],[1,0],[1,1]]}]}}
{"type":"node","id":"a","formula":"arrange(space(1,2),rod(0,1),token(1,3),corner(0,0))","role":"input","rule":"input","parents":[]}
{"type":"node","id":"r","formula":"~arrange(space(R,C),Piece,token(R,inc(C)),Other) | arrange(space(R,inc(C)),Piece,token(R,C),Other)","role":"input","rule":"input","parents":[]}
{"type":"select","step":1,"id":"a"}
{"type":"select","step":2,"id":"r"}
{"type":"node","id":"b","formula":"arrange(space(1,3),rod(0,1),token(1,2),corner(0,0))","role":"derived","rule":"resolution","parents":["a","r"]}
{"type":"select","step":3,"id":"b"}
{"type":"finish","status":"unknown"}
```

图中第三步显示 `token` 与前提相比左移一格。左图来自直接引用的局面 `a`。规则 `r` 描述条件变化，选中这条规则本身不能证明棋子已移动。这个合成样例用来说明编码约定，不表示求解成功。整数与后继混用时，提供轨迹的系统需要自行保证对应的算术含义。

The third selection compares node `b` against its direct parent `a`. The token moves one column left. Selecting rule `r` alone records a choice. This synthetic example assumes the producer interprets successor as addition by one, including on numerals. No proof is claimed.

## 数据约定 · Schema

| 字段 | 含义 | Interpretation |
|---|---|---|
| `predicate` | 局面谓词 | Predicate with one ordered argument per slot |
| `rows`, `cols` | 棋盘行数与列数，各 1 至 64 | Integer height and width, 1 to 64 each |
| `pieces` | 按公式参数顺序排列的 1 至 256 个槽位 | Ordered slots, 1 to 256, one per piece or named blank |
| `pieces[].id` | 唯一的棋块函数名 | Unique binary functor for a slot |
| `pieces[].h`, `pieces[].w` | 矩形高度、宽度，均默认为 1 | Positive rectangle height and width, both default to 1 |
| `pieces[].cells` | 任意形状的占格偏移列表，不能同时指定宽或高 | List of distinct nonnegative [row, column] offsets. Excludes h and w. Each axis must start at zero |
| `pieces[].hole` | 单格空位，默认关闭，允许任意数量及槽序 | Optional Boolean for named single-cell blanks, default false |
| `successor`, `zero` | 加一函数与原点，默认分别为 `s`、`o` | Distinct successor and zero symbols, default `s` and `o` |
| `integers` | 是否允许从 0 开始的十进制非负坐标，默认关闭 | Optional Boolean accepting zero-based unsigned decimal literals of at most nine digits, default false |

- 名称匹配 `[a-z][a-zA-Z0-9_]{0,63}`。棋子的坐标以所占格的最小行列为原点，先行后列，图上用从 1 开始的行列号显示。占格总数可小于棋盘面积，未标出的格不自动推断为空位。形状必须能放入棋盘。字段、类型或尺寸不符合约定时，棋盘模块放弃解释。
- 槽位可以是以大写字母开头的变量，或 `id(row,col)`。坐标可含变量和最多 128 层后继。支持单一正局面、否定局面、一个负项与一个正项的析取和局面之间的蕴含，可带全称量词及 `$i` 类型。每条输入正文最多 24,576 个字符。
- 使用相同变量原点的局部图才能按偏移比较。不同公式的变量分别处理。每侧最多绘制两个局部原点，更多原点见原式。占位冲突针对当前局面或规则任一侧，重叠和越界的检查只断言几何事实。仅交换多个已知空位的位置名称、同时所有实体位置保持一致时，才标出换名。
Names match `[a-z][a-zA-Z0-9_]{0,63}`. An argument can be an uppercase variable or `id(row,col)`. Profiles may leave cells unspecified. Total occupied area including named blanks must fit within the grid. Offsets are relative to the upper-left corner of the bounding box. Display coordinates start at one. Relative positions compare only within the same pair of coordinate bases. Each side displays up to two origins. For readability the figure can omit long identifiers. Inspect the formula to retrieve them.

## 无需预设的布局推断 · Inferred layouts

`x-board` 总是优先。显式声明无效时，查看器保留公式和引用。省略声明时，查看器仅从当前位置之前及当前已登记的输入中尝试以下推断。

1. 按谓词和参数个数分组，寻找完整的正局面与同一谓词之间的条件规则。坐标须有一致的整数或后继编码。
2. 对每条规则，逐个假设发生改变的槽位为平移一格的矩形。其余改变的槽位必须恰好覆盖进入边与离开边。两边的距离和边长给出矩形尺寸。
3. 跨规则核对形状与空位身份。所有槽位都要有约束，所有完整正局面都须铺满同一矩形且没有重叠。未解决的对称交换或不一致约束会使查看器回到通用关系图。

这是基于矩形平移的条件解读。用于推断布局的可见输入不表示当前节点依赖这些输入。独立记录的选句不借用静态图中的约束。每条轨迹最多索引 8,192 个候选槽位，超过预算后停止自动推断。异形棋块、留白棋盘和其他运动模型请显式提供适用的 `x-board`。

A valid `x-board` takes precedence. Invalid declarations disable the board view. Without a declaration, the viewer groups visible input clauses by predicate and arity. Under a unit translation model, a moving rectangle exchanges its entering and leaving edges with a contiguous row or column of blanks. Their distance and the number of exchanged cells determine its dimensions. The viewer checks role and size consistency across rules and requires all full positive input states to tile one grid without overlap. Ambiguity, conflicts or exceeding the per-run budget of 8,192 candidate slots disable inference. A separate selection clock cannot borrow future static graph evidence.

SVG metadata records inferred layouts as `inferredBoard` with the method, inferred profile and contributing input IDs. These inputs support the layout interpretation only. The immediate premises remain in `parents`. Selection does not establish a played move. A geometric conflict does not determine proof quality.
