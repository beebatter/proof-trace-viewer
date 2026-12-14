"""Evidence checks use synthetic headers, mock I/O and open packaged examples."""
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
from threading import Event
import unittest
from unittest.mock import patch

from prooftrace.adapters import capture, interactive, iprover, vampire
from prooftrace.audit import capabilities, compare_headers, controls, observe
from prooftrace.protocol import Check, decode, validated


BASE = Path(__file__).resolve().parents[1]


def header(**changes):
    metadata = dict(input_sha256="a" * 64, solver_sha256="B" * 64, preprocessor="v3",
                    seed=0, budget_s=20, collection="trace/2", strategy="fifo", model="none",
                    intervention="none", vary=["strategy"])
    return {"type": "start", "schema": "prooftrace/v1", "mode": "search",
            "prover": "MyLab", "problem": "same.p", "selection": "given",
            "x-experiment": {**metadata, **changes}}


def evidence(events):
    check, counts = Check(), {}
    for row in validated(events, check):
        observe(counts, row)
    return capabilities(check.header, check.end, {**check.summary(), **counts})


class Controls(unittest.TestCase):
    def test_name_is_context_and_hash_is_control(self):
        trial = {**header(strategy="weighted", solver_sha256="b" * 64), "problem": "translation"}
        audit = compare_headers(header(), trial)
        self.assertEqual(audit["status"], "consistent")
        fields = {f["key"]: f for f in audit["fields"]}
        self.assertEqual(fields["problem"]["role"], "context")
        self.assertEqual(fields["solver_sha256"]["state"], "same")
        self.assertEqual(fields["strategy"]["state"], "different")
        self.assertEqual(fields["strategy"]["role"], "treatment")
        self.assertEqual(fields["seed"]["left"], 0)
        for change in ({"input_sha256": "f" * 64}, {"solver_sha256": "a" * 64},
                       {"budget_s": 30}, {"preprocessor": "v2"}, {"model": "other"},
                       {"collection": "trace/1"}, {"seed": "0"}):
            self.assertEqual(compare_headers(header(), header(**change))["status"], "conflict")
        self.assertEqual(compare_headers(header(), {**header(), "selection": "activation"})["status"],
                         "conflict")

    def test_no_implicit_or_unilateral_treatment(self):
        self.assertEqual(compare_headers(header(vary=[]), header(strategy="new"))["status"], "conflict")
        for invalid in ([["strategy"]], "strategy", None, ["input_sha256"], []):
            audit = compare_headers(header(), header(vary=invalid))
            self.assertEqual(audit["status"], "unknown")
            self.assertFalse(audit["vary_agreed"])
        self.assertEqual(compare_headers(header(vary=["model", "strategy"]),
                        header(vary=["strategy", "model"], model="nn"))["status"], "consistent")

    def test_missing_or_malformed_is_not_a_match(self):
        bare = {**header(), "x-experiment": None}
        self.assertEqual(compare_headers(bare, bare)["status"], "unknown")
        for change in ({"input_sha256": "bad"}, {"seed": False}, {"seed": 2**53},
                       {"seed": "UNKNOWN"}, {"budget_s": "20"}, {"budget_s": 0},
                       {"strategy": " "}, {"collection": {}}, {"solver_sha256": "x" * 64}):
            self.assertEqual(compare_headers(header(**change), header(**change))["status"], "unknown")
        old = header()
        old["x-profile"] = old["x-experiment"].pop("strategy")
        old["x-budget-s"] = old["x-experiment"].pop("budget_s")
        self.assertEqual(compare_headers(old, header())["status"], "consistent")
        self.assertEqual(compare_headers(header(), {**header(), "x-budget-s": 21})["status"], "unknown")

    def test_real_different_event_units_are_visible(self):
        for name, expected in [("iprover", 4), ("vampire", 5), ("tstp", None)]:
            with (BASE / "examples" / f"path-{name}.jsonl").open(encoding="utf-8") as f:
                result = evidence(decode(f))
            self.assertEqual(result["choices"], expected)
            self.assertEqual(result["proof"], "available")
            self.assertEqual(result["timeline"], expected is not None)
            self.assertEqual(result["queues"], {"iprover": 4, "vampire": 0, "tstp": None}[name])

    def test_coverage_separates_absent_zero_partial(self):
        counts = {"steps": 0, "missing_parents": 0}
        observe(counts, header())
        early = capabilities(header(), None, counts)
        self.assertFalse(early["finished"])
        self.assertEqual(early["choices"], 0)
        self.assertEqual(early["proof"], "unavailable")
        self.assertIsNone(capabilities(header(), None, {"steps": 3})["queues"])
        observe(counts, {"type": "select", "queue": {"score": 0}, "forced": True})
        observe(counts, {"type": "select", "queue": {"rank": 2}})
        observe(counts, {"type": "select", "queue": {}})
        counts.update(steps=3, missing_parents=2)
        data = capabilities({**header(), "x-order": "separate"}, {"status": "proved", "root": "r"}, counts)
        self.assertFalse(data["timeline"])
        self.assertEqual(data["proof"], "partial")
        self.assertEqual([data[key] for key in ("queues", "ranks", "scores", "forced")], [2, 1, 1, 1])

    @unittest.skipUnless(shutil.which("node"), "optional Node.js parity check")
    def test_cross_language_parity(self):
        fixtures = [header(), header(collection="未知名称 🕒"), header(vary=["strategy", "model"]),
                    header(seed="7"), header(seed=7.0), header(vary=[{}]), header(strategy="unknown"),
                    header(budget_s=0.25), header(input_sha256="not a hash"),
                    {**header(), "x-order": "separate"}, {**header(), "selection": "none"},
                    {"x-budget-s": 22}, {"x-experiment": []},
                    header(seed="\ufeffunknown\u0085", model="\u001c"), None]
        counts = {"queues": 1, "scores": 1, "selections": 3, "missing_parents": 1}
        finish = {"status": "proved", "root": "r"}
        expected = [[compare_headers(x, y) for y in fixtures] +
                    [capabilities(x, finish, counts), controls(x)] for x in fixtures]
        program = """
const {compareHeaders,capabilities,controls} = require('./prooftrace/web/audit.js');
const [headers,end,counts] = JSON.parse(require('node:fs').readFileSync(0,'utf8'));
const rows = headers.map(h=>[...headers.map(r=>compareHeaders(h,r)),capabilities(h,end,counts),controls(h)]);
process.stdout.write(JSON.stringify(rows));
"""
        output = subprocess.check_output(["node", "-e", program], cwd=BASE, timeout=15,
                                         input=json.dumps([fixtures, finish, counts]).encode())
        self.assertEqual(json.loads(output), expected)


class LaunchEvidence(unittest.TestCase):
    def test_regular_files_are_hashed_without_paths(self):
        with TemporaryDirectory() as folder:
            p = Path(folder) / "private-name.p"
            p.write_bytes(b"cnf(a,axiom,p).\r\n")
            metadata = capture(p, p, budget_s=30)
            self.assertNotIn(str(p), str(metadata))
            self.assertEqual(metadata["solver_sha256"], hashlib.sha256(p.read_bytes()).hexdigest())
            self.assertEqual(metadata["input_sha256"], metadata["solver_sha256"])
            self.assertEqual(capture(p.parent, p.parent / "missing"), {})

    def test_standalone_start_for_both_integrations_without_a_solver(self):
        # Exercise adapters up to their start event. No process or network peer.
        p = BASE / "examples" / "path.p"
        for module in (vampire, interactive):
            with patch.object(module.subprocess, "Popen") as popen:
                child = popen.return_value
                child.poll.return_value = 0
                child.__enter__.return_value = child
                records = module.run(sys.executable, str(p), 13, "title", Event())
                try:
                    start = next(records)
                finally:
                    records.close()
            meta = start["x-experiment"]
            self.assertEqual(meta["input_sha256"], hashlib.sha256(p.read_bytes()).hexdigest())
            self.assertEqual(meta["solver_sha256"], hashlib.sha256(Path(sys.executable).read_bytes()).hexdigest())
            self.assertEqual(meta["budget_s"], 13)
            self.assertNotIn("seed", meta)
            self.assertNotIn(str(p), str(meta))

    def test_native_plan_cannot_invent_actual_override_or_search_seed(self):
        data = dict(argv=["secret", "--preprocessing_flag", "false", "/private/x"],
                    binary_sha256="a" * 64, problem_sha256="b" * 64, queue_format=1,
                    budget_s=10, pace_seconds=0, strategy="age", model="net",
                    model_metadata={"seed": 7, "model_sha256": "f" * 64, "backbone": "/private"},
                    intervention={"step": 1, "arm": "force", "winner": 2, "target": 1})
        events = list(iprover.convert([json.dumps(dict(type=t, data=d)) for t, d in (
            ("native_started", data), ("clause", dict(id=2, formula="p")),
            ("given", {"step": 1, "id": 2}), ("finish", {"status": "UNKNOWN"}))]))
        metadata = events[0]["x-experiment"]
        self.assertEqual(metadata["vary"], ["intervention"])
        self.assertEqual(metadata["preprocessor"], "off")
        self.assertNotIn("seed", metadata)
        self.assertNotIn("private", str(metadata))
        self.assertNotIn("secret", str(metadata))
        self.assertTrue(metadata["model"].endswith("f" * 64))
        self.assertNotIn("forced", events[2])
        self.assertEqual(iprover.experiment(dict(model="/private", seed=True, budget_s=-1)), {})
