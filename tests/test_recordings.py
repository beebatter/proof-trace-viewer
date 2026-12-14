"""The example catalog is independent of private data and the installed provers."""
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
from shutil import copytree
from tempfile import TemporaryDirectory
import unittest

from prooftrace import Dataset
from prooftrace.report import offline
from tools.bundle import release_files
from tools.samples import EX, recordings

ROOT = EX / "recordings"


class RecordingTests(unittest.TestCase):
    def test_public_collection_is_bound_to_original_inputs(self):
        index, traces = recordings()
        self.assertEqual(len(index["cases"]), 10)
        self.assertEqual(len(traces), 20)
        self.assertEqual(len({c["id"][:3] for c in index["cases"]}), 10)
        files = release_files()
        self.assertEqual(len(files), len(set(files)))
        pairs = []
        for item in index["cases"]:
            source = item["input"]
            self.assertEqual((ROOT / source["file"]).read_bytes(), source["text"].encode())
            self.assertNotRegex(source["text"], r"(?m)^\s*include\s*\(")
            self.assertIn(item["original_title"], source["text"])
            self.assertIn("examples/recordings/" + source["file"], files)
            self.assertEqual(len(item["traces"]), 2)
            kinds = []
            for entry in item["traces"]:
                raw = (ROOT / entry["file"]).read_bytes()
                self.assertIn("examples/recordings/" + entry["file"], files)
                events = traces[entry["key"]]
                self.assertEqual(list(map(json.loads, raw.splitlines())), events)
                self.assertFalse(any("x-reading" in e for e in events))
                header = events[0]
                self.assertEqual(header["x-experiment"]["budget_s"], 20)
                self.assertEqual(header["x-experiment"]["input_sha256"], source["sha256"])
                self.assertEqual(header["problem"], item["id"])
                self.assertEqual(events[-1]["status"], "unsatisfiable")
                kinds.append((header["prover"], header["selection"]))
            self.assertEqual(kinds, [("iProver", "given"), ("Vampire", "activation")])
            pairs.append([ROOT / ref["file"] for ref in item["traces"]])
        batch = Dataset(pairs=pairs).analyze(mode="structure")
        self.assertEqual(Counter(p["alignment"] for p in batch["pairs"]),
                         {"selection_mismatch": 9, "no_choices": 1})
        self.assertTrue(all(p["proof_overlap"] and p["count"] is None for p in batch["pairs"]))
        self.assertTrue(all(r["capabilities"]["proof"] == "available" for r in batch["runs"]))
        self.assertEqual(sum(r["missing_parents"] for r in batch["runs"]), 14)
        self.assertEqual(sum(r["selections"] for r in batch["runs"]), 305)

    def test_byte_changes_rebinding_and_aliases_fail_before_packaging(self):
        with TemporaryDirectory() as tmp:
            base = copytree(ROOT, Path(tmp).resolve() / "examples")
            file = base / "catalog.json"
            data = json.loads(file.read_bytes())
            case = data["cases"][0]
            source = case["input"]
            path = base / source["file"]
            original = path.read_bytes()
            path.write_bytes(original + b"\n")
            with self.assertRaisesRegex(ValueError, "SHA-256"):
                recordings(base)
            source["sha256"] = sha256(path.read_bytes()).hexdigest()
            file.write_text(json.dumps(data), encoding="utf8")
            with self.assertRaisesRegex(ValueError, "declared input"):
                recordings(base)
            path.write_bytes(original)
            source["sha256"] = sha256(original).hexdigest()
            first, second = case["traces"]
            second["key"] = first["key"]
            file.write_text(json.dumps(data), encoding="utf8")
            with self.assertRaisesRegex(ValueError, "repeated recording key"):
                recordings(base)
            source["file"] = "../" + path.name
            file.write_text(json.dumps(data), encoding="utf8")
            with self.assertRaisesRegex(ValueError, "recording file"):
                recordings(base)

    def test_no_catalog_in_exported_reports(self):
        index, traces = recordings()
        text = index["cases"][-1]["id"]
        for html in (offline(include_examples=False), offline(next(iter(traces.values())))):
            self.assertNotIn("window.PROOF_COLLECTION =", html)
            self.assertNotIn(text, html)
            self.assertNotIn(index["cases"][0]["input"]["text"], html)
            self.assertNotIn('<script defer src=', html)
