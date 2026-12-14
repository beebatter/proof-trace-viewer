"""Run one trusted provider against a registered input, independent of any reader."""
from __future__ import annotations

import hashlib
import json
import os
import re
import secrets
import shutil
import sys
import tempfile
import threading
import traceback
import uuid
from collections import OrderedDict
from contextlib import ExitStack, closing, contextmanager, nullcontext
from dataclasses import dataclass, field
from datetime import datetime, timezone
from importlib.resources import files
from pathlib import Path
from time import monotonic
from typing import Callable, Iterable

from .adapters import _fingerprint, external, interactive, vampire
from .protocol import Check, SCHEMA, STATUS, encode, parse_json, require, validated
from .server import Tape, PrefixConflict

API = "prooftrace/runtime-v1"
RUN = re.compile(r"pt-[0-9a-f]{32}")
KEY = re.compile(r"[a-zA-Z0-9][a-zA-Z0-9._+-]{0,95}")
MAX_BUDGET = 20
MAX_INPUT = 16 * 1024 * 1024


def now():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


class Busy(Exception):
    """Another local run holds this resource."""


class Unavailable(Exception):
    """An archive was interrupted or changed."""


@dataclass(frozen=True)
class Problem:
    key: str
    content: bytes = field(repr=False)
    sha256: str = field(init=False)

    def __post_init__(self):
        require(KEY.fullmatch(self.key), "invalid problem ID")
        require(isinstance(self.content, bytes) and 0 < len(self.content) <= MAX_INPUT, "invalid problem size")
        object.__setattr__(self, "sha256", hashlib.sha256(self.content).hexdigest())

    @classmethod
    def local(cls, path):
        path = Path(path)
        require(path.is_file() and not path.is_symlink() and path.suffix.lower() in (".p", ".tptp"),
                "register a trusted, self-contained .p or .tptp file")
        with path.open("rb") as src:
            problem = cls(path.stem, src.read(MAX_INPUT+1))
        require(not re.search(rb"(?m)^\s*include\s*\(", problem.content),
                "provide a self-contained input, expand include directives first")
        return problem


def public_problems():
    data = json.loads(files("prooftrace").joinpath("problems.json").read_bytes())
    for row in data:
        problem = Problem(row["id"], row["text"].encode("utf-8"))
        require(problem.sha256 == row["sha256"], "installed problem checksum mismatch")
        yield problem


@dataclass(frozen=True)
class Engine:
    """A local command and a v1 generator with the same contract as interactive.run."""
    key: str
    label: str
    executable: str
    driver: Callable[..., Iterable[dict]] = external.run
    sha256: str = field(init=False)

    def __post_init__(self):
        require(KEY.fullmatch(self.key) and self.label.strip() and callable(self.driver), "invalid provider")
        path = shutil.which(self.executable)
        require(path, f"no executable for {self.key}")
        binary = str(Path(path).resolve(strict=True))
        digest = _fingerprint(binary)
        require(digest, "executable must be a readable regular file")
        object.__setattr__(self, "executable", binary)
        object.__setattr__(self, "sha256", digest)


def engines(iprover=None, vampire_path=None, adapters=(), *, discover=True):
    """Explicit paths fail closed. Missing PATH defaults are simply not advertised."""
    for key, name, default, path, driver in (
            ("iprover", "iProver", "iproveropt", iprover, interactive.run),
            ("vampire", "Vampire", "vampire", vampire_path, vampire.run)):
        if path is None and discover:
            path = shutil.which(default)
        if path is not None:
            yield Engine(key, name, str(path), driver)
    for spec in adapters:
        key, sep, path = spec.partition("=")
        require(sep and path, "use --adapter NAME=EXECUTABLE")
        yield Engine(key, key, path)


def exclusive(path):
    """One solver at a time, also across local workbench processes."""
    guard = path.open("a+b")
    try:
        if os.name == "posix":
            import fcntl
            fcntl.flock(guard, fcntl.LOCK_EX | fcntl.LOCK_NB)
        else:
            import msvcrt
            if guard.tell() == 0:
                guard.write(b"\0")
                guard.flush()
            guard.seek(0)
            msvcrt.locking(guard.fileno(), msvcrt.LK_NBLCK, 1)
        return guard
    except (BlockingIOError, PermissionError):
        guard.close()
        raise Busy from None
    except BaseException:
        guard.close()
        raise


def commit(folder, info):
    temp = folder/"run.tmp"
    with temp.open("x", encoding="utf-8", newline="\n") as dest:
        dest.write(encode(info) + "\n")
        dest.flush()
        os.fsync(dest.fileno())
    temp.replace(folder/"run.json")


def read_receipt(path, key):
    """A damaged receipt must not prevent other users of the picker from starting."""
    if path.is_symlink() or not path.is_file():
        raise KeyError
    with path.open("rb") as src:
        raw = src.read(65537)
    require(len(raw) <= 65536, "oversized run manifest")
    info = parse_json(raw.decode("utf-8"))
    require(isinstance(info, dict) and info.get("schema") == API and info.get("id") == key
            and isinstance(info.get("started"), str)
            and info.get("status") in ("running", "finished", "interrupted"), "invalid run manifest")
    if info["status"] == "finished":
        require(all(isinstance(info.get(k), str) and KEY.fullmatch(info[k]) for k in ("engine", "problem"))
                and isinstance(info.get("prover"), str)
                and isinstance(info.get("outcome"), str) and info["outcome"] in STATUS
                and all(type(info.get(k)) is int and info[k] >= 0 for k in ("events", "nodes", "selections"))
                and all(isinstance(info.get(k), str) and re.fullmatch("[0-9a-f]{64}", info[k])
                        for k in ("input_sha256", "executable_sha256", "trace_sha256")),
                "incomplete run manifest")
    # Prevent invalid Unicode in a damaged record from breaking the whole list.
    encode(info).encode("utf-8")
    return info


def registry(items):
    output = {}
    for item in items:
        require(item.key not in output, f"duplicate registration: {item.key}")
        output[item.key] = item
    return output


@dataclass
class Job:
    info: dict
    tape: Tape
    stop: threading.Event = field(default_factory=threading.Event)
    readers: int = 0
    retired: bool = False
    thread: threading.Thread | None = None


class Runtime:
    """Local history contains one immutable event file and one receipt per ID."""
    def __init__(self, history, providers, problems=None, *, seconds=MAX_BUDGET, diagnostics=False,
                 lock_path=None):
        require(type(seconds) is int and 1 <= seconds <= MAX_BUDGET, "expected 1 to 20 seconds")
        self.seconds = seconds
        self.providers = registry(providers)
        self.problems = registry(public_problems() if problems is None else problems)
        require(self.problems, "no registered problems")
        self.history = Path(history).expanduser().resolve()
        self.history.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.lock_path = self.history/".solver.lock"
        self.shared_lock = Path(lock_path).expanduser().resolve() if lock_path else None
        self.diagnostics = diagnostics
        self.token = secrets.token_hex(32)
        self.lock = threading.RLock()
        self.active = None
        self.cache = OrderedDict()
        self.closed = False

    def capabilities(self):
        with self.lock:
            return dict(schema=API, token=self.token, seconds=self.seconds, diagnostics=self.diagnostics,
                        active=self.active.info["id"] if self.active else None,
                        engines=[dict(id=p.key, label=p.label, sha256=p.sha256) for p in self.providers.values()],
                        problems=[dict(id=p.key, sha256=p.sha256) for p in self.problems.values()])

    def register(self, problem):
        """Local host API only. No HTTP endpoint for registering files or commands."""
        with self.lock:
            require(isinstance(problem, Problem), "expected Problem")
            current = self.problems.get(problem.key)
            if current and current.sha256 != problem.sha256:
                raise ValueError("another problem already uses this ID")
            self.problems[problem.key] = problem

    def _folder(self, key):
        if not isinstance(key, str) or not RUN.fullmatch(key):
            raise KeyError
        folder = self.history/key
        if folder.is_symlink() or not folder.is_dir():
            raise KeyError
        return folder

    def info(self, key):
        with self.lock:
            if self.active and self.active.info["id"] == key:
                return self.active.info.copy()
        path = self._folder(key)/"run.json"
        info = read_receipt(path, key)
        if info.get("status") == "running":
            # Another local host can own the same history. Never take over a
            # process or claim a solver result from an uncommitted file.
            with self.lock:
                if self.active and self.active.info["id"] == key:
                    return self.active.info.copy()
                try:
                    with exclusive(self.lock_path):
                        info = read_receipt(path, key)
                        if info.get("status") == "running":
                            info.update(status="interrupted", outcome="unknown")
                except Busy:
                    info.update(status="unavailable", outcome=None)
        return info

    def recent(self):
        rows = []
        for entry in self.history.iterdir():
            if not RUN.fullmatch(entry.name):
                continue
            try:
                rows.append(self.info(entry.name))
            except (KeyError, ValueError, OSError):
                continue
        return sorted(rows, key=lambda row: (row["started"], row["id"]), reverse=True)

    def start(self, engine, problem, input_sha256):
        if not isinstance(engine, str) or not isinstance(problem, str):
            raise ValueError("invalid launch IDs")
        provider, source = self.providers[engine], self.problems[problem]
        require(input_sha256 == source.sha256, "problem changed")
        with self.lock:
            if self.closed or self.active:
                raise Busy
            guard = ExitStack()
            job = None
            try:
                guard.enter_context(exclusive(self.lock_path))
                if self.shared_lock and self.shared_lock != self.lock_path:
                    guard.enter_context(exclusive(self.shared_lock))
                # Pin the operator's chosen binary. A later replacement requires re-registration.
                if _fingerprint(provider.executable) != provider.sha256:
                    raise Unavailable
                key = "pt-" + uuid.uuid4().hex
                folder = self.history/key
                folder.mkdir(mode=0o700)
                info = dict(schema=API, id=key, started=now(), status="running", outcome=None,
                            engine=engine, prover=provider.label, problem=problem, budget_s=self.seconds,
                            input_sha256=source.sha256, executable_sha256=provider.sha256,
                            events=0, selections=0, nodes=0)
                commit(folder, info)
                job = Job(info, Tape(file=(folder/"events.jsonl").open("x+b"), source=key))
                self.active = job
                job.thread = threading.Thread(target=self._execute, args=(job, provider, source, folder, guard),
                                              name="prooftrace-"+key, daemon=False)
                job.thread.start()
                return info.copy()
            except BaseException:
                self.active = None
                guard.close()
                if job:
                    job.tape.close()
                raise

    def cancel(self, key):
        with self.lock:
            if not self.active or self.active.info["id"] != key:
                raise KeyError
            self.active.stop.set()

    def _events(self, job, provider, source, folder):
        raw = (folder/"diagnostic.log").open("x", encoding="utf-8", newline="\n") if self.diagnostics else nullcontext()
        with raw as log, tempfile.TemporaryDirectory(prefix="prooftrace-") as work:
            path = Path(work)/(source.key+".p")
            path.write_bytes(source.content)
            iterator = iter(provider.driver(provider.executable, str(path), self.seconds,
                                            source.key, job.stop, raw=log, wall_clock=True))
            try:
                for row in iterator:
                    if isinstance(row, dict) and row.get("type") == "start":
                        require(row.get("problem") == source.key, "provider reported a different input")
                        meta = dict(row.get("x-experiment", {}))
                        for k, v in (("input_sha256", source.sha256), ("budget_s", self.seconds)):
                            require(meta.setdefault(k, v) == v, "inconsistent run metadata")
                        if provider.driver in (interactive.run, vampire.run):
                            require(meta.setdefault("solver_sha256", provider.sha256) == provider.sha256,
                                    "inconsistent solver digest")
                        else:
                            # A wrapper's hash says nothing about the binary behind it.
                            meta["adapter_sha256"] = provider.sha256
                        row = {**row, "x-experiment": meta, "x-run-id": job.info["id"],
                               "x-runtime": API, "x-engine": provider.key}
                    yield row
            finally:
                if hasattr(iterator, "close"):
                    iterator.close()

    def _execute(self, job, provider, source, folder, guard):
        began = monotonic()
        check = Check()
        tape = job.tape
        issue = None
        final = None
        try:
            # Do not publish a successful finish until the provider exits cleanly.
            with closing(self._events(job, provider, source, folder)) as events:
                for event in validated(events, check):
                    if event["type"] == "finish":
                        final = event
                        continue
                    tape.append(event)
                    if check.total == 1 or event["type"] == "select" or check.total % 128 == 0:
                        with self.lock:
                            job.info.update(selections=check.steps, nodes=len(check.seen), events=check.total)
        except Exception:
            traceback.print_exc(file=sys.stderr)
            issue = "Provider interrupted. Check the local log."
            final = None
            try:
                if len(tape.offsets) == 1:
                    tape.append({"type":"start", "schema":SCHEMA, "problem":source.key,
                                 "prover":provider.label, "mode":"search", "selection":"none",
                                 "x-run-id":job.info["id"], "x-engine":provider.key, "x-runtime":API,
                                 "x-experiment":{"input_sha256":source.sha256, "budget_s":self.seconds}})
                final = dict(type="finish", status="cancelled" if job.stop.is_set() else "error", detail=issue)
                issue = None
            except Exception:
                traceback.print_exc(file=sys.stderr)
                final = None
        finally:
            # A reader must not commit a successful finish before the archive
            # is durable. Hold the same condition across both publications.
            with self.lock, tape.lock:
                try:
                    if final:
                        tape.append(final)
                    tape.file.flush()
                    os.fsync(tape.file.fileno())
                    count = len(tape.offsets)-1
                    job.info.update(status="finished" if final else "interrupted",
                                    outcome=final["status"] if final else "error", ended=now(),
                                    elapsed_ms=round((monotonic()-began)*1000, 3),
                                    events=count, selections=check.steps, nodes=len(check.seen),
                                    missing_parents=len(check.missing),
                                    proof_complete=bool(check.proof_complete and final and final.get("root")),
                                    trace_sha256=tape.prefix(count))
                    commit(folder, job.info)
                except Exception:
                    issue = "Could not save the run."
                    traceback.print_exc(file=sys.stderr)
                finally:
                    self.active = None
                    guard.close()
                    tape.finish(issue)
                    self._retire(job)

    @staticmethod
    def _retire(job):
        job.retired = True
        if job.readers == 0:
            job.tape.close()

    @contextmanager
    def reader(self, key):
        """Lease the active spool, or reopen a verified, on-disk trace by ID."""
        with self.lock:
            if self.closed:
                raise Unavailable
            if self.active and self.active.info["id"] == key:
                job = self.active
            else:
                info = self.info(key)
                if info["status"] != "finished":
                    raise Unavailable
                path = self._folder(key)/"events.jsonl"
                if path.is_symlink() or not path.is_file():
                    raise Unavailable
                stat = path.stat()
                cache_key = (key, info["trace_sha256"], stat.st_ino, stat.st_size, stat.st_mtime_ns, stat.st_ctime_ns)
                if cache_key not in self.cache:
                    tape = Tape.reopen(path, key, info["trace_sha256"])
                    if len(tape.offsets)-1 != info["events"]:
                        tape.close()
                        raise PrefixConflict
                    self.cache[cache_key] = Job(info, tape)
                    if len(self.cache) > 3:
                        self._retire(self.cache.popitem(last=False)[1])
                job = self.cache[cache_key]
                self.cache.move_to_end(cache_key)
            job.readers += 1
        try:
            yield job.tape
        finally:
            with self.lock:
                job.readers -= 1
                if job.retired and job.readers == 0:
                    job.tape.close()

    def close(self):
        with self.lock:
            self.closed = True
            active = self.active
            if active:
                active.stop.set()
            for job in self.cache.values():
                self._retire(job)
            self.cache.clear()
        if active:
            active.thread.join()
