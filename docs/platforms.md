# 跨平台验收 · Platform checks

从解压的源码目录运行。需 Python 3.10+，内置 venv 和 pip。第一组取证只用合成事件和随包样例，不启动证明器。每次运行新建临时虚拟环境，将本地 wheel 离线安装到其中，用完自动清理。

Run from the extracted source directory with Python 3.10+, venv and pip. Each check creates its own temporary environment, installs the local wheel without network or dependencies, and removes that environment on exit. Input comes from a synthetic writer and bundled fixtures. No solver is started.

```sh
python -m pip wheel --wheel-dir wheel --no-deps .
python tools/platform_check.py --wheel wheel --output install.json
```

`--wheel` 可以指定一个文件，或仅含一个匹配 wheel 的目录。脚本会核对当前源码与 wheel 的网页资源及协议，需来自同一版本。检查包括中文和空格路径、UTF-8 管道、旧代码页、带 BOM 的 CRLF 输入、gzip、标准输入流、HTTP 逐条回执及落盘一致性。

Pass a specific wheel or a directory containing one matching wheel. Run against its matching source tree. Checks cover packaged assets and schema, the installed Python SDK and CLI, paths with spaces and Unicode, legacy console encodings, UTF-8 with BOM and CRLF, gzip, per-event HTTP acknowledgement and the recorded trace.

另有一条 10,000 节点的链，在末尾重新引用首批节点，检查写入磁盘后的索引。该项检验完整性，百万级性能需另测。

The check also streams a 10,000-node chain and revisits early records after the index spills to disk. This tests integrity. Measure million-node performance separately.

## 浏览器 · Browsers

以下依赖只用于测试，在独立开发环境安装。可用 `--browser chrome` 测试本机 Chrome。Linux 缺少浏览器系统库时，可使用已有依赖的 CI 运行器。

These dependencies are only for the test driver. Install them in a separate development environment. Use `--browser chrome` for an existing Chrome installation. Linux hosts also need the browser system libraries.

```sh
python -m pip install playwright==1.66.0
python -m playwright install chromium firefox webkit
python tools/platform_check.py --wheel wheel --browser chromium --output chromium.json
python tools/platform_check.py --wheel wheel --browser firefox --output firefox.json
python tools/platform_check.py --wheel wheel --browser webkit --output webkit.json
python tools/reconnect_check.py --browser chromium
```

每个浏览器先接收部分事件，在下一次拉取时主动中断一次请求，再确认游标继续前进、重复选句的原式正确、图中节点及引用数量守恒。最后通过本地文件打开压缩报告，核对步号与变量视图。测试引擎与系统原生应用有区别，例如 Playwright WebKit 的结果不能代表 Safari 所有版本。

Each browser observes a partial trace. One subsequent HTTP request is deliberately dropped. The test verifies automatic recovery, the changed formula of a repeated selection, graph counts, and linked step and term views from a compressed file opened offline. Engine coverage does not certify every branded browser.

`reconnect_check.py` 另测同端口重启、导出完整性和冲突流隔离。也可以指定 `firefox` 或 `webkit`。

`reconnect_check.py` additionally checks server restart on the same port, exported event fidelity and rejection of conflicting traces. It accepts `firefox` and `webkit` too.

## 运行记录 · Evidence

[CI](../.github/workflows/tests.yml) 在 Linux、macOS 和 Windows 上覆盖 Python 3.10、3.12、3.14，Linux 另含 3.11、3.13。浏览器矩阵按这三个系统和三种引擎组合。以实际成功的 JSON 回执及其 wheel 哈希为准。缺少回执时，该组合没有通过验证。真实求解器需单独按[实时接入说明](live.md)核对。

CI schedules Python 3.10, 3.12 and 3.14 on Linux, macOS and Windows, with 3.11 and 3.13 also on Linux. The browser matrix covers each OS with Chromium, Firefox and WebKit. Check the individual JSON artifacts for the wheel hash, OS, runtime and test results. A configured job alone is not a passing run. Verify solver binaries separately using the [live capture guide](live.md).
