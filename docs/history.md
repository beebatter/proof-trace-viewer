# 浏览器历史存储

[English](#browser-history-storage) · [大图与断流恢复](scale.md)

## 关闭后接着看

1. 在单轨页点 **保留到本机**，等到显示 **已保留**。悬停可查看已保存的事件数。网址加 `?persist=1` 可自动保留本页打开的轨迹，内置示例除外。已有查询参数时用 `&persist=1`。
2. 下次用同一浏览器配置打开同一站点，从 **记录 → 本机保留** 选择完整记录或已保存片段。协议、主机和端口都要相同。建议用 `prooftrace serve --port 8774` 固定地址，直接打开本地文件时存储行为因浏览器而异。
3. 查看器校验已提交的事件页，重建索引，恢复时间位置、焦点、视图层级及证据展开状态。大轨迹恢复需要时间。直播片段可在[原服务核对前缀后续读](scale.md)。普通导入的片段只能回看。

自动保存以最后一次成功提交为准，突然关闭可能丢失末尾事件或最近的浏览位置。保留需要 IndexedDB 和 Web Locks，同一条记录同时只允许一个标签页打开。点 **已保留 → 确认取消** 可改回临时缓存，或在 **本机保留** 中点 **删除 → 确认删除**。已打开的记录可继续查看到关闭为止。

**重要数据请另存原始 JSONL。** 浏览器可能回收站点数据，隐私窗口关闭或清除站点数据也可能丢失记录。存档损坏或版本不兼容时，请重新导入原始轨迹。

## 磁盘分层

| 页面状态 | 行为 |
| --- | --- |
| 历史 · 磁盘 | 已提交的旧页可移出内存，回看按需补页。默认缓存是临时的，离开页面或移除轨迹时尝试清理，异常退出可能留下缓存 |
| 历史 · 已回退内存 | 打开数据库或写入失败。未提交和新增记录留在内存，先前已提交的页仍可能从磁盘读取。查看期间请勿清除站点数据 |
| 保留中断 | 本次保存失败。只能依赖先前成功保存的部分 |

- **原始事件**　达到 8,192 条事件或 4 MiB 编码数据时启动写盘，主动保留可提前启动。每页最多 256 条或 192 KiB，超大单条独占一页。近期页缓存目标为 48 页及 8 MiB 以内，近期解码记录最多 4,096 条及 4 MiB 编码量。
- **图与选句**　邻接关系和选句索引分别按 1,024 行分页，共用另一组近期缓存，目标为 48 页及 8 MiB 类型化数组。连续翻步复用近期页。
- **内存边界**　节点目录、引用指针、选句摘要和页目录仍占用内存。缓存目标不含全部对象和字符串。活动视图、在途读写、全图统计、导出和双轨比较可能带来额外峰值。请分开观察 JS 堆、进程常驻内存和磁盘用量。用 `?history=memory` 禁用本页磁盘缓存和保留功能。

## Browser history storage

1. In single-trace view select **Keep locally** and wait for **Kept locally**. Hover to see the saved event count. Use `?persist=1` or append `&persist=1` to keep traces opened on this page automatically. Built-in examples are excluded.
2. Reopen **Records → Saved in this browser** in the same browser profile and choose a complete trace or a saved prefix. Keep the scheme, host and port unchanged, for example with `prooftrace serve --port 8774`. Storage for local files varies by browser.
3. The viewer validates committed event pages and rebuilds indexes before restoring the cursor, focus, scale and evidence panel. Large traces take time to reopen. A live prefix can [reconnect to the original service](scale.md) after verification. Imported prefixes support replay only.

Retention requires IndexedDB and Web Locks. Only one tab can own a saved trace at a time. Choose **Kept locally → Confirm unpin** to return to temporary caching or **Delete → Confirm delete** in the saved list. An open trace remains usable until closed.

**Keep the original JSONL separately.** Browser eviction, private sessions and clearing site data can remove saved traces. Reimport the original if the checkpoint is damaged or incompatible. An abrupt exit or **Save paused** can leave recent events or navigation beyond the last successful checkpoint.

- **History · disk** means committed pages can leave RAM. By default the viewer requests deletion on close or removal. A crash can leave temporary data behind. Use `?history=memory` to disable disk caching and retention.
- **History · RAM fallback** means new and uncommitted records stay in memory. Earlier pages can still depend on IndexedDB. Avoid clearing site data during replay.
- Event paging starts at 8,192 events or 4 MiB of encoded data, or sooner on request. Graph links and selection indexes use separate 1,024-row pages. Recent event pages and recent index pages each target 48 pages and 8 MiB, counting typed arrays for indexes. The decoded cache targets 4,096 entries and 4 MiB of encoded data.
- Node directories, link pointers, choice summaries and page metadata remain resident. Active work, full graph statistics, exports and comparisons can add peaks. Measure JS heap, process memory and storage separately.

## 验证 / Reproduction

在源码根目录运行。需要 Playwright 和 Chromium。压力测试使用新目录。回看测试使用空白单文件查看器和完整、至少两次选句的 `prooftrace/v1` 搜索轨迹。可换成自己的 JSONL 或 JSONL.gz。

Run from the source root with Playwright and Chromium. Use a fresh output directory. Replay accepts a blank standalone viewer and a complete search trace with at least two selections.

```sh
python -m pip install playwright
python -m playwright install chromium
python tools/storage_check.py --channel chromium
python tools/session_check.py --channel chromium --require-index --live --out sessions.json
python tools/soak_check.py run --nodes 1000000 --seconds 300 --hold 300 --channel chromium
python tools/history_check.py Proof-Trace.html run/trace.jsonl replay.json --channel chromium
```

- `storage_check.py` 验证正常写盘、拒绝访问、配额耗尽、导出一致性与清理。It simulates permission and quota failures in a temporary context.
- `session_check.py` 关闭浏览器进程后重新打开，核对步骤、视图、索引读写、跨页互斥、删除和直播前缀冲突。It restarts the browser with the same profile. Pass `--trace run/trace.jsonl` for your own complete search trace. Omit `--require-index` for traces small enough to stay cached.
- `soak_check.py` 先扩大合成图，再保持节点数不变继续选句。Compare graph growth and fixed-graph activity separately.
- `history_check.py` 展开证据后测试早期及后续窗口的跳转、连续翻步、回访和跨视图切换，逐事件核对导出。It checks linked views against the original event prefixes and compares exported records.

`ready_ms` 包含补页及视图一致性检查。`two_raf_ms` 计至两个动画帧回调。`reads` 统计查看器读页次数。These timings include asynchronous reads and view checks. Two animation callbacks give the browser a rendering opportunity. They do not measure physical display latency. A page read can hit an OS cache.
