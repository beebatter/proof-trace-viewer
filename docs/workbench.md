# 选题现场证明 · Local workbench

[English](#english) · [本机接口 / HTTP API](#http-api) · [事件协议 / Events](protocol.md)

## 使用

安装 Python 3.10+ 和 Proof Trace 的 wheel。在已安装交互版 iProver 或 Vampire 的机器上启动工作台。公开的 wheel 和源码包只含接入代码，证明器按需安装。

```sh
prooftrace workbench --open
```

1. 在 **现场证明** 选证明器，点题名或 **开始运行**。每次点击启动一个新进程。数字、短柱和列表里的 **对照** 打开随包录制。
2. **最近结果** 按当前证明器和题目内容区分，可直接打开本机记录。横线表示还没有匹配的运行。结果根据当前运行的终态显示，超时、取消、未知和运行错误分别保留。回看不会改写终态。查看搜索图、选中公式与直接依据。时间轴可以回看。快速搜索中，同一帧可以合并多步。检查每次选择时请逐步浏览或导出 JSONL。
3. 在单次运行上点 **用 Vampire 对照**，会对完全相同的输入再跑一次，结束后进入双轨视图。两条时间轴分别计数。运行中的 **停止** 按钮发送取消请求，最终状态以归档为准。
4. 从左上角的记录列表打开历史运行。对已登记且内容未变的输入，时间轴的 **开始运行** 启动新进程，**回放** 和控件外的空格键只浏览记录。同一服务地址的 `?run_id=…` 链接可以重开记录。刷新、打开分享页或切换录制不会执行命令。`serve`、静态 HTML 和导出的报告只读。打开历史记录时，即使原证明器已经移除，结果仍取自结束事件。无匹配程序或输入时，时间轴上的“开始运行”只启动回放，悬停可查看用途。

默认在 PATH 查找 `iproveropt` 和 `vampire`。只用指定程序时加 `--no-discover`。下面的例子同时登记自己的题目，路径请换为本机实际路径。

```sh
prooftrace workbench --no-discover --open --port 0 \
  --iprover /path/to/iproveropt --vampire /path/to/vampire \
  --problem /path/to/mine.p --history ~/.prooftrace/runs
```

- `--problem` 可重复。使用可信的、自包含的 .p 或 .tptp 常规文件，先展开 include。上限 16 MiB。题号取文件名去掉扩展名，1 到 96 个 ASCII 字符，首位字母或数字，后续可含 `._+-`。自定义输入在登记时快照，重启后重新登记才能再跑。可用范围取决于具体证明器与子句化工具。
- `--seconds` 取 1 到 20，默认 20。每个历史目录同时执行一题，跨目录互斥可传同一 `--lock-file`。本机记录默认保留在 `~/.prooftrace/runs/<id>/`。`events.jsonl` 保存事件，`run.json` 保存输入与程序摘要、结果和计数。`--diagnostics` 会额外保存含路径或原文的私有日志。停机后可备份或按目录移走历史。浏览器缓存独立管理。
- iProver 只数实际 given，Vampire 只数 active。原版接口没有候选排行，全队列需要证明器提供额外事件。仅提供 TSTP 时显示证明依赖，选句数保持零。求解器报告、引用完整性与独立数学验算需要分别判断。
- 只在可信机器使用。本机其他程序也能读取事件和获取启动令牌。服务监听回环地址，校验 Host、来源与请求令牌。禁止向公网转发。浏览器不能上传命令、文件路径或任意参数。受信适配器以本机权限运行，输入、依赖和可执行文件均应由操作者审核。

## 接入其他证明器

```sh
prooftrace workbench --open --adapter MyProver=/path/to/my-adapter
```

`--adapter` 可重复，每个登记名唯一。工作台直接调用 `my-adapter ABSOLUTE_INPUT_PATH SECONDS`，在 `PROOFTRACE_PROBLEM` 传入原题号。每行向标准输出写一个 UTF-8 [prooftrace/v1](protocol.md) 事件，以换行结束并立即刷新，单行最多 16 MiB。标准错误用于日志。

| 事件 | 信息 |
| --- | --- |
| `start` | `problem` 与原题号一致，标明 prover、mode、selection |
| `node` | 保留原始 ID、公式、角色、推理规则和直接前提 |
| `select` | 只在实际选择发生时发送，按发生顺序连续编号 |
| `finish` | 如实报告状态，已知时附最终根节点，随后正常退出 |

只有干净的流结束和正常退出才会提交适配器报告的成功状态。工作台记录适配器指纹。适配器可以在 `x-experiment.solver_sha256` 补充实际证明器指纹。实现示例见 [TSTP 转接程序](../examples/tstp_adapter.py) 和 [Python SDK](producer.md)。

```sh
chmod +x examples/tstp_adapter.py
TSTP_PROVER=/path/to/solver prooftrace workbench --open \
  --adapter TSTP="$PWD/examples/tstp_adapter.py"
```

示例适用于只接收一个输入路径，向标准输出写受支持的 SZS 和 TSTP，成功时退出码为 0 的程序。请在已安装 Proof Trace 的 Python 环境中运行。

## English

Install the wheel with Python 3.10 or later and use `prooftrace workbench --open`. Discovery checks PATH for interactive `iproveropt` and `vampire`. Use `--no-discover` with explicit `--iprover` or `--vampire` paths to choose the exact programs. The public package contains the adapters and ten self-contained TPTP inputs. Install each prover separately. Use `--problem FILE` to add trusted, self-contained .p or .tptp files. Each file has a 16 MiB limit and an identifier matching `[A-Za-z0-9][A-Za-z0-9._+-]{0,95}` before the extension.

Click a problem title or **Start run**. A fresh process emits events. **Compare with Vampire** runs the same bytes under a second prover. Click counts or ticks to replay bundled examples. **Last result** opens the latest local run for the selected provider and exact input digest. On a completed local run, **Start run** launches a new process and **Replay** moves through the recorded steps. The verdict stays visible during replay, including records whose original provider is no longer registered. For a read-only recording or an unavailable provider, the timeline button only plays back saved events. The two timelines use different units. A proof-only adapter should emit nodes and no selections. A reported verdict and a graph with complete references do not establish independent proof verification.

To add a provider, pass `--adapter NAME=/absolute/path/to/executable`. The host calls `executable ABSOLUTE_INPUT_PATH SECONDS` directly. Use the `PROOFTRACE_PROBLEM` environment variable as the start event's problem ID. Write one UTF-8 [v1 event](protocol.md) per line, at most 16 MiB including newline, and flush. Send diagnostics to stderr. Emit one start, then nodes and actual choices, then one finish and exit with code zero. The host records the wrapper digest. Report the solver digest separately when available. See the [proof-only wrapper](../examples/tstp_adapter.py) and [writer SDK](producer.md).

Only use trusted programs and inputs on a trusted machine. Other local clients can read data and request runs. Keep the service on loopback. `--history` defaults to `~/.prooftrace/runs`. Each ID contains `run.json` and `events.jsonl`. Diagnostics are opt-in and may expose raw paths. Browser storage is separate. Restarting preserves completed histories. Register custom inputs again to run them in a new session.

## HTTP API

Base URL `http://127.0.0.1:8774/api/prooftrace/v1`. Use the actual port when running with `--port 0`. The API version is `prooftrace/runtime-v1`. The event schema remains `prooftrace/v1`.

| Method | Relative path | Result |
| --- | --- | --- |
| GET | base URL | engines, problems with SHA-256, seconds, active ID, diagnostics, session token |
| POST | `/runs` | HTTP 202 and a new receipt. Send exactly engine, problem and input_sha256 |
| GET | `/runs` | `runs`, newest first |
| GET | `/runs/{id}` | Receipt with process status and reported outcome |
| GET | `/runs/{id}/events?from=0&wait_ms=800` | One NDJSON page. The first line carries next, count, done and error |
| POST | `/runs/{id}/cancel` | Send `{}` to request cancellation. Read the terminal event for the actual outcome |

POST requests require `Content-Type: application/json` and the `X-ProofTrace-Token` header. The body limit is 1024 bytes. Browser requests must be same-origin. Never embed the token in a URL or share it. An ambiguous POST failure requires checking the run list before any retry.

This Python client starts a new run. It checks the stream ID, cursor and cumulative SHA-256. Persist the last confirmed cursor with the corresponding prefix to resume a dropped GET. Keep the original bytes including line endings.

```python
from hashlib import sha256
import json
from urllib.parse import urlencode
from urllib.request import Request, urlopen

base = "http://127.0.0.1:8774/api/prooftrace/v1"
with urlopen(base, timeout=5) as reply:
    cap = json.load(reply)
engine = cap["engines"][0]["id"]
item = cap["problems"][0]
body = dict(engine=engine, problem=item["id"], input_sha256=item["sha256"])
headers = {"Content-Type": "application/json", "X-ProofTrace-Token": cap["token"]}
with urlopen(Request(base + "/runs", json.dumps(body).encode(), headers), timeout=10) as reply:
    run = json.load(reply)
cursor, prefix, digest = 0, "", sha256()
while True:
    query = {"from": cursor, "wait_ms": 800}
    if prefix:
        query["prefix"] = prefix
    url = base + "/runs/" + run["id"] + "/events?" + urlencode(query)
    with urlopen(url, timeout=5) as reply:
        meta = json.loads(reply.readline())
        rows = reply.readlines()
        assert reply.headers["X-Proof-Trace"] == run["id"]
        assert not prefix or reply.headers["X-Proof-Resume"] == prefix
        prefix = reply.headers["X-Proof-Prefix"]
    assert not meta["error"] and meta["next"] == cursor + len(rows)
    digest.update(b"".join(rows))
    assert digest.hexdigest() == prefix
    for line in rows:
        print(json.loads(line))
    cursor = meta["next"]
    if meta["done"]:
        break
```

Use `wait_ms` between 0 and 2000. HTTP 400 indicates invalid input, 403 an origin or token failure, 404 an unknown resource, 409 a busy service or a changed or incomplete record, and 425 a prefix that is still pending. On a changed prefix, stop joining pages. Links with `?run_id=ID&against=OTHER&match=structure` open existing runs without executing a new command.

## macOS 本机应用 / Private macOS build

[打包工具](../tools/macos_app.py) 和 [原生窗口](../tools/Launcher.swift) 用于个人本机构建。准备具有内置扩展的可移植 CPython、本机 Mach-O 证明器、所需依赖、许可文件及 Apple 命令行开发工具。在新的 .app 路径打包，启动后可从 **工作台 → 添加本机题目** 登记输入。退出应用将关闭其本机服务。

```sh
python3 tools/macos_app.py "Proof Trace.app" \
  --wheel /path/to/prooftrace.whl --python-root /path/to/relocatable-python \
  --iprover /path/to/iproveropt --vampire /path/to/vampire \
  --notice /path/to/iprover-license --notice /path/to/vampire-license
```

The optional builder copies compatible local executables, relocates absolute non-system libraries and applies an ad-hoc signature. Supply all applicable notices with unique names. The build is personal to the selected machine and binaries. Public distribution, notarization, license review and corresponding third-party sources are separate work.
