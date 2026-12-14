"""Loopback viewer. Only the opt-in workbench accepts named launch requests."""
from __future__ import annotations

import hashlib
import tempfile
import uuid
import re
import threading
from array import array
from collections import OrderedDict
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from time import monotonic
from urllib.parse import parse_qs, urlsplit

from .protocol import encode
from .report import STYLES, SCRIPTS, offline

WEB = Path(__file__).parent / "web"
MAX_WAIT_MS = 2000
STREAM_TYPE = "application/x-prooftrace-stream"
STREAM_SECONDS = 60
STREAM_BYTES = 8 * 1024 * 1024
ASSETS = {
    "index.html": "text/html",
    "demos.js": "text/javascript",  # Legacy clients only. Never auto-open an example.
    **dict.fromkeys(STYLES, "text/css"),
    **dict.fromkeys(SCRIPTS, "text/javascript"),
}


class PrefixPending(ValueError):
    """The new source has not yet rebuilt the reader's committed prefix."""


class PrefixConflict(ValueError):
    """A cursor belongs to a different trace. Never send the unverified suffix."""


class Tape:
    """An append-only byte spool with O(1) seek. Every reader owns its cursor."""
    def __init__(self, *, file=None, source=None):
        self.source = source or uuid.uuid4().hex
        self.file = file if file is not None else tempfile.TemporaryFile("w+b")
        self.offsets = array("Q", [0])
        # A durable writer can hold the condition across append + receipt + finish.
        self.lock = threading.Condition()
        self.complete = False
        self.issue = None
        # Replaying the same normalized events on another process must produce
        # the same token, independent of request timing and HTTP batch sizes.
        self._hash = hashlib.sha256()
        self._hashes = [self._hash.copy()]
        self._recent = OrderedDict()

    _stride = 256

    def _record(self, payload):
        self.offsets.append(self.offsets[-1]+len(payload))
        self._hash.update(payload)
        if (len(self.offsets) - 1) % self._stride == 0:
            self._hashes.append(self._hash.copy())

    @classmethod
    def reopen(cls, path, source, digest):
        """Index a closed run once. Verify all bytes before serving any prefix."""
        tape = cls(file=path.open("rb"), source=source)
        try:
            for row in tape.file:
                if not row.endswith(b"\n"):
                    raise PrefixConflict
                tape._record(row)
            if tape._hash.hexdigest() != digest:
                raise PrefixConflict
            tape.finish()
            return tape
        except BaseException:
            tape.close()
            raise

    def append(self, event):
        payload = (encode(event) + "\n").encode()
        with self.lock:
            self.file.seek(self.offsets[-1])
            if self.file.write(payload) != len(payload):
                raise OSError("incomplete write")
            self._record(payload)
            self.lock.notify_all()

    def _digest(self, cursor):
        if cursor == len(self.offsets) - 1:
            return self._hash.hexdigest()
        # At most stride - 1 rows, using a bounded scratch buffer even when
        # a formula occupies many megabytes. Most live polls hit the tail.
        block = cursor // self._stride
        digest = self._hashes[block].copy()
        begin = self.offsets[block * self._stride]
        left = self.offsets[cursor] - begin
        if left:
            self.file.seek(begin)
        while left:
            chunk = self.file.read(min(65536, left))
            if not chunk:
                raise ValueError("incomplete spool")
            digest.update(chunk)
            left -= len(chunk)
        return digest.hexdigest()

    def _prefix(self, cursor):
        if type(cursor) is not int or not 0 <= cursor < len(self.offsets):
            raise ValueError("invalid cursor")
        if cursor not in self._recent:
            self._recent[cursor] = self._digest(cursor)
            if len(self._recent) > 64:
                self._recent.popitem(last=False)
        return self._recent[cursor]

    def prefix(self, cursor):
        """SHA-256 of exactly the first cursor newline-terminated records."""
        with self.lock:
            return self._prefix(cursor)

    def finish(self, issue=None):
        with self.lock:
            self.issue = issue
            self.complete = True
            self.lock.notify_all()

    def page(self, start, wait_ms=0):
        return self.read_page(start, wait_ms)[0]

    def read_page(self, start, wait_ms=0, prefix=None):
        meta, records, token = self.page_parts(start, wait_ms, prefix)
        return (encode(meta)+"\n").encode()+records, token

    def page_parts(self, start, wait_ms=0, prefix=None):
        """Wait only at the live tail. Backlog and completed pages return immediately."""
        if type(wait_ms) is not int or not 0 <= wait_ms <= MAX_WAIT_MS:
            raise ValueError("invalid wait_ms")
        with self.lock:
            count = len(self.offsets) - 1
            if type(start) is not int or start < 0 or start > 2**53 - 1:
                raise ValueError("invalid cursor")
            if prefix is not None:
                if not re.fullmatch(r"[0-9a-f]{64}", prefix):
                    raise ValueError("invalid prefix")
                if start > count and not self.complete:
                    raise PrefixPending
                if start > count or self._prefix(start) != prefix:
                    raise PrefixConflict
            elif start > count:
                raise ValueError("invalid cursor")
            if wait_ms and start == count and not self.complete:
                self.lock.wait_for(lambda: self.complete or len(self.offsets) > start + 1,
                                   timeout=wait_ms / 1000)
                count = len(self.offsets) - 1
            end = min(count, start + 1500)
            while end > start+1 and self.offsets[end]-self.offsets[start] > 1_500_000:
                end = (end+start+1)//2
            records = b""
            if end > start:
                self.file.seek(self.offsets[start])
                records = self.file.read(self.offsets[end]-self.offsets[start])
            meta = dict(next=end, count=count, done=self.complete and end==count, error=self.issue)
            token = self._prefix(end)
        return meta, records, token

    def close(self):
        with self.lock:
            if not self.complete:
                self.complete = True
                self.issue = "Stream closed before completion."
            self.file.close()
            self.lock.notify_all()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass

    def send(self, status, data, mime="text/plain", source=None, *, prefix=None, resume=None):
        self.send_response(status)
        if source:
            self.send_header("X-Proof-Trace", source)
        if prefix:
            self.send_header("X-Proof-Prefix", prefix)
        if resume:
            self.send_header("X-Proof-Resume", resume)
        self.send_header("Content-Type", mime+"; charset=utf-8")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; "
                         "connect-src 'self'; img-src data:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'")
        if data is None:
            # HTTP/1.0 stream ends at EOF. A clean end also has last=true.
            self.close_connection = True
            self.send_header("Connection", "close")
        else:
            self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        if data is not None and self.command != "HEAD":
            self.wfile.write(data)

    def stream(self, tape, cursor, wait_ms, prefix):
        deadline = monotonic() + STREAM_SECONDS
        remaining = STREAM_BYTES

        def read(at, verify=None):
            timeout = min(wait_ms, max(0, int((deadline - monotonic()) * 1000)))
            return tape.page_parts(at, timeout, verify)

        # Check the cursor and prefix before committing to 200. All later
        # pages advance on the same append-only tape, even during a restart.
        meta, records, token = read(cursor, prefix)
        try:
            self.send(200, None, STREAM_TYPE, tape.source, resume=prefix)
            while True:
                left = deadline - monotonic()
                meta["prefix"] = token
                meta["last"] = (meta["done"] or left <= .001 or self.server.tape is not tape or
                                (not wait_ms and meta["next"] == meta["count"]))
                header = (encode(meta) + "\n").encode()
                # Stop on a whole page. Even a single oversized formula
                # stays intact and can be resumed from its exact digest.
                remaining -= len(header) + len(records) + 1
                if remaining <= 0 and not meta["last"]:
                    meta["last"] = True
                    header = (encode(meta) + "\n").encode()
                self.connection.settimeout(max(1, left))
                self.wfile.write(b"".join((header, records, b"\n")))
                self.wfile.flush()
                if meta["last"]:
                    return
                meta, records, token = read(meta["next"])
        except (OSError, ValueError):
            # A disconnect or closed spool after headers must never append
            # a second HTTP response to a valid prefix. EOF triggers resume.
            self.close_connection = True

    def do_GET(self):
        port = self.server.server_port
        if self.headers.get("Host") not in (f"localhost:{port}", f"127.0.0.1:{port}"):
            return self.send(403, b"loopback only")
        try:
            if self.server.runtime is not None:
                from .runtime_http import dispatch
                if dispatch(self, self.server.runtime):
                    return
            url = urlsplit(self.path)
            key = url.path[1:] or "index.html"
            if key == "report.html":
                # A blank, read-only export template, never contains live events.
                return self.send(200, offline(include_examples=False).encode(), "text/plain")
            if key in ASSETS:
                data = (WEB/key).read_bytes()
                if self.server.tape is not None and key=="index.html":
                    data = data.replace(b'data-stream="off"', b'data-stream="on"', 1)
                if self.server.runtime is not None and key == "index.html":
                    data = data.replace(b'data-stream="off"', b'data-stream="off" data-runtime="on"', 1)
                if key == "index.html" and self.server.study:
                    anchor = f'<a id="study" href="{self.server.study}"></a>'.encode()
                    data = data.replace(b'<a hidden id="study"></a>', anchor, 1)
                return self.send(200, data, ASSETS[key])
            if url.path == "/events" and self.server.tape is not None:
                tape = self.server.tape
                query = parse_qs(url.query, keep_blank_values=True)
                supplied = query.get("from", ["0"])
                prefix = query.get("prefix", [None])
                if (len(supplied) != 1 or not re.fullmatch(r"[0-9]{0,16}", supplied[0])
                        or len(prefix) != 1):
                    return self.send(400, b"invalid cursor")
                cursor = int(supplied[0] or "0")
                wait = query.get("wait_ms", ["0"])
                if len(wait) != 1 or not re.fullmatch(r"[0-9]{1,4}", wait[0]) or int(wait[0]) > MAX_WAIT_MS:
                    return self.send(400, b"invalid wait_ms")
                try:
                    if self.command == "GET" and self.headers.get("Accept", "").strip().lower() == STREAM_TYPE:
                        return self.stream(tape, cursor, int(wait[0]), prefix[0])
                    page, token = tape.read_page(cursor, int(wait[0]), prefix[0])
                except PrefixPending:
                    return self.send(425, b"rebuilding prefix")
                except PrefixConflict:
                    return self.send(409, b"source prefix changed")
                return self.send(200, page, "application/x-ndjson", tape.source,
                                 prefix=token, resume=prefix[0])
            self.send(404, b"not found")
        except (ConnectionResetError, BrokenPipeError):
            pass
        except ValueError:
            self.send(400, b"invalid cursor")

    do_HEAD = do_GET

    def do_POST(self):
        if self.server.runtime is not None:
            from .runtime_http import dispatch
            if dispatch(self, self.server.runtime):
                return
        self.send(404, b"not found")


class ViewerServer(ThreadingHTTPServer):
    # Several browsers and embedded webviews preconnect before requesting assets.
    request_queue_size = 64


def server(port, tape=None, study=None, *, runtime=None):
    if tape is not None and runtime is not None:
        raise ValueError("use a single input stream or a workbench")
    if study and not re.fullmatch(r"http://127\.0\.0\.1:[0-9]{1,5}/[A-Za-z0-9_/-]+\.html", study):
        raise ValueError("study link must be a loopback HTTP URL ending in .html")
    httpd = ViewerServer(("127.0.0.1",port),Handler)
    httpd.tape = tape
    httpd.study = study
    httpd.runtime = runtime
    return httpd
