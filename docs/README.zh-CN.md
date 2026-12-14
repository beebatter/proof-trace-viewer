# Proof Trace

**自动定理证明器下一步选了哪条子句？它最后用上了这条子句吗？** 在浏览器中回放 iProver 和 Vampire 的搜索过程，沿依赖关系回溯最终证明。

[在线体验](https://beebatter.github.io/proof-trace-viewer/?lang=zh) · [观看演示](https://github.com/beebatter/proof-trace-viewer/releases/latest/download/Proof-Trace-Demo.mp4) · [下载离线版](https://github.com/beebatter/proof-trace-viewer/releases/latest) · [English](../README.md)

![iProver 回放：公式与依赖关系](media/iprover-replay.png)

**从过河问题开始：** 两份证明都包含 16 个节点，但按子句结构匹配，只有 12 种公式结构重合。[打开双轨对照](https://beebatter.github.io/proof-trace-viewer/?demo=PUZ047-1&view=compare&match=structure&lang=zh) · [复现分析（英文）](CASE-STUDY.md) · [引用本软件](../CITATION.cff)

**快速体验：** 从 [GitHub Releases](https://github.com/beebatter/proof-trace-viewer/releases/latest) 下载 `Proof-Trace.html`，双击打开，不用装证明器。点「选题」里的 **PUZ047-1 → 对照**，可以沿各自时间线查看 iProver 与 Vampire 的公开轨迹。若要看首次选句分歧，导入同一问题的两份同类型选句记录；不同事件单位不会被强行对齐。

这是独立的搜索轨迹工具，不是 iProver 官方发行版，也不负责独立验证证明。代码用 MIT；公开题目和轨迹的来源见 [样例说明](../examples/recordings/NOTICE.md)。


[搜索演化、决策与证明依赖](exploration.md#中文) · [大图与恢复](scale.md) · [浏览器历史存储](history.md) · [跨平台验收](platforms.md)

[独立运行](live.md) · [Python SDK](producer.md) · [数学图解与扩展](semantics.md) · [接入与适配器](adapters.md) · [事件协议与示例](protocol.md) · [贡献指南](../CONTRIBUTING.md) · [MIT](../LICENSE)

Proof Trace 在本地浏览器中显示证明器如何展开搜索。沿时间轴看它先处理了哪条公式，沿引用箭头查这条公式从何而来。首次打开默认英文，点顶栏 **中文** 或用 `?lang=zh` 切换。

## 选题现场证明

安装 wheel 或从源码目录执行 `python3 -m pip install .`，将交互式 `iproveropt` 或 `vampire` 加到 PATH，然后启动工作台。

```sh
prooftrace workbench --open
```

选证明器，点题名或 **开始运行**。搜索图、选句和公式随进程更新。结束后点 **用 Vampire 对照**，会对同一输入再启动一次 Vampire。**最近结果** 显示当前证明器对相同输入的最后一次运行，点击结果即可重开。回看中间步骤时，顶部保留本次运行的结论。数值和时间线保留原录制的入口。[接入自己的题目、其他证明器和本地 API](workbench.md)。

## 研究工作台

[批量分析与 Python API](analysis.md) · [结构匹配](keys.md) · [实验条件与采集覆盖](audit.md)

双击 **Proof-Trace.html**，或用浏览器打开源码中的 [index.html](../prooftrace/web/index.html)。拖入 JSONL、JSON、CSV 或 TSTP，支持解压的浏览器也可读取 gzip。

- **回放**　空格播放或暂停，← / → 逐步移动。拖动顶部滑块或输入步号，查看截至该步的记录。点“全程”回到完整轨迹。只有证明文件时按节点登记顺序浏览。
- **定位**　全局图的蓝箭头标出当前公式的直接依据所在组。点组内成员看分支，切到逐步视图核对当次公式，再点“公式与变量”追踪变量。
- **核查**　展开“完整证据”查看数学图解、局部引用和原始事件。导入第二条轨迹后可双轨对照。
- **续看**　在单轨页点“保留到本机”，等到显示“已保留”。下次用同一浏览器配置和同一网址打开“记录 → 本机保留”，选择轨迹，回到上次保存的步骤和视图。

首页可直接选 [10 道 TPTP 9.2.1 公开题](../examples/recordings/NOTICE.md)。点数字打开某一证明器的完整记录，点柱子跳到当步，点“原题”下载原始文件。高柱表示这一步处理的子句被最终证明引用。点击列名按选句数或激活数排序。查看轨迹时，点顶栏的“选题”可换题。教学样例仍在“记录”中，导入文件和示例分开管理。

![TPTP 公开案例与可回放记录](media/problem-gallery.png)

示例的“对照”默认比较子句结构。iProver 的选句和 Vampire 的激活属于不同事件，工作台比较两份证明引用的公式，并保留各自的时间线。可用 `?view=examples` 打开列表，用 `?demo=PUZ047-1`、`?demo=PUZ047-1-vampire&step=2&scale=step` 或 `?demo=PUZ047-1&view=compare&match=structure` 直达回放或对照。用 `?lang=en` 切换语言。

![过河题的双轨证明引用对照](media/proof-comparison.png)

[多尺度操作](scales.md) · [指标和导出](research.md) · [棋盘推断与配置](boards.md) · [图解范围](semantics.md) · [订阅当前视图](observer.md)

大轨迹自动将事件、图的邻接关系和选句索引分批写入浏览器磁盘缓存，回看时按需读取。默认缓存是临时的。用 `?persist=1` 自动保留，或用 `?history=memory` 禁用磁盘缓存和保留功能。详见[恢复步骤、资源边界和回看测试](history.md)。

## 从多次运行定位到一步

点 **实验**，筛选题目、证明器、结果，或依次指定左右轨。点最长等待值可回到对应的选择。点标题旁的 ⓘ 核对来源、队列和评分覆盖。面板列出已接收的记录，回放截面只显示当时的搜索图。

**查找决策** 按已收到的选择检索。可用规则名和等待步数、队列规模、排名或分数筛选，也可查看实际干预和结论引用。缺失评分不会算作零。等待从登记起算，到本次选择前为止，期间可能尚未具备出队资格。证明引用为事后回看。点击结果中的步号恢复当时的截面。

**双轨对照** 默认按原文匹配。选择「子句结构」后可忽略支持范围内的变量一致改名和析取文字重排。顶部显示选择覆盖与回退数，原始公式始终保留。展开状态标签核对题目和程序指纹、预算、策略、种子和干预。仅列为实验变量的差异可排除在控制条件外，其他差异或证据缺失会标为探索性。两边事件单位不同时不按步比较。若双方都有完整结论引用，可在证明公式的共有及独有组之间切换，点击编号回看来源。

**批量统计** 可在无浏览器环境使用。显式指定对照关系，支持多个 `--pair`，失败的输入保留错误记录。

```sh
prooftrace analyze examples/path-tstp.jsonl --pair examples/path-iprover.jsonl examples/path-vampire.jsonl --mode structure -o study.json
```

进入 **实验 → 读取分析 JSON** 打开 `study.json`。点击一条记录或一组对照，选择原始文件。工具按原始字节分块核对 SHA-256，与摘要中的节点数、选择数、来源条件及证明根等核对后再载入。文件名相同不能代替校验。建议先将专用日志转换为 v1 JSONL，再用于批量分析。摘要由提交者提供，复核时以重新载入的轨迹为准。

双轨上方的「对照数据」导出本次视图的指标与条件（`prooftrace/comparison-v1`）。它不含完整轨迹，与命令行批量结果（`prooftrace/analysis-v1`）用途不同。分享可回放的对照请用「导出 → 交互网页」，会保留匹配模式。独立报告可用 `?match=structure` 直接选择结构匹配，或用 `?view=experiments` 打开实验概览。

## 数据与分享

**接入自己的数据**。可以直接拖入 [最小 CSV](../examples/graph.csv) 或 [JSON 图](../examples/graph.json)。已有日志时，命令行会识别六类内置格式。自定义 Python 读取器通过显式注册接入，无需修改前端。详见[接入文档](adapters.md)。支持的 TSTP 为子集，原始 iProver 和 Vampire 日志请先走命令行。

**保留数据**　完整单轨可用“导出 → 导出 JSONL”保存规范化事件，包含扩展字段。即使正回看早期步骤，文件也包含整条轨迹。只需当前截面的图或统计时，选择对应的 SVG 或 JSON。

**分享报告**　在发布的单文件版或本机服务中，用“导出 → 交互网页”打包完整单轨或所选双轨，接收方只需浏览器。报告包含全部选中事件及元数据，排除其他记录和示例库。分享前检查隐私。直接打开源码目录的 index.html 时，请用命令行生成报告。

```sh
python3 -m prooftrace formats
python3 -m prooftrace report examples/graph.json -o proof.html
python3 -m prooftrace report examples/path-vampire.jsonl --compare examples/path-iprover.jsonl -o comparison.html
```

**缺失和异常**。没有 finish 的有效事件前缀在网页中标记为不完整，不能当作完整报告导出。缺边时保留已知节点并列出缺少的来源。若缺失发生在结论的引用链上，标记为部分引用。重复编号、循环引用或格式错误会提示位置或相关节点，导入失败不替换之前的记录。图与选择序列分开提交时，只对照选择顺序，不推断各时刻的节点。多次导入可通过“记录”移除不再查看的记录。

## 本地运行

从源码根目录执行 `python3 -m pip install .`，或安装发布的 wheel。运行依赖只有 Python 3.10+ 标准库，网页无需联网。浏览器打开终端打印的地址，默认是 <http://127.0.0.1:8774/>。用 `workbench` 执行证明器。下面的 `serve` 只读，按 Ctrl+C 退出。端口被占用时给命令加 `--port 8775`。

```sh
python3 -m prooftrace serve
```

安装后把 `python3 -m prooftrace` 换成 `prooftrace` 即可。示例题和生成程序在源码包中，内置浏览器示例也包含在 wheel 中。

### 能接入哪些证明器

| 输入 | 命令 | 观察到的事件 |
|---|---|---|
| 已安装的 iProver | `prooftrace run --prover iprover problem.p --serve -o i.jsonl` | 直接连接交互接口，保存真实 given 和公式 |
| 已安装的 Vampire | `prooftrace run --prover vampire problem.p --serve -o v.jsonl` | 启动本机程序，采集新子句及激活，保存一份可回放文件 |
| Vampire 单次运行的标准输出 | `python3 -m prooftrace serve run.log --format vampire` | 只把实际的 active 记录当作激活 |
| iProver Observatory | `python3 -m prooftrace serve events.jsonl --format iprover --follow` | 跟随采集器从头写入的日志，读取 given、队列回执和实际干预 |
| TSTP 最终证明 | `python3 -m prooftrace serve proof.tstp --format tstp` | 显示具名公式和引用，无法恢复选句历史 |
| 支持事件输出的其他程序 | `python3 examples/producer.py \| python3 -m prooftrace serve -` | 实时读取 prooftrace/v1 标准输入。可把管道左侧换成自己的程序 |

公开的 wheel 和源码包不含证明器程序，按需单独安装。可用 `--iprover PATH` 或 `--vampire PATH` 指定程序。运行只接受可信题目。iProver 使用原版交互式超位置推理，保留原生优先队列。Vampire 使用单进程饱和模式。默认时限 20 秒。配置、证明证据、原始诊断与隐私边界见[独立运行](live.md)。

实时跟随时，图展示已收到的节点，焦点停在最近一次选句及当时的公式。一个刷新周期内的多次选择会合并显示，仍可逐步回看。点“暂停跟随”固定画面，后台继续接收。点“跟随最新”恢复。地址加上 `?evidence=1` 可默认展开证据。

### 为其他证明器接入实时视图

Python 用 [TraceWriter](producer.md) 从回调直接写事件。其他语言逐行写 JSON 到标准输出，诊断写入标准错误。`my-prover | prooftrace serve - -o run.jsonl` 同步显示并留存。用 `prooftrace schema` 导出已安装版本的单事件规范，`prooftrace check run.jsonl` 核对事件顺序和引用。

自己的程序只需要按顺序输出四类 JSON 行，分别表示开始、建立节点、确实做出的选择和结束。每次写完刷新输出。可选的 label 用来给原始公式配一条简短说明。请看 [可运行的最小示例](protocol.md) 和 [JSON Schema](../schema/event.schema.json)。日志若只提供最终证明，请用 proof 模式。

同页的分析工具可用 [`window.ProofTraceObserver.subscribe`](observer.md) 订阅已显示的焦点、步号、完整公式和直接依据。快速更新时可能合并多次显示，逐事件分析请读取 JSONL。

```sh
python3 -m prooftrace convert proof.tstp --format tstp -o proof.jsonl
python3 -m prooftrace check proof.jsonl
python3 -m prooftrace serve proof.jsonl
```

输出文件须使用新文件名。check 检查格式、顺序、标识符和计数，同时报告缺失的父节点。求解结果来自证明器，独立的逻辑验算需要另行完成。

## 怎样读这些记录

- 箭头表示一个公式引用了哪些依据。处理顺序由 select 事件决定。编号是求解器的标识符，可能与处理顺序完全不同。激活次数与选句次数没有统一的效率含义。
- 回放按记录到达的顺序展开。日志缓冲、末尾补印的证明和网络轮询都可能影响显示时刻。只有来源提供的 at_ms 才表示来源报告的耗时。
- 全局图按依赖深度和节点类别分组，线宽表示组间引用数。分支图按页列出直接依据和后继。相邻两次选择之间新增的节点和引用只描述这段时间的变化。要核对直接关系，请查该节点的父节点列表。
- 仅当成功结果明确提供 root 且从它可以追溯的所有父节点都存在时，才沿已知父节点逆向标出结论的依据。日志缺漏可能导致图不完整。无法据此断言旁支在搜索过程中没有价值。
- 只有真实的采集器输出才会显示排名、候选数、评分、干预或选择依据。示例的通俗标签由作者对照原题编写。自有轨迹优先展示 label，缺省时显示公式或推理规则，详情保留公式全文。

## 内置示例的来源

[公开题集](../examples/recordings/catalog.json) 的原题来自 TPTP 9.2.1，版权归 Geoff Sutcliffe 与 Christian Suttner 所有。保留原文和出处。求解结果、例外情况和复现方法见[实跑清单](../examples/recordings/NOTICE.md)。每个输入及其两份轨迹均在打包时核对 SHA-256，独立版离线可用。

[小路问题](../examples/path.p) 是为教学写的四条子句，包含结论的否定。三个 JSONL 是同一道题的标准化记录。Vampire 与 iProver 均报告不可满足。前者有 5 次激活，后者有 4 次选句。第三份是 Vampire 单独输出的 TSTP 证明，只有 7 个节点和 6 条引用。两份求解轨迹都保留了原有顺序，显示名称统一为 Garden path。iProver 示例来自带队列采集的原生叠加策略，未使用神经网络。按题目中的 deny_goal 标记反面假设，事件里的文件来源路径已脱敏。其他公式或元数据仍可能包含敏感信息，分享前请自行审查。

[会议示例](../examples/z3_demo.py) 由可选的 z3-solver 生成，[归档](../examples/meetings.jsonl) 记录了生成版本。猫头鹰示例运行 [producer.py](../examples/producer.py)。[样例构建脚本](../tools/samples.py) 还生成一棵 63 站的二叉树，按站号广度优先依次应用 62 条连接规则。超时样例为明确标注的模拟数据。修改教学标签后执行 `python3 tools/samples.py` 再运行测试。生产轨迹请在自己的数据中填写 label 或 [x-reading](protocol.md)。

## 测试与打包

```sh
python3 -B -m unittest discover -s tests
node --test tests/*.test.js
python3 tools/compat_check.py --channel chrome  # 可选，需要 Playwright 与 Chrome
python3 tools/bundle.py dist
python3 -m pip wheel --no-deps -w dist .
```

可选浏览器测试需在独立开发环境安装 Playwright 及 Chromium，运行 `python3 tools/browser_check.py`。如使用已安装的 Chrome，加 `--channel chrome`。构建源码包使用固定清单。发布前请检查清单及内容，避免加入本地日志。

本地服务仅绑定 127.0.0.1。离线 HTML、导出报告和 `serve` 仅供查看。`workbench` 允许本机客户端读取运行记录并启动已注册的证明器，只在可信设备上使用。文件在浏览器内导入，同源页面可以访问本机保留的记录。重要轨迹请另存原始 JSONL。

## 自动定位关键决策

在完整单轨展开“完整证据”，处理顺序下方会标出实际干预，以及后来新生成、又确实被选中的直接后继最多的三条已选公式。点击可回到当时的图。只读最终证明文件时没有选择历史。

把同一问题的两条完整 JSONL 一起拖进来，点 **双轨对照**。两边的选择类型相同才会比较次序。针对相同类型但名称不同的题目，可以先核实题目再点开分析。打开的文件按文件名区分，用左右下拉框指定对照顺序。

- **首次选句分歧卡**并列展示两侧的子句、日志记录的队列与原因，点击即可回到该步。缺失字段明确标注；首处分歧不是因果结论。
- **分岔点**取相同步号第一次按所选规则未匹配的位置。若有实际干预，以最早干预为分支跟踪目标。没有干预记录时，从右轨首次分岔的选择开始探索。仅末尾长短不同不算分岔。
- **路径比较**按步号展示首次再相同、各侧首次独有、累计集合重合度最低点及最长连续相同和不同区间。色带把共同部分分成最多 72 段，每段分别统计同一位置正文相同率和去重正文交并比。对齐区间内两边各自正文无重复时还给出最长保序匹配长度、共有正文的绝对步差中位数。未对齐的额外选择保留在整轮指标中。
- **分支比较**从选中节点沿父子边遍历，按轨内 ID 对后代去重，排除根节点。另一侧取相同正文第一次被选择的节点。根之后新生成且被选的直接后继，按可达后代数找出规模最大的子分支。既有父边可能共享。两侧都有根时，可切换整轮、相同总步数及选根后相同数量的步数。步数边界截至当次 select。整轮的范围取决于输入文件，原始日志若含超时收尾事件，须先按实验定义截断并核对。
- **匹配含义**按选择时公式匹配，缺失时用节点原文。识别到标准注解外壳时提取第三参数，否则以原公式为准。默认去掉外侧空白，保留内部空白、变量名及文字顺序。结构匹配保留重复文字、参数方向及变量共享。推导对照另在同位匹配且直接父句均可追溯的选择中核对规则名和父句正文多重集。匹配不构成逻辑等价判定。节点编号只在各自轨迹中有意义。

![教学样例的首次选句分歧](media/first-divergence-en.png)

这些标记是读取完整轨迹后得到的诊断，不能从标记推断一次选择的独立效用。优化训练、证明验算和未发生选择的模拟均不在其范围内。可用 `node --test tests/turns.test.js` 独立核对识别算法。可选的 `serve --study` 参数可把本机另一份 HTML 案例链接到首页，格式为 `http://127.0.0.1:端口/文件名.html`，路径使用英文、数字、连字符或下划线。

