import importlib.util
import json
from pathlib import Path
import re
from tempfile import TemporaryDirectory
import unittest

from prooftrace import save_report
from prooftrace.protocol import validated
from prooftrace.report import offline
from prooftrace.z3proof import from_z3
from tools.samples import build, catalog

ROOT = Path(__file__).resolve().parents[1]


class ReportTests(unittest.TestCase):
    def test_canonical_catalog(self):
        actual = (ROOT / "prooftrace/web/samples.js").read_text(encoding="utf-8")
        self.assertEqual(actual, build())
        demos = catalog()
        self.assertEqual(len({e[0]["problem"] for e in demos.values()}), 13)
        for key, events in demos.items():
            self.assertEqual(list(validated(events)), events, key)
        self.assertEqual(demos["timeout"][-1]["status"], "timeout")
        self.assertEqual(demos["z3"][-1]["root"], "z17")
        self.assertEqual(demos["z3"][-2]["formula"], "false")
        self.assertFalse(any(e["type"] == "select" for e in demos["z3"]))
        self.assertEqual(sum(e["type"] == "node" for e in demos["transit"]), 125)

    def test_html_inert_data_and_round_trip(self):
        payload = '</ScRipt><script>evil()</script><!-- $& λ \\u003c 日本語'
        records = catalog()["owl"]
        records[1].update(formula=payload, **{"x-extra": [payload]})
        page = offline(records)
        self.assertNotIn("window.PROOF_SAMPLES =", page)
        self.assertNotIn("<!-- $&", page)
        self.assertNotIn('<script defer src=', page)
        self.assertNotIn('href="viewer.css"', page)
        self.assertIn('MIT License', page)
        text = re.search(r'<script id="embedded"[^>]*>(.*?)</script>', page)[1]
        self.assertNotIn('<', text)
        self.assertEqual(json.loads(text), [records])
        shell = re.search(r'<script id="layout"[^>]*>(.*?)</script>', page)[1]
        self.assertNotIn('evil()', json.loads(shell))
        self.assertNotIn('id="embedded"', json.loads(shell))

    def test_compressed_pair_roundtrip(self):
        import base64
        import gzip
        events = [catalog()["route"], catalog()["budget"]]
        page = offline(*events, compress=True)
        payload = re.search(r'<script id="packed"[^>]*>(.*?)</script>', page)[1]
        for encoded, expected in zip(json.loads(payload), events, strict=True):
            raw = gzip.decompress(base64.b64decode(encoded, validate=True))
            self.assertEqual(list(map(json.loads, raw.splitlines())), expected)
        with self.assertRaisesRegex(ValueError, "missing finish"):
            offline(events[0][:-1], compress=True)

    def test_save_validates_both_before_writing_and_refuses_overwrite(self):
        with TemporaryDirectory() as temp:
            out = Path(temp) / "paper.html"
            records = catalog()["owl"]
            with self.assertRaisesRegex(ValueError, "missing finish"):
                save_report(records, out, compare_with=records[:-1])
            self.assertFalse(out.exists())
            self.assertEqual(save_report(iter(records), out), out)
            with self.assertRaises(FileExistsError):
                save_report(records, out)


@unittest.skipUnless(importlib.util.find_spec("z3"), "Optional z3-solver integration")
class Z3Tests(unittest.TestCase):
    def test_arithmetic_and_equality(self):
        import z3
        from examples.z3_demo import meeting
        runs = [meeting()]
        ctx = z3.Context(proof=True)
        x, y, z = z3.Ints("x y z", ctx=ctx)
        solver = z3.Solver(ctx=ctx)
        solver.add(x == y, y == z, z != x)
        self.assertEqual(solver.check(), z3.unsat)
        runs.append(from_z3(solver.proof()))
        for series in runs:
            records = list(validated(series))
            self.assertEqual(records[0]["selection"], "none")
            self.assertEqual(records[-2]["formula"], "false")
            self.assertEqual(records[-1]["root"], records[-2]["id"])
            self.assertEqual(records[-1]["status"], "unsatisfiable")
            ids = set()
            for e in records[1:-1]:
                self.assertTrue(set(e["parents"]).issubset(ids))
                ids.add(e["id"])

    def test_non_proof(self):
        import z3
        with self.assertRaisesRegex(ValueError, "refutation"):
            list(from_z3(z3.BoolVal(False)))
