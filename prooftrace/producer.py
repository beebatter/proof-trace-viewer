"""Emit validated prooftrace/v1 records directly from a prover's callbacks."""
from __future__ import annotations

import sys
from typing import TextIO

from .protocol import SCHEMA, Check, encode, require, safe_integer


def _metadata(value):
    """Keep Python-only keys and inexact integer IDs out of JSON extensions."""
    if isinstance(value, dict):
        for key, child in value.items():
            require(isinstance(key, str), "metadata keys must be strings")
            _metadata(child)
    elif isinstance(value, (list, tuple)):
        for child in value:
            _metadata(child)
    elif type(value) is int:
        require(safe_integer(value), "use strings for large integer metadata")


class TraceWriter:
    """One ordered run. Construction writes start. Only finish writes an outcome.

    The caller owns the UTF-8 text stream. Every event is flushed immediately.
    Stop on validation or I/O errors to avoid silently losing part of a run.
    """

    def __init__(self, prover: str, problem: str, *, stream: TextIO | None = None,
                 mode: str = "search", selection: str | None = None,
                 at_ms: float | None = None, extensions: dict | None = None):
        self._stream = sys.stdout if stream is None else stream
        # A redirected console stream can default to a legacy code page.
        # Write protocol bytes without changing the host application's encoding.
        self._wire = getattr(self._stream, "buffer", None) if self._stream is sys.stdout else None
        if self._wire is not None:
            self._stream.flush()
        self._check = Check()
        self._failed = False
        if selection is None:
            selection = "none" if mode == "proof" else "decision"
        self._emit("start", extensions, schema=SCHEMA, prover=prover, problem=problem,
                   mode=mode, selection=selection, at_ms=at_ms)

    def _emit(self, kind, extensions, **fields):
        require(not self._failed, "previous event failed, discard this writer")
        # A short write, failed flush or invalid event leaves an incomplete run.
        # Never allow a later success record to cover that gap.
        self._failed = True
        event = {"type": kind, **{k: v for k, v in fields.items() if v is not None}}
        if extensions is not None:
            require(isinstance(extensions, dict) and
                    all(isinstance(k, str) and k.startswith("x-") and k[2:].strip()
                        for k in extensions), "expected x- extension keys")
            event.update(extensions)
        if kind == "node":
            parents = event.get("parents")
            require(isinstance(parents, (list, tuple)), "parents must be a list or tuple of IDs")
            event["parents"] = list(parents)
        line = encode(event) + "\n"
        if extensions or event.get("queue"):
            # The JSON encoder also catches cycles before this traversal.
            _metadata(extensions)
            _metadata(event.get("queue"))
            line.encode("utf-8")
        self._check.accept(event)
        dest, payload = (self._wire, line.encode("utf-8")) if self._wire is not None else (self._stream, line)
        if dest.write(payload) != len(payload):
            raise OSError("short write in proof trace")
        dest.flush()
        self._failed = False

    def node(self, id: str, formula: str, *, rule: str, role: str,
             parents: list[str] | tuple[str, ...] = (), label: str | None = None,
             at_ms: float | None = None, extensions: dict | None = None) -> None:
        """Register a formula once. Its parents can be registered later."""
        self._emit("node", extensions, id=id, formula=formula, parents=parents,
                   role=role, rule=rule, label=label, at_ms=at_ms)

    def select(self, id: str, *, formula: str | None = None, queue: dict | None = None,
               reason: str | None = None, forced: bool | None = None,
               at_ms: float | None = None, extensions: dict | None = None) -> int:
        """Record an observed choice, optionally its current formula. Return its step."""
        step = self._check.steps + 1
        self._emit("select", extensions, id=id, step=step, formula=formula,
                   reason=reason, queue=queue, forced=forced, at_ms=at_ms)
        return step

    def finish(self, status: str, *, root: str | None = None, detail: str | None = None,
               at_ms: float | None = None, extensions: dict | None = None) -> dict:
        """Record the reported outcome and return the structural audit summary."""
        self._emit("finish", extensions, status=status, root=root, detail=detail, at_ms=at_ms)
        return self._check.summary()
