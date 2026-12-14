"""Public event writer, tested without invoking a solver or a viewer."""
import io
import unittest
from contextlib import redirect_stdout

from prooftrace import TraceWriter
from prooftrace.protocol import Check, decode, validated


class Sink(io.StringIO):
    def __init__(self):
        super().__init__()
        self.flushes = 0

    def flush(self):
        self.flushes += 1
        super().flush()


class ProducerTests(unittest.TestCase):
    def test_one_flush_per_record_and_repeated_versions(self):
        out = Sink()
        with redirect_stdout(out):
            trace = TraceWriter("Engine", "问题", selection="given",
                                extensions={"x-meta": {"run": "A"}})
            self.assertEqual(out.flushes, 1)
            trace.node("a", "p(X)\n∨ q(X)", role="input", rule="fact",
                       at_ms=0, label="输入", extensions={"x-tags": ["P"]})
            self.assertEqual(out.flushes, 2)
            queue = {"name": "FIFO", "rank": 1, "size": 2, "score": 0}
            self.assertEqual(trace.select("a", formula="p(a)", queue=queue, forced=False,
                                          extensions={"x-batch": 1}), 1)
            self.assertEqual(out.flushes, 3)
            self.assertEqual(trace.select("a", formula="p(b)", reason="retry"), 2)
            self.assertEqual(out.flushes, 4)
            summary = trace.finish("timeout", detail="", extensions={"x-seconds": 1})
        self.assertEqual(out.flushes, 5)
        self.assertFalse(out.closed)
        self.assertEqual(out.getvalue().count("\n"), 5)
        audit = Check()
        out.seek(0)
        start, node, first, second, end = validated(decode(out), audit)
        self.assertEqual(summary, audit.summary())
        self.assertEqual(start["x-meta"]["run"], "A")
        self.assertEqual(node["at_ms"], 0)
        self.assertEqual(node["x-tags"], ["P"])
        self.assertEqual([n["formula"] for n in (node, first, second)],
                         ["p(X)\n∨ q(X)", "p(a)", "p(b)"])
        self.assertEqual(first["queue"], queue)
        self.assertEqual(first["x-batch"], 1)
        self.assertIs(first["forced"], False)
        self.assertNotIn("queue", second)
        self.assertNotIn("forced", second)
        self.assertNotIn("root", end)
        self.assertEqual(end["x-seconds"], 1)
        with self.assertRaises(ValueError):
            trace.finish("proved")
        self.assertEqual(out.flushes, 5)

    def test_proof_only_forward_references_and_explicit_outcome(self):
        out = io.StringIO()
        trace = TraceWriter("Engine", "Problem", mode="proof", stream=out)
        trace.node("b", "p(a)", parents=("a",), role="derived", rule="instance")
        trace.node("a", "p(X)", role="input", rule="axiom")
        summary = trace.finish("proved", root="b")
        self.assertEqual(summary["missing_parents"], 0)
        self.assertEqual(summary["selections"], 0)
        out.seek(0)
        start, *_, end = validated(decode(out))
        self.assertEqual(start["selection"], "none")
        self.assertEqual(end["root"], "b")

    def test_interruption_leaves_incomplete_trace(self):
        out = io.StringIO()
        trace = TraceWriter("Engine", "Problem", stream=out)
        trace.node("bottom", "$false", role="contradiction", rule="resolution")
        del trace
        out.seek(0)
        self.assertEqual([e["type"] for e in decode(out)], ["start", "node"])
        out.seek(0)
        with self.assertRaisesRegex(ValueError, "missing finish"):
            list(validated(decode(out)))

    def test_invalid_event_is_never_written_and_aborts_the_writer(self):
        for send in (
            lambda w: w.select("a", extensions={"step": 7}),
            lambda w: w.select("a", extensions={"x-": 7}),
            lambda w: w.select("a", extensions={"x-value": float("nan")}),
            lambda w: w.select("a", extensions={"x-value": {"1": "a", 1: "b"}}),
            lambda w: w.select("a", extensions={"x-value": [2**53+1]}),
            lambda w: w.select("a", extensions={"x-value": "\ud800"}),
            lambda w: w.select("a", queue={"rank": 2, "size": 1}),
            lambda w: w.select("missing"),
            lambda w: w.node("b", "p", role="input", rule="fact", parents="a"),
            lambda w: w.node("a", "q", role="input", rule="fact"),
            lambda w: w.finish("proved", root="missing"),
        ):
            with self.subTest(send=send):
                out = io.StringIO()
                trace = TraceWriter("Engine", "Problem", stream=out)
                trace.node("a", "p", role="input", rule="fact")
                before = out.getvalue()
                with self.assertRaises(ValueError):
                    send(trace)
                with self.assertRaisesRegex(ValueError, "previous event failed"):
                    trace.finish("proved")
                self.assertEqual(out.getvalue(), before)

    def test_proof_cannot_emit_selections_or_finish_a_cycle(self):
        out = io.StringIO()
        trace = TraceWriter("Engine", "Problem", mode="proof", stream=out)
        trace.node("a", "p", role="input", rule="fact")
        with self.assertRaises(ValueError):
            trace.select("a")
        out = io.StringIO()
        trace = TraceWriter("Engine", "Problem", mode="proof", stream=out)
        trace.node("a", "p", parents=["b"], role="derived", rule="substitution")
        trace.node("b", "q", parents=["a"], role="derived", rule="substitution")
        with self.assertRaisesRegex(ValueError, "cyclic"):
            trace.finish("proved", root="b")
        out.seek(0)
        self.assertNotIn("finish", [e["type"] for e in decode(out)])

    def test_partial_writes_and_broken_pipes_stop_delivery(self):
        class Short(io.StringIO):
            def write(self, s):
                return super().write(s[:-1])

        with self.assertRaisesRegex(OSError, "short write"):
            TraceWriter("Engine", "Problem", stream=Short())

        class Broken(io.StringIO):
            def flush(self):
                if self.tell() > 0 and self.getvalue().count("\n") > 1:
                    raise BrokenPipeError

        out = Broken()
        trace = TraceWriter("Engine", "Problem", stream=out)
        with self.assertRaises(BrokenPipeError):
            trace.node("a", "p", role="input", rule="fact")
        with self.assertRaisesRegex(ValueError, "previous event failed"):
            trace.finish("proved")
