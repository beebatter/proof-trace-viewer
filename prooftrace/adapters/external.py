"""Trusted local adapters: executable ABSOLUTE_PROBLEM_PATH SECONDS -> v1 JSONL.

The operator installs and names an executable. The browser never supplies an
executable, arguments or environment. This is a process contract, not a sandbox.
"""
from __future__ import annotations

import os
import signal
import subprocess
from pathlib import Path
from threading import Event, Thread
from time import monotonic, time

from ..protocol import parse_json, require

MAX_LINE = 16 * 1024 * 1024


def run(binary, problem, seconds, title, stop, *, raw=None, wall_clock=False):
    """Hold finish until a clean EOF and exit. Guard a silent or stuck process."""
    if stop.is_set():
        return
    argv = [str(binary), str(Path(problem).absolute()), str(seconds)]
    epoch = time() * 1000
    started = monotonic()
    closed = Event()
    cutoff = None
    env = dict(os.environ, PROOFTRACE_PROBLEM=title)
    with subprocess.Popen(argv, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                          env=env, start_new_session=os.name == "posix") as child:
        def kill():
            try:
                if os.name == "posix":
                    os.killpg(child.pid, signal.SIGKILL)
                elif child.poll() is None:
                    child.kill()
            except ProcessLookupError:
                pass

        def guard():
            nonlocal cutoff
            # Keep the guard active if a descendant still holds the pipe.
            while not closed.is_set():
                left = started + seconds - monotonic()
                if stop.is_set() or left <= 0:
                    cutoff = "cancelled" if stop.is_set() else "timeout"
                    kill()
                    return
                closed.wait(min(.04, left))

        watcher = Thread(target=guard, daemon=True)
        watcher.start()
        last = None
        seen = False
        try:
            while data := child.stdout.readline(MAX_LINE + 1):
                if cutoff:
                    break
                require(len(data) <= MAX_LINE and data.endswith(b"\n"), "incomplete or oversized adapter line")
                line = data.decode("utf-8")
                if raw is not None:
                    raw.write(line)
                require(last is None, "adapter emitted data after finish")
                event = parse_json(line)
                require(isinstance(event, dict), "adapter must emit JSON objects")
                if not seen:
                    require(event.get("type") == "start", "missing adapter start")
                    if wall_clock:
                        event.setdefault("x-start-unix-ms", epoch)
                    seen = True
                if event.get("type") == "finish":
                    last = event
                else:
                    yield event
            code = child.wait()
        finally:
            closed.set()
            watcher.join()
            if child.poll() is None:
                kill()
                child.wait()
        if cutoff or code:
            if not seen:
                from ..protocol import SCHEMA
                yield dict(type="start", schema=SCHEMA, prover=Path(binary).name, problem=title,
                           mode="search", selection="none")
            yield dict(type="finish", status=cutoff or "error",
                       at_ms=round(1000 * (monotonic() - started), 3), **{"x-exit-code": code})
        else:
            require(last is not None, "missing adapter finish")
            yield last
