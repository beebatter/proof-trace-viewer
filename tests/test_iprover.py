"""Tiny synthetic Observatory messages only. No installed solver is required."""
import json
import unittest

from prooftrace.adapters.iprover import convert


def record(kind, **data):
    return json.dumps({"type": kind, "data": data}) + "\n"


START = record("native_started", argv=["sensitive-launch-argument"])
BODY = "(file('public',X) | p('x,y'))"
FORMULA = "cnf(c_8,axiom," + BODY + ",file('private-dir/secret,test.p', rain))."
INPUT = record("clause", id=8, rule="file", role="axiom", body=BODY, formula=FORMULA, elapsed_s=0.012345)
QUEUE = {"id": 8, "queue": 2, "order": "age", "member_count": 20,
         "intervention": {"step": 1, "arm": "force", "target": 8, "winner": 7}}
CHOICE = record("given", id=8, step=1, formula=FORMULA, trace={"queue": QUEUE}, elapsed_s=0.02)
GOAL = record("clause", id=9, formula="cnf(c_9,negated_conjecture,~p(a)).", role="negated_conjecture")
EMPTY = record("clause", id=10, formula="cnf(c_10,plain,($false),inference(resolution,[],[c_9,c_8])).",
               body="($false)", parents=[9, 8], rule="resolution", phase="proof_output")
FINISH = record("finish", status="Theorem", proof_complete=True, empty_clause_ids=[10],
                proof_ids=[8, 9, 10], clause_count=3, given_count=1)


class IProverAdapterTest(unittest.TestCase):
    def test_stream_and_provenance(self):
        def source():
            yield from (START, INPUT, GOAL, CHOICE, EMPTY, record("proof", ids=[8, 9, 10]), FINISH)
            raise AssertionError("reader must not wait for EOF after finish")

        events = iter(convert(source(), "Local example"))
        start, fact, goal, choice, empty, result = events
        self.assertEqual(start["schema"], "prooftrace/v1")
        self.assertEqual(start["selection"], "given")
        self.assertEqual(start["problem"], "Local example")
        self.assertNotIn("sensitive", str(start))
        self.assertEqual(fact["formula"], FORMULA.replace("private-dir/secret,test.p", "redacted"))
        self.assertEqual(fact["at_ms"], 12.345)
        self.assertEqual(goal["role"], "goal")
        self.assertEqual(choice["type"], "select")
        self.assertEqual(choice["at_ms"], 20)
        self.assertEqual(choice["queue"], {"name": "Q2", "size": 20})
        self.assertTrue(choice["forced"])
        self.assertEqual(empty["parents"], ["c_9", "c_8"])
        self.assertEqual(empty["role"], "contradiction")
        self.assertEqual(result["status"], "proved")
        self.assertEqual(result["root"], "c_10")

    def test_incomplete_evidence_and_exhaustion(self):
        self.assertEqual(list(convert([START, INPUT]))[-1]["status"], "unknown")
        for raw, status in [("CENSORED", "timeout"), ("Unsatisfiable", "unknown"),
                            ("Theorem", "unknown"), ("Satisfiable", "satisfiable"),
                            ("TECHNICAL_FAILURE", "error"), ("INCOMPLETE_PROOF", "error")]:
            with self.subTest(raw=raw):
                result = list(convert([START, INPUT, record("finish", status=raw, error="private-text")]))[-1]
                self.assertEqual(result["status"], status)
                self.assertNotIn("root", result)
                self.assertNotIn("private-text", str(result))

    def test_no_assumed_rank_or_override(self):
        for q in ({}, {"error": "private-text"}, dict(QUEUE, rejected=1), dict(QUEUE, id=99),
                  dict(QUEUE, intervention={"step": 1, "arm": "keep"})):
            with self.subTest(q=q):
                given = record("given", id=8, step=1, trace={"queue": q})
                select = list(convert([INPUT, given]))[2]
                self.assertNotIn("forced", select)
                self.assertNotIn("private-text", str(select))
                self.assertNotIn("rank", select.get("queue", {}))

    def test_invalid_journals_fail_closed(self):
        for lines in ([], ["bad json"], [START, START], [CHOICE], [INPUT, CHOICE, CHOICE],
                      [INPUT, record("given", step=1, id=8, formula="changed")],
                      [INPUT, record("finish", status="UNKNOWN", clause_count=100)],
                      [record("clause", id=1, formula="")],
                      [json.dumps({"seq": 2, "type": "native_started", "data": {}})],
                      [record("clause", id=1, formula="p", elapsed_s=-1)]):
            with self.subTest(lines=lines), self.assertRaises(ValueError):
                list(convert(lines))

    def test_redact_only_sources(self):
        for path in [r"'private-dir/a\'b.p'", '"private,filename"', "private"]:
            formula = f"tcf(c_8,plain,![X:$i,Y:$i]:{BODY},file({path}, orig))."
            node = list(convert([record("clause", id=8, formula=formula)]))[1]
            self.assertEqual(node["formula"], formula.replace(path, "'redacted'"))


if __name__ == "__main__":
    unittest.main()
