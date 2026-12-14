"""Evidence for clause-key invariants, independent of protocol adapters."""
from itertools import combinations_with_replacement, permutations, product
import json
from pathlib import Path
import shutil
import subprocess
import unittest

from prooftrace.formulakey import analyze, body, key


def graph_clauses():
    """All three-edge directed multigraphs on up to three variables."""
    for edges in combinations_with_replacement(product("XYZ", repeat=2), 3):
        yield edges, "|".join(f"e({x},{y})" for x, y in edges)


class FormulaKeyTests(unittest.TestCase):
    def test_exact_default(self):
        formula = "  CNF ('a,b', plain, (p(X)  | q(X)), file('p',x)). "
        self.assertEqual(body(formula), "(p(X)  | q(X))")
        self.assertEqual(analyze(formula), {"key": body(formula), "normalized": False, "reason": "exact"})
        self.assertNotEqual(key(formula), key(formula.replace("X", "Y")))
        with self.assertRaises(ValueError):
            key(formula, "semantic")

    def test_default_sort_and_alpha_renaming(self):
        left = "tcf(x,plain,![X:$i, Y:$i]: (~q(X)|p(X,f(Y))))."
        right = "cnf(y,axiom, (p(B,f(A)) | ~q(B)))."
        self.assertEqual(key(left, "structure"), key(right, "structure"))
        self.assertEqual(key(left, "structure"), key("p(Z,f(U))|~q(Z)", "structure"))
        self.assertNotEqual(key(left, "structure"), key("p(Z,f(U))|~q(U)", "structure"))
        self.assertNotEqual(key("p(X)|p(X)", "structure"), key("p(X)", "structure"))
        self.assertNotEqual(key("p('X')", "structure"), key("p('Y')", "structure"))
        self.assertNotEqual(key("f(a) = g(X)", "structure"), key("f(a) != g(X)", "structure"))

    def test_multigraph_isomorphism_oracle(self):
        # Brute-force variable bijections instead of the production search over
        # literal order. Both partitions must agree, including self-loops.
        by_orbit, by_key = {}, {}
        for edges, formula in graph_clauses():
            orbit = min(tuple(sorted((rename[x], rename[y]) for x, y in edges))
                        for rename in (dict(zip("XYZ", p)) for p in permutations("ABC")))
            result = analyze(formula, "structure")
            self.assertTrue(result["normalized"], formula)
            value = result["key"]
            self.assertEqual(value, by_orbit.setdefault(orbit, value))
            self.assertEqual(orbit, by_key.setdefault(value, orbit))
            self.assertEqual(value, key("|".join(reversed(formula.split("|"))), "structure"))

    def test_fallback_has_disjoint_identity_and_reason(self):
        unknown = ["", "![X:$int]: p(X)", "![X]:p(X)|q(X)", "![X]:p(Y)",
                   "![X,X]:p(X)", "~(p(X)|q(Y))", "p()","p(A) & q(A)", "p(X) => q(X)",
                   "p(X))", "fof(n,plain,p(X)).", "cnf(u,wrong,p(X)).", "cnf(x,plain,p(X))"]
        limited = ["a" * 16385, "f(" * 65 + "a" + ")" * 65,
                   "|".join("p(X%d)" % n for n in range(10))]
        for text in unknown + limited:
            self.assertEqual(analyze(text, "structure"), {
                "key": "text:" + body(text), "normalized": False,
                "reason": "limit" if text in limited else "unsupported",
            })
        normal = key("p(X)", "structure")
        self.assertNotEqual(normal, key(normal, "structure"))

    @unittest.skipUnless(shutil.which("node"), "Node.js is optional for the Python SDK")
    def test_browser_sdk_parity(self):
        cases = [x for _, x in graph_clauses()]
        cases.extend([
            "  \ufeffcnf(a,plain,  (~p(X) | q(Y)) ,inference(s,[],[a,b])).\n",
            "tcf(a,plain,![X:$i,Y:$i]: (f(X) = Y|q(X,Y))).",
            "thf(a,plain,p(X)).", "tff(a,plain,p(X)).", "fof(a,plain,p(X)).",
            "![X]: (~p(X)|q(X))", "~(a != b)", "p(+12,-0.1,2/7,1e-3,0.5E+6)",
            "p(X)|q(Y)", "p(Z)|p(X)|p(Y)|q(Y,Z,Z)", "a_01(X,$sum(X,1))",
            "p('foo,|@',\"bar|@\")", r"q('it\'s',X)", "p('雪')", "p(X) <=> q(Y)",
            "p(@)", "p(X||Y)", "![X:$real]:p(X)", "p(#)|~f(_)",
            "|".join(f"p(X{i})" for i in range(10)), "😀" * 9000,
        ])
        module_path = Path(__file__).resolve().parents[1] / "prooftrace/web/formulakey.js"
        program = """
            const api=require(process.argv[1]);
            const input=JSON.parse(require('node:fs').readFileSync(0,'utf8'));
            process.stdout.write(JSON.stringify(input.map(text=>[
              api.analyze(text),api.analyze(text,'structure')])));
        """
        result = subprocess.run(["node", "-e", program, str(module_path)], check=True,
                                input=json.dumps(cases), text=True, encoding="utf-8", capture_output=True)
        expected = [[analyze(text), analyze(text, "structure")] for text in cases]
        self.assertEqual(json.loads(result.stdout), expected)
