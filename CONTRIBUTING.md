# Contributing to Proof Trace

Use Python 3.10 or newer. You can run the tests and view a bundled trace from
the project root with the standard library alone.

```sh
python -m unittest discover -s tests
node --test tests/*.test.js
python -m prooftrace check examples/path-vampire.jsonl
python -m prooftrace serve examples/path-vampire.jsonl
```

For live follow and expanded replay checks, install Playwright and Chrome, then run the following from the source tree. Supply a completed v1 search with at least two choices. Compare runs on the same browser, trace and machine. The timing probe separates script duration from the next two animation callbacks. Neither measures physical display latency.

```sh
python tools/experiments_check.py --channel chrome
python tools/follow_check.py --channel chrome
python tools/bundle.py dist
python tools/latency_check.py dist/Proof-Trace.html search.jsonl timings.json --channel chrome
```

## Add a prover

To appear in the live problem picker, implement the [local adapter contract](docs/workbench.md#english). Start with the [TSTP wrapper](examples/tstp_adapter.py) for proof-only output. Run `python tools/runtime_check.py --channel chrome` to check streaming, cancellation, reconnect and saved runs with fixture processes.

1. Read the [event protocol](docs/protocol.md) and [schema](schema/event.schema.json).
   A prover can write JSON Lines directly. For existing logs, use the explicit
   [adapter registry](docs/adapters.md) from a trusted Python entry point.
   A built-in reader goes in `prooftrace/adapters/` with a registry entry and
   detection fixtures. Standard event streams need no frontend changes.
2. Document the prover version, flags, and exactly what each step represents.
   Keep the full formula and source identifiers. Emit a selection only when
   the log records one. Keep missing information and unknown outcomes visible.
3. Add small tests covering normal output, incomplete logs, and repeated
   messages. Use examples you can redistribute and remove private paths.

For a pull request, describe what changed and how you tested it. For a visual
change, include a screenshot and explain which decision the reader can now
follow more easily.
