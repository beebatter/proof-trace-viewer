"""Reader interoperability and failure handling without launching provers."""
import csv
import gzip
import io
import json
import re
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event
from unittest import TestCase
from unittest.mock import patch

from prooftrace import __main__ as cli
from prooftrace.adapters import registry
from prooftrace.protocol import Check, convert, encode, validated


GRAPH = {
    "problem": "Pip", "prover": "Rules", "status": "proved", "root": 2,
    "nodes": [
        {"id": 2, "formula": "animal(pip)", "parents": [0, "r"], "rule": "apply"},
        {"id": 0, "formula": "owl(pip)", "label": "猫头鹰", "at_ms": 0},
        {"id": "r", "formula": "owl(X) => animal(X)"},
    ],
    "selections": [
        {"id": 0, "reason": "FIFO", "forced": False, "queue": {"rank": 1, "size": 2}},
        {"step": 2, "id": "r", "at_ms": 3, "queue": {"score": -0.2}},
    ],
}


def read(source, fmt="auto", audit=None):
    return list(validated(convert(fmt, io.StringIO(source, newline=""), "Example"), audit))


def command(*args, data=""):
    stdout, stderr = io.StringIO(), io.StringIO()
    with redirect_stdout(stdout), redirect_stderr(stderr), patch("sys.stdin", io.StringIO(data)):
        try:
            code = cli.main(list(map(str, args)))
        except SystemExit as exc:
            code = exc.code
    return code, stdout.getvalue(), stderr.getvalue()


class FormatTests(TestCase):
    def test_cli_report_and_no_overwrite(self):
        with TemporaryDirectory() as folder:
            output = Path(folder) / "report.html"
            args = ["report", "-", "-o", output, "--title", "Pip"]
            code, path, err = command(*args, data="cnf(a,axiom,p).")
            self.assertEqual(code, 0, err)
            self.assertEqual(path.strip(), str(output))
            saved = output.read_bytes()
            self.assertIn(b'"problem":"Pip"', saved)
            self.assertIn("already exists", command(*args, data="id,formula\n1,x")[2])
            self.assertEqual(output.read_bytes(), saved)

    def test_cli_compare_formats_and_invalid_second_input(self):
        with TemporaryDirectory() as folder:
            output = Path(folder) / "compare.html"
            other = Path(folder) / "second.csv.gz"
            args = ["report", "-", "--compare", other, "--compare-format", "csv", "-o", output]
            self.assertEqual(command("report", "-", "--compare", "-", "-o", output)[0], 2)
            self.assertEqual(command("report", "-", "--compare-format", "csv", "-o", output)[0], 2)
            other.write_bytes(gzip.compress(b"id,formula\nx,\n"))
            self.assertEqual(command(*args, data=encode(GRAPH))[0], 2)
            self.assertFalse(output.exists())
            other.write_bytes(gzip.compress(b"id,formula\nx,p\n"))
            code, _, err = command(*args, data=encode(GRAPH))
            self.assertEqual(code, 0, err)
            embedded = re.search(r'<script id="embedded"[^>]*>(.*?)</script>',
                                 output.read_text(encoding="utf-8"), re.S)
            first, second = json.loads(embedded[1])
            self.assertEqual(first, read(encode(GRAPH)))
            self.assertEqual(second[0]["problem"], "second")
            self.assertEqual(second[0]["prover"], "CSV")

    def test_diagnostics_include_json_paths_and_lines(self):
        bad = '{"nodes":[\n {"id":1,"formula":"x"},\n {"id":9007199254740992,"formula":"x"}]}'
        with self.assertRaisesRegex(ValueError, r"line 3, nodes\[1\]"):
            read(bad)
        bad = '{"nodes":[{"id":0,"formula":"p"}],"selections":[\n{"id":0,"step":2}]}'
        with self.assertRaisesRegex(ValueError, r"line 2, selections\[0\]"):
            read(bad)
        with self.assertRaisesRegex(ValueError, r"line 2, events\[0\]"):
            read('[\n{"type":"node"}]')

    def test_graph_array_jsonl_roundtrip(self):
        audit = Check()
        events = read("\ufeff\n" + json.dumps(GRAPH, indent=2), audit=audit)
        self.assertEqual(events[0]["selection"], "decision")
        self.assertEqual(events[0]["x-order"], "separate")
        self.assertEqual(events[0]["problem"], "Pip")
        self.assertEqual(events[1]["parents"], ["0", "r"])
        self.assertEqual(events[2]["label"], "猫头鹰")
        self.assertEqual(events[4]["id"], "0")
        self.assertEqual(events[4]["step"], 1)
        self.assertFalse(events[4]["forced"])
        self.assertEqual(events[5]["queue"], {"score": -0.2})
        self.assertEqual(events[-1], dict(type="finish", root="2", status="proved"))
        self.assertEqual(audit.summary(), dict(events=7, nodes=3, edges=2, selections=2,
                                               missing_parents=0, status="proved"))
        for source in (json.dumps(GRAPH), json.dumps(events), json.dumps(events, indent=1),
                       "\n".join(map(encode, events))):
            self.assertEqual(read(source), events)

    def test_no_invented_choices_or_outcomes(self):
        source = '{"nodes":[{"id":"a","formula":"$false","parents":["missing"]}]}'
        code, out, err = command("check", "-", data=source)
        self.assertEqual(code, 0)
        self.assertEqual(json.loads(out)["missing_parents"], 1)
        self.assertIn("1 unresolved parent", err)
        start, node, end = read(source)
        self.assertEqual((start["mode"], start["selection"]), ("proof", "none"))
        self.assertNotIn("x-order", start)
        self.assertEqual((node["role"], node["rule"]), ("derived", "inference"))
        self.assertEqual(end, dict(type="finish", status="unknown"))

    def test_bad_graph(self):
        for bad, message in [
            ({"nodes": []}, "nodes"),
            ({"nodes": [{"id": True, "formula": "p"}]}, "nodes\\[0\\]"),
            ({"nodes": [{"id": 2**53, "formula": "p"}]}, "safe integer"),
            ({"nodes": [{"id": 1, "formula": "p", "parents": "x"}]}, "parents"),
            ({"nodes": [{"id": 1, "formula": ""}]}, "formula"),
            ({"nodes": [{"id": 1, "formula": "p"}, {"id": "1", "formula": "q"}]}, "duplicate"),
            ({"selections": [{"id": "r", "step": 2}]}, "step gap"),
            ({"selections": [{"id": "b"}]}, "unknown node"),
            ({"selection": "none"}, "bad selection"),
            ({"root": "other"}, "unknown root"),
            ({"status": "ok"}, "bad status"),
        ]:
            with self.subTest(bad=bad), self.assertRaisesRegex(ValueError, message):
                read(json.dumps({**GRAPH, **bad}))

    def test_csv_unicode_quotes_large_cells_and_physical_lines(self):
        records = ('\ufeff"id",formula,parents,role,rule,label,extra\r\n'
                   ' b ,"  f(""雨"",\r\nx)  ",a | c,,, 中 ,ignored\r\n'
                   'a,p,,,,,\r\nc,q,,,,,\r\n')
        start, node, _, _, end = read(records)
        self.assertEqual(start["selection"], "none")
        self.assertEqual(node, dict(type="node", id="b", formula='  f("雨",\r\nx)  ',
                                    parents=["a","c"], role="derived", rule="inference", label="中"))
        self.assertEqual(end["status"], "unknown")
        with self.assertRaisesRegex(ValueError, "line 6"):
            read(records + "c,q,,,,,\r\n")
        prior = csv.field_size_limit()
        text = "a" * 150000
        self.assertEqual(read("id,formula\nx," + text)[1]["formula"], text)
        self.assertEqual(prior, csv.field_size_limit())

    def test_bad_csv(self):
        for source, message in (("id,formula\n", "no nodes"),
                                ("id,role\n", "line 1"),
                                ("id,formula,id\n", "duplicate"),
                                ("id,formula,\n", "empty"),
                                ("id,formula\n1\n", "line 2"),
                                ('id,formula\n1,"x\n', "line 2"),
                                ("id,formula,parents\n1,x,a||b\n", "line 2"),
                                ("id,formula\n1,  \n", "line 2")):
            with self.subTest(source=source), self.assertRaisesRegex(ValueError, message):
                read(source, "csv")

    def test_long_chain_and_indirect_cycle(self):
        # A closed prefix, a long forward-reference chain and one closing edge.
        source = "id,formula,parents\np,input,\n" + "".join(f"{i},p,{i+1}\n" for i in range(2500))
        audit = Check()
        read(source + "2500,last,p", audit=audit)
        self.assertFalse(audit.missing)
        with self.assertRaisesRegex(ValueError, "cyclic parent references at line"):
            read(source + "2500,last,0")

    def test_raw_log_autodetection_and_errors(self):
        fixtures = [('% Some output\n[SA] active: 1. p [input(axiom)]\n', "Vampire"),
                    ('% SZS status Timeout\ncnf(a,plain,p).', "TSTP"),
                    ('\ufeff{"type":"native_started","data":{}}\n{"type":"finish","data":{}}\n', "iProver")]
        for text, prover in fixtures:
            with self.subTest(prover=prover):
                self.assertEqual(read(text)[0]["prover"], prover)
        for source in ("", "random program output\n", "[]", "{}",
                       '{\n "nodes":[\n}', "id,formula\nx,\n", "[SA] bad\n", "fof(a,plain,q"):
            with self.subTest(source=source):
                code, out, err = command("check", "-", data=source)
                self.assertNotEqual(code, 0, out)
                self.assertTrue(err)
        with self.assertRaisesRegex(ValueError, "no Vampire clause"):
            read("no data", "vampire")

    def test_stream_does_not_wait_for_second_line(self):
        def source(first):
            yield first
            self.fail("read too far")
        for first in (encode(read(json.dumps(GRAPH))[0]), '{"type":"native_started","data":{}}'):
            events = convert("auto", source(first), "test", follow=True)
            self.assertEqual(next(events)["type"], "start")
        with self.assertRaisesRegex(ValueError, "--follow requires"):
            convert("auto", source(json.dumps(GRAPH)), "test", follow=True)

    def test_cli_compressed_graph_and_serve_source(self):
        with TemporaryDirectory() as folder:
            path = Path(folder) / "study.input.gz"
            path.write_bytes(gzip.compress(b"id,formula\nx,p\n"))
            code, output, err = command("convert", path)
            self.assertEqual(code, 0, err)
            events = read(output)
            self.assertEqual(events[0]["problem"], "study")
            args = cli.parser().parse_args(["serve", str(path)])
            self.assertEqual(list(cli.read_events(args, Event())), events)
            path.write_bytes(path.read_bytes()[:-2])
            self.assertEqual(command("check", path)[0], 2)
            path.write_bytes(gzip.compress(b"id,formula\nx,p\ny,\xff\n"))
            self.assertIn("line 3: invalid UTF-8", command("check", path)[2])

    def test_journal_disk_checks_trailer_without_blocking_live_reader(self):
        journal = ('{"type":"native_started","data":{}}\n'
                   '{"type":"finish","data":{"status":"Theorem","proof_complete":true}}\n')
        self.assertEqual(read(journal)[-1]["status"], "unknown")
        with TemporaryDirectory() as folder:
            path = Path(folder) / "log.gz"
            path.write_bytes(gzip.compress(journal.encode())[:-3])
            self.assertEqual(command("check", path)[0], 2)
            path.write_bytes(gzip.compress((journal + "garbage").encode()))
            self.assertIn("line 3", command("check", path)[2])
            path.write_bytes(gzip.compress(journal.encode()))
            self.assertEqual(command("check", path)[0], 0)

    def test_malformed_solver_output_cannot_report_success(self):
        with TemporaryDirectory() as folder:
            path = Path(folder) / "diagnostic.html"
            code, _, err = command("report", "-", "-o", path, data="cnf(a,plain,p")
            self.assertEqual(code, 1)
            self.assertIn("line 1", err)
            self.assertIn('"status":"error"', path.read_text(encoding="utf-8"))

    def test_explicit_only_registry(self):
        def reader(lines, title):
            return convert("csv", lines, title)
        with patch.dict(registry._readers):
            registry.register("lab", reader, description="Local reader")
            self.assertIn("lab", command("formats")[1])
            self.assertEqual(command("check", "--format", "lab", "-", data="id,formula\n1,p")[0], 0)
            for name in ("lab", "auto", "csv", "some.module", ""):
                with self.assertRaises(ValueError):
                    registry.register(name, reader, description="bad")
            registry.formats().clear()
            self.assertIn("lab", registry.formats())
            with self.assertRaisesRegex(ValueError, "unknown format"):
                read("x", "nonexistent")
