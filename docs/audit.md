# Experimental controls and trace coverage · 实验条件与记录覆盖

[Protocol](protocol.md) · [Producer SDK](producer.md) · [Batch analysis](analysis.md)

## 中文

`prooftrace check --capabilities trace.jsonl` 显示实际记录了哪些信息。可以单独读取早期格式。缺失字段不会导致 v1 导入失败。

- `selection` 区分选句、激活和其他决策。只有证明文件时 `choices` 为 `null`，表示看不到选句历史。若证明器在首次选句前结束且记录了这种事件类型，值为 0。
- `queues`、`ranks`、`scores` 和 `forced` 分别统计有队列信息、有排名、有评分和确认实际干预的选择次数。只有大小也算有队列信息。0 分是已记录的分数。这些计数无法证明候选列表完整。
- `proof` 需要证明器报告证明成功或不可满足并给出结论根。从根逆向追溯的引用齐全时为 `available`，该引用链有缺失或尚未核对时为 `partial`，其余情况为 `unavailable`。`missing_parents` 单独统计全图缺少的父节点。仍须独立验算。
- 两轨对比仅核对来源提供的条件。题目名是显示标签。不同输入哈希、不同时间预算或不同选句单位均属于冲突。未知条件显示为未知。只有双方都声明的策略、模型或干预变量可标为实验差异。对照一致无法单独证明因果关系。

新运行会在起始事件中保留可读的题目主文件与程序的 SHA-256、时间预算和采集模式。哈希在求解器计时开始前计算，未展开包含文件、程序依赖或外部配置。记录中的干预计划和实际执行分开显示。分享前请审阅字段，哈希也可能暴露输入身份。

## Coverage

Run `prooftrace check --capabilities trace.jsonl`. The usual summary counts select events. In `capabilities` the `choices` count is null when the event type is unavailable. A search run can legitimately finish with zero choices. Activation, given selection and generic decision are distinct units. A separate selection list has no interleaved timeline.

Queue coverage counts select events with at least one declared queue name, size, rank or score. Rank and score coverage count the respective values independently, including zero scores. The forced count includes only explicit true values. These counts do not guarantee completeness of candidate snapshots or absence of other interventions.

A successful reported proof or refutation needs an explicit root and resolved parent references reachable from that root for status `available`. With a root but missing or unassessed references, status is `partial`. The separate `missing_parents` count covers the entire trace, including unrelated branches. No logical verification is performed. `finished` says only whether an outcome record was received.

## Producer declarations

Supply an optional `x-experiment` object on the start event. Use identifiers that distinguish the configurations actually used. Omit unknown fields. Do not substitute a default seed or copy launch metadata from another run.

```python
from hashlib import sha256
from pathlib import Path
from prooftrace import TraceWriter

def start_trace(problem, executable, seed, strategy, seconds):
    evidence = {
        "input_sha256": sha256(Path(problem).read_bytes()).hexdigest(),
        "solver_sha256": sha256(Path(executable).read_bytes()).hexdigest(),
        "preprocessor": "off",
        "seed": seed,
        "budget_s": seconds,
        "collection": "full-search/v2",
        "strategy": strategy,
        "model": "none",
        "intervention": "none",
        "vary": ["strategy"],
    }
    return TraceWriter("LabProver", Path(problem).name, selection="given",
                       extensions={"x-experiment": evidence})
```

This producer assumes a trusted, self-contained input, disabled preprocessing, no model and no planned intervention. Adapt the declarations to the actual runner. The built-in runners hash regular files incrementally before starting the wall clock. The solver digest covers the executable file. It cannot identify all dynamic libraries, preprocessing dependencies or external configuration. The input digest covers raw top-level bytes including line endings. For reproducibility, materialize included premises or also preserve the dependency manifest. Check for input changes between hashing and execution.

| Field | Expected value |
| --- | --- |
| `input_sha256`, `solver_sha256` | 64 hexadecimal digits. Case is ignored. |
| `preprocessor`, `collection` | Nonblank names that distinguish preprocessing and recording configurations |
| `seed` | Safe integer or text identifier. Numeric zero is valid. A string and a number remain distinct. |
| `budget_s` | Positive finite seconds in the v1 numeric range |
| `strategy`, `model`, `intervention` | Nonblank identifiers. Prefer checkpoint digests over model nicknames. An intervention describes the plan. The select receipt establishes execution. |
| `vary` | Optional list drawn from `strategy`, `model`, `intervention`. Defaults to the empty list. |

The existing start fields `prover` and `selection` are controls. A problem name provides context only. Older `x-budget-s` and `x-profile` values supply missing budget and strategy fields. Conflicting budget declarations in one header leave that budget unknown. Values such as `unknown`, `unspecified` and `?` are treated as missing.

## Interpreting comparisons

Use `prooftrace.audit.controls(start)` or `ProofTraceAudit.controls(start)` for the normalized values of a single start event.

Call `prooftrace.audit.compare_headers(left, right)` in Python or `ProofTraceAudit.compareHeaders(left, right)` in the viewer. Each input is a v1 start event. Read `fields` to see both values, their state and their role. A field is a treatment only if both headers declare the same valid set of varying fields. A disagreement or an invalid list sets `vary_agreed` to false and leaves the affected fields as controls.

- `conflict` means at least one recorded control differs.
- `unknown` means evidence is missing or the treatment declarations are unresolved and there is no known control conflict.
- `consistent` means the required declared controls agree and the declared treatments are known. The audit does not establish causality, verify the declarations against executables, or test whether a planned intervention was delivered.

The standalone runners leave unobserved settings such as the search seed absent. A Vampire stdout replay omits launch-only metadata. Observatory import projects a restricted set of fields from `native_started` without opening any paths in the log or copying the launch command. A model seed cannot establish a search seed. Review traces before sharing. Even a hash can identify a known input.
