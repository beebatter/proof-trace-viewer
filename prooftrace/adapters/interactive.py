"""iProver interactive client protocol. The prover connects to a local listener.

Use the native priority queues. Answer the required scoring handshake with
constant values. A passive registration or score request never advances step.
"""
from __future__ import annotations

from hashlib import sha256
import os
from pathlib import Path
import re
import signal
import socket
import subprocess
from tempfile import TemporaryFile
from threading import Event, Thread
from time import monotonic, time

from . import capture, iprover, tstp
from .._index import Index
from ..protocol import SCHEMA, encode, parse_json, require

_BOUNDARY = b"\n\0\n"
_SZS = re.compile(r"^%\s*SZS status (\w+)\b", re.MULTILINE)
_REFUTATION = re.compile(
    r"^% SZS output start ((?:CNF|FOF)?Refutation(?: for [^\n]*)?)\n"
    r"(.*?)^% SZS output end \1[ \t]*$", re.MULTILINE | re.DOTALL)


def command(binary, problem, seconds, port):
    return [binary, "--interactive_mode", "true", "--external_ip_address", "127.0.0.1",
            "--external_port", str(port), "--schedule", "none",
            "--preprocessing_flag", "false", "--superposition_flag", "true",
            "--instantiation_flag", "false", "--resolution_flag", "false",
            "--sup_iter_deepening", "0", "--comb_sup_deep_mult", "0",
            "--sup_passive_queue_type", "priority_queues", "--proof_out", "true",
            "--time_out_real", str(seconds), str(Path(problem).absolute())]


def _ids(msg):
    ids = msg.get("clause_ids")
    require(isinstance(ids, list), "missing clause_ids")
    return [iprover._name(item) for item in ids]


class Session:
    """One ordered connection. All references are scoped to this run."""

    def __init__(self):
        # Keep only the digest, plus source references needed for a later
        # proof walk. No retained TPTP strings or second parent graph.
        self.seen = Index()
        self.empty = set()
        self.steps = self.handshakes = 0
        self.pending = self.status = self.proof = None

    def register(self, item):
        require(isinstance(item, dict), "invalid registration")
        key = iprover._name(item.get("clause_id"))
        formula = item.get("clause")
        require(isinstance(formula, str), "missing registered formula")
        digest = sha256(formula.encode()).digest()
        previous = self.seen.get(key)
        if previous is not None:
            require(previous.startswith(digest), "conflicting registration")
            return
        # Use the same TSTP source parser as the proof reader. Retain the
        # full statement in the trace, redacting only file source metadata.
        text = formula.strip()
        require(re.match(r"(?:cnf|tcf)\s*\(", text) and text.endswith(")."),
                "expected annotated iProver clause")
        node = tstp._node(text[:-1])
        require(node["id"] == key, "registered name does not match clause ID")
        node["formula"] = iprover._redact(formula)
        self.seen.put_new(key, digest + encode(node["parents"]).encode())
        if node["role"] == "contradiction":
            self.empty.add(key)
        yield node

    def consume(self, msg, reply):
        require(isinstance(msg, dict), "expected an iProver message")
        tag = msg.get("tag")
        if tag == "register_clauses":
            require(isinstance(msg.get("clauses"), list), "missing clauses")
            for item in msg["clauses"]:
                yield from self.register(item)
        elif tag == "given_clause":
            for key in _ids(msg):
                require(key in self.seen, "unregistered given clause")
                self.steps += 1
                yield dict(type="select", id=key, step=self.steps)
        elif tag == "scores_req":
            require(self.pending is None, "overlapping score requests")
            ids = _ids(msg)
            require(all(k in self.seen for k in ids), "unregistered score candidate")
            self.pending = len(ids)
        elif tag == "server_queries_start":
            require(self.pending is not None, "unexpected query phase")
            reply({"tag": "server_queries_end"})
            reply({"tag": "scores_res", "scores": [0.0] * self.pending})
            self.pending = None
            self.handshakes += 1
        elif tag == "szs_result_out":
            text = msg.get("szs_status")
            require(isinstance(text, str), "missing SZS status")
            values = _SZS.findall(text)
            require(len(values) == 1 and self.status in (None, values[0]), "ambiguous SZS status")
            self.status = values[0]
        elif tag == "proof_out":
            proof = _ids(msg)
            require(self.proof is None and all(k in self.seen for k in proof), "bad proof IDs")
            self.proof = proof
        elif tag not in ("passive_clauses", "simplified_clauses", "moved_from_active_to_passive"):
            raise ValueError("unsupported iProver message, check interactive protocol version")

    def result(self, stdout, code):
        statuses = set(_SZS.findall(stdout))
        if len(statuses) > 1 or (statuses and self.status and self.status not in statuses):
            return dict(status="error", detail="Conflicting iProver outcomes")
        status = next(iter(statuses), self.status)
        if status == "Timeout":
            return dict(status="timeout", detail="iProver reported timeout")
        if code or self.pending is not None:
            return dict(status="error", detail=f"iProver exit {code} or unfinished handshake")
        if not self.status or not statuses:
            return dict(status="unknown", detail="Missing iProver socket or stdout outcome")
        label = tstp._STATUS.get(status.lower(), "unknown")
        if label in ("proved", "unsatisfiable"):
            block = _REFUTATION.search(stdout)
            names = set(re.findall(r"^\s*(?:cnf|tcf)\(\s*(c_\d+)\s*,", block[2], re.M)) if block else set()
            roots = names & self.empty
            if not roots or names != set(self.proof or ()):
                return dict(status="unknown", detail="Incomplete or mismatched iProver proof output")
            root = next(k for k in reversed(self.proof) if k in roots)
            todo, visited = [root], set()
            while todo:
                key = todo.pop()
                if key in visited:
                    continue
                if key not in names:
                    return dict(status="unknown", detail="Incomplete iProver proof dependencies")
                visited.add(key)
                todo.extend(parse_json(self.seen.get(key)[sha256().digest_size:]))
            return dict(status=label, root=root)
        return dict(status=label)


def _stop(process):
    if process.poll() is None:
        try:
            if os.name == "posix":
                os.killpg(process.pid, signal.SIGKILL)
            else:
                process.kill()
        except ProcessLookupError:
            pass
        except PermissionError as denied:
            # On macOS a group can lose its last live member between poll
            # and killpg. Only accept the race if this child actually exited.
            try:
                process.wait(timeout=.1)
            except subprocess.TimeoutExpired:
                raise denied from None


def run(binary, problem, seconds, title, stop, *, raw=None, wall_clock=False):
    """Yield v1 while reading the socket. A separate watchdog bounds search,
    including time spent waiting for a reader. Never wait for a browser."""
    if stop.is_set():
        yield dict(type="start", schema=SCHEMA, prover="iProver", problem=title,
                   mode="search", selection="given")
        yield dict(type="finish", status="cancelled")
        return
    with socket.socket() as listener, TemporaryFile() as stdout, TemporaryFile() as stderr:
        listener.bind(("127.0.0.1", 0))
        listener.listen(1)
        listener.settimeout(.1)
        args = command(binary, problem, seconds, listener.getsockname()[1])
        session = Session()
        closed, timed_out = Event(), Event()
        buffer = bytearray()
        connected = False
        error = None
        metadata = capture(args[0], problem, budget_s=seconds, preprocessor="off",
                           strategy="native", model="none", intervention="none",
                           collection="interactive-superposition/v1" + ("+raw" if raw is not None else ""))
        start = monotonic()
        clock = {"x-start-unix-ms": time()*1000} if wall_clock else {}
        deadline = start + seconds
        process = subprocess.Popen(args, stdin=subprocess.DEVNULL, stdout=stdout, stderr=stderr,
                                   start_new_session=os.name == "posix")

        def monitor():
            while not closed.is_set() and process.poll() is None:
                left = deadline - monotonic()
                if stop.is_set() or left <= 0:
                    if not stop.is_set():
                        timed_out.set()
                    _stop(process)
                    return
                closed.wait(min(.05, left))

        def stamp():
            return round((monotonic() - start) * 1000, 3)

        def record(direction, msg, t):
            if raw is not None:
                print(encode(dict(direction=direction, at_ms=t, message=msg)), file=raw)

        guard = Thread(target=monitor, daemon=True)
        guard.start()
        try:
            yield dict(type="start", schema=SCHEMA, prover="iProver", problem=title,
                       mode="search", selection="given", at_ms=0, **clock,
                       **{"x-profile":"interactive-superposition", "x-budget-s":seconds,
                          "x-experiment":metadata})
            while True:
                try:
                    conn, _ = listener.accept()
                    connected = True
                    break
                except socket.timeout:
                    if process.poll() is not None:
                        break
            if connected:
                with conn:
                    listener.close()
                    conn.settimeout(.25)
                    conn.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)

                    def reply(data):
                        if process.poll() is None and not timed_out.is_set() and not stop.is_set():
                            conn.sendall((encode(data) + "\n").encode())
                            record("send", data, stamp())

                    while True:
                        try:
                            chunk = conn.recv(65536)
                        except socket.timeout:
                            if process.poll() is not None:
                                raise ValueError("iProver stream did not close")
                            continue
                        if not chunk:
                            break
                        buffer.extend(chunk)
                        while (end := buffer.find(_BOUNDARY)) >= 0:
                            at = stamp()
                            msg = parse_json(buffer[:end].decode("utf8"))
                            del buffer[:end+len(_BOUNDARY)]
                            record("recv", msg, at)
                            for event in session.consume(msg, reply):
                                yield dict(event, at_ms=at)
            process.wait()
        except (ConnectionError, socket.timeout) as exc:
            if not timed_out.is_set():
                error = str(exc)
        except ValueError as exc:
            error = str(exc)
        finally:
            closed.set()
            guard.join()
            _stop(process)
            process.wait()

        stdout.seek(0)
        output = stdout.read().decode("utf8", "replace").replace("\r\n", "\n")
        if raw is not None:
            stderr.seek(0)
            record("exit", dict(stdout=output, stderr=stderr.read().decode("utf8", "replace"),
                                code=process.returncode, timed_out=timed_out.is_set(),
                                tail_bytes=len(buffer)), stamp())
        if stop.is_set():
            result = dict(status="cancelled")
        elif error:
            result = dict(status="error", detail="iProver protocol failure: " + error)
        elif not connected:
            result = dict(status="error", detail="No interactive connection. Check iProver flags, input and --raw log.")
        elif timed_out.is_set():
            result = dict(status="timeout", detail="iProver wall-clock budget reached")
        elif buffer:
            result = dict(status="error", detail="Incomplete iProver frame")
        else:
            result = session.result(output, process.returncode)
        if buffer:
            result["detail"] = result.get("detail", "") + f" ({len(buffer)} trailing bytes excluded)"
        yield dict(type="finish", at_ms=stamp(), **result, **{"x-tail-bytes":len(buffer),
                   "x-handshakes":session.handshakes, "x-exit-code":process.returncode})
