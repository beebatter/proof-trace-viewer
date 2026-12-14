"""Self-contained proof fixtures, no solver or network required."""
import json
import unittest

from prooftrace.adapters.tstp import convert


def parse(text):
    return list(convert(text.splitlines(keepends=True), title="Garden"))


class TstpTest(unittest.TestCase):
    def test_annotated_proof_is_not_search(self):
        rows = parse("""
            % SZS status Unsatisfiable for garden
            % SZS output start Proof for garden
            fof(f1,axiom,(
              rain(garden)),
              file('private/source.p','rain')).
            fof(f2,axiom,(
              ( ! [X0] : (~rain(X0) | wet_path(X0)) )),
              file('private/source.p','rule')).
            fof(f3,negated_conjecture,~wet_path(garden)).
            fof(f4,plain,wet_path(garden),inference(resolution,[],[f2,f1])).
            fof(f5,plain,(
               $false),inference(forward_subsumption_resolution,[],[f4,f3])).
            % SZS output end Proof for garden
        """)
        self.assertEqual(rows[0], dict(type="start", schema="prooftrace/v1",
                                       prover="TSTP", problem="Garden",
                                       mode="proof", selection="none", **{"x-syntax":"tptp"}))
        self.assertEqual([r["type"] for r in rows], ["start"]+["node"]*5+["finish"])
        self.assertEqual(rows[1]["role"], "input")
        self.assertEqual(rows[2]["formula"], "(\n              ( ! [X0] : (~rain(X0) | wet_path(X0)) ))")
        self.assertEqual(rows[3]["role"], "goal")
        self.assertEqual(rows[4]["parents"], ["f2", "f1"])
        self.assertEqual(rows[4]["rule"], "resolution")
        self.assertEqual(rows[4]["role"], "derived")
        self.assertEqual(rows[5]["role"], "contradiction")
        self.assertEqual(rows[-1]["status"], "unsatisfiable")
        self.assertEqual(rows[-1]["root"], "f5")
        self.assertNotIn("private", json.dumps(rows))

    def test_quotes_inline_comments_and_nested_inference(self):
        rows = parse(r"""
            /*
            % SZS status Timeout
            cnf(hidden,axiom,junk).
            */ cnf('a,b:1',axiom,p("hello, % /*[world]*/",2.75)). % trailing
            cnf('it\'s',axiom,'x.y').  cnf(12,axiom,r).
            tcf(clause,plain,(! [X:$i] : p(X)),
              inference('resolve,second',[status(thm)],[
                 'a,b:1':[bind(X,$fot(pair(a,b)))],
                 inference(unwrap,[],['it\'s', /* a comment */ 12, theory(equality)]),
                 file('private,local.p','missing'), 'a,b:1'
              ]),[description('private')]).
            # SZS status Theorem for garden
        """)
        self.assertEqual(len(rows), 6)
        self.assertEqual(rows[1]["formula"], 'p("hello, % /*[world]*/",2.75)')
        self.assertEqual(rows[2]["id"], "it's")
        self.assertEqual(rows[4]["rule"], "resolve,second")
        self.assertEqual(rows[4]["parents"], ["a,b:1", "it's", "12"])
        self.assertEqual(rows[-1]["status"], "proved")
        self.assertNotIn("root", rows[-1])
        self.assertNotIn("private", json.dumps(rows))

    def test_forward_references_and_unknown_parents(self):
        rows = parse("""
            tff(c,plain,($false),inference(step,[status(thm)],[later,absent])).
            tff(later,plain,(![Y:$i] : q(Y)),original).
            tff(original,axiom,q(a),file('private',ax)).
        """)
        self.assertEqual(rows[2]["parents"], ["original"])
        self.assertEqual(rows[-1]["status"], "unknown")
        self.assertIn("1 unresolved", rows[-1]["detail"])
        self.assertNotIn("root", rows[-1])

    def test_empty_clause_is_not_a_solver_verdict(self):
        rows = parse("cnf(a,plain,(($false))).")
        self.assertEqual(rows[1]["role"], "contradiction")
        self.assertEqual(rows[-1]["status"], "unknown")
        self.assertNotIn("root", rows[-1])
        self.assertEqual(parse("fof(a,plain,($false | p)).")[1]["role"], "input")

    def test_terminal_outcomes(self):
        for status, expected in (
            ("Timeout", "timeout"), ("CounterSatisfiable", "satisfiable"),
            ("Satisfiable", "satisfiable"), ("InputError", "error"),
            ("GaveUp", "unknown"), ("ResourceOut", "unknown"), ("Unknown", "unknown")
        ):
            with self.subTest(status=status):
                rows = parse(f"% SZS status {status} for private.p")
                self.assertEqual(rows[-1]["status"], expected)
                self.assertNotIn("private", json.dumps(rows))
                self.assertNotIn("root", rows[-1])

    def test_bad_input_reports_error_without_echoing_sources(self):
        for text in (
            "include('private').",
            "fof(a,axiom,p,file('private',__)). /* private",
            "fof(a,axiom,p,file('private',__)",
            "cnf(a,axiom,p,file('private',a]).",
            "cnf(x,axiom,p). cnf(x,axiom,q).",
            "cnf(x,plain,q,inference(bad,[],[x])).",
            "fof(x,plain,p,y). fof(y,plain,q,x).",
            "cnf(x,plain,q,inference(bad,[],private)).",
            "% SZS status Theorem\n% SZS output start Proof\ncnf(x,plain,$false).",
            "% SZS status Theorem\n% SZS status Timeout",
        ):
            with self.subTest(text=text):
                rows = parse(text)
                self.assertEqual(rows[-1]["status"], "error")
                self.assertNotIn("root", rows[-1])
                self.assertNotIn("private", json.dumps(rows))

    def test_bom_multiline_keyword_and_solver_noise(self):
        rows = parse("\ufeff% SZS status Theorem\nCNF refutation follows\nfof\n (x,axiom,p).")
        self.assertEqual(rows[1]["formula"], "p")
        self.assertEqual(rows[-1]["status"], "proved")

    def test_delivers_nodes_before_eof(self):
        def source():
            yield "cnf(1,axiom,p(a)).\n"
            self.fail("looked ahead")
        events = convert(source())
        self.assertEqual(next(events)["type"], "start")
        self.assertEqual(next(events)["formula"], "p(a)")


if __name__ == "__main__":
    unittest.main()
