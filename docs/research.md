# Proof Trace · 研究视图与统计口径

## 从原始记录到图

入口是单个 HTML 页面。拖入文件后，浏览器在本地按[协议](protocol.md)读取事件，不依赖案例页面。公式、时间、选择顺序、引用和结论是各自独立的证据。图例标明结构核对、坐标复算、符号约定或棋盘编码。标题、文件名、原始编号和可选文字说明不参与分支排序。

| 可用信息 | 主图 | 不能据此断定 |
| --- | --- | --- |
| 交错的登记与选择事件 | 每步选择后的新增推论、登记到选择的间隔 | 每条新推论都由这次选择直接导致 |
| 时间戳或队列快照 | 两端时间齐全且相减非负时显示时差，有队列规模时可切换相应曲线 | 整个间隔始终处于候选队列 |
| 独立的图和选择列表 | 静态引用图、选择次序和已报队列值 | 当时已有的子图、生成时刻和选择延迟 |
| 只有图 | 按最长已知引用路径分层，起点为第 1 层 | 搜索次序或耗时 |
| 明确结论、完整引用、来源报告 proved 或 unsatisfiable | 结论引用的节点与其余节点，沿证明读 | 独立证明检查、因果贡献或最优策略 |

### 如何读相邻两步

- 全局图下的“期间新增”从上一次选择数到当前选择，统计新登记的节点和它们携带的引用。两次选择都有有效时间且时差非负时才显示 Δt。
- 逐步视图从本次选择往后数，止于下一次选择前或当前已读位置，并单列直接引用本句的新增节点。刚好停在选择事件时，选后尚无新登记。
- 统计图中的选后新增推论只计新推论。用父节点列表确认直接引用，时间相邻无法确认因果。

### 搜索统计图

柱形按位置等分，每段采用有记录的最大值，相同峰值跳到最早位置。橙色标出当前步所在段，文字同时给出当前值和段内峰值。缩放以当前步为中心。多个位置在同一段中时，段高不能当作每一步的值。白点和橙线描出登记与选中之间的范围，仅在两端可见且跨越其他选择时出现。

设节点登记时已有 k 次选择，本次选中序号为 i。中间选择次数为 i − k − 1。多次选择同一节点时，均从最早登记计。前缀只纳入当前事件及更早的记录。最后一段包含直到终止事件之前的收尾登记。图中没有时间预算推断或自动截断。来源中若有预算外事件，在比较时另行筛选。

### 分支为何出现

一次选择后、下一次选择前，若至少两个新登记的节点都直接引用同一个被选节点，则构成一组。分母是该组所有新登记的直接子节点，分子为后来至少选中过一次的不同子节点。共用其他父句是允许的。选中过的分支按首次返回间隔降序排列，平局优先较早的父步。没有选中过的组按父步顺序列出，不为它们推算等待。该指标只描述观察窗口，会受到运行截止时间影响。

打开已完成的轨迹时，若有结论节点则优先定位到结论。无结论节点时，优先看首次明确干预，否则依次查找全部或部分选过的分支，打开该组首次选中的子节点。无可用分支时回到最近一次选择或末节点。大轨迹可延后计算分支，此时先显示可用记录。点“计算全程统计”再展开“完整证据 → 分支索引与计算方法”查看已识别的组。首次返回间隔无法衡量证明价值。

### 可复核输出

- **当前视图**　“导出 → 统计图 → JSON”保存 `prooftrace/profile-v1`，含范围、聚合方式、各步数值和已计算的分组与定位依据。统计图 SVG 含分段元数据。前缀统计不带未来组和最终结论。
- **单步图解**　“完整证据”里的数学图解可另存 SVG，含完整公式与可见依据。可重建的代入或改写见 `metadata.witness`。棋盘按[可见输入推断或轨迹声明](boards.md)绘制。未识别的结构保留原式和引用，详见[数学图解](semantics.md)。
- **整条记录**　完整单轨可在“导出”中保存 JSONL，内容为按顺序规范化的全部事件和扩展字段。原始证明器输出须另存。交互网页也包含所选轨迹的全程数据，即使当前停在早期步骤。分享前检查公式和元数据。
- **分析工具**　通过[视图订阅接口](observer.md)读取当前焦点和步号。实时显示会合并更新，完整序列以事件流为准。

## Methods in brief

The viewer uses event capabilities. In an interleaved stream, a choice interval ends before the next choice or at the end of the log. New inferences in an interval need not cite the chosen node. A cohort requires at least two new nodes citing that selected node in the interval. Counts cover distinct children selected subsequently. The first return gap counts intervening choices. Ranking within fully or partially revisited cohorts uses the largest observed first gap, breaking ties by earliest parent step. Unobserved gaps remain unknown. This is a descriptive, cutoff-sensitive diagnostic.

The full view opens a reported root when available. Large traces may defer fork analysis until **Compute full profile**. With that analysis available and no root, the viewer prefers an explicit intervention, then the first selected child of a fully or partially revisited cohort, then the last available choice or node. Selecting a bar inspects the first maximum of that bin. A separate choice list supplies no registration history. Proof-only input uses longest-path layers. Green bars identify reported ancestry when references are complete. Evidence is local to the imported trace.

**Between choices** counts registrations and references since the previous selection. The step view counts new registrations after the current selection up to the next choice or visible cursor, including a separate count of direct children. A cursor at the choice itself has no subsequent registrations yet.

Use **Export → Profile → JSON** for statistics in the visible prefix. **Export JSONL** preserves all normalized events from the completed single trace. Interactive HTML also includes the full selected traces. Review sensitive metadata before sharing. [View subscriptions](observer.md) observe the current display and may coalesce events. Playback does not control the solver or verify its proof.
