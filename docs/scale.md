# 大图与恢复 · Large traces and recovery

常驻采集建议把原始事件追加到 UTF-8 JSONL，末尾每条以换行提交。浏览器可晚于数据源启动。以下命令在文件创建后执行。

```sh
prooftrace serve search.jsonl --format jsonl --follow --port 8774
```

打开终端显示的地址。输入中断时，页面停在最后一条完整记录。网络恢复后会自动续传。需要关闭浏览器时，先点 **保留到本机**，等到显示 **已保留**。服务进程中断时，用同一条命令和同一端口重新读取完整日志。服务重建到已读位置后，页面会核对前缀，核对成功才继续。如提示来源冲突，请核对输入。

| 情况 | 行为 |
|---|---|
| HTTP 断开 | 按已提交的事件数重试，保留已画的图与暂停位置 |
| 服务重新启动 | 核对规范化 JSONL 的 SHA-256 前缀。此前缀要求字节相同，包括成员顺序 |
| 文件被原子替换 | 核对已提交的完整原始字节前缀，重新读取未完成行。截断到已提交位置之前会停止 |
| 原文件原地更新 | 只支持追加，定期检查开头与读取位置附近的字节，无法保证发现任意中段覆写 |
| 刷新或关闭浏览器 | 用同一浏览器配置打开原网址，从“记录 → 本机保留”恢复上次提交的进度。未保留的轨迹需从头读入 |
| 证明器退出 | 保留已落盘事件。恢复求解器内部搜索状态需要证明器自身的检查点 |

向标准输入投递时，可用 `prooftrace serve - -o saved.jsonl` 同时录制。若希望服务关闭期间也能继续写入，请由证明器独立写日志并用上面的文件跟读方式。原始流和录制输出应使用不同文件。跟读请使用未压缩文件，归档后可用 `prooftrace report saved.jsonl --compress -o report.html`。

## 资源边界

- 父节点先到时，按事件维护深度、连通分量、分组和引用权重。每次移动仅更新相交的记录。点击分组或导出成员时再枚举节点。回看不会把后续选句计入历史。
- 浏览器逐条收录，屏幕按刷新节奏合并显示。选择步号可以回到被合并的动作。结束时如有超过 32,768 个节点或动作，可点「计算全程统计」生成额外分支统计。前向引用、完整结论依据、手动统计或大跨度跳转可能触发全量遍历。
- 服务端索引超过内存批次后使用临时 SQLite。HTTP 回放正文存在临时文件中，另存事件偏移和分段摘要。请为临时文件、录制日志和浏览器站点数据预留空间。
- 浏览器将事件、邻接关系和选句索引分页写入 IndexedDB。回看按需读取。节点目录、引用指针和选择摘要仍随图增长。重新打开保留的轨迹时，先校验事件页并重建索引。详见[历史存储](history.md)。
- 可选 `prooftrace run --wall-clock` 在 start 中写入 `x-start-unix-ms`。用同机时钟与选句的 `at_ms` 相加可以估算采集到显示的耗时。它会暴露本次运行的实际时间，默认关闭。

## 压力测试 · Repeatable soak test

在解压后的源码目录中运行。Playwright 只用于测试，Windows 测量进程内存时另需 psutil。输出目录必须是新目录。使用已安装的 Chrome 或用 `--channel chromium` 选择由 Playwright 安装的浏览器。

```sh
python -m pip install playwright psutil
python tools/soak_check.py run1 --nodes 1000000 --seconds 360
```

要单独观察固定图上持续选句的开销，可以先生成百万节点，再重复选中已有节点。下面的两小时测试按五分钟窗口记录内存和延迟。`--restart` 会保留本次实时轨迹、退出浏览器、停止采集服务，再从同源空白查看器离线核对图和公式。还可以[独立检查翻步与导出](history.md#验证--reproduction)。

```sh
python tools/soak_check.py long-run --nodes 1000000 --seconds 90 --hold 7110 --hold-rate 250 --window 300 --restart
```

The generator writes a synthetic multi-parent DAG at the requested pace. It never starts a prover. Keep the tab visible. The test cycles through four linked views with evidence expanded, takes the browser offline during ingestion and verifies final node, edge and selection counts, cursor, focus and sampled views. The second command targets two hours of input. It grows the graph for 90 seconds, then repeats 250 choices per second over a fixed set of nodes. Compare successive hold windows separately from graph growth. With `--restart`, a fresh browser opens the retained trace offline after the server stops. Run additional [browser restart checks](history.md#browser-history-storage) and [platform checks](platforms.md) separately.

| Output | Meaning |
|---|---|
| trace.jsonl, screen.png | Source events saved by the CLI and final browser screenshot |
| metrics.json | Summary, browser version, elapsed seconds, reconnects and sampled memory peaks |
| progress.json, windows.jsonl | Latest status and per-window phase, memory medians, visible frame counts and latency quantiles |
| reopen.json | Optional fresh process IDs, restore time and exact graph and formula comparison |
| meter.json.gz | Packet, producer, visible animation frame and memory observations |
| packet_ms | Response body available to first visible requestAnimationFrame covering its last event |
| writer_ms | Start of writing a batch through its covering frame, including backpressure and disconnection |
| writer_online_ms | Same metric excluding batches begun during forced offline time. Includes later catch-up |
| server, renderers | Sampled RSS in MiB for the collector and the sum across renderer processes of the dedicated browser. Shared pages may be counted more than once |
| heap, backing | JS heap and backing storage from the active target. These overlap process memory |

Frames are observations before paint. Timing excludes panel scan-out. Reaching a later step covers earlier events in the model but does not show each step separately. Use the saved JSONL to audit individual decisions. Long captures need disk space for the server spool, output and browser storage. Events, adjacency and selection indexes are paged to IndexedDB. Node directories and summaries still grow with the graph.

For restart recovery, keep writing newline-terminated UTF-8 JSONL independently of the viewer. Reissue the same serve command on the same port with the complete original prefix. An open page retains its cursor during reconnects. To resume after closing the browser, select **Keep locally** before closing and reopen the saved trace under **Records** on the same origin. The viewer rebuilds indexes from saved events, waits for the server to catch up and rejects prefix mismatches. Same-file writes must be append-only. An atomic file replacement must preserve all committed bytes. Viewer recovery cannot resume a terminated solver.
