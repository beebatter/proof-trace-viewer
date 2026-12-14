"""Keep the downloadable traces, the offline viewer and the tutorial in sync."""
import io
import json
import runpy
import unittest
from contextlib import redirect_stdout
from pathlib import Path

from prooftrace.protocol import Check, decode, validated


ROOT = Path(__file__).resolve().parents[1]
EXAMPLES = ROOT / "examples"


class ExampleTests(unittest.TestCase):
    def test_browser_demos_match_trace_files(self):
        script = (ROOT / "prooftrace/web/demos.js").read_text(encoding="utf-8").strip()
        name, _, data = script.partition("=")
        self.assertEqual(name.strip(), "window.PROOF_DEMOS")
        demos = json.loads(data.removesuffix(";"))
        expected = {
            "iprover": ("search", "given", ["c_52", "c_49", "c_51", "c_50"], "c_65"),
            "vampire": ("search", "activation", ["4", "1", "3", "2", "5"], "7"),
            "tstp": ("proof", "none", [], "f7"),
        }
        self.assertEqual(set(demos), set(expected))
        for key, (mode, selection, choices, root) in expected.items():
            with self.subTest(demo=key):
                audit = Check()
                with (EXAMPLES / f"path-{key}.jsonl").open(encoding="utf-8") as stream:
                    events = list(validated(decode(stream), audit))
                self.assertEqual(demos[key], events)
                self.assertEqual(events[0]["problem"], "Garden path")
                self.assertEqual((events[0]["mode"], events[0]["selection"]), (mode, selection))
                self.assertEqual([e["id"] for e in events if e["type"] == "select"], choices)
                self.assertEqual(events[-1]["status"], "unsatisfiable")
                self.assertEqual(events[-1]["root"], root)
                nodes = {e["id"]: e for e in events if e["type"] == "node"}
                self.assertEqual(nodes[root]["role"], "contradiction")
                self.assertEqual(len(nodes), 7)
                self.assertEqual(audit.summary()["missing_parents"], 0)

    def test_producer_visits_side_branch_before_goal(self):
        output = io.StringIO()
        with redirect_stdout(output):
            runpy.run_path(str(EXAMPLES / "producer.py"), run_name="__main__")
        output.seek(0)
        audit = Check()
        events = list(validated(decode(output), audit))
        self.assertEqual(audit.summary(), dict(events=13, nodes=7, edges=6, selections=4,
                                               missing_parents=0, status="proved"))
        choices = [e for e in events if e["type"] == "select"]
        self.assertEqual([e["id"] for e in choices], ["owl", "bird", "nocturnal", "animal"])
        self.assertEqual([e["queue"] for e in choices],
                         [dict(name="FIFO", size=n, rank=1) for n in (1, 2, 2, 1)])
        self.assertEqual(events[-1]["root"], "animal")
        parents = {e["id"]: e["parents"] for e in events if e["type"] == "node"}
        self.assertEqual(parents["nocturnal"], ["owl", "r2"])
        self.assertEqual(parents["animal"], ["bird", "r3"])
        self.assertEqual(parents["bird"], ["owl", "r1"])
        self.assertFalse(any("nocturnal" in ids for ids in parents.values()))


if __name__ == "__main__":
    unittest.main()
