# Python 接入 · Python producer

安装工具包后，将下列代码保存为 `emit.py`。在自己的证明器中，把各次调用放到相应的真实事件回调里。每次调用都会校验并立即刷新一行 UTF-8 JSON，日志请写到 stderr。

After installing Proof Trace, save this as `emit.py`. In a prover, place each call in the corresponding event callback. Each event is validated and flushed as one UTF-8 JSON line. Send diagnostics to stderr.

```python
from prooftrace import TraceWriter

trace = TraceWriter("My prover", "Example", selection="given")
trace.node("a", "p(X)", role="input", rule="axiom")
trace.select("a", formula="p(a)", queue={"rank": 1, "size": 1})
trace.node("b", "p(a)", role="derived", rule="instance", parents=["a"])
trace.finish("unknown")
```

```sh
python emit.py | python -m prooftrace serve - -o live.jsonl
```

保存并检查同一条轨迹。Save a run for replay and check it locally.

```sh
python emit.py > trace.jsonl
python -m prooftrace check trace.jsonl
python -m prooftrace serve trace.jsonl
```

## 接入约定 · Integration contract

- **开始 / Start**　每次运行创建一个写入器，按事件发生顺序调用。默认标准输出，可传 `stream=` 已打开的 UTF-8 文本文件，文件由调用方关闭。Use one writer per run with a single ordered caller. Pass an open UTF-8 text file as `stream=` to override stdout. The caller owns the stream.
- **编号 / IDs**　每个节点只登记一次，使用字符串编号和完整原式。可后补前提。Register each string ID once with its complete formula. Parents may arrive later.
- **选择 / Choices**　默认 `decision`，也可指定 `given`、`activation`、`none`。每次真实选择调用 `select`，返回从 1 开始的步号。同一编号可重复选择，传入当次的 `formula` 保留版本。只记录实测的 `queue`、`reason` 和 `forced`。Set `selection` to match the observed action. Each `select` returns its one-based step. Repeated IDs may carry different formulas. Omit unobserved fields.
- **最终证明 / Proof only**　只有最终证明时设置 `mode="proof"`，自动使用 `selection="none"`，跳过所有 `select`。For a proof without search history, use `mode="proof"` and omit selections.
- **扩展 / Metadata**　各事件可选填耗时 `at_ms`、扩展元数据 `extensions={"x-lab": {"trial": 1}}`。绝对值超过 9007199254740991 的整数编号请写成字符串。Every event accepts optional elapsed milliseconds and JSON metadata with `x-` keys. Encode large integer identifiers as strings to preserve precision.
- **结束 / Finish**　仅在取得结果后显式调用 `finish(status, root=...)`，返回结构检查摘要。缺少结束事件的记录为未完成。校验或输出失败后停止使用该写入器。Only `finish` emits the reported status and returns a structural summary. The root ID is optional. An interruption leaves the run incomplete. Discard the writer after a validation or output failure.

[可运行的搜索循环 · Search loop](../examples/producer.py) · [协议与状态值 · Wire protocol and statuses](protocol.md) · [其他语言与已有日志 · Other languages and existing logs](adapters.md)
