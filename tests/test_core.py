"""End-to-end tests with synthetic records, temporary files and loopback HTTP."""
import io
import json
import sys
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, redirect_stderr, redirect_stdout
from http.client import HTTPConnection
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event, Thread, get_ident
from time import monotonic
from unittest.mock import patch

from prooftrace import __main__ as cli
from prooftrace import server
from prooftrace.protocol import Check, decode, encode, validated


START = dict(type="start", schema="prooftrace/v1", prover="Example", problem="示例",
             mode="search", selection="given")
FACT = dict(type="node", id="a", formula="p('雨')", parents=[], rule="input", role="input")
SELECT = dict(type="select", step=1, id="a")
END = dict(type="finish", status="unknown")


def lines(*events):
    return "".join(encode(event) + "\n" for event in events)


class ProtocolTests(unittest.TestCase):
    def test_round_trip_forward_references_and_summary(self):
        child = dict(FACT, id="b", parents=["a", "other", "a"], role="derived", rule="rewrite")
        pick = dict(SELECT, queue=dict(name="age", rank=2, size=2, score=-0.4),
                    forced=True, formula=FACT["formula"], at_ms=0)
        events = [START, child, FACT, pick, dict(SELECT, step=2, id="b", queue={}), END]
        audit = Check()
        stream = validated(decode(io.StringIO("\n" + lines(*events))), audit)
        self.assertEqual([next(stream), next(stream)], events[:2])
        self.assertEqual(audit.summary()["missing_parents"], 2)
        self.assertEqual(audit.summary()["status"], "incomplete")
        self.assertEqual(list(stream), events[2:])
        self.assertEqual(audit.summary(), dict(events=6, nodes=2, edges=2, selections=2,
                                               missing_parents=1, status="unknown"))

    def test_order_and_references(self):
        for events, message in [
            ([], "missing finish"),
            ([FACT, END], "start"),
            ([START, FACT], "missing finish"),
            ([START, END, FACT], "after finish"),
            ([START, FACT, FACT, END], "duplicate"),
            ([START, dict(FACT, parents=["a"]), END], "self reference"),
            ([START, SELECT, END], "unknown node"),
            ([START, FACT, dict(SELECT, step=2), END], "step gap"),
            ([START, FACT, SELECT, SELECT, END], "step gap"),
            ([START, dict(END, root="a")], "unknown root"),
            ([dict(START, mode="proof"), END], "proof has no selections"),
            ([dict(START, mode="proof", selection="none"), FACT, SELECT, END], "unexpected selection"),
        ]:
            with self.subTest(events=events), self.assertRaisesRegex(ValueError, message):
                list(validated(events))

    def test_bad_fields(self):
        queues = [None, [], {"size": 0}, {"rank": True}, {"name": " "}, {"rank": 2, "size": 1},
                  {"score": False}, {"score": float("nan")}, {"score": float("inf")}]
        for invalid in [
            [], {"type": "unused"}, dict(END, status="OK"), dict(END, detail=0),
            dict(FACT, id="b", parents=[1]), dict(FACT, id="b", formula=" "),
            dict(FACT, id="b", role="invalid"), dict(SELECT, at_ms=-1),
            dict(SELECT, step=True), dict(SELECT, forced=1), dict(SELECT, reason=""),
            *(dict(SELECT, queue=q) for q in queues),
        ]:
            with self.subTest(invalid=invalid), self.assertRaisesRegex(ValueError, "event 3"):
                list(validated([START, FACT, invalid, END]))

    def test_json_errors_report_source_line(self):
        with self.assertRaisesRegex(ValueError, "line 3"):
            list(decode(io.StringIO(lines(START) + '\n{"type":')))
        with self.assertRaisesRegex(ValueError, "line 2"):
            list(decode(io.StringIO(lines(START) + "\ufeff" + lines(END))))


class CommandTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)

    def command(self, *args, stdin="", expected=0):
        stdout, stderr = io.StringIO(), io.StringIO()
        with patch.object(sys, "stdin", io.StringIO(stdin)), redirect_stdout(stdout), redirect_stderr(stderr):
            try:
                code = cli.main(list(map(str, args)))
            except SystemExit as exc:
                code = exc.code
        self.assertEqual(code, expected, stderr.getvalue())
        return stdout.getvalue(), stderr.getvalue()

    def test_convert_check_and_never_overwrite(self):
        out = self.folder / "trace.jsonl"
        source = "% SZS status Unsatisfiable\ncnf(a,axiom,p).\ncnf(b,axiom,~p).\n" \
                 "cnf(c,plain,$false,inference(resolution,[],[a,b])).\n"
        self.command("convert", "--format", "tstp", "-", "--title", "庭院", "-o", out, stdin=source)
        saved = out.read_bytes()
        events = list(decode(io.StringIO(saved.decode())))
        self.assertEqual(events[0]["problem"], "庭院")
        self.assertEqual(events[-1]["root"], "c")
        summary = json.loads(self.command("check", out)[0])
        self.assertEqual(summary, dict(events=5, nodes=3, edges=2, selections=0, missing_parents=0,
                                       status="unsatisfiable"))
        _, error = self.command("convert", "-", "-o", out, stdin=lines(START, END), expected=2)
        self.assertIn("already exists", error)
        self.assertEqual(out.read_bytes(), saved)

    def test_stdin_and_exit_codes(self):
        trace = lines(START, FACT, SELECT, END)
        self.assertEqual(self.command("convert", "-", stdin="\ufeff" + trace)[0], trace)
        _, error = self.command("check", "-", stdin=lines(START, FACT), expected=2)
        self.assertIn("missing finish", error)
        summary, _ = self.command("check", "-", stdin=lines(START, dict(END, status="error")), expected=1)
        self.assertEqual(json.loads(summary)["status"], "error")

    def test_nonfinite_numbers_in_custom_metadata(self):
        for bad in ("NaN", "Infinity", "-Infinity", "1e999", "-1e999"):
            source = lines(START) + '{"type":"finish","status":"unknown","x-values":[' + bad + ']}\n'
            for action in ("check", "convert"):
                with self.subTest(action=action, bad=bad):
                    _, error = self.command(action, "-", stdin=source, expected=2)
                    self.assertIn("invalid JSON on line 2", error)
        good = lines(dict(START, **{"x-values": [0.0, -1e10]}), END)
        self.assertEqual(self.command("convert", "-", stdin=good)[0], good)

    def test_iprover_stdin_and_follow_accept_bom(self):
        source = '\ufeff{"type":"native_started","data":{}}\n{"type":"finish","data":{"status":"UNKNOWN"}}\n'
        summary, _ = self.command("check", "--format", "iprover", "-", stdin=source)
        self.assertEqual(json.loads(summary)["status"], "unknown")
        path = self.folder / "journal.jsonl"
        path.write_text(source, encoding="utf-8")
        args = cli.parser().parse_args(["serve", str(path), "--format", "iprover", "--follow"])
        stop = Event()
        with patch.object(stop, "wait", side_effect=AssertionError("polled past finish")):
            self.assertEqual([e["type"] for e in cli.read_events(args, stop)], ["start", "finish"])
        bad = source.replace('"data":{}', '"data":{"extra":NaN}')
        _, error = self.command("check", "--format", "iprover", "-", stdin=bad, expected=2)
        self.assertIn("Invalid iProver event on line 1", error)

    def test_missing_binary_and_invalid_follow(self):
        problem = self.folder / "example.p"
        problem.write_text("cnf(a,axiom,p).\n", encoding="utf-8")
        with patch.object(cli.subprocess, "Popen", side_effect=AssertionError("unexpected launch")):
            _, error = self.command("run", problem, "--vampire", self.folder / "absent", expected=2)
        self.assertIn("Vampire not found", error)
        for args in [(), ("-",), (problem, "--format", "tstp")]:
            with self.subTest(args=args):
                _, error = self.command("serve", "--follow", *args, expected=2)
                self.assertIn("--follow requires", error)

    def test_follow_waits_for_complete_unicode_record_then_stops_at_finish(self):
        path = self.folder / "growing.jsonl"
        data = ("\ufeff" + lines(START, FACT, SELECT, END)).encode()
        split = data.index("雨".encode()) + 1
        path.write_bytes(data[:split])
        stop = Event()
        args = cli.parser().parse_args(["serve", str(path), "--follow"])

        def append_once(timeout):
            with path.open("ab") as writer:
                writer.write(data[split:])
            stop.wait.side_effect = AssertionError("polled past the finish record")

        with patch.object(stop, "wait", side_effect=append_once):
            events = cli.read_events(args, stop)
            self.assertEqual(next(events), START)
            stop.wait.assert_not_called()
            self.assertEqual(list(events), [FACT, SELECT, END])
            stop.wait.assert_called_once()

    def test_tail_stop_and_source_truncation(self):
        path = self.folder / "growing.jsonl"
        path.write_bytes(b'{"half":')
        stop = Event()
        with path.open("rb") as source, patch.object(stop, "wait", side_effect=lambda _: stop.set()):
            self.assertEqual(list(cli.tail(source, stop)), [])
        with path.open("rb") as source:
            source.seek(0, 2)
            path.write_bytes(b"")
            with self.assertRaisesRegex(ValueError, "truncated"):
                next(cli.tail(source, Event()))


class ServerTests(unittest.TestCase):
    def start_server(self, tape=None):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        web = Path(temp.name)
        (web / "index.html").write_bytes(b'<body data-stream="off">')
        assets = patch.object(server, "WEB", web)
        assets.start()
        self.addCleanup(assets.stop)
        httpd = server.server(0, tape)
        self.assertEqual(httpd.server_address[0], "127.0.0.1")
        self.port = httpd.server_port
        thread = Thread(target=httpd.serve_forever, args=(0.02,), daemon=True)
        thread.start()

        def stop():
            httpd.shutdown()
            httpd.server_close()
            thread.join(timeout=2)
            self.assertFalse(thread.is_alive())

        self.addCleanup(stop)

    def request(self, path, expected=200, method="GET", **headers):
        with closing(HTTPConnection("127.0.0.1", self.port, timeout=3)) as conn:
            conn.request(method, path, headers=headers)
            response = conn.getresponse()
            data = response.read()
            self.assertEqual(response.status, expected, data[:200])
            self.assertEqual(response.getheader("Cache-Control"), "no-store")
            self.assertEqual(response.getheader("X-Content-Type-Options"), "nosniff")
            return data

    def test_optional_report_is_local_and_not_markup(self):
        for link in ('https://example.org/test.html', 'javascript:foo', 'http://127.0.0.1:80/"><b>.html'):
            with self.assertRaises(ValueError):
                server.server(0,study=link)
        url="http://127.0.0.1:8765/results/case.html"
        with server.server(0,study=url) as httpd:
            self.assertEqual(httpd.study,url)

    def test_idle_server_and_allowlist(self):
        self.start_server()
        self.assertIn(b'data-stream="off"', self.request("/", Host=f"localhost:{self.port}"))
        self.assertEqual(self.request("/index.html", method="HEAD"), b"")
        for path in ("/events", "/../__main__.py", "/%2e%2e/schema", "/nested/index.html"):
            self.request(path, 404)
        self.request("/", 403, Host=f"other.invalid:{self.port}")
        self.request("/", 403, Host="localhost:1")

    def test_live_publish_cursor_replay_and_completion(self):
        tape = server.Tape()
        self.addCleanup(tape.close)
        self.start_server(tape)
        self.assertIn(b'data-stream="on"', self.request("/"))
        self.request("/events", 403, Host="other.invalid")
        for bad in ("-1", "1", "NaN", "1.1"):
            self.request("/events?from=" + bad, 400)

        def page(cursor):
            header, *records = map(json.loads, self.request(f"/events?from={cursor}").splitlines())
            self.assertEqual(header["next"], cursor + len(records))
            return header, records

        self.assertEqual(page(0), (dict(next=0, count=0, done=False, error=None), []))
        tape.append(START)
        self.assertEqual(page(0)[1], [START])
        self.assertEqual(page(1)[1], [])
        nodes = [dict(FACT, id=str(i)) for i in range(1601)]
        for node in nodes:
            tape.append(node)
        first, batch = page(1)
        self.assertGreater(len(batch), 0)
        self.assertLess(len(batch), len(nodes))
        self.assertFalse(first["done"])
        tape.append(END)
        tape.finish()
        self.assertEqual(page(1)[1], batch)
        last, rest = page(first["next"])
        self.assertTrue(last["done"])
        self.assertEqual(batch + rest, nodes + [END])
        self.assertEqual(page(last["next"]), (last, []))

    def test_wait_timeout_validation_and_legacy_requests(self):
        tape = server.Tape()
        self.addCleanup(tape.close)
        self.start_server(tape)
        empty = self.request("/events")
        self.assertEqual(self.request("/events?from=&wait_ms=0"), empty)
        for bad in ("", "-1", "1.5", "NaN", "+5", "0_1", "5&wait_ms=1",
                    str(server.MAX_WAIT_MS + 1), "9"*5000):
            self.request("/events?from=0&wait_ms=" + bad, 400)
        before = monotonic()
        self.assertEqual(self.request("/events?from=0&wait_ms=50"), empty)
        self.assertGreaterEqual(monotonic() - before, 0.04)
        self.assertLess(monotonic() - before, 1.5)
        tape.append(START)
        with patch.object(tape.lock, "wait_for", side_effect=AssertionError("unexpected wait")):
            self.request("/events?from=2&wait_ms=900", 400)
            self.assertEqual(self.request("/events?from=0&wait_ms=900"), tape.page(0))
            self.assertEqual(self.request("/events?from=1"), tape.page(1))
            tape.finish()
            self.assertEqual(self.request("/events?from=1&wait_ms=900"), tape.page(1))

    def test_wait_notifies_every_reader_on_append_finish_error_or_shutdown(self):
        tape = server.Tape()
        self.addCleanup(tape.close)
        self.start_server(tape)

        def wake(cursor, publish):
            # Wait until both HTTP handlers enter the condition before publishing.
            blocked = Event()
            readers = set()
            wait = tape.lock.wait

            def entered(timeout=None):
                readers.add(get_ident())
                if len(readers) == 2:
                    blocked.set()
                return wait(timeout)

            with patch.object(tape.lock, "wait", side_effect=entered), ThreadPoolExecutor(2) as pool:
                path = f"/events?from={cursor}&wait_ms={server.MAX_WAIT_MS}"
                pending = [pool.submit(self.request, path) for _ in range(2)]
                self.assertTrue(blocked.wait(1))
                publish()
                pages = [f.result(timeout=1) for f in pending]
            self.assertEqual(*pages)
            return list(map(json.loads, pages[0].splitlines()))

        self.assertEqual(wake(0, lambda: tape.append(START)),
                         [dict(next=1, count=1, done=False, error=None), START])
        self.assertEqual(wake(1, tape.finish), [dict(next=1, count=1, done=True, error=None)])
        for closing_tape in (False, True):
            tape = server.Tape()
            self.addCleanup(tape.close)
            self.start_server(tape)
            action = tape.close if closing_tape else lambda: tape.finish("input error")
            error = "Stream closed before completion." if closing_tape else "input error"
            self.assertEqual(wake(0, action), [dict(next=0, count=0, done=True, error=error)])


if __name__ == "__main__":
    unittest.main()
