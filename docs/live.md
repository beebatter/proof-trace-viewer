# 独立接入 · Standalone capture

从题目列表点击运行请用 [workbench](workbench.md)。本页说明如何从终端采集一次运行或接收外部事件流。
To run from the problem picker, see [workbench](workbench.md#english).

Python 3.10+，从解压的源码目录安装。也可以把最后一行的点替换为下载的 wheel 路径。运行时只使用标准库。求解器需单独安装，使用可信输入。

From the extracted source directory, install in a new environment. You can substitute the local wheel for the dot. The viewer uses the Python standard library. Supply your own solver and trusted input.

```sh
python3 -m venv env
. env/bin/activate
python -m pip install .
```

| 来源 / Source | 实时查看并保存 / Watch and record |
|---|---|
| iProver | `prooftrace run --prover iprover problem.p --serve -o i.jsonl` |
| Vampire | `prooftrace run --prover vampire problem.p --serve -o v.jsonl` |
| Any v1 writer | `my-prover problem.p \| prooftrace serve - -o run.jsonl` |
| Existing iProver Observatory journal | `prooftrace serve events.jsonl --format iprover --follow -o imported.jsonl` |

打开终端打印的本机地址。默认 20 秒，`--seconds N` 设置求解预算。多个窗口可用 `--port 0` 自动分配端口。浏览器刷新不会重启求解器。完成后可按 Ctrl+C 关闭查看器。批处理时省略 `--serve`。输出文件只允许新建，`.gz` 自动压缩。

Open the printed loopback URL. Use `--port 0` for a free port and `--seconds N` for a solver budget in seconds (default 20). Ctrl+C stops the viewer. Omit `--serve` for batch use. Output files must be new. A .gz suffix enables compression.

## iProver

安装带交互接口的 iproveropt，加入 PATH 或改用 `prooftrace run --iprover /path/to/iproveropt problem.p -o i.jsonl`。无需 Observatory、模型、打过补丁的队列或常驻服务。若题目依赖外部子句化工具、include 或 TPTP 路径，仍需按原证明器要求提供。原生日志文件格式与本地套接字消息不同。

The collector implements the interactive protocol of iProver 3.9.3. Set `--iprover PATH` if iproveropt is outside PATH. It launches a single superposition run with native priority queues, no schedule, no preprocessing, no instantiation or resolution, and the solver's own proof output. This explicit profile differs from portfolio mode. An ephemeral listener on 127.0.0.1 handles registrations, score requests and proof messages. It returns constant zero scores to complete the handshake and never picks a clause. No queue patch, separate agent or repository files are required. Include paths and any external clausifier remain solver prerequisites.

只有 given_clause 产生选句。用登记的完整语句恢复原式，仅清除 file 来源路径。原始接口没有队列排名、完整候选快照或干预回执。带这些信息的历史工作台日志仍可单独导入。成功反证要求套接字与 stdout 状态一致、闭合的证明区块、相符的证明 ID 和可追溯的空子句。缺证据保留 unknown。

Only given_clause advances the step. The full registered statement is preserved with file-source paths redacted. No rank, full queue or intervention is inferred. For refutations, require matching socket and stdout outcomes, a delimited proof with matching IDs and a reachable contradiction. Incomplete evidence remains unknown.

## Vampire

使用 `vampire` 或 `--vampire PATH`。已支持 5.1.0 的单进程饱和日志。关闭 AVATAR，开启 new、passive、active 和普通证明输出。只将 active 记为激活。若激活时文字顺序变化，原始登记和选中公式均保留。日志缓冲会影响观察时间。

Use Vampire 5.1.0 single-process saturation with AVATAR off, show_new, show_passive, show_active and plain proof records. Only active records count. Activation can reorder literals. The event retains that formula version. Stdout buffering affects receipt times.

## 核验 / Verify

```sh
prooftrace check i.jsonl
prooftrace check v.jsonl
prooftrace report i.jsonl --compare v.jsonl --compress -o pair.html
prooftrace schema > event.schema.json
```

两个证明器的步号只代表各自的记录顺序。跨证明器并排查看时不把同一步或相似文本当成等价推理。check 验证结构、引用和顺序，求解器报告的结论仍需单独验算。录制时可指定 `--raw private.log`，iProver 保存收发帧及最终进程信息，Vampire 保存原始 stdout。原始诊断可能含路径和未脱敏文本，分享前检查。网页仅绑定本机，同机其他用户可能读取轨迹。

Step numbers are local to each solver. A matching index or similar printed formula does not establish logical equivalence. The checker validates structure and ordering. Solver verdicts are not independently certified. Optional `--raw private.log` captures iProver messages and exit metadata or Vampire stdout. It may contain private paths and source text. Review all exports before sharing. Other users of this machine may see a local server.

[Python SDK](producer.md) · [Other languages and v1](protocol.md) · [Log adapters](adapters.md)

## 连续传输 / Streaming

实时查看器使用同一个 `GET /events` 游标接口。支持连续传输时，一次请求可以接收多页，减少长时间运行的请求数量。旧服务返回普通 JSONL 页时，查看器自动沿用逐页读取。要单独验证旧接口可在查看器地址添加 `?transport=pages`。证明器仍然只需要写入 `prooftrace/v1` 事件。

The viewer negotiates `Accept: application/x-prooftrace-stream` on the existing event URL. A matching response contains successive UTF-8 pages. Each has one JSON metadata line, zero or more unmodified JSONL event lines and an empty line. The metadata adds the digest `prefix` at the new cursor and a boolean `last` marking the last page of this HTTP response. Only `done` ends the trace. The server rotates connections at page boundaries after about a minute or 8 MiB. A partial page is discarded before retrying from the last committed cursor and digest. A different prefix stops the merge. Ordinary page responses retain their previous headers and format.

The optional window event `prooftrace:page` records the initial and final event counts (`from`, `next`) and local receipt time of the chunk completing each streamed page (`receivedMs`, milliseconds since epoch). These counters include no formulas. They measure browser input, not proof search time.
