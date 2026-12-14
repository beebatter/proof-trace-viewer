# Proof Trace

**Quick start:** Download `Proof-Trace.html` from [GitHub Releases](https://github.com/beebatter/proof-trace-viewer/releases/tag/v1.0.0rc15) and open it locally. No solver is needed to explore the bundled runs. In **Examples**, choose **PUZ047-1 → Compare**. The first-split card compares two traces with compatible selection events; iProver selections and Vampire activations retain their separate timelines.

Proof Trace is an independent viewer, not an official iProver distribution or a proof checker. See the [recording notice](../examples/recordings/NOTICE.md) for sample provenance and attribution.


[Growth, decisions and proof dependencies](exploration.md) · [Large traces and recovery](scale.md) · [Browser history storage](history.md#browser-history-storage) · [Platform checks](platforms.md)

[中文](README.zh-CN.md) · [Semantic diagrams](semantics.md) · [Protocol](protocol.md) · [Contributing](../CONTRIBUTING.md) · [MIT](../LICENSE)

For a live run, install the wheel and put interactive `iproveropt` or `vampire` on PATH. Run `prooftrace workbench --open`, select a prover and click a title or **Start run**. The viewer follows a new process and saves its events locally. **Compare with Vampire** launches a second run. The last result opens the corresponding local run. Replay and the Space shortcut never start another provider. Counts and ticks open recordings. See [registering inputs, the adapter contract and the HTTP API](workbench.md#english).

Open **Proof-Trace.html** or **prooftrace/web/index.html** in a modern browser and click **EN**. Both work offline. The source version needs its neighboring files. You can also serve the app on loopback with Python 3.10 or newer. No runtime packages are needed.

```sh
python3 -m prooftrace serve
```

Open <http://127.0.0.1:8774/?lang=en> and drop a file. A second trace enables comparison. Bundled examples remain separate from imported traces.

Choose one of [ten TPTP 9.2.1 problems](../examples/recordings/NOTICE.md) on the start screen or under **Examples**. A number opens the full recording. A tick jumps to that step. Tall ticks mark clauses cited by the reported proof. Sort by event count, or choose **File** to download the original problem. **Compare** opens structural matching for the two reported proofs. Given-clause selections and activations use different units, so their step numbers stay separate.

Use `?view=examples`, `?demo=PUZ047-1-vampire&step=2&scale=step` or `?demo=PUZ047-1&view=compare&match=structure` to link to the catalog, a step or a comparison. Append `&lang=en` for English.

## Experiments

[Batch analysis and Python SDK](analysis.md) · [Matching clauses](keys.md) · [Run metadata and coverage](audit.md)

Open **Experiments** to filter loaded traces, choose a left and right run, or jump to the longest recorded wait. Select the evidence badge near the problem title to check the available observations. **Find choices** filters the received selection index by rule and a numeric field, such as rank, wait or recorded score. Only actual observations participate. Open a row to replay the corresponding prefix.

Choose **Open analysis JSON** to read an `analysis-v1` result from the CLI. Select a run or pair and provide the corresponding files. The viewer checks the original byte digests in chunks and reloads supported sources locally. For logs requiring a Python adapter, convert them to v1 JSONL before analysis. An imported summary is a declaration. Recompute against original traces before drawing conclusions.

Use **Compare** and select **Clause structure** to check renamed variables and reordered disjunctions. A shared choice can have different rules or direct premises. The experiment audit separates the declared treatment from control differences and missing fields. Different kinds of choice events preclude step alignment. Where both runs have complete proof ancestry, you can still compare cited formulas. Open the paired report with `?match=structure` or use `?view=experiments` for the run list. Comparison JSON contains the current view's statistics. Share the interactive HTML to preserve both complete traces and the match mode.

## Research view

Use **Space** to play or pause and **← / →** to step when focus is outside the controls. The top slider and step number move to the event at that step. **Full trace** restores the complete record. Replay speed is independent of solver timing. Proof-only files advance in file order. A graph and a separate selection list preserve static links and supply no registration timeline.

In **Overview**, blue arrows identify groups containing direct premises of the current formula. Choose a member to inspect **Branches**. Open the step view to check the recorded formula and **Terms** to trace a variable. Expand **Evidence** to see the diagram, local references and raw event timeline.

[Linked views](scales.md) · [Metrics and export](research.md) · [Board inference and profiles](boards.md) · [Diagram conventions](semantics.md)

To pick up later, select **Keep locally** in single-trace view and wait for **Kept locally**. Reopen the same site in the same browser profile, then choose a trace under **Records → Saved in this browser** to restore the saved step and view.

## Bring your own solver

[Standalone installation and capture](live.md) · [TraceWriter SDK](producer.md) · [Protocol and migration](protocol.md) · [Observe the current view](observer.md)

Run one command at a time from the source root. Stop the viewer with Ctrl+C or choose another port with `--port 8775`. A wheel installation provides the `prooftrace` command in place of `python3 -m prooftrace`. The sample problem and producer come in the source archive.

```sh
python3 -m prooftrace run --prover iprover examples/path.p --serve -o i.jsonl
python3 -m prooftrace run --prover vampire examples/path.p --serve -o v.jsonl
python3 -m prooftrace serve trace.log --format vampire
python3 -m prooftrace serve events.jsonl --format iprover --follow
python3 -m prooftrace serve proof.tstp --format tstp
python3 examples/producer.py | python3 -m prooftrace serve -
```

Use `?evidence=1` to open the evidence pane. While following a stream, the graph advances through new nodes and the cursor follows the most recent selection with its recorded formula. A single refresh can cover several choices. Choose **Pause live** to inspect the visible prefix while ingestion continues. Use **Follow** to resume.

Same-page tools can subscribe to the displayed step, formula and parent IDs with [`window.ProofTraceObserver.subscribe`](observer.md). For every event, read the JSONL stream. Display updates can coalesce.

- Vampire must be installed separately. Tested with 5.1.0 in single-run mode, AVATAR off, ordinary proof output and show_new, show_passive and show_active on. Only active records count as activations. Use `--vampire` to specify the executable and `--seconds` to change its 20-second limit. Run trusted problem files only.
- With an interactive iproveropt on PATH, capture given clauses directly. Use `--iprover PATH` for another location. Existing Observatory journals remain supported. The native profile uses constant handshake scores and the solver's priority queues.
- The TSTP reader handles a subset of annotated cnf, fof, tff, tcf and thf records. It follows named premises and never opens included files.
- Replace the toy producer with any program that emits [prooftrace/v1 JSON Lines](protocol.md). Flush after each event. Give nodes optional short labels for non-specialists. The owl example illustrates a side branch in the third selection. The final conclusion depends on five of seven recorded nodes.
- Use `python3 -m prooftrace convert proof.tstp --format tstp -o proof.jsonl` and `python3 -m prooftrace check proof.jsonl` for conversion and structural checks. Specify a fresh output file. Drop completed JSONL files into the viewer to replay and compare.

The Garden path recordings contain five Vampire activations and four iProver selections. These have different meanings and cannot be used to rank performance. The third example is a Vampire proof with no search history. Captions are editorial. Outcomes are reported by the solvers. Independent proof checking is outside this tool.

Large runs page events, graph links and selection indexes to IndexedDB and read them back on demand. The cache is temporary by default. Use `?persist=1` to keep traces automatically or `?history=memory` to disable disk caching and retention. See [recovery, resource limits and replay checks](history.md#browser-history-storage).

The overview groups nodes by dependency depth and role. Edge width encodes the number of references between groups. Inspect paged lists of direct parents and children in **Branches**. Only a successful result with a root enables highlighting its recorded ancestors. Missing links can affect the highlight. Solver buffering and polling affect arrival time.

The local web server binds only to 127.0.0.1. Other clients on the same machine can read the served trace. In workbench mode they can also start registered provers on registered inputs. Use a trusted machine. File imports stay in the browser. Pages on the same origin can access retained traces. Keep a separate copy of the original JSONL and review exports for confidential content. Third-party provers, modified binaries, models and research archives are excluded.

## Development

```sh
python3 -B -m unittest discover -s tests
python3 tools/bundle.py dist
python3 -m pip wheel --no-deps -w dist .
```

The optional `python3 tools/gallery_check.py` checks public inputs, replay steps and comparisons. The `python3 tools/browser_check.py` smoke test needs a development environment with Playwright and Chromium. Pass `--channel chrome` to use a locally installed Chrome.

## Decision highlights

At the end of a run, expand **Evidence** and look below the choice list for explicit overrides and the top three choices by the number of newly generated direct children later selected. For a pair, drop two complete JSONL traces into the viewer, choose Compare, then set the left and right sources. Only like selection types are compared. Check problem identity before interpreting the result.

The first split uses the selected matching rule at the same step. Branch analysis starts at the first delivered override, or the right choice at the first mismatch. We match the first occurrence of that formula on the other side. Extra steps alone do not establish a split. We also locate the next match, exclusive bodies, the minimum cumulative overlap and the longest matching or mismatched span. Up to 72 consecutive bins compare equality by position with the intersection over union of distinct bodies. Exact longest common subsequence and median absolute shift are shown when each aligned sequence has no repeated bodies.

Descendants follow recorded links, exclude the root and count each ID once. We compare the full records, the same step cutoff, and equal numbers of choices after each root when both roots are present. A step cutoff includes registrations through that choice. Full logs may contain post-deadline drain events. Apply experimental time boundaries before importing. Choice text takes precedence over registration text. Default text matching strips recognized TPTP wrappers and outer whitespace only. It preserves order, variables and internal spaces. The markings are retrospective diagnostics, not causal or proof labels.

Run `node --test tests/turns.test.js` for standalone detector tests. Use the optional `serve --study http://127.0.0.1:8775/study.html` argument to link an existing local study.

## Adapters and sharing

Open **Records** for examples. On incomplete inputs, known links remain visible and the viewer marks missing references.

Drop UTF-8 CSV, JSON, v1 JSONL or a supported TSTP file into the viewer. A browser with gzip decompression can also read the compressed versions. See the small [CSV](../examples/graph.csv) and [JSON](../examples/graph.json) inputs. CSV needs `id,formula` and optionally `parents,rule,role,label`. Separate parents with `|`. JSON takes a nonempty `nodes` array of objects and optional `problem`, `prover`, `root`, `status`, `selections` and `selection`. Graph and choice arrays tell us the ordering of choices only. Interleaved v1 events preserve both orders. IDs should be strings. Labels and bilingual `x-reading` annotations are optional.

```sh
python3 -m prooftrace formats
python3 -m prooftrace check examples/graph.json
python3 -m prooftrace report examples/meetings.jsonl -o meetings.html
python3 -m prooftrace report examples/path-vampire.jsonl --compare examples/path-iprover.jsonl -o compare.html
```

Use the CLI for raw solver logs. The six built-in adapters are detected by content. Override using `--format`. Filenames ending in .gz are decompressed locally. To add a custom reader, call `prooftrace.adapters.registry.register(name, reader, description="...")` before invoking `prooftrace.__main__.main()`. A reader is a callable accepting UTF-8 text lines and a title and yielding v1 dictionaries. Custom readers require an explicit format. Files never select executable code.

Use **Export → Export JSONL** for the entire normalized event log of a completed single trace, even when viewing an earlier step. Choose SVG or JSON for the current diagram or profile where available.

Use **Export → Interactive HTML** in the standalone distribution or local server to download one run or both selected runs. The output includes every event and extension field from the selected traces. It excludes the sample catalog. Check for private data before sharing. CLI validation rejects missing finish records. The browser can inspect a valid prefix without exporting it as a complete trace. Memory use grows with the loaded records. Large inputs work best as JSONL.

Z3Py is optional. For a solver configured with proof generation and an unsat result, `prooftrace.z3proof.from_z3(solver.proof(), "Title")` yields a proof DAG for rules with explicit Boolean conclusions. Unsupported proof forms raise an error. Wrap this iterable with `prooftrace.save_report(events, "output.html")`. See [the example](../examples/z3_demo.py).
