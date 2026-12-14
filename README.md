# Proof Trace

**Which clause did the prover select next? Did it make it into the proof?** Replay iProver and Vampire searches in your browser and follow dependencies back from the final proof.

[Try the live demo](https://beebatter.github.io/proof-trace-viewer/) · [Watch the walkthrough](https://github.com/beebatter/proof-trace-viewer/releases/latest/download/Proof-Trace-Demo.mp4) · [Download offline](https://github.com/beebatter/proof-trace-viewer/releases/latest) · [简体中文](docs/README.zh-CN.md)

![iProver replay with the dependency graph and recorded formula](docs/media/iprover-replay.png)

**Start with the river-crossing puzzle:** Both proofs have 16 nodes, but only 12 formula structures are shared. [Compare the runs](https://beebatter.github.io/proof-trace-viewer/?demo=PUZ047-1&view=compare&match=structure) · [Reproduce the analysis](docs/CASE-STUDY.md) · [Cite this software](CITATION.cff)

**Quick start:** Download `Proof-Trace.html` from [GitHub Releases](https://github.com/beebatter/proof-trace-viewer/releases/latest) and open it in a browser. No prover installation is needed. Under **Examples**, choose **PUZ047-1 → Compare** to explore public iProver and Vampire recordings on their respective timelines. To inspect the first selection divergence, import two recordings of the same problem with compatible selection events. The viewer does not force unlike event types onto the same timeline.

Proof Trace is an independent search-trace viewer, not an official iProver distribution or an independent proof checker. The code is MIT licensed. See the [recording notice](examples/recordings/NOTICE.md) for the provenance of the public problems and traces.

[Search evolution, decisions and proof dependencies](docs/exploration.md) · [Large traces and recovery](docs/scale.md) · [Browser history storage](docs/history.md) · [Platform checks](docs/platforms.md)

[Standalone usage](docs/live.md) · [Python SDK](docs/producer.md) · [Mathematical diagrams and extensions](docs/semantics.md) · [Adapters](docs/adapters.md) · [Event protocol and examples](docs/protocol.md) · [Contributing](CONTRIBUTING.md) · [MIT](LICENSE)

Proof Trace shows how a prover searches, entirely in your local browser. Follow the timeline to see which formula was processed next, then follow the dependency arrows to see where it came from. The interface defaults to English. Use **中文** in the header or add `?lang=zh` to switch to Chinese.

## Run a problem live

Install the wheel, or run `python3 -m pip install .` from the source directory. Put an interactive `iproveropt` or `vampire` executable on your PATH, then launch the workbench.

```sh
prooftrace workbench --open
```

Choose a prover, then click a problem title or **Start run**. The search graph, selections and formulas update as the process runs. After it finishes, **Compare with Vampire** starts a separate Vampire run on the same input. **Last result** shows the latest run of the same input with the selected prover; click it to reopen the recording. The final outcome remains visible while you replay an intermediate step. Counts and timeline markers still open the bundled recordings. See [custom problems, other provers and the local API](docs/workbench.md).

## Research workbench

[Batch analysis and Python API](docs/analysis.md) · [Structural matching](docs/keys.md) · [Experiment controls and capture coverage](docs/audit.md)

Open **Proof-Trace.html**, or open the source [index.html](prooftrace/web/index.html) with its neighboring files in place. Drag in JSONL, JSON, CSV or TSTP. Browsers with decompression support can also read gzip.

- **Replay:** Press Space to play or pause, and ← or → to step. Move the slider or enter a step number to see the recorded prefix. **Full trace** restores the entire recording. Proof-only files are browsed in node registration order.
- **Navigate:** In the overview, blue arrows identify groups containing direct premises of the current formula. Select a group member to inspect its branch, open the step view to check the recorded formula, or use **Terms** to trace a variable.
- **Inspect:** Expand the evidence panel for mathematical diagrams, local references and the raw event timeline. Import a second trace to compare runs.
- **Resume:** In the single-trace view, select **Keep locally** and wait for confirmation. Open the same address in the same browser profile, then select the trace under **Records → Saved in this browser** to restore the saved step and view.

The start page includes [ten public TPTP 9.2.1 problems](examples/recordings/NOTICE.md). Click a count to open the prover's full recording, a tick to jump to its step, or **File** to download the original problem. Taller ticks indicate clauses cited by the reported proof. Click a column heading to sort by selections or activations. The **Examples** button in the header lets you switch problems. Teaching examples remain under **Records**; imported files are managed separately.

![Public TPTP problem gallery with playable iProver and Vampire recordings](docs/media/problem-gallery.png)

Example comparisons default to clause-structure matching. iProver selections and Vampire activations represent different events: the workbench compares formulas cited by the two proofs while preserving separate timelines. Use `?view=examples` for the gallery, `?demo=PUZ047-1` for replay, `?demo=PUZ047-1-vampire&step=2&scale=step` for a particular step, or `?demo=PUZ047-1&view=compare&match=structure` for comparison. Use `?lang=en` to open an explicitly English view.

![Side-by-side comparison of cited proof dependencies on the river-crossing example](docs/media/proof-comparison.png)

[Linked views](docs/scales.md) · [Metrics and export](docs/research.md) · [Board inference and profiles](docs/boards.md) · [Diagram conventions](docs/semantics.md) · [Subscribe to the current view](docs/observer.md)

For large traces, the browser writes events, graph adjacencies and selection indexes to disk-backed storage in batches, then reads them on demand. The cache is temporary by default. Use `?persist=1` to keep traces automatically, or use `?history=memory` to disable disk caching and retention. See [recovery, resource limits and replay tests](docs/history.md).

## Find a decision across runs

Open **Experiments** to filter runs by problem, prover or outcome, or to select left and right runs. Click the longest recorded wait to jump to its selection. Select the information badge beside the title to check provenance and queue and score coverage. The panel lists recordings already received, while the replay shows only the graph available at the selected point.

**Find choices** searches received selections by rule name, wait in steps, queue size, rank or score. It can also show recorded interventions and whether a clause appears in the reported proof. Missing scores are not treated as zero. Waiting is measured from registration to selection, although a clause might not have been eligible throughout that interval. Proof citations are retrospective. Select a step in the search results to restore its replay state.

**Compare** matches exact text by default. **Clause structure** can ignore consistent variable renaming and reordering of disjuncts within its supported fragment. The header shows selection coverage and fallback counts; original formulas remain visible. Expand the status badge to check problem and executable fingerprints, budgets, policies, seeds and interventions. Only differences declared as experimental variables are exempt from control matching; other differences or missing evidence make the comparison exploratory. Unlike event types are not aligned by step. When both reported proofs have complete dependencies, browse shared and unique cited formulas and click an ID to inspect its provenance.

**Batch analysis** is available without a browser. Select pairs explicitly; multiple `--pair` arguments are supported, and failed inputs retain error records.

```sh
prooftrace analyze examples/path-tstp.jsonl --pair examples/path-iprover.jsonl examples/path-vampire.jsonl --mode structure -o study.json
```

Open `study.json` via **Experiments → Open analysis JSON**. Select a run or pair and provide its original files. The viewer computes SHA-256 over the original bytes in chunks and checks node counts, selection counts, provenance and proof roots before loading. Matching filenames are not enough. Convert formats that require a Python adapter to v1 JSONL before batch analysis. An imported summary is supplied by its author; verify it by reloading the original traces.

**Comparison JSON** exports the current view's metrics and conditions as `prooftrace/comparison-v1`. It does not contain complete traces and is distinct from the CLI's `prooftrace/analysis-v1` format. Use **Export → Interactive HTML** to share a replayable comparison and preserve the matching mode. In a standalone report, `?match=structure` selects structural matching and `?view=experiments` opens the experiment overview.

## Data and sharing

**Import your own data.** Drag in a [minimal CSV](examples/graph.csv) or [JSON graph](examples/graph.json). The CLI recognizes six built-in formats. Register a custom Python reader without modifying the front end; see [adapters](docs/adapters.md). The viewer supports a subset of TSTP. Process raw iProver and Vampire logs through the CLI first.

**Keep a record.** For a complete single trace, use **Export → Export JSONL** to save the normalized events and extension fields. The export contains the entire trace even when you are viewing an early step. Use SVG or JSON to save only the current graph or statistics.

**Share a report.** In the standalone viewer or local service, choose **Export → Interactive HTML** to package a complete single trace or the selected pair. Recipients only need a browser. Reports include all selected events and metadata, but not other recordings or the example library. Review their contents before sharing. If you are opening the source `index.html` directly, generate reports with the CLI.

```sh
python3 -m prooftrace formats
python3 -m prooftrace report examples/graph.json -o proof.html
python3 -m prooftrace report examples/path-vampire.jsonl --compare examples/path-iprover.jsonl -o comparison.html
```

**Missing or invalid data.** A valid event prefix without a `finish` event is marked incomplete and cannot be exported as a complete report. When edges are missing, the viewer keeps known nodes and lists missing sources. Missing references in the conclusion's ancestry are flagged as partial. Duplicate IDs, cycles and format errors report a location or affected nodes; a failed import leaves previous recordings intact. If graph and selection sequence are supplied separately, only selection order is compared; the viewer does not infer which nodes existed at each step. Remove recordings you no longer need under **Records**.

## Run locally

From the source root, run `python3 -m pip install .`, or install the release wheel. The only runtime dependency is the Python 3.10+ standard library, and the viewer can run offline. Open the address printed in the terminal, by default <http://127.0.0.1:8774/>. Use `workbench` to run a prover. The `serve` command below is read-only; stop it with Ctrl+C, or add `--port 8775` if the default port is busy.

```sh
python3 -m prooftrace serve
```

After installation, use `prooftrace` in place of `python3 -m prooftrace`. The source archive includes the example problems and producers; the wheel also includes the browser examples.

### Supported sources

| Input | Command | Observed events |
|---|---|---|
| Installed iProver | `prooftrace run --prover iprover problem.p --serve -o i.jsonl` | Connects to the interactive interface and records actual given clauses and formulas |
| Installed Vampire | `prooftrace run --prover vampire problem.p --serve -o v.jsonl` | Runs a local process, captures new clauses and activations, and saves a replayable trace |
| Standard output from one Vampire run | `python3 -m prooftrace serve run.log --format vampire` | Counts only actual active records as activations |
| iProver Observatory | `python3 -m prooftrace serve events.jsonl --format iprover --follow` | Follows a capture log from the beginning and reads given clauses, queue receipts and recorded interventions |
| Final TSTP proof | `python3 -m prooftrace serve proof.tstp --format tstp` | Displays named formulas and references; does not restore search history |
| Another event-producing program | `python3 examples/producer.py \| python3 -m prooftrace serve -` | Reads prooftrace/v1 from standard input; replace the left side of the pipe with your program |

Public wheels and source archives do not bundle prover executables. Install them separately as needed and select a path with `--iprover PATH` or `--vampire PATH`. Run only trusted problem files. iProver uses interactive superposition and its native priority queues; Vampire uses single-run saturation mode. The default time limit is 20 seconds. See [standalone usage](docs/live.md) for configuration, evidence, raw diagnostics and privacy boundaries.

While following a live stream, the graph displays received nodes and focuses on the latest selection and its recorded formula. Multiple choices in one refresh can be displayed together and still replayed individually. **Pause live** holds the current view while ingestion continues; **Follow** resumes it. Add `?evidence=1` to expand the evidence panel initially.

### Connect another prover to the live view

In Python, use [TraceWriter](docs/producer.md) to write events directly from callbacks. In other languages, write one JSON event per line to standard output and send diagnostics to standard error. `my-prover | prooftrace serve - -o run.jsonl` displays and saves the same stream. Use `prooftrace schema` for the installed single-event schema and `prooftrace check run.jsonl` to check event order and references.

Emit four types of JSON lines in order: start, node registration, an actual selection, and finish. Flush after writing each event. An optional `label` can add a short explanation to the raw formula. See the [minimal runnable example](docs/protocol.md) and [JSON Schema](schema/event.schema.json). If the log only contains a final proof, use proof mode.

A same-page tool can use [`window.ProofTraceObserver.subscribe`](docs/observer.md) to subscribe to the displayed focus, step number, complete formula and direct premises. Rapid updates may be coalesced in the view; read JSONL to analyze every event.

```sh
python3 -m prooftrace convert proof.tstp --format tstp -o proof.jsonl
python3 -m prooftrace check proof.jsonl
python3 -m prooftrace serve proof.jsonl
```

Use a new filename for generated output. `check` verifies format, order, identifiers and counts and reports missing parent nodes. Outcomes are reported by the solver; independent logical verification is separate.

## How to read the records

- Arrows show which premises a formula cites. Processing order comes from `select` events. IDs are assigned by the prover and may bear no relation to the processing order. Selection and activation counts are not a common measure of efficiency.
- Replay follows the order records arrived in. Buffering, proofs printed at the end and polling can affect display timing. Only an `at_ms` supplied by the source represents its reported elapsed time.
- The overview groups nodes by dependency depth and role; edge width represents references between groups. The branch view lists immediate parents and children in pages. Nodes and references added between two selections only describe changes within that interval. Inspect a node's parent list to establish a direct relationship.
- The viewer highlights the conclusion's dependencies by following known parent links only when a successful result specifies a root and every parent reachable from it is present. Logs can be incomplete. This does not show that branches outside the final proof were irrelevant to the search.
- Ranks, candidate counts, scores, overrides and selection reasons are displayed only when available from the recorder. Plain-language labels for the examples were written against the original problems. Imported traces prefer a supplied `label`, falling back to the formula or inference rule; details retain the full formula.

## Where the examples come from

The original problems in the [public collection](examples/recordings/catalog.json) are from TPTP 9.2.1, copyright Geoff Sutcliffe and Christian Suttner. The original text and attribution are preserved. The [recording notice](examples/recordings/NOTICE.md) explains reported results, exceptions and reproduction. Packaging checks the SHA-256 of each input and both recordings. The standalone viewer works offline.

The [Garden path problem](examples/path.p) uses four teaching clauses, including the negated goal. The three JSONL files are normalized records for the same problem. Vampire and iProver both reported Unsatisfiable, with five activations and four selections respectively. The third file is Vampire's TSTP proof only, with seven nodes and six references. Both search recordings preserve the original order and use the display name *Garden path*. The iProver example uses recorded native priority queues without a neural model. The problem's `deny_goal` marks the negated assumption; source paths in the events have been redacted. Other formulas or metadata may contain sensitive details; review them before sharing.

The [meetings demo](examples/z3_demo.py) was generated with the optional z3-solver; its [recording](examples/meetings.jsonl) includes the version. The owl demo is generated by [producer.py](examples/producer.py). The [sample builder](tools/samples.py) also generates a 63-node binary tree by applying 62 connection rules in breadth-first station order. Timeout examples are explicitly labeled as simulated. After changing teaching labels, run `python3 tools/samples.py` before testing. For your own traces use `label` or [`x-reading`](docs/protocol.md).

## Tests and packaging

```sh
python3 -B -m unittest discover -s tests
node --test tests/*.test.js
python3 tools/compat_check.py --channel chrome  # Optional; requires Playwright and Chrome
python3 tools/bundle.py dist
python3 -m pip wheel --no-deps -w dist .
```

To run optional browser tests, install Playwright and Chromium in a separate development environment, then run `python3 tools/browser_check.py`. Add `--channel chrome` to use an existing Chrome installation. The source archive uses a fixed allowlist; review it before publishing to avoid including local logs.

The local service binds only to 127.0.0.1. The offline viewer, exported reports and `serve` are read-only. `workbench` lets local clients read run records and start registered provers; use it only on trusted devices. The browser imports files locally, and pages on the same origin can access records kept in that browser. Save original JSONL separately for important runs.

## Find key decisions automatically

In a complete single trace, expand the evidence panel. Below the processing order, it marks recorded interventions and up to three selected formulas whose newly generated immediate children were most often selected later. Click a marker to return to that part of the graph. Final-proof-only files do not include selection history.

Drop two complete JSONL traces of the same problem into the viewer and select **Compare**. The viewer compares order only for matching event types. If two relevant recordings use different problem names, verify they refer to the same problem before comparing them. Use the left and right selectors to set the comparison order.

- **First selection divergence:** See both clauses, their recorded queue context and selection reasons, then jump to the corresponding step. Missing fields are labeled. The first divergence does not establish causality.
- **Split point:** Find the first same-index choice that does not match under the selected rule. Branch tracking starts at the earliest recorded intervention when available, otherwise at the first divergent choice on the right. Unequal trace lengths alone do not count as a split.
- **Path comparison:** See the first matching choice after the split, first side-specific choices, the lowest cumulative set overlap, and the longest runs of matching or different choices. The comparison strip divides the shared length into up to 72 segments. Each shows same-position text agreement and Jaccard overlap over distinct texts. If neither side repeats a text in the aligned range, the viewer also reports the longest order-preserving match and the median absolute step displacement of shared texts. Extra unaligned selections remain in whole-run metrics.
- **Branch comparison:** Starting from the selected node, traverse child edges and deduplicate descendants by within-trace ID, excluding the root. The other side uses the first selected node with matching text. Among immediate children generated and selected after the root, the largest branch is ranked by reachable descendant count. Prior parent edges may be shared. When both sides have a root, compare the whole trace, the same total step count, or the same number of steps after selection of the root. A step boundary is inclusive of its `select` event. Whole-trace scope depends on the inputs. If logs contain events after a timeout, truncate them according to the experiment definition before comparison.
- **What a match means:** Match the selected formula, falling back to the node text when necessary. For recognized standard annotations, use the third argument; otherwise retain the original formula. Exact matching trims outer whitespace but retains internal whitespace, variable names and literal order. Structural matching preserves repeated literals, argument direction and variable sharing. Derivation comparison checks rule names and the multiset of direct parent texts for same-position matches with traceable parents. Matching is not a test of logical equivalence. Node IDs are meaningful only within their own trace.

![Both sides of the first diverging selection in a bundled teaching example](docs/media/first-divergence-en.png)

These diagnostics are computed after reading the complete recording. They do not estimate the independent value of a choice. Training, proof certification and simulation of unchosen actions are outside their scope. Run `node --test tests/turns.test.js` to check the matching algorithm. The optional `serve --study` argument can link another local HTML example from the homepage with a URL of the form `http://127.0.0.1:PORT/file-name.html`; use letters, digits, hyphens or underscores in the filename.
