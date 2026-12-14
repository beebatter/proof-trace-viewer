# Search evolution and proof dependencies

[中文](#中文) · [Protocol](protocol.md) · [Research views](research.md)

The growth view uses interleaved node and selection records. Each sample ends at a selection. Its height counts registrations and the two regions partition those nodes by whether a child has already cited them. A node without a child can be inactive, deleted or still waiting. Queue membership needs an explicit solver receipt. The final graph includes the tail after the last selection. For detached choice order or forward references, the viewer falls back to metrics supported by the evidence.

Each growth sample links to one exact step. At most 96 samples are drawn. The focus line and record-breaking landmarks use exact positions even between samples. Expansion counts registrations since the previous choice. Waiting counts other choices between registration and selection. First ties win. The first actual override is marked independently. Move back to a prefix to recompute all three without later events. The index uses one 32-bit leaf count per choice and two 32-bit fields per new record, allocated in pages. It stores no formula and is rebuilt from raw events after a restart.

## Producer options

All additions are optional v1 extensions. Producers may supply a short run label in start.x-variant or a localized pair of strings in start.x-reading.variant. A select event can include a decision receipt.

```json
{"type":"select","step":7,"id":"b","forced":true,"queue":{"name":"work","size":8,"rank":3},"x-decision":{"other":"a","entered":5,"queues":[{"name":"work","rank":3,"other_rank":1}],"keys":[{"name":"cost","direction":"asc","value":4,"other":1}],"history":[{"step":5,"rank":6,"size":9},{"step":7,"rank":3,"size":8}]}}
```

- Use the actual selected ID and actual active queue, with one-based ranks. Supply forced only for a known action. A requested action is insufficient.
- List keys in comparison order with asc or desc and comparable scalar values. The first unequal supplied key is highlighted. No scalar utility or mathematical meaning is inferred.
- Entered is the earliest eligible selection step. History samples contain ranks in the **same queue** active for this choice, even at earlier steps when the scheduler used another queue. The final sample must agree with the receipt. The line interpolates samples. It cannot establish an exact crossing between samples.
- Omit missing fields. The viewer never reconstructs candidate ranks from IDs, graph degree or an opaque score. Inconsistent active ranks discard the extension. Keep raw receipts for independent inspection.

## Comparison and outcome

Use `?view=compare` on a two-run embedded report to request the full comparison even on disk. Full comparison reads both histories and builds in-memory formula and dependency indices. It can cost much more memory than sequential playback. Use `?lane=1&step=7` for the first run at an exact choice, or replace step with choice to inspect it in the completed graph. Lane numbers start at one.

The path ribbon groups same-position disagreements over the paired range. The cursor counts distinct selected formula bodies so far. The two quantities have different denominators. Matching uses the third top-level TPTP argument where recognized, otherwise trimmed text. The default preserves variable names. [Structural comparison](keys.md) permits consistent renaming and disjunction reordering on supported clauses. Neither mode tests general logical equivalence. The overview is retrospective, with the future muted. Two equal choices or even equal sets do not establish equal search states.

The target is a recorded override when available. Aligned follow-up starts at the first matching selection in each run, using the shorter remaining choice count. No trailing registrations are included after that cutoff. Full totals do include the tail. Descendants are distinct recorded node IDs reachable from the target. Counts do not estimate a causal effect.

Only a successful finish with an explicit root enables the proof strip. It traverses recorded parents, shows a longest known path through the root or a shortest route from a cited side branch, and identifies missing references. The numbered choices count distinct selected node IDs in the ancestry and link to their first selection. Repeated selections or formula variants do not imply multiple contributions. This is the solver's recorded proof, without independent proof checking or a test of logical necessity.

## 中文

- **搜索空间演化** 的横轴是选句步号。绿色表示这时已有后继的登记节点，浅蓝表示还没有被引用的登记节点。候选队列另按求解器记录显示。末次选择后的登记计入终局图。
- **关键位置** 按首次实际干预、相邻两次选择之间新增登记最多、登记后等待最久定位。每次回退只使用该截面已经看到的数据。点击排名小图下的排序键可查看各队列名次。
- **双轨对照** 的曲线间距表示同一步按当前规则未匹配的比例。色块显示截至游标的去重正文数。目标后代可按相同后续选择次数、共同步号和完整记录比较。两个时刻选到同一正文，无法说明搜索状态相同。
- **证明依赖** 只在有成功状态和结论根时出现。绿色步号指向进入该次证明的不同节点首次被选中的位置。点击节点可查引用路径。缺少引用时标出缺口。记录中的依赖不能证明该推理在所有证明中都不可替代。
