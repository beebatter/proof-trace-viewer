"""Keep the UTF-8 contract independent of platform and user code page."""
import gzip
import json
import os
from pathlib import Path
from subprocess import run
import sys
from tempfile import TemporaryDirectory
import unittest


ROOT = Path(__file__).resolve().parents[1]
ENV = dict(os.environ, PYTHONIOENCODING="cp1252", PYTHONUTF8="0", PYTHONDONTWRITEBYTECODE="1")


def python(*args, data=b""):
    return run([sys.executable, *args], env=ENV, cwd=ROOT, input=data, capture_output=True, timeout=15)


class PlatformTests(unittest.TestCase):
    def test_sdk_and_console_pipe_in_legacy_locale(self):
        script = r'''
from prooftrace import TraceWriter
import sys
before=sys.stdout.encoding
w=TraceWriter("demo","\u96e8")
w.finish("unknown")
assert before==sys.stdout.encoding
'''
        emitted = python("-c", script)
        self.assertEqual(emitted.returncode, 0, emitted.stderr)
        self.assertEqual(json.loads(emitted.stdout.splitlines()[0])["problem"], "雨")
        trace = b"\xef\xbb\xbf" + emitted.stdout.replace(b"\n", b"\r\n")
        copied = python("-m", "prooftrace", "convert", "-", data=trace)
        self.assertEqual(copied.returncode, 0, copied.stderr)
        self.assertEqual(copied.stdout.splitlines(), emitted.stdout.splitlines())
        invalid = python("-m", "prooftrace", "check", "-", data=trace.replace("雨".encode(), b"\xff"))
        self.assertEqual(invalid.returncode, 2)
        self.assertIn(b"invalid UTF-8", invalid.stderr)

    def test_unicode_paths_and_canonical_file_newlines(self):
        trace = ('{"type":"start","schema":"prooftrace/v1","prover":"test",'
                 '"problem":"张量","mode":"proof","selection":"none"}\n'
                 '{"type":"finish","status":"unknown"}\n').encode()
        with TemporaryDirectory() as folder:
            for suffix in (".jsonl", ".jsonl.gz"):
                with self.subTest(suffix=suffix):
                    path = Path(folder) / ("输入 A" + suffix)
                    result = python("-m","prooftrace","convert","-","-o",path,data=trace)
                    self.assertEqual(result.returncode, 0, result.stderr)
                    raw = path.read_bytes()
                    self.assertEqual(gzip.decompress(raw) if path.suffix == ".gz" else raw, trace)
                    checked = python("-m","prooftrace","check",path)
                    self.assertEqual(checked.returncode, 0, checked.stderr)
                    self.assertEqual(json.loads(checked.stdout)["events"], 2)
