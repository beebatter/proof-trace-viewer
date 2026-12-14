# Public recordings · 公开题目与实跑记录

The ten original `.p` files are verbatim extracts from the [TPTP Problem Library](https://tptp.org/TPTP/), release 9.2.1. TPTP © 1993–present Geoff Sutcliffe & Christian Suttner. The TPTP distribution's `Documents/ReadMe` permits attributed verbatim redistribution. Permission is required to distribute modified TPTP material. The MIT license applies to the Proof Trace code. Preserve this attribution when redistributing these problems.

这 10 个 `.p` 文件逐字节保留 TPTP 9.2.1 原题。中文题名和领域只用于检索。输入、公开轨迹和文件指纹见 [catalog.json](catalog.json)。每题均为独立的 CNF 子句集。选题以易于逐步阅读为目标，未进行独立证明验算。

| 题号 · Problem | 内容 · Topic | iProver 选句 · Given | Vampire 激活 · Active | 证明引用节点 · Proof nodes (iProver / Vampire) |
| --- | --- | ---: | ---: | ---: |
| [PUZ047-1](PUZ047-1.p) | 过河谜题 · River crossing | 21 | 25 | 16 / 16 |
| [COM001-1](COM001-1.p) | 程序循环 · Program loop | 20 | 19 | 13 / 13 |
| [GRA001-1](GRA001-1.p) | 图的奇偶约束 · Graph parity | 0 | 22 | 13 / 33 |
| [SET045-5](SET045-5.p) | 全集 · Universal set | 6 | 6 | 7 / 7 |
| [GRP005-1](GRP005-1.p) | 群单位元 · Group identity | 7 | 9 | 7 / 8 |
| [NUM016-2](NUM016-2.p) | 素数 · Prime numbers | 14 | 15 | 19 / 18 |
| [KRS001-1](KRS001-1.p) | 概念的实例 · Concept instances | 26 | 27 | 18 / 19 |
| [LAT259-2](LAT259-2.p) | 偏序反对称性 · Antisymmetry | 8 | 8 | 11 / 14 |
| [MGT002-1](MGT002-1.p) | 组织惯性 · Structural inertia | 46 | 21 | 24 / 30 |
| [TOP004-2](TOP004-2.p) | 开集的交 · Intersection of open sets | 2 | 3 | 3 / 3 |

iProver 3.9.3 (interactive superposition, preprocessing off, native priority queues) and Vampire 5.1.0 (single run, AVATAR off) each ran once with a 20-second limit. Proof Trace 1.0.0rc9 recorded the events. Both provers reported Unsatisfiable for all ten inputs. The published traces retain the recorded order and formulas. File source paths in iProver are redacted. All reported proof IDs were matched against the recorded dependencies. This checks references only. No independent proof certification was performed.

A given-clause event and an activation measure different stages. Compare proof citations across these runs without aligning step numbers or ranking solver performance. The ten published problems all have rating 0.00 in this library release. They were selected for short replays. No inference about solver performance on a broader set is justified.

- GRA001-1 on iProver reports a refutation with 13 nodes and zero given-clause events. Browse by node order.
- MGT002-1 on iProver has 14 unresolved parent IDs in side branches. All 24 nodes of the reported proof can be traced from the root.

## Reproduce the comparison

From the source package, use the standard CLI on the supplied v1 records. The viewer also works offline without a solver or command line.

```sh
python3 -m prooftrace analyze --mode structure \
  --pair examples/recordings/PUZ047-1-iprover.jsonl examples/recordings/PUZ047-1-vampire.jsonl
```

To capture a new run, install the respective prover and select a fresh destination. The `x-experiment` header records the original solver and problem fingerprints.

```sh
python3 -m prooftrace run --prover iprover --seconds 20 examples/recordings/PUZ047-1.p -o local-i.jsonl
python3 -m prooftrace run --prover vampire --seconds 20 examples/recordings/PUZ047-1.p -o local-v.jsonl
```

To publish a separate collection, supply your own UTF-8 inputs, v1 recordings, attribution, bilingual search labels and SHA-256 values following the catalog format. Use distinct keys and direct filenames. The header problem and input digest must match the entry. Run `python3 tools/samples.py` before building. Keep private logs outside the catalog. The gallery calculates each preview from actual events and dependency edges.
