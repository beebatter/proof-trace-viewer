# 观察当前视图 · Observe the current view

研究者可在同一页面订阅 `window.ProofTraceObserver.subscribe(callback, {signal})`。回调异步收到当前已提交的视图，然后跟随翻步、切换焦点和恢复操作。返回的函数可停止订阅，也可传入可选的 `AbortSignal`。无需轮询页面元素。

```js
const stop = window.ProofTraceObserver.subscribe(({cursor, focus, choice}) => {
  if (!focus) return
  console.log(cursor.pos, choice?.step, focus.id, focus.formula)
})
// Call stop() to unsubscribe.
```

视图可以合并连续更新。采集完整序列请使用[原始事件流](protocol.md)。激活记录缺少独立公式时，`focus.formula` 沿用登记原文，`choice.formula_changed` 为 `null`。独立提交的选择序列不能还原选择当时的图。接口不发送请求，也不把快照写入存储。

## Snapshot contract

The callback receives a frozen, JSON-serializable projection of the latest committed single-trace view. Subscribing after opening a trace also reads the current focus. The viewer keeps no observation history. A cold read may use the local event archive. A newer commit supersedes a pending read. Callbacks should return promptly. Observer failures do not interrupt rendering or other subscribers.

| Field | Meaning |
| --- | --- |
| `schema`, `revision` | `prooftrace/observation-v1` and a page-local render counter. Repainting can repeat a step, and live display can skip steps. |
| `view` | `trace`, `empty`, `waiting`, `compare` or `unavailable` on a failed read. Only `trace` has a single trace and cursor. Other states clear the focus. |
| `trace` | Page-local numeric `instance`, `problem`, `prover`, `mode`, `selection` and `order`. A restored recording can have a new instance number. |
| `cursor` | Zero-based event `pos`, event `type`, visible record counts `nodes` and `selections`, optional recorded `at_ms`. Only a finish event exposes `status`. |
| `focus` | `null` or the selected node's `id`, registration `pos`, optional `at_ms`, `role`, `rule`, `parents`, `registered_formula` and displayed `formula`. Parent IDs follow the declaration, including duplicates and unresolved IDs. |
| `choice` | `null` or the focused action's one-based `step`, event `pos`, `formula_changed` and optional `at_ms`, `forced`, `reason` and `queue`. The queue includes only reported `name`, `size`, `rank` and `score`. |
| `level` | `global`, `branch`, `step`, `formula` or `null` without a focus. |
| `live`, `following`, `expanded` | Viewer flags for live source, follow mode and evidence panel. Read the finish event for a reported outcome. |

The cursor marks the visible prefix. A focused registration and a selected occurrence may both precede it. Each supplied timestamp belongs to its own record. `order` is `events` for an interleaved recording, `proof` for structural order, or `separate` for a static graph with a separate sequence. In the last case counts describe file records only. Do not infer generation times, queue membership or causal links from order.

`formula_changed` compares the two recorded strings exactly. It is `null` when the action lacks a formula. Compare `choice.step` as well as `focus.id` to identify repeated activations. Use the raw export for extension fields and full-fidelity data.
