# Connect a prover · 接入证明器

Stream UTF-8 JSON Lines from any language, or use the [Python writer](producer.md).
To check the [example](../examples/producer.py) from the source tree, run

```sh
python3 examples/producer.py | python3 -m prooftrace check -
python3 examples/producer.py | python3 -m prooftrace serve -
```

The first command checks 13 events with 7 nodes, 6 edges and 4 selections.
The second prints a local URL. Open it to inspect the run. Stop with Ctrl+C.
Replace the producer on the left with your own program. To replay a saved
stream, use `python3 -m prooftrace serve trace.jsonl`.

## Four events

Write one JSON object per line to stdout and flush after each event.
Send diagnostics to stderr. The following is a complete minimal run.

```jsonl
{"type":"start","schema":"prooftrace/v1","prover":"Example","problem":"Is p true?","mode":"search","selection":"given"}
{"type":"node","id":"a","formula":"p","parents":[],"role":"input","rule":"fact"}
{"type":"select","id":"a","step":1,"queue":{"name":"FIFO","size":1,"rank":1}}
{"type":"finish","status":"proved","root":"a"}
```

| Event | When to emit | Fields |
| --- | --- | --- |
| `start` | Once, first | Set `schema` to `prooftrace/v1`. Name the `prover` and `problem`. Choose `mode` and `selection` below. |
| `node` | Once per new formula ID | Include a unique string `id`, full `formula`, `parents` as IDs, `rule`, and `role` of `input`, `goal`, `derived` or `contradiction`. A short `label` is optional. |
| `select` | At the recorded choice | Reference an existing `id`. Count every selection consecutively with integer `step` starting at 1. Optional fields include `formula`, `reason`, boolean `forced` and `queue`. |
| `finish` | Once, last | Give the reported `status`. Optionally add a known node ID as `root` and a short string as `detail`. |

- Use `mode: "search"` for observed runs. Use `selection: "given"` for a clause picked from a pool, `"activation"` for entry into the active set, `"decision"` for another observed choice, or `"none"` when choices are unavailable. For a final proof alone, use `mode: "proof"` with `selection: "none"`. Omit all `select` events when selection is `"none"`.
- Use `parents: []` for leaves. Parents may arrive later. Self references are invalid. The checker reports unresolved IDs as `missing_parents`.
- Report only observed queue fields. `name` identifies the queue, `size` counts candidates before removal, `rank` starts at 1 and cannot exceed `size`, and `score` is the prover's numeric value. Set `forced: true` only for a choice actually overridden.
- Any event can carry `at_ms`, a nonnegative elapsed time in milliseconds. Stream order determines playback order. Use finite numbers and nonblank strings, except that `detail` may be empty. Omit unknown fields instead of writing `null`. Prefix custom metadata with `x-` for portability.
- Valid statuses are `proved`, `unsatisfiable`, `satisfiable`, `timeout`, `unknown`, `error` and `cancelled`. A missing finish means an incomplete trace. The checker validates trace structure only. A proof claim still needs independent verification.

## Compatibility and validation

The protocol identifier is independent of the viewer release. Producers write
`"schema":"prooftrace/v1"` on the first event. Omit it later or repeat the exact
value. An unsupported version, a changed declaration or a new event type fails
validation. Keep optional metadata in `x-` fields. Existing unprefixed additions
are retained in v1 JSONL exports. Adding required fields, redefining an existing
field or changing event order semantics requires a new protocol version.

| Check | Scope |
|---|---|
| `prooftrace schema` | Print the installed [Draft 2020-12 schema](../schema/event.schema.json) for **one event**. Available offline via `prooftrace.protocol.event_schema()`. |
| `prooftrace check trace.jsonl` | Check the **whole stream**, including event order, unique node IDs, cycles, consecutive steps, known selections and roots, rank ≤ size and a final outcome. Unresolved parents are counted and reported. |
| Browser import | The same run checks apply. For interrupted files the viewer may preview a prefix with nodes, labels the missing finish and disables complete-run export. |

Use unique keys, UTF-8 Unicode strings and standard JSON numbers. The integer
fields `step`, `queue.size` and `queue.rank` accept values 1 to 9007199254740991
inclusive. Integral values such as `1.0` are valid. Booleans and numeric strings
are invalid in numeric fields. Timestamps and scores use finite binary64 values.
Give every `x-` field a nonblank suffix. Within those fields, including nested
objects, keep numbers in the range ±9007199254740991. Use strings for larger
numbers, exact identifiers or precision beyond binary64. Do not
rely on preservation of numeric spellings, whitespace around JSON or object key
order. Formula string contents are preserved.

For older v1 logs, run `prooftrace check` directly. Use
`prooftrace convert old.json -o copy.jsonl` for a v1 event array. Keep the
original. If a producer changes semantics or uses another version, provide an
[explicit adapter](adapters.md) with a documented mapping and verify the new
trace. Never guess missing choices or rename an unknown version to v1. Review
paths, formulas and metadata before sharing.

## 中文快速接入

可在证明器回调中使用 [Python 写入器](producer.md)，其他语言直接输出 UTF-8 JSON 行。已有的证明器若能按上述格式输出事件，可运行
`./my-prover | python3 -m prooftrace serve -`。也可以用
`python3 -m prooftrace serve trace.jsonl --follow` 从头跟读正在写入的文件。

1. 开始时发送一条 `start`，说明证明器、题目和记录类型。每行写一个 UTF-8 JSON 对象并立即刷新，普通日志写入标准错误。
2. 新公式出现时发送 `node`，保留完整公式、唯一编号、父节点、推导规则和角色。没有父节点时写空数组。
3. 实际选中时发送 `select`，引用已出现的节点，步号从 1 连续递增。队列大小、排名、评分和干预只填真实观测值。只有最终证明时用 `mode: "proof"` 和 `selection: "none"`，省略选句事件。
4. 结束时发送一条 `finish`，写明证明器报告的结果。缺少结束事件表示记录不完整。格式检查不能替代独立验算。分享前请检查公式、路径及附加信息。

### 兼容与迁移

- 工具版本与协议版本独立。旧版 `prooftrace/v1` 日志直接使用。首条声明版本，后续事件如重复声明则须相同。新增可选信息使用 `x-` 前缀。改变必需字段、原有语义或事件顺序约定需要新协议版本。
- 步数、候选数量、排名均为 1 到 9007199254740991 的整数，允许 `1.0`，不接受布尔值或数字字符串。编号使用字符串。耗时与评分使用有限双精度数。
- `x-` 后须有非空名称。扩展字段及其嵌套数据中的数值绝对值不得超过 9007199254740991，超限整数或高精度小数请用字符串保存。
- `prooftrace schema` 输出单条事件的 JSON Schema。`prooftrace check trace.jsonl` 另查全程顺序、重复编号、循环、引用、排名与队列大小，报告缺失前提数。网页允许预览未结束的片段，禁用完整导出。
- 已有 v1 数组可用 `prooftrace convert old.json -o copy.jsonl` 转成逐行记录。未知版本或中途改版会报错。保留原件，按实际语义编写[适配器](adapters.md)并核对转换结果，避免直接替换版本号。

## Portable explanations · 可选讲解

For plain-language displays, set a node's `label` or supply `x-reading` on v1 events. Each field can be a string or a two-item array in Chinese and English order. A start accepts `title`, `intro`, `category`. A node accepts `label`, `story` and a display-only `role` of `goal` for an input assumption. A select can translate its `reason`. A finish accepts `result` and a pairwise `summary`. Annotations are supplied by the producer. Original event fields remain in the export.

```jsonl
{"type":"start","schema":"prooftrace/v1","prover":"Lab","problem":"Pip","mode":"proof","selection":"none","x-reading":{"title":["皮皮是鸟吗？","Is Pip a bird?"]}}
{"type":"node","id":"p","formula":"owl(pip)","rule":"fact","role":"input","parents":[],"x-reading":{"label":["皮皮是猫头鹰","Pip is an owl"]}}
{"type":"node","id":"r","formula":"forall X. owl(X) -> bird(X)","rule":"fact","role":"input","parents":[],"label":"Owls are birds"}
{"type":"node","id":"b","formula":"bird(pip)","rule":"forward chaining","role":"derived","parents":["p","r"]}
{"type":"finish","status":"proved","root":"b","x-reading":{"result":["皮皮是鸟。","Pip is a bird."]}}
```

在 v1 的事件中加上 `x-reading` 即可提供讲解。上述数组按中文、英文排列，也可只写一段文字。标注属于作者的解读，原始公式及记录仍可查看。在 JSON 图中单独提交选择列表时，适配器会写入 `"x-order":"separate"`。这表示无法根据事件位置还原选句当时的图，也无法计算相同后续步数内产生的分支。
