"""Portable batch analysis checks. No theorem prover or web server is required."""
from contextlib import redirect_stderr, redirect_stdout
import gzip
import hashlib
import io
import json
from pathlib import Path
import unittest
from unittest.mock import patch
from tempfile import TemporaryDirectory

from prooftrace import Dataset, analyze, compare
from prooftrace.__main__ import main
from prooftrace._index import Index
from prooftrace.protocol import encode

EXAMPLES = Path(__file__).resolve().parents[1] / "examples"
START = dict(type="start", schema="prooftrace/v1", prover="Lab", problem="input",
             mode="search", selection="decision")
END = dict(type="finish", status="proved", root="c")
CONTROLS = dict(input_sha256="a" * 64, solver_sha256="b" * 64, seed=1,
                budget_s=10, preprocessor="native", collection="all",
                strategy="A", model="none", intervention="off", vary=["strategy"])


def node(name, *parents, formula="p(X)"):
    return dict(type="node", id=name, rule="test", role="derived" if parents else "input",
                parents=list(parents), formula=formula)


def select(step, name="a", **extras):
    return dict(type="select", step=step, id=name, **extras)


class AnalysisTests(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.base = Path(folder.name)

    def trace(self, path, *events):
        file = self.base / path
        contents = "".join(encode(row) + "\n" for row in events).encode()
        file.write_bytes(gzip.compress(contents) if path.endswith(".gz") else contents)
        return file

    def test_shared_dependency_repeated_selection_and_wait(self):
        path = self.trace("trace.jsonl.gz", START, node("a"), node("extra"),
                          select(1, "extra"), node("b", "a"), select(2, "a"),
                          select(3, "a"), select(4, "b"), node("c", "b", "a", "a"), END)
        with patch.multiple(Index, _rows=1, _mask=1):
            row = analyze(path)
        self.assertEqual(row["trace_sha256"], hashlib.sha256(path.read_bytes()).hexdigest())
        self.assertEqual(row["distinct_selected"], 3)
        self.assertEqual(row["edges"], 3)
        self.assertEqual(row["wait_steps"], dict(count=4, median=1.5, max=2))
        self.assertEqual(row["proof"], dict(root="c", nodes=3, selected_nodes=2, derived=2,
                                             wait_steps=dict(count=2, median=1.5, max=2)))

    def test_structure_names_order_repeats_formula_variant_and_tail(self):
        a = self.trace("A", START, node("a", formula="q(X) | p(X)"),
                       select(1), select(2, formula="p(X)"), select(3, formula="p(X)"),
                       select(4, formula="r(a)"), dict(type="finish", status="unknown"))
        b = self.trace("B", START, node("b", formula="p(Y) | q(Y)"),
                       select(1, "b"), select(2, "b", formula="p(Y)"),
                       select(3, "b", formula="q(Y)"), dict(type="finish", status="timeout"))
        with patch.multiple(Index, _rows=1, _mask=1):
            exact = compare(a, b)["pairs"][0]
            report = compare(a, b, mode="structure")
        self.assertEqual(exact["first_divergence"], 1)
        self.assertEqual(exact["first_exact_divergence"], 1)
        pair = report["pairs"][0]
        self.assertEqual(pair["interpretation"], "exploratory")
        self.assertEqual(pair["first_divergence"], 3)
        self.assertEqual(pair["first_exact_divergence"], 1)
        self.assertEqual((pair["same"], pair["count"], pair["jaccard"]), (2, 3, 0.5))
        self.assertEqual(report["runs"][0]["normalized"], 4)
        self.assertEqual(report["summary"]["first_divergence_median"], 3)

    def test_unsupported_fallback_and_extra_choices(self):
        base = [START, node("a", formula="p(X) => q(X)"), select(1)]
        end = dict(type="finish", status="unknown")
        a = self.trace("A", *base, end)
        b = self.trace("B", *base, select(2, formula="p(b)"), end)
        report = compare(a, b, mode="structure")
        self.assertEqual(report["runs"][1]["fallback_reasons"], {"unsupported": 1})
        self.assertIsNone(report["pairs"][0]["first_divergence"])
        self.assertEqual(report["pairs"][0]["jaccard"], 0.5)
        self.assertIsNone(report["summary"]["first_divergence_median"])

    def test_unknown_history_and_different_event_units(self):
        a, b, c = (EXAMPLES / f"path-{name}.jsonl" for name in ("iprover", "vampire", "tstp"))
        report = Dataset.load([c], pairs=[(a, b), (a, c)]).analyze()
        self.assertEqual(report["summary"]["runs"], 3)
        self.assertEqual([r["proof"]["selected_nodes"] for r in report["runs"]], [None, 4, 5])
        self.assertEqual([p["alignment"] for p in report["pairs"]],
                         ["selection_mismatch", "no_choices"])
        for pair in report["pairs"]:
            self.assertIsNone(pair["first_divergence"])
            self.assertIsNone(pair["jaccard"])
        self.assertIsNone(report["runs"][0]["capabilities"]["choices"])
        zero = analyze(self.trace("zero", START, node("c"), END))
        self.assertEqual(zero["proof"]["selected_nodes"], 0)
        self.assertEqual(zero["capabilities"]["choices"], 0)

    def test_derivations_keep_parent_multiplicity_and_resolve_late_sources(self):
        def make(name, prefix, variable, parents, rule="combine", omit=False):
            f, g = prefix + "1", prefix + "2"
            child = node("c", *(prefix + p for p in parents), formula="r(a)")
            child["rule"] = rule
            return self.trace(name, START, child, select(1, "c"),
                              node(f, formula=f"p({variable})"),
                              *([] if omit else [node(g, formula=f"q({variable})")]), END)
        a = make("a", "left", "X", "122")
        b = make("b", "right", "Y", "221")
        c = make("c", "other", "Y", "211")
        d = make("d", "altered", "X", "122", rule="different")
        e = make("e", "partial", "X", "122", omit=True)
        with patch.multiple(Index, _rows=1, _mask=1):
            report = Dataset.load(pairs=[(a, x) for x in (b, c, d, e)]).analyze(mode="structure")
        ordered, multiplicity, rule, missing = report["pairs"]
        self.assertEqual(ordered["inference"], dict(first_difference=None, same=1, count=1))
        self.assertEqual(ordered["proof_overlap"], dict(both=3, union=3, onlyA=0, onlyB=0, ratio=1))
        self.assertEqual(ordered["exact_same"], 1)
        self.assertEqual(compare(a, b)["pairs"][0]["inference"]["first_difference"], 1)
        for row in (multiplicity, rule):
            self.assertIsNone(row["first_divergence"])
            self.assertEqual(row["inference"], dict(first_difference=1, same=0, count=1))
        self.assertEqual(missing["inference"], dict(first_difference=None, same=0, count=0))
        self.assertIsNone(missing["proof_overlap"])
        self.assertEqual(compare(a, e)["runs"][1]["capabilities"]["proof"], "partial")

    def test_proof_overlap_without_selection_history(self):
        header = dict(START, mode="proof", selection="none")
        a = self.trace("a", header, node("a"), node("c", "a", formula="s"), END)
        b = self.trace("b", header, node("b", formula="q"), node("c", "b", formula="s"), END)
        pair = compare(a, b)["pairs"][0]
        self.assertIsNone(pair["inference"])
        self.assertEqual(pair["alignment"], "no_choices")
        self.assertEqual(pair["proof_overlap"]["ratio"], 1 / 3)

    def test_only_unresolved_ancestors_block_a_proof(self):
        # Keep a reference open while a different forward dependency resolves.
        events = [START, node("side", "absent"), node("middle", "late"), node("late"),
                  node("c", "middle"), select(1, "late")]
        path = self.trace("partial-search", *events, END)
        with patch.multiple(Index, _rows=1, _mask=1):
            row = analyze(path)
            self.assertEqual(row["missing_parents"], 1)
            self.assertEqual(row["proof"]["nodes"], 3)
            self.assertEqual(row["capabilities"]["proof"], "available")
            out = io.StringIO()
            with redirect_stdout(out), redirect_stderr(io.StringIO()):
                self.assertEqual(main(["check", str(path), "--capabilities"]), 0)
            self.assertEqual(json.loads(out.getvalue())["capabilities"], row["capabilities"])
            self.assertEqual(compare(path, path)["pairs"][0]["proof_overlap"]["ratio"], 1)
            partial = self.trace("partial-proof", *events, node("d", "c", "side"),
                                 dict(END, root="d"))
            self.assertEqual(analyze(partial)["capabilities"]["proof"], "partial")
            self.assertIsNone(compare(path, partial)["pairs"][0]["proof_overlap"])

    def test_root_coverage_follows_forward_links_in_any_arrival_order(self):
        from itertools import permutations
        data = (node("a"), node("b", "a"), node("side", "unseen"), node("c", "b"))
        for order in permutations(data):
            ok = self.trace("ok", START, *order, END)
            self.assertEqual(analyze(ok)["proof"]["nodes"], 3)
            bad = self.trace("bad", START, *order, node("last", "side"), dict(END, root="last"))
            self.assertIsNone(analyze(bad)["proof"])

    def test_no_fake_wait_or_proof(self):
        separate = dict(START, **{"x-order": "separate"})
        row = analyze(self.trace("separate", separate, node("c"), select(1, "c"), END))
        self.assertIsNone(row["wait_steps"])
        self.assertIsNone(row["proof"]["wait_steps"])
        missing = analyze(self.trace("missing", START, node("c", "a"), END))
        self.assertIsNone(missing["proof"])
        self.assertEqual(missing["capabilities"]["proof"], "partial")
        for finish in (dict(type="finish", status="proved"), dict(END, status="timeout")):
            self.assertIsNone(analyze(self.trace("no-root", START, node("c"), finish))["proof"])
        forward = analyze(self.trace("later", START, node("c", "a"), node("a"), END))
        self.assertEqual(forward["proof"]["nodes"], 2)

    def test_censored_and_technical_evidence_never_becomes_a_win(self):
        def make(name, status, **changes):
            start = dict(START, **{"x-experiment": dict(CONTROLS, **changes)})
            return self.trace(name, start, node("c"), select(1, "c"), dict(END, status=status))
        ref = make("base", "proved")
        statuses = ["timeout", "unknown", "cancelled", "error", "satisfiable", "proved"]
        pairs = [(ref, make(status, status, strategy="B")) for status in statuses]
        pairs.append((ref, make("conflict", "proved", budget_s=15)))
        report = Dataset.load(pairs=pairs).analyze()
        self.assertEqual(report["pairs"][-1]["interpretation"], "exploratory")
        self.assertEqual(report["pairs"][-1]["audit"]["status"], "conflict")
        summary = report["summary"]
        self.assertEqual(report["runs"][0]["controls"]["seed"], 1)
        self.assertEqual(summary["consistent_pairs"], 6)
        self.assertEqual(summary["indeterminate_pairs"], 4)
        self.assertEqual(summary["contradictory_pairs"], 1)
        self.assertEqual(summary["errors"], 1)
        self.assertEqual(summary["status_pairs"]["proved"]["timeout"], 1)
        self.assertEqual(summary["status_pairs"]["proved"]["proved"], 2)
        self.assertNotIn("wins", summary)
        self.assertEqual(summary["observed_proofs"]["both"], 1)

    def test_invalid_files_keep_their_slots_and_cannot_contribute(self):
        valid = self.trace("complete", START, node("c"), END)
        bad = [self.trace("cycle", START, node("a", "c"), node("c", "a"), END),
               self.trace("truncated", START, node("a")), self.base / "absent",
               self.trace("after", START, node("c"), END, END), self.base,
               self.trace("broken.gz", START, node("c"), END)]
        bad[-1].write_bytes(bad[-1].read_bytes()[:-3])
        report = Dataset.load(pairs=[(v, valid) for v in bad]).analyze()
        self.assertEqual(report["summary"]["errors"], len(bad))
        self.assertEqual(report["summary"]["statuses"]["proved"], 1)
        for pair in report["pairs"]:
            self.assertEqual(pair["alignment"], "invalid")
            self.assertIsNone(pair["audit"])
            self.assertEqual(report["runs"][pair["left"]]["status"], "invalid")
            self.assertIsNone(report["runs"][pair["left"]]["trace_sha256"])
        self.assertIn("cyclic", report["runs"][0]["error"])

    def test_cli_json_and_check_capabilities(self):
        file = self.trace("lab", START, node("c"),
                          select(1, "c", queue={"x-lab": True}),
                          select(2, "c", queue={"score": 0}, forced=True), END)
        data = analyze(file)
        out = io.StringIO()
        with redirect_stdout(out):
            self.assertEqual(main(["check", str(file), "--capabilities"]), 0)
        caps = json.loads(out.getvalue())["capabilities"]
        self.assertEqual(caps["queues"], 1)
        self.assertEqual(caps["scores"], 1)
        self.assertEqual(caps["forced"], 1)
        self.assertEqual(caps, data["capabilities"])
        output = self.base / "analysis.json"
        args = ["analyze", str(self.base / "absent"), "--pair", str(file), str(file),
                "--mode", "structure", "-o", str(output)]
        self.assertEqual(main(args), 1)
        results = json.loads(output.read_text(encoding="utf-8"))
        self.assertEqual(results["schema"], "prooftrace/analysis-v1")
        self.assertEqual(results["pairs"][0]["same"], 2)
        with redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
            main(args)
        self.assertEqual(json.loads(output.read_text(encoding="utf-8")), results)

    def test_no_automatic_pairing_or_implicit_directory_scan(self):
        path = self.trace("one", START, node("c"), END)
        self.assertEqual(Dataset.load(path).analyze()["pairs"], [])
        with self.assertRaises(ValueError):
            Dataset.load()
        with self.assertRaises(ValueError):
            Dataset.load(pairs=[str(path)])
        with self.assertRaises(ValueError):
            analyze(path, mode="something else")
