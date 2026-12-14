# Analysis without a browser

Run from the source tree or install the package and supply your own paths. No browser, model, solver, network service or optional Python dependency is needed.

```sh
python3 -m prooftrace check --capabilities examples/path-tstp.jsonl
python3 -m prooftrace analyze examples/path-tstp.jsonl \
  --pair examples/path-iprover.jsonl examples/path-vampire.jsonl \
  --mode structure -o results.json
```

For this example the three runs all report unsatisfiability. Their observed choice counts are respectively unknown, four and five. The comparison has `alignment="selection_mismatch"` because a given selection and an activation have different meanings. It has no positional metrics.

The equivalent Python export works in a script or notebook.

```python
import json
from pathlib import Path
from prooftrace import Dataset, analyze, compare

trace = Path("examples")
a, b, c = (trace / f"path-{name}.jsonl" for name in ("iprover", "vampire", "tstp"))
batch = Dataset.load([c], pairs=[(a, b)])
results = batch.analyze(mode="structure")
print(results["summary"]["statuses"])
print([run["capabilities"]["choices"] for run in results["runs"]])
with open("study.json", "x", encoding="utf-8") as output:
    json.dump(results, output, ensure_ascii=False, allow_nan=False, indent=2)

print(analyze(a)["proof"])
print(compare(a, b)["pairs"][0]["alignment"])
```

## Reviewing results

Open **Experiments → Open analysis JSON** in the viewer. Pair summaries and sources are loaded separately. The `vary` field lists the producer-declared treatment fields, with `null` for an invalid declaration. Opening an individual result requires the original local file. Rebuilding an interactive pair requires both originals. The viewer reads file bytes in slices and validates digest, controls and counts before committing. A pair with bad or missing sources cannot partially replace an existing selection. Source comparison covers the supplied files. It cannot authenticate a third-party author's claims.

## Repeating a comparison

Use one `--pair LEFT RIGHT` per ordered pair, or supply a sequence of pairs to `Dataset.load(pairs=...)`. Pairing is explicit. The reader never scans a directory or matches files by name. A typical study passes a list of paths from a frozen manifest.

```python
def paired_runs(manifest):
    pairs = [(row["baseline"], row["alternative"]) for row in manifest]
    result = Dataset.load(pairs=pairs).analyze(mode="structure")
    for p in result["pairs"]:
        left, right = (result["runs"][p[k]] for k in ("left", "right"))
        yield (left["source"], right["source"], p["interpretation"],
               p["alignment"], p["first_divergence"], p["first_exact_divergence"])
```

Input files must be finite and local. Each is auto-detected independently. A single `--format` or `format=` overrides detection for the batch. The same readers and validation rules apply to [all supported formats](adapters.md). A `.gz` suffix selects gzip. Streaming JSONL is preferable for large runs. Whole-document JSON readers buffer the document.

`analyze(path)` returns one run row. `compare(left, right)` and `Dataset.analyze()` return a `prooftrace/analysis-v1` JSON object with `mode`, `summary`, `runs` and `pairs`. The CLI writes that object to stdout by default. Use a new name with `-o`. Exit code 1 retains the report when a source failed or reported an error. Exit code 2 signals a command or output error. A timeout by itself leaves exit code 0.

## Reading an analysis

- **Runs.** Each explicit path appears once, ordered by first appearance among single inputs followed by pairs. Aliases and copies under different paths can appear separately. Pair entries use zero-based `left` and `right` indices into `runs`. Each requested pair contributes once, including repeated requests. Plan the pairs before aggregating. A shared baseline can be read several times. If a reread changes its result or file digest, the batch stops.
- **Identity.** `trace_sha256` hashes the supplied trace bytes in one pass, including any gzip container. Recompression changes it. Each run includes normalized `controls` with missing values set to `null`. The separate `input_sha256` audit field describes the problem as reported by the producer. Check both sources before interpreting a comparison. JSON exports contain source basenames, problem and solver names, comparison metadata, node identifiers and possible diagnostics. Review them before sharing.
- **Evidence.** `selections` always counts recorded events. Use `capabilities.choices` to distinguish missing selection history (`null`) from a search that recorded zero selections. `distinct_selected` counts unique node IDs selected within a run. `wait_steps` measures the number of intervening choices between registration and each selection, including repeated selections. It does not measure queue eligibility, elapsed time or priority. A detached selection list has no such timing evidence. Empty distributions are `null`.
- **Dependency closure.** `proof` needs a reported `proved` or `unsatisfiable` status, an explicit root and fully resolved parent references reachable from that root. Missing parents on other branches remain in `missing_parents`. It includes the root and every cited premise once. `derived` counts these nodes with parents. `selected_nodes` counts distinct IDs in the closure with recorded selections, or `null` for unavailable history. `proof.wait_steps` uses each such ID's first selection only. This is a report of recorded dependencies. It supplies neither independent proof verification nor a causal assessment of other search steps.
- **Alignment.** The possible values are `aligned`, `no_choices`, `selection_mismatch` and `invalid`. With a shared event type and nonempty choices, `same` counts equal positions through `count`, the length of the shorter sequence. `first_divergence` is the first unequal one-based step. A length difference alone gives no divergence. `jaccard` compares sets of distinct selected formula keys across both complete runs, including extra tails. The formula at selection time takes precedence over the registered formula. The default `exact` mode matches recognized formula bodies. The optional [structural mode](keys.md) also reports the original `first_exact_divergence` and per-run coverage under `normalized`, `fallbacks` and `fallback_reasons`.
- **Matched inferences.** For matched positions, `inference.count` counts those where each side has at least one parent and every direct parent is known. `inference.same` requires the same rule and the same multiset of direct parent formula keys, preserving repeated parents. `inference.first_difference` is the first comparable mismatch. Inspect `exact_same` and `unpaired` to check the effects of normalization and unequal lengths. Where both proof closures are available, `proof_overlap` compares their distinct registered formula keys even without selection history. Neither metric establishes a correspondence of full derivation trees.
- **Comparability.** `audit` compares reported controls. A conflict or missing metadata leaves any positional observations `exploratory`. Even `consistent` establishes only agreement of the reported controls. A matched clause, a common prefix and a high overlap all leave the actual internal search states undetermined.
- **Failures.** Invalid or incomplete streams, cycles and unreadable files retain their slots with `status="invalid"`, an error message and a null digest. Valid inputs preserve the adapter's v1 status, including `timeout` for a censored run. Inspect `status` before accessing optional metrics. An adapter can itself report a valid `error` or `unknown` outcome for an incomplete source log.
- **Aggregates.** `statuses` counts runs. `status_pairs[leftStatus][rightStatus]` counts every requested pair. `errors` counts invalid inputs and reported errors. `indeterminate_pairs` counts pairs with an invalid, error, unknown, timeout or cancelled side. `first_divergence_median` uses the `diverged_pairs` with an actual positional difference, including exploratory comparisons. Use the individual pair audits to restrict the population. Among metadata-consistent pairs only, `observed_proofs` counts where each side reported a proof status. A one-sided report can arise from a timeout or a failure on the opposite side. `contradictory_pairs` flags a proof versus a reported satisfying model on those controls. No count establishes a strategy win or loss.

The analyzer processes one pair at a time. Larger node, selected-ID and formula-key indexes spill into private temporary SQLite files. It releases the graph index after each run and alignment indexes after each pair. Allow temporary disk space and memory for wait distributions, their exact medians, traversal frontiers, adapter state and output rows.
