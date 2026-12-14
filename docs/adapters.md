# 把自己的证明接入 Proof Trace

[直接运行 iProver 或 Vampire](live.md) · [从证明器回调写事件](producer.md) · [协议版本](protocol.md)

先看手里有哪些记录。如果只有最后的推导，导入节点和前提关系即可。如果还保存了证明器每次实际选中的公式，可以在图上回放这些决定。需要边跑边看时，直接发送 [prooftrace/v1 四种事件](protocol.md)。

## 本地使用

以下示例在项目根目录运行。安装后可将 `python3 -m prooftrace` 简写为 `prooftrace`。

```sh
python3 -m prooftrace formats
python3 -m prooftrace check examples/path-tstp.jsonl
python3 -m prooftrace serve examples/path-tstp.jsonl
python3 -m prooftrace convert examples/graph.json -o graph.jsonl
python3 -m prooftrace report examples/graph.json -o graph.html
python3 -m prooftrace report examples/path-iprover.jsonl --compare examples/path-vampire.jsonl -o compare.html
python3 examples/producer.py | python3 -m prooftrace serve -
```

`check`、`convert`、`serve` 和 `report` 按内容识别内置格式。用 `--format tstp` 等选项可明确指定。`report --compare` 会独立识别第二个文件，也可用 `--compare-format csv` 等选项指定。两份报告数据完整嵌入 HTML，分享前检查公式及元数据。

文件统一使用 UTF-8，可带 BOM。磁盘输入文件以 `.gz` 结尾时自动解压。`-` 代表未压缩的标准输入，双轨比较时只能用一次。`serve file.jsonl --follow` 从头跟读追加写入的普通 JSONL 或 iProver 日志，每条记录需换行并及时刷新。`--title` 为第一个文件的缺省题名提供值，已有的题名随记录保留。

| `--format` | 输入 | 能看到什么 |
| --- | --- | --- |
| `jsonl` | [v1 事件流](protocol.md) | 注册、选择、结果按生产顺序到达 |
| `json` | 下方图对象或完整 v1 事件数组 | 图对象先展示所有节点，再按给定顺序选择。事件数组保留原始顺序 |
| `csv` | 下方表格 | 推导结构，不产生选择和结论 |
| `tstp` | 带注解的 cnf、fof、tff、tcf 或 thf 及 SZS | 具名推导和证明器报告的状态。不会访问 include 或 file 所指文件 |
| `vampire` | 单次 Vampire 普通日志 | 仅 `[SA] active` 产生选择。若要显示搜索过程，请开启 show_active、show_new、show_passive |
| `iprover` | Observatory 的 events.jsonl | 仅 `given` 产生选择，保留可确认的队列和干预信息 |

若日志有很长的自定义前缀或只有 SZS 状态，建议指定格式。自动探测最多检查开头 4096 行或累计 4 MiB 后的行边界。只有 SZS 状态时默认按 TSTP 解释。实时或超大记录优先使用 JSONL。JSON 文档需完整读入内存。

## 一个最小图

将下列文本存成 `graph.json`。两个前提都指向结论。只有一次选择记录，所以回放只展示一步。

```json
{
  "problem": "Pip 是动物吗？",
  "prover": "Rules",
  "nodes": [
    {"id": 1, "formula": "owl(pip)", "label": "Pip 是猫头鹰"},
    {"id": 2, "formula": "owl(X) => animal(X)", "label": "猫头鹰都是动物"},
    {"id": 3, "formula": "animal(pip)", "parents": [1, 2], "rule": "apply"}
  ],
  "selections": [
    {"id": 1, "step": 1, "queue": {"name": "FIFO", "rank": 1, "size": 2}}
  ],
  "status": "proved",
  "root": 3
}
```

- `nodes` 为非空数组。每个节点至少有 `id` 和完整的 `formula`。编号可用非空字符串或绝对值不超过 9007199254740991 的整数，统一转成字符串。`1` 与 `"1"` 视作同一编号。更长的编号、含前导零的编号请用字符串。
- `parents` 缺省为空。没有父节点时 `role`、`rule` 都默认为 `input`，有父节点时分别为 `derived`、`inference`。可用 `role: "goal"` 标记目标，或用 `"contradiction"` 标记矛盾。`label` 可填易读的短说明，`at_ms` 可填经过的毫秒数。
- `selections` 缺省或为空时展示静态图。非空时 `selection` 默认为 `decision`，也支持 `given`、`activation`。`step` 省略时依数组顺序从 1 编号，显式填写时必须连续。选中节点必须存在。只填真实观测到的 `queue`、`forced`、`reason`、`formula`、`at_ms`。
- 当图和选择序列分开提交时，读取器在 `start` 中写入 `"x-order": "separate"`。可以看到选句顺序，但无法从两个数组还原每一步究竟已有多少节点。若要保留这些交错时序，请按发生顺序输出 v1 事件流或事件数组。
- `status` 缺省为 `unknown`。`root` 应指向已知节点。空子句、图中最后一行和图的连接方式都不能单独确认一次证明成功。图格式仅映射已定义的字段。需要原样保存扩展元数据时使用 v1。
- 缺少父节点时保留图并报告 `missing_parents`。自引用、间接循环、重复编号、选句跳步、未知根节点等会报错。前提可以后到，最后检查是否缺失。

## 只有表格时

```csv
id,formula,parents,rule,role,label
1,owl(pip),,fact,input,Pip 是猫头鹰
2,owl(X) => animal(X),,rule,input,猫头鹰都是动物
3,animal(pip),1|2,apply,derived,Pip 是动物
```

表头至少包含小写 `id`、`formula`。其余四列可省略，多余列忽略。`parents` 用竖线分隔编号。公式含逗号、换行或双引号时用双引号包裹，内部双引号写两次。公式原文保留，其余列去除外层空白。若编号含竖线请使用 JSON。Python 读取器每个 CSV 字段至少支持 16,777,216 个字符。

## 接入新的本地格式

最容易跨语言复用的方式是直接输出 v1。如果已有独立日志格式，也可以在自己的 Python 入口中显式注册读取函数。以下示例接收每行一条公式的纯文本，保留物理行号作为节点编号。它没有父边或选句信息。

```python
from prooftrace.adapters.registry import register
from prooftrace.__main__ import main

def formulas(lines, title):
    yield dict(type="start", schema="prooftrace/v1", prover="Lab",
               problem=title, mode="proof", selection="none")
    count = 0
    for n, line in enumerate(lines, 1):
        if line.strip():
            count += 1
            yield dict(type="node", id=str(n), formula=line.rstrip("\r\n"),
                       parents=[], rule="input", role="input")
    if not count:
        raise ValueError("no formulas")
    yield dict(type="finish", status="unknown")

if __name__ == "__main__":
    register("lab", formulas, description="One formula per line")
    raise SystemExit(main())
```

保存为 `lab_viewer.py` 后运行 `python3 lab_viewer.py check --format lab formulas.txt`。也可以把 `check` 换成 `serve`。注册仅对当前 Python 进程有效，启动工作线程前调用一次，重名会报错。`formats()` 返回可用名称和说明的快照。第三方读取器要求显式指定 `--format`，文件内容不能触发模块导入。只运行自己信任的 Python 代码。

在库中使用时将 `prooftrace.protocol.convert(fmt, lines, title)` 交给 `validated(events, audit)` 并迭代到结束，`audit` 为 `Check()` 实例。`audit.summary()` 查看统计，`audit.missing` 查看缺失前提的具体编号。检查覆盖结构和记录一致性，数学结论仍需独立验算。

`check`、`convert` 和 `report` 在正常结束时返回 0，记录报告 `error` 时返回 1，输入或参数错误时返回 2。`unknown` 和 `timeout` 是有效记录的可能结果。若适配器能把失败转成以 `error` 结束的完整事件流，`report` 仍会保存诊断页。流式转换中途出错时输出可能只有前缀，使用前检查退出码。

## 在 Python 脚本里生成报告

```python
from pathlib import Path
from prooftrace import save_report
from prooftrace.protocol import decode

def events(name):
    with Path(name).open(encoding="utf-8") as data:
        yield from decode(data)

save_report(events("examples/path-vampire.jsonl"), "review.html",
            compare_with=events("examples/path-iprover.jsonl"))
```

省略 `compare_with` 即可保存单份记录。目标文件必须尚不存在。离线网页保留全部输入事件及扩展字段。大图需要足够内存，持续观察运行时优先使用 `serve`。

## 读取 Z3 的最终证明

Z3Py 桥接器按证明项的身份合并共享前提，用公式的 S 表达式保存结论，要求最外层结论为 false。仅支持含显式布尔结论的证明项，遇到不支持的项会报错。它不会从证明顺序反推求解期间的搜索。只有取得 unsat 并生成证明时才能传入 `solver.proof()`。可满足、未知等状态请通过事件协议记录实际结果。

```sh
python3 -m pip install z3-solver
python3 -m examples.z3_demo | python3 -m prooftrace report - -o meeting.html
```

```python
from prooftrace import save_report
from prooftrace.z3proof import from_z3
from examples.z3_demo import meeting

save_report(meeting(), "meeting-review.html")
# 对于已配置 proof=True 且已返回 unsat 的求解器
# save_report(from_z3(solver.proof(), "My problem"), "z3-proof.html")
```

