"""Recovery contracts over real spools, append-only files and HTTP requests."""
from contextlib import closing
import hashlib
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import tempfile
from threading import Event, Thread
from time import monotonic
from unittest import TestCase
from unittest.mock import patch

from prooftrace.__main__ import FollowError, tail
from prooftrace.protocol import encode
from prooftrace.server import Tape, server


def row(n):
    return dict(type='node', id=str(n), role='input', rule='axiom', parents=[],
                formula=f'p("山 {n}")')


class PrefixTests(TestCase):
    def test_sparse_seek_and_long_readers(self):
        events = [row(n) for n in range(4097)]
        expected = [hashlib.sha256(b'').hexdigest()]
        sha = hashlib.sha256()
        with closing(Tape()) as tape:
            for event in events:
                tape.append(event)
                sha.update((encode(event)+'\n').encode())
                expected.append(sha.hexdigest())
            for pos in range(len(events), -1, -17):
                self.assertEqual(tape.prefix(pos), expected[pos])
            self.assertLessEqual(len(tape._recent), 64)
            self.assertEqual(len(tape._hashes), len(events)//tape._stride + 1)
            tape.finish()
            at = 0
            while True:
                body, token = tape.read_page(at, prefix=expected[at])
                meta, *page = map(json.loads, body.splitlines())
                self.assertEqual(page, events[at:meta['next']])
                at = meta['next']
                self.assertEqual(token, expected[at])
                if meta['done']:
                    break
            self.assertEqual(at, len(events))

    def test_large_record_is_never_split(self):
        huge = dict(row(0), formula='q('+'a'*1_500_001+')')
        with closing(Tape()) as tape:
            tape.append(huge)
            tape.append(row(1))
            page, token = tape.read_page(0)
            self.assertEqual(json.loads(page.splitlines()[1]), huge)
            self.assertEqual(token, hashlib.sha256((encode(huge)+'\n').encode()).hexdigest())
            self.assertEqual(json.loads(tape.read_page(1,prefix=token)[0].splitlines()[1]), row(1))

    def test_rebuilt_service_and_prefix_conflict(self):
        with closing(Tape()) as first, closing(Tape()) as other, server(0, first) as http:
            worker = Thread(target=http.serve_forever, args=(.01,), daemon=True)
            worker.start()

            def request(query, status):
                with closing(HTTPConnection("127.0.0.1", http.server_port, timeout=3)) as sock:
                    sock.request("GET", "/events?"+query)
                    r = sock.getresponse()
                    data = r.read()
                    self.assertEqual(r.status, status, data[:100])
                    return r.headers, data

            try:
                for event in [row(1), row(2), row(3)]:
                    first.append(event)
                head, _ = request('from=0', 200)
                token = head['X-Proof-Prefix']
                self.assertEqual(token, first.prefix(3))
                http.tape = other
                query = f"from=3&prefix={token}"
                request(query, 425)
                for event in [row(1), row(2), row(3), row(4)]:
                    other.append(event)
                head, body = request(query, 200)
                self.assertEqual(head['X-Proof-Resume'], token)
                self.assertNotEqual(head['X-Proof-Trace'], first.source)
                self.assertEqual(head['X-Proof-Prefix'], other.prefix(4))
                self.assertEqual(list(map(json.loads, body.splitlines()[1:])), [row(4)])
                for bad in ["", "xyz", "0"*65, "f"*64+"&prefix="+token]:
                    request("from=3&prefix="+bad, 400)
                request("from=1&from=3", 400)
                request("from=9007199254740992&prefix="+token, 400)
                request("from=3&prefix="+"a"*64, 409)
                other.finish()
                request("from=9&prefix="+token, 409)
            finally:
                http.shutdown()
                worker.join()


class StreamTests(TestCase):
    def setUp(self):
        self.tape = Tape()
        self.addCleanup(self.tape.close)
        self.http = server(0, self.tape)
        self.addCleanup(self.http.server_close)
        worker = Thread(target=self.http.serve_forever, args=(.01,), daemon=True)
        worker.start()
        self.addCleanup(worker.join)
        self.addCleanup(self.http.shutdown)

    def request(self, query="from=0", status=200, method="GET", **headers):
        sock = HTTPConnection("127.0.0.1", self.http.server_port, timeout=3)
        self.addCleanup(sock.close)
        headers.setdefault("Accept", "application/x-prooftrace-stream")
        sock.request(method, "/events?"+query, headers=headers)
        response = sock.getresponse()
        self.addCleanup(response.close)
        self.assertEqual(response.status, status)
        return response

    def frame(self, response, cursor):
        meta = json.loads(response.readline())
        self.assertIs(type(meta["last"]), bool)
        self.assertEqual(meta["prefix"], self.tape.prefix(meta["next"]))
        self.assertLessEqual(cursor, meta["next"])
        self.assertLessEqual(meta["next"], meta["count"])
        rows = [json.loads(response.readline()) for _ in range(meta["next"] - cursor)]
        self.assertEqual(response.readline(), b"\n")
        if meta["done"]:
            self.assertTrue(meta["last"])
        if meta["last"]:
            self.assertEqual(response.read(), b"")
        return meta, rows

    def test_live_flush_heartbeat_append_and_error(self):
        self.tape.append(row(0))
        response = self.request("from=0&wait_ms=80")
        self.assertEqual(response.headers["Content-Type"], "application/x-prooftrace-stream; charset=utf-8")
        self.assertEqual(response.headers["X-Proof-Trace"], self.tape.source)
        self.assertEqual(response.headers["Cache-Control"], "no-store")
        self.assertNotIn("Content-Length", response.headers)
        first, events = self.frame(response, 0)
        self.assertFalse(first["last"])
        self.assertEqual(events, [row(0)])
        # A heartbeat has an empty event list and the same prefix.
        self.assertEqual(self.frame(response, 1), (first, []))
        event = dict(row(1), formula='山\n\n谷')
        self.tape.append(event)
        while True:
            meta, rows = self.frame(response, 1)
            self.assertFalse(meta["last"])
            if rows:
                break
        self.assertEqual(rows, [event])
        self.tape.finish("invalid input")
        while True:
            meta, rows = self.frame(response, 2)
            self.assertFalse(rows)
            if meta["last"]:
                break
        self.assertTrue(meta["done"])
        self.assertEqual(meta["error"], "invalid input")

    def test_byte_rotation_and_verified_resume(self):
        events = [row(n) for n in range(1504)]
        for event in events:
            self.tape.append(event)
        self.tape.finish()
        with patch("prooftrace.server.STREAM_BYTES", 256):
            first, rows = self.frame(self.request(), 0)
        self.assertFalse(first["done"])
        self.assertTrue(first["last"])
        cursor = first["next"]
        token = first["prefix"]
        response = self.request(f"from={cursor}&wait_ms=900&prefix={token}")
        self.assertEqual(response.headers["X-Proof-Resume"], token)
        end, rest = self.frame(response, cursor)
        self.assertTrue(end["done"])
        self.assertEqual(rows + rest, events)
        # Without rotation both pages share one HTTP response.
        response = self.request()
        both, rows = self.frame(response, 0)
        self.assertFalse(both["last"])
        self.assertEqual(self.frame(response, both["next"]), (end, rest))

    def test_deadline_and_nonblocking_empty_tail(self):
        with patch("prooftrace.server.STREAM_SECONDS", .06):
            before = monotonic()
            meta, rows = self.frame(self.request("from=0&wait_ms=1500"), 0)
            self.assertLess(monotonic() - before, 1)
        self.assertEqual(rows, [])
        self.assertFalse(meta["done"])
        self.assertTrue(meta["last"])
        self.assertEqual(self.frame(self.request("wait_ms=0"), 0), (meta, []))

    def test_validation_precedes_headers_and_legacy_pages_are_unchanged(self):
        self.tape.append(row(0))
        for query in ("from=-1", "from=1&from=1", "from=2", "prefix=bad", "wait_ms=-1",
                      "wait_ms=4&wait_ms=5", "wait_ms=2001"):
            self.request(query, 400)
        self.request(status=403, Host="other.invalid")
        self.request("from=1&prefix=" + "0"*64, 409)
        pending = "from=2&prefix=" + "0"*64
        self.request(pending, 425)
        self.tape.finish()
        self.request(pending, 409)
        for accept in ("*/*", "application/x-ndjson", "application/x-prooftrace-stream;q=0"):
            response = self.request(Accept=accept)
            self.assertEqual(response.headers["X-Proof-Prefix"], self.tape.prefix(1))
            self.assertEqual(response.read(), self.tape.page(0))
        head = self.request(method="HEAD")
        self.assertEqual(int(head.headers["Content-Length"]), len(self.tape.page(0)))
        self.assertEqual(head.read(), b"")

    def test_interrupted_stream_does_not_send_a_second_status_line(self):
        self.tape.append(row(0))
        first = self.tape.page_parts(0)
        with patch.object(self.tape, "page_parts", side_effect=[first, ValueError("spool closed")]):
            response = self.request("from=0&wait_ms=20")
            meta, rows = self.frame(response, 0)
            self.assertFalse(meta["last"])
            self.assertEqual(rows, [row(0)])
            self.assertEqual(response.read(), b"")


class TailTests(TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name)/'跟读.jsonl'
        self.head = b'first\n'
        self.stop = Event()

    def read(self, prefix=None):
        self.path.write_bytes(self.head if prefix is None else prefix)
        f = self.path.open("rb")
        self.addCleanup(f.close)
        it = tail(f, self.stop)
        self.addCleanup(it.close)
        return it

    def test_fragmented_utf8_and_large_records(self):
        data = ('山'*90_000+'\n').encode()
        reader = self.read(self.head+data[:-2])
        self.assertEqual(next(reader), 'first\n')
        def complete(_):
            with self.path.open('ab') as out:
                out.write(data[-2:])
        with patch.object(self.stop, 'wait', side_effect=complete):
            self.assertEqual(next(reader), data.decode())

    def test_truncation_after_commit(self):
        reader = self.read()
        self.assertEqual(next(reader), 'first\n')
        self.path.write_bytes(b'')
        with self.assertRaisesRegex(FollowError, "truncated"):
            next(reader)

    def test_same_file_rewrite(self):
        reader = self.read()
        self.assertEqual(next(reader), 'first\n')
        self.path.write_bytes(b'other\nsecond\n')
        with self.assertRaisesRegex(FollowError, 'prefix changed'):
            next(reader)

    def test_same_tail_different_start(self):
        suffix = b'x'*8000+b'\n'
        reader = self.read(self.head+suffix)
        self.assertEqual(next(reader), 'first\n')
        self.assertEqual(next(reader), suffix.decode())
        self.path.write_bytes(b'other\n'+suffix+b'second\n')
        with self.assertRaisesRegex(FollowError, 'prefix changed'):
            next(reader)

    def test_rename_gap_and_resume(self):
        if os.name == 'nt':
            self.skipTest("Windows prevents renaming an open standard file handle")
        reader = self.read()
        self.assertEqual(next(reader), 'first\n')
        self.path.rename(self.path.with_suffix('.previous'))
        def restore(_):
            self.path.write_bytes(self.head+b'second\n')
        with patch.object(self.stop, "wait", side_effect=restore) as wait:
            self.assertEqual(next(reader), 'second\n')
            wait.assert_called_once()

    def test_rewrite_uncommitted_suffix(self):
        reader = self.read(self.head+b'excluded partial')
        self.assertEqual(next(reader), 'first\n')
        self.path.write_bytes(self.head+b'ok\n')
        self.assertEqual(next(reader), 'ok\n')

    def test_atomic_swap(self):
        if os.name == 'nt':
            self.skipTest("Windows prevents renaming an open standard file handle")
        reader = self.read(self.head+b'uncommitted')
        self.assertEqual(next(reader), 'first\n')
        alternate = self.path.with_suffix('.tmp')
        alternate.write_bytes(self.head+b'second\n')
        alternate.replace(self.path)
        self.assertEqual(next(reader), 'second\n')
        alternate.write_bytes(b'other\nsecond\nthird\n')
        alternate.replace(self.path)
        with self.assertRaisesRegex(FollowError, 'prefix changed'):
            next(reader)
