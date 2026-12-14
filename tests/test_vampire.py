"""Self-contained parser fixtures. Running these tests never invokes a solver."""
from io import StringIO
import subprocess
import sys
from threading import Event
import unittest
from unittest.mock import patch

from prooftrace.adapters.vampire import command, convert, run
from prooftrace.protocol import validated


def parse(text):
    return list(convert(text.splitlines(), "Example"))


class TestVampire(unittest.TestCase):
    def test_arguments(self):
        args = command("my vampire", "examples/file with spaces.p", 20)
        self.assertEqual(args[0], "my vampire")
        self.assertTrue(args[-1].endswith("file with spaces.p"))
        for key, value in {"mode": "vampire", "avatar": "off", "show_active": "on",
                           "show_new": "on", "show_passive": "on",
                           "proof": "on", "time_limit": "20s"}.items():
            self.assertEqual(args[args.index("--" + key) + 1], value)
        for limit in (True, 0, -1, 0.5):
            with self.assertRaises(ValueError):
                command("vampire", "x", limit)

    def test_incremental(self):
        def live():
            yield "[SA] active: 5. q(a) [resolution 1,2]"
            raise AssertionError("Converter read past the first live selection")

        stream = convert(live())
        start = next(stream)
        self.assertEqual(start["schema"], "prooftrace/v1")
        self.assertEqual(start["selection"], "activation")
        self.assertEqual(next(stream)["parents"], ["1", "2"])
        self.assertEqual(next(stream), {"type": "select", "step": 1, "id": "5"})

    def test_only_active_is_a_selection(self):
        rows = parse("""
            [SA] new: 1. p(a) [input(axiom)]
            [SA] passive: 1. p(a) [input(axiom)]
            [SA] new: 2. ~p(a) [input(negated conjecture)]
            [SA] active: 2. ~p(a) [input(negated conjecture)]
            [SA] active: 1. p(a) [input(axiom)]
            [SA] new: 3. $false [forward subsumption resolution 2,1]
            % SZS status Unsatisfiable for p
            % SZS output start Proof for p
            1. p(a) [input(axiom)]
            2. ~p(a) [input(negated conjecture)]
            3. $false [forward subsumption resolution 2,1]
            % SZS output end Proof for p
        """)
        nodes = [r for r in rows if r["type"] == "node"]
        self.assertEqual([r["role"] for r in nodes], ["input", "goal", "contradiction"])
        self.assertEqual(nodes[2]["rule"], "forward subsumption resolution")
        self.assertEqual(nodes[2]["parents"], ["2", "1"])
        self.assertEqual([r["id"] for r in rows if r["type"] == "select"], ["2", "1"])
        self.assertEqual(rows[-1]["status"], "unsatisfiable")
        self.assertEqual(rows[-1]["root"], "3")

    def test_late_preprocessing_parent_and_quoted_path(self):
        rows = parse("""
            [SA] new: 2. p(X0) [cnf transformation 1]
            [SA] active: 2. p(X0) [cnf transformation 1]
            % SZS status Theorem for x
            % SZS output start Proof for x
            1. ! [X0] : p(X0) [input(axiom) x "my [private] path.p"]
            2. p(X0) [cnf transformation 1]
            3. ~p(a) [input(negated conjecture)]
            4. $false [resolution 3, 2]
            % SZS output end Proof for x
        """)
        self.assertEqual(rows[1]["parents"], ["1"])
        self.assertEqual(rows[3]["formula"], "! [X0] : p(X0)")
        self.assertNotIn("private", str(rows))
        self.assertEqual(rows[-1]["status"], "proved")
        self.assertEqual(rows[-1]["root"], "4")

    def test_vampire_moves_literals_on_activation(self):
        rows = parse("""
            [SA] new: 2. ~rain(X0) | wet(path(X0)) [input(axiom)]
            [SA] active: 2. wet(path(X0)) | ~rain(X0) [input(axiom)]
            [SA] new: 5. ~rain(X0) | slippery(path(X0)) [resolution 2,3]
            [SA] active: 5. slippery(path(X0)) | ~rain(X0) [resolution 2,3]
            % SZS status Unsatisfiable for path
            % SZS output start Proof for path
            2. wet(path(X0)) | ~rain(X0) [input(axiom)]
            5. slippery(path(X0)) | ~rain(X0) [resolution 2,3]
            7. $false [forward subsumption resolution 6,1]
            % SZS output end Proof for path
        """)
        self.assertEqual(len(rows), 7)
        self.assertEqual(rows[1]["formula"], "~rain(X0) | wet(path(X0))")
        self.assertEqual(rows[2]["formula"], "wet(path(X0)) | ~rain(X0)")
        self.assertEqual(rows[4]["formula"], "slippery(path(X0)) | ~rain(X0)")
        self.assertEqual(rows[-1]["root"], "7")

    def test_permutations_keep_quoted_pipes_and_literal_counts(self):
        rows = parse("""
            [SA] new: 1. 'A | B' | c | c [input(axiom)]
            [SA] active: 1. c | c | 'A | B' [input(axiom)]
            [SA] active: 1. c | 'A | B' [input(axiom)]
        """)
        self.assertEqual(rows[2]["formula"], "c | c | 'A | B'")
        self.assertEqual(rows[-1]["status"], "error")

    def test_no_status_or_incomplete_evidence(self):
        for text in (
            "", "step 1. p(a) [input(axiom)]", "% SZS status GaveUp",
            "[SA] new: 6. $false [resolution 5,4]",
            "% SZS status Theorem",
            "% SZS status Theorem\n% SZS output start Proof\n6. $false [resolution 5,4]",
            "% SZS status Theorem\n% SZS output start Proof\n% SZS output end Proof",
        ):
            with self.subTest(text=text):
                result = parse(text)[-1]
                self.assertEqual(result["status"], "unknown")
                self.assertNotIn("root", result)

    def test_inconsistent_or_incompatible_logs(self):
        for text in (
            "[SA] active: 3. p(a)",
            "[SA] new: 5. p(a) [input(axiom)]\n[SA] active: 5. q(a) [input(axiom)]",
            "% SZS status Satisfiable\n% SZS status Theorem",
            "User error: invalid input",
        ):
            with self.subTest(text=text):
                self.assertEqual(parse(text)[-1]["status"], "error")

    def test_terminal_states(self):
        for szs, status in [("Timeout", "timeout"), ("Satisfiable", "satisfiable"),
                            ("CounterSatisfiable", "satisfiable"), ("InputError", "error")]:
            self.assertEqual(parse(f"% SZS status {szs} for x")[-1]["status"], status)

    def test_quoted_annotation_and_large_whitespace_formula(self):
        formula = "p('foo [input(axiom)]', 'two  words')" + " | q(X,Y)" * 3000
        rows = parse(f'[SA] active: 9. {formula} [input(axiom) x "a [path].p"]')
        self.assertEqual(rows[1]["formula"], formula)
        self.assertEqual(rows[1]["rule"], "input(axiom)")
        self.assertNotIn("path", str(rows))

    def test_incomplete_parent_and_invalid_end_marker(self):
        proof = ("% SZS status Theorem\n% SZS output start Proof\n"
                 "3. $false [resolution 1,2]\n% SZS output end Proof")
        self.assertEqual(parse(proof)[-1]["status"], "unknown")
        for text in (proof.replace("end Proof", "end CNFRefutation"),
                     proof.replace("Theorem", "Satisfiable"),
                     "% SZS status Satisfiable\n% SZS status Satisfiable"):
            self.assertEqual(parse(text)[-1]["status"], "error")

    def test_silent_timeout_and_truncated_record_are_distinct(self):
        rows = parse("[SA] active: 1. p [input(axiom)]\n"
                     "[SA] active: 2. q [resol\n% SZS status Timeout")
        self.assertEqual(rows[-1]["status"], "timeout")
        self.assertIn("truncated", rows[-1]["detail"])
        self.assertEqual(sum(r["type"] == "select" for r in rows), 1)
        rows = parse("[SA] active: 2. q [resol\n[SA] new: 3. r [input(axiom)]\n% SZS status Timeout")
        self.assertEqual(rows[-1]["status"], "error")


class LiveTest(unittest.TestCase):
    """A Python stdout producer exercises real pipes and signals, never a solver."""

    def setUp(self):
        self.stop = Event()
        self.raw = StringIO()

    def fake(self, body, seconds=10):
        with patch("prooftrace.adapters.vampire.command", return_value=[sys.executable, "-u", "-c", body]):
            yield from validated(run("unused", "unused", seconds, "Test", self.stop, raw=self.raw))

    def test_finite_stream_and_replay(self):
        source = ("[SA] new: 7. p('two  words') | q [input(axiom)]\n"
                  "[SA] active: 7. q | p('two  words') [input(axiom)]\n"
                  "% SZS status GaveUp\n")
        rows = list(self.fake(f"import sys; sys.stdout.buffer.write({source.encode()!r})"))
        self.assertEqual(self.raw.getvalue(), source)
        self.assertEqual(rows[-1]["status"], "unknown")
        times = [row.pop("at_ms") for row in rows]
        self.assertEqual(times, sorted(times))
        self.assertEqual(times[0], 0)
        # Launch controls are absent from the solver's stdout-only replay.
        controls = rows[0].pop("x-experiment")
        self.assertEqual(controls["budget_s"], 10)
        self.assertTrue(controls["collection"].endswith("+raw"))
        self.assertNotIn("seed", controls)
        self.assertEqual(rows, list(convert(self.raw.getvalue().splitlines(), "Test")))

    def test_unsuccessful_exit_and_no_output(self):
        for script in ("print('% SZS status Satisfiable'); raise SystemExit(1)", "pass"):
            rows = list(self.fake(script))
            self.assertEqual(rows[-1]["status"], "error")
            self.assertNotIn("root", rows[-1])

    def test_stream_larger_than_pipe_keeps_ids_and_distinct_activation_text(self):
        producer = """
for i in range(1, 4097):
    reason = f'resolution {i-1},1' if i > 1 else 'input(axiom)'
    print(f'[SA] new: {i}. p({i}) | q [{reason}]')
    print(f'[SA] passive: {i}. p({i}) | q [{reason}]')
    print(f'[SA] active: {i}. q | p({i}) [{reason}]')
print('% SZS status Unsatisfiable')
print('% SZS output start Proof')
print('4097. $false [resolution 4096,1]')
print('% SZS output end Proof')
"""
        rows = self.fake(producer)
        self.assertEqual(next(rows)["type"], "start")
        for i in range(1, 4097):
            node, choice = next(rows), next(rows)
            self.assertEqual(node["formula"], f"p({i}) | q")
            self.assertEqual(node["parents"], [str(i-1), "1"] if i > 1 else [])
            self.assertEqual((choice["id"], choice["step"], choice["formula"]),
                             (str(i), i, f"q | p({i})"))
        root, end = rows
        self.assertEqual(end["root"], root["id"])
        self.assertEqual(end["status"], "unsatisfiable")

    def test_kill_silent_producer_and_keep_complete_prefix(self):
        rows = list(self.fake("import time; print('[SA] active: 1. p [input(axiom)]'); "
                              "print('[SA] active: 2. q', end=''); time.sleep(10)", seconds=1))
        self.assertEqual([r["type"] for r in rows], ["start", "node", "select", "finish"])
        self.assertEqual(rows[-1]["status"], "timeout")
        self.assertIn("Truncated", rows[-1]["detail"])
        self.assertTrue(self.raw.getvalue().endswith("2. q"))

    def test_cancel_while_reading_and_before_launch(self):
        live = self.fake("import time; print('[SA] active: 1. p [input(axiom)]'); time.sleep(10)")
        self.assertEqual([next(live)["type"] for _ in range(3)], ["start", "node", "select"])
        self.stop.set()
        self.assertEqual(list(live)[0]["status"], "cancelled")
        with patch.object(subprocess, "Popen", side_effect=AssertionError("unexpected launch")):
            self.assertEqual(list(self.fake("pass"))[-1]["status"], "cancelled")


if __name__ == "__main__":
    unittest.main()
