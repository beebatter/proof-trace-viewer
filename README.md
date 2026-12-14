# Proof Trace

**Replay automated theorem prover searches and compare two recorded runs side by side.**

[Download the offline viewer](https://github.com/beebatter/proof-trace-viewer/releases/download/v1.0.0rc15/Proof-Trace.html) · [Documentation](docs/README.en.md) · [简体中文](docs/README.zh-CN.md)

Open `Proof-Trace.html` in a modern browser. No installation, solver, or internet connection is required to replay the included examples. The interface opens in English by default; select **中文** in the header to switch languages.

## What you can inspect

- **Replay:** Step through a search, inspect the selected clause, and follow its derivation.
- **Compare:** See the first divergent selection when event types are comparable. Jump to that step to inspect the reasons and queue evidence actually present in the records.
- **Check the evidence:** See which clauses the reported proof cites, and where the record is incomplete. The viewer does not independently certify proofs or infer causality from the first divergence.

## Screenshots

![First selection divergence card in the English interface](docs/screenshots/first-divergence-en.png)

The bundled teaching example compares two traces with the same event type.

The screenshots below are from the existing Chinese UI. They show the public TPTP example gallery and the river-crossing example, not private experiment runs.

| Example gallery | iProver replay |
| --- | --- |
| ![Gallery of ten public TPTP examples](docs/screenshots/problem-gallery.png) | ![Single-run iProver replay with clause dependencies](docs/screenshots/iprover-replay.png) |

![iProver and Vampire proof dependencies shown side by side](docs/screenshots/proof-comparison.png)

iProver selection and Vampire activation are different events. The viewer compares cited formulas without treating the two timelines as equivalent.

## Run from source

Requires Python 3.10 or newer. From the repository root:

```bash
python3 -m prooftrace serve
```

Open <http://127.0.0.1:8774/>. In **Examples**, choose **PUZ047-1 → Compare**, or import your own trace. For live captures, [install and configure a compatible prover](docs/workbench.md#english) separately. Neither solver binaries nor private run data are bundled.

## License

Proof Trace is an independent tool, not an official iProver distribution. The code is [MIT licensed](LICENSE). See the [recording notice](examples/recordings/NOTICE.md) for the public sample provenance and attribution.
