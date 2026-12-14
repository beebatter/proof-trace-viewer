# 多尺度搜索空间

切换尺度时保留同一焦点。**事件位置**决定已显示到哪里，**焦点**决定要检查哪条公式。一个节点可被多次选择，用步号区分各次记录。

| 目的 | 操作 |
| --- | --- |
| 观察搜索展开 | 拖动顶部滑块、输入步号或按 ← / →。空格播放或暂停，倍速只改变本地阅读节奏。键盘焦点需在控件外。 |
| 在全图中查一次选择 | 点“全程”，在图上的搜索框输入 `#步号`。也可直接输入原始节点编号。搜索只查可见范围。 |
| 核对当时已有的节点 | 点“选中时刻”回到该事件。展开“完整证据”，拖动“原始事件”查看两次选择之间逐笔登记的内容。 |
| 跟随实时输入 | “暂停跟随”固定当前画面，后台继续收集。点“跟随最新”恢复。实时画面可合并更新。 |

用“返回”撤回尺度面板内的上一次定位。同页的研究工具可[订阅当前视图](observer.md)。

## 从全图读到变量

1. **全局**　D1 是没有已知前提的节点。其余节点的深度为已知直接前提的最大深度加一。横向按连续层分组，纵向将同列的非空组分开。颜色表示分组，数字表示节点数。粗线对应更多直接引用，线宽按对数缩放。深蓝填充标出焦点组。蓝箭头从含有直接依据的组指向焦点组，同组依据另计。点分组，在成员列表查找编号或公式。放大后可以拖动平移，也可以用 Ctrl 或 Command 配合滚轮围绕指针缩放。
2. **分支**　左侧为直接依据，右侧为直接后继。可翻页查看，点任一节点将它移到中心。点中央节点查看原式。若已识别同源分支，可直接切换同组后继。分组、排序和截断见[统计口径](research.md)。
3. **逐次选句、激活或决策**　核对完整公式、规则和来源报告的队列数据。若本次公式与登记原式不同，可展开“对照登记原式”。只有证明图时按文件顺序逐个浏览节点。若图和选择列表分别提交，图是静态引用，生成时序未知。
4. **公式与变量**　A、B 等表示不同前提，C 表示当前句。单击变量观察本句出现位置，蓝框是整句匹配支持的跨句对应。红色表示可消去的文字，橙色表示匹配结构中的参数差异。比较支持部分一阶子句和无绑定的前缀项。可重建的归结、整句代入或等式替换仅提供一种解释。遇到不支持的语法、缺失前提或无法完成核对时，保留原式。紧凑结构图至多展开八个前提，其他前提可在“查看完整原式”读取。

## 复核与分享

- 成员分类优先顺序为输入与目标、已报告结论的非输入依据、已选推论、其余推论。只有来源报告成功、存在结论节点且引用完整无环时才单独标出结论依据。分组互斥，组内的选择和依据计数允许重叠。
- 每个已知父子对计一次。图中跨组连线权重之和加上组内引用数等于已解析引用数。缺失的引用单独报告。只有聚合图使用压缩的深度，原始引用和成员没有被抽样。
- 在“导出”选择全局图 SVG 或 JSON。二者都含分组、引用权重与当前依据来源组 `focusSources`，JSON 另含每组全部 ID。分支 SVG 记录当前页的节点和直接依据、后继总数。整轨 JSONL 及交互网页的范围见[导出说明](research.md)。
- 链接参数 `scale` 支持 `global`、`branch`、`step`、`formula`。用 `?choice=5&scale=step` 保留全图回看第 5 步，用 `?step=5&scale=global` 检查当时的可见前缀。没有选择事件的记录请用 `node`。深链接只对同一份记录有意义。
- 本地文件、压缩报告、标准输入流使用同一事件模型。核验命令为 `node --test tests/*.test.js`、`python -m unittest discover -s tests` 和 `python tools/scale_check.py --channel chrome`。最后一项需要 Playwright 和 Chrome。

## Data model

The playback bar sets the visible event prefix. In **Full trace**, enter `#` followed by a choice number in the graph search box to focus that occurrence while retaining later links. **At choice** returns to its event. Under **Evidence**, the **Raw event** slider also visits registrations between choices. Each scale keeps the same focus. Blue arrows connect groups containing direct premises to the focus group. Inspect **Branches** for individual references. A prefix never projects a completed proof onto an earlier state. Separate graph and choice inputs retain their static topology. Proof-only records expose file order and dependencies.

The overview exports `prooftrace/space-v1` JSON with exclusive tile membership, overlapping selection and support counts, internal references, weighted cross-tile links, direct parent groups (`focusSources`) and unresolved references. Branch SVG metadata includes the currently displayed neighborhood. A reconstructed substitution is one syntactically supported witness. It does not establish the exact operation used by a solver.
