# Same puzzle, same proof size, different formulas

[Open the comparison](https://beebatter.github.io/proof-trace-viewer/?demo=PUZ047-1&view=compare&match=structure) · [Problem](../examples/recordings/PUZ047-1.p) · [Recording provenance](../examples/recordings/NOTICE.md)

In the wolf, goat and cabbage puzzle, the farmer has to cross a river without leaving an unsafe pair unattended. Both provers report **unsatisfiable** for the same [TPTP PUZ047-1](../examples/recordings/PUZ047-1.p) clause set. Both recorded refutations contain 16 nodes. Did they use the same formulas?

In **Examples → PUZ047-1 → Compare**, choose **Clause structure**. Compare the formulas cited by each proof, not every clause the prover processed.

![Dependencies in the two river-crossing proofs](media/proof-comparison.png)

| Recorded evidence | [iProver](../examples/recordings/PUZ047-1-iprover.jsonl) | [Vampire](../examples/recordings/PUZ047-1-vampire.jsonl) |
|---|---:|---:|
| Search events of interest | 21 given-clause selections | 25 activations |
| All registered nodes | 26 | 37 |
| Proof root | `c_141` | `36` |
| Nodes in the root's dependency graph, including the root | 16 | 16 |
| Formula structures exclusive to this proof | 4 | 4 |

The two proofs share **12 formula structures**. Four more occur only on each side, so the intersection covers 12 of 20 distinct structures (60%). This comparison tolerates consistent variable renaming and literal reordering. It does not establish logical equivalence or show that the same inference produced a shared formula.

Why not compare event 13 on each side? A given-clause selection and an activation are different observations. The viewer therefore leaves the first divergence unset. Neither the event counts nor the number of registered nodes establishes which prover is faster.

## Reproduce from the repository root

Use the [Python setup](../README.md) and run the following on the bundled recordings. No live solver is needed.

```sh
python3 -m prooftrace analyze --mode structure --pair \
  examples/recordings/PUZ047-1-iprover.jsonl \
  examples/recordings/PUZ047-1-vampire.jsonl
```

Check that the two `runs[].controls.input_sha256` values match. In `pairs[0]`, expect `alignment: "selection_mismatch"`, `first_divergence: null` and the following `proof_overlap`:

```json
{"both": 12, "union": 20, "onlyA": 4, "onlyB": 4, "ratio": 0.6}
```

This reproduces the analysis of two recorded runs, not a controlled comparison of prover strategies or an independent proof check.
