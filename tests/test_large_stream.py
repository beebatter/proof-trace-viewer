"""Keep the spill path reproducible on tiny machines. These tests launch no solvers."""
import gc
from graphlib import CycleError, TopologicalSorter
from random import Random
import sqlite3
import unittest
from unittest.mock import patch

from prooftrace._index import Index
from prooftrace.adapters import interactive, vampire
from prooftrace.protocol import Check, Record

START = dict(type="start", schema="prooftrace/v1", prover="Lab", problem="test",
             mode="search", selection="given")
END = dict(type="finish", status="unknown")


def node(key, *parents):
    return dict(type="node", id=str(key), formula="p", parents=list(map(str, parents)),
                rule="test", role="derived")


class LargeStream(unittest.TestCase):
    def setUp(self):
        # Deliberately force hash collisions. Negative lookups may use a
        # filter, but neither an ID nor a formula may be identified by it.
        limits = patch.multiple(Index, _rows=8, _mask=1)
        limits.start()
        self.addCleanup(limits.stop)

    def test_disk_backed_duplicate_selection_and_missing_ids(self):
        audit = Check()
        audit.accept(START)
        keys = ["0001", "1", "a\0b", "a", "雨", "١", "🙂", "A", "x", "42"]
        audit.accept(node("first", *keys, *keys))
        self.assertEqual(audit.missing, set(keys))
        self.assertEqual(audit.edges, len(keys))
        with self.assertRaisesRegex(ValueError, "unknown node"):
            audit.accept(dict(type="select", step=1, id="0001"))
        for k in keys[:-1]:
            audit.accept(node(k))
        with self.assertRaisesRegex(ValueError, "duplicate"):
            audit.accept(node("0001"))
        audit.accept(dict(type="select", step=1, id="0001"))
        audit.accept(END)
        self.assertEqual(audit.seen, set(keys[:-1]) | {"first"})
        self.assertEqual(audit.missing, {keys[-1]})
        self.assertEqual(audit.summary()["selections"], 1)

    def test_long_chain_retires_closed_prefix_and_reports_cycle_location(self):
        for cycle in [False, True]:
            audit = Check()
            audit.accept(START)
            for i in range(5000):
                audit.accept(Record(node(i, i+1), f"line {i+1}"))
            audit.accept(Record(node(5000, 12) if cycle else node(5000), "line 5001"))
            self.assertIsNone(audit._dag)
            self.assertFalse(audit.missing)
            audit.accept(node("suffix", "future"))
            if cycle:
                with self.assertRaisesRegex(ValueError, "cyclic parent references at line"):
                    audit.accept(END)
            else:
                audit.accept(END)
                self.assertEqual(audit.missing, {"future"})

    def test_mixed_forward_and_late_parents_match_graphlib(self):
        rng = Random(513)
        for _ in range(75):
            order = list(range(40))
            rng.shuffle(order)
            audit, graph = Check(), TopologicalSorter()
            audit.accept(START)
            for k in order:
                parents = [rng.randrange(43) for _ in range(rng.randrange(4))]
                parents = [p for p in parents if p != k]
                graph.add(k, *parents)
                audit.accept(node(k, *parents))
            try:
                graph.prepare()
            except CycleError:
                with self.assertRaisesRegex(ValueError, "cyclic parent references"):
                    audit.accept(END)
            else:
                audit.accept(END)

    def test_vampire_evidence_and_versions_survive_spill(self):
        lines = ["[SA] new: 1. p('a | b') | r [input(axiom)]"]
        lines.extend(f"[SA] new: {i}. q({i}) [resolution {i-1}]" for i in range(2, 50))
        switched = "[SA] active: 1. r | p('a | b') [input(axiom)]"
        proof = ["% SZS status Unsatisfiable", "% SZS output start CNFRefutation",
                 "50. $false [resolution 49]", "% SZS output end CNFRefutation"]
        events = list(vampire.convert(lines+[switched]+proof))
        self.assertEqual(events[-3]["formula"], "r | p('a | b')")
        self.assertEqual(events[-1]["status"], "unsatisfiable")
        self.assertEqual(list(vampire.convert(lines+[switched.replace("r |", "s |")]+proof))[-1]["status"], "error")
        missing = list(vampire.convert(lines[1:]+proof))
        self.assertEqual(missing[-1]["status"], "unknown")

    def test_iprover_conflict_and_parent_walk_after_spill(self):
        tracker = interactive.Session()
        items = [dict(clause_id=i, clause=f"cnf(c_{i},plain,p({i}),file('x',a)).") for i in range(9)]
        for item in items:
            self.assertEqual(len(list(tracker.register(item))), 1)
        self.assertFalse(list(tracker.register(items[0])))
        with self.assertRaisesRegex(ValueError, "conflict"):
            list(tracker.register(dict(clause_id=0, clause="cnf(c_0,plain,q).")))
        list(tracker.register(dict(clause_id=9, clause="cnf(c_9,plain,$false,inference(res,[],[c_0])).")))
        list(tracker.consume(dict(tag="proof_out", clause_ids=[0, 9]), None))
        list(tracker.consume(dict(tag="szs_result_out", szs_status="% SZS status Unsatisfiable"), None))
        proof = "% SZS status Unsatisfiable\n% SZS output start CNFRefutation\ncnf(c_0,plain,p(0)).\ncnf(c_9,plain,$false).\n% SZS output end CNFRefutation"
        self.assertEqual(tracker.result(proof, 0)["root"], "c_9")

    def test_cleanup_and_large_payload(self):
        m = Index()
        m.put_new("a", "b" * (Index._bytes + 1))
        db = m.db
        self.assertIsNotNone(db)
        self.assertEqual(len(m.get("a")), Index._bytes + 1)
        del m
        gc.collect()
        with self.assertRaises(sqlite3.ProgrammingError):
            db.execute("select 1")
        with patch("sqlite3.connect", side_effect=sqlite3.OperationalError("disk error")):
            with self.assertRaisesRegex(OSError, "temporary trace"):
                Index().put_new("test", "x" * Index._bytes)
