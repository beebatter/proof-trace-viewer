"""Streaming wire protocol. No project-specific files or dependencies."""
from __future__ import annotations

import json
import math
import re
from collections.abc import Iterable, Iterator
from importlib.resources import files

from ._index import ForwardGraph, IdSet

SCHEMA = "prooftrace/v1"
MAX_SAFE_INTEGER = 2**53 - 1
STATUS = {"proved", "unsatisfiable", "satisfiable", "timeout", "unknown", "error", "cancelled"}
ROLES = {"input", "goal", "derived", "contradiction"}
_NONBLANK = re.compile(r"[^\s\ufeff]")
_SURROGATE = re.compile(r"[\ud800-\udfff]")


def event_schema() -> dict:
    """Read the installed single-event JSON Schema. Each caller gets a fresh object."""
    return json.loads(files(__package__).joinpath("event.schema.json").read_text(encoding="utf-8"))


def require(valid, message):
    if not valid:
        raise ValueError(message)


def _string(v):
    return isinstance(v, str) and (v.isascii() or not _SURROGATE.search(v))


def nonblank(v):
    return _string(v) and _NONBLANK.search(v) is not None


def text(d, key):
    v = d.get(key)
    require(nonblank(v), f"{key} must be a nonempty string")
    return v


def finite(v):
    try:
        return type(v) in (int, float) and math.isfinite(v)
    except OverflowError:
        return False


def safe_integer(v):
    """JSON Schema integer semantics, with the exact interoperable range."""
    return ((type(v) is int or (type(v) is float and v.is_integer()))
            and abs(v) <= MAX_SAFE_INTEGER)


def _portable(value):
    """Protect extension data from lossy browser round trips."""
    if isinstance(value, dict):
        return all(_string(k) and _portable(v) for k, v in value.items())
    if isinstance(value, (list, tuple)):
        return all(map(_portable, value))
    if isinstance(value, str):
        return _string(value)
    return value is None or type(value) is bool or (finite(value) and abs(value) <= MAX_SAFE_INTEGER)


def _extensions(record):
    for key in record:
        if not isinstance(key, str):
            raise ValueError("expected string keys")
        if key.startswith("x-"):
            require(nonblank(key[2:]) and _portable(record[key]),
                    "invalid x- metadata, use Unicode text and strings for large numbers")


def encode(event):
    return json.dumps(event, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def _json_float(raw: str) -> float:
    value = float(raw)
    require(math.isfinite(value), "non-finite number")
    return value


def parse_json(line: str):
    # Reject NaN/Infinity and exponents that overflow, including in extensions.
    try:
        return json.loads(line, parse_constant=_json_float, parse_float=_json_float)
    except RecursionError as exc:
        raise ValueError("JSON nesting too deep") from exc


class Record(dict):
    """Attach a source position for diagnostics without changing the wire data."""

    def __init__(self, fields, location):
        super().__init__(fields)
        self.location = location


class Check:
    """Validate one run in producer order. Parents can be reported out of order."""
    def __init__(self):
        self.header = self.end = None
        self.seen = IdSet()
        self.missing = IdSet()
        self.steps = self.edges = self.total = 0
        self._dag = self._cycle = None
        self.proof_complete = False

    def _close_segment(self):
        # No later edge can turn a closed prefix into a cycle. Preserve the
        # first witness until finish, and release the graph before continuing.
        if self._dag is not None:
            self._cycle = self._dag.cycle_location()
            self._dag = None

    def accept(self, event):
        require(not self.end, "record after finish")
        require(isinstance(event, dict), "expected JSON object")
        t = text(event, "type")
        _extensions(event)
        if "schema" in event:
            require(event["schema"] == SCHEMA, f"unsupported event schema, expected {SCHEMA}")
        if "at_ms" in event:
            require(finite(event["at_ms"]) and event["at_ms"] >= 0, "bad at_ms")
        if not self.header:
            require(t == "start" and event.get("schema") == SCHEMA, "expected prooftrace/v1 start")
            for k in ("prover", "problem"):
                text(event, k)
            require(text(event, "mode") in ("proof", "search"), "mode must be proof or search")
            require(text(event, "selection") in ("activation", "given", "none", "decision"), "bad selection")
            require(event["mode"] != "proof" or event["selection"] == "none", "proof has no selections")
            self.header = event
        elif t == "node":
            key = text(event, "id")
            require(key not in self.seen, "duplicate node ID")
            text(event, "formula")
            text(event, "rule")
            if "label" in event:
                text(event, "label")
            require(text(event, "role") in ROLES, "invalid role")
            ps = event.get("parents")
            require(isinstance(ps, list) and all(map(nonblank, ps)), "bad parents")
            require(key not in ps, "self reference")
            self.seen.put_new(key)
            if self.missing:
                self.missing.discard(key)
            parents = set(ps)
            for ref in parents:
                if ref not in self.seen:
                    self.missing.add(ref)
            self.edges += len(parents)
            # A prefix with no forward references can never lead back into
            # future nodes. Normal streaming logs need no second graph.
            if self.missing and self._dag is None and self._cycle is None:
                self._dag = ForwardGraph()
            if self._dag is not None:
                self._dag.add(key, parents, self.missing,
                              getattr(event, "location", f"event {self.total + 1}"))
                if not self.missing:
                    self._close_segment()
        elif t == "select":
            require(self.header["selection"] != "none", "unexpected selection")
            require(safe_integer(event.get("step")) and event["step"] == self.steps + 1,
                    "selection step gap or unsafe step")
            require(text(event, "id") in self.seen, "selected unknown node")
            if "forced" in event:
                require(type(event["forced"]) is bool, "forced must be boolean")
            for k in ("formula", "reason"):
                if k in event:
                    text(event, k)
            q = event.get("queue", {})
            require(isinstance(q, dict), "bad queue")
            _extensions(q)
            if "name" in q:
                text(q, "name")
            for k in ("rank", "size"):
                if k in q:
                    require(safe_integer(q[k]) and q[k] > 0, f"bad {k}, expected a positive safe integer")
            if "score" in q:
                require(finite(q["score"]), "bad score")
            if "size" in q and "rank" in q:
                require(q["rank"] <= q["size"], "rank exceeds queue")
            self.steps += 1
        elif t == "finish":
            require(text(event, "status") in STATUS, "bad status")
            if "root" in event:
                require(text(event, "root") in self.seen, "unknown root")
            if "detail" in event:
                require(_string(event["detail"]), "bad detail")
            root = event.get("root")
            cited = root and event["status"] in ("proved", "unsatisfiable")
            complete = bool(cited and (not self.missing or (
                self._dag is not None and not self._dag.touches_missing(root, self.missing))))
            self._close_segment()
            if self._cycle is not None:
                raise ValueError(f"cyclic parent references at {self._cycle}")
            self.proof_complete = complete
            self.end = event
        else:
            raise ValueError("unexpected event type")
        self.total += 1

    def summary(self):
        return dict(events=self.total, nodes=len(self.seen), edges=self.edges,
                    selections=self.steps, missing_parents=len(self.missing),
                    status=self.end["status"] if self.end else "incomplete")


def decode(lines: Iterable[str]) -> Iterator[dict]:
    for n, line in enumerate(lines, 1):
        if n == 1:
            line = line.removeprefix("\ufeff")
        if line.strip():
            try:
                row = parse_json(line)
                require(isinstance(row, dict), "expected JSON object")
                yield Record(row, f"line {n}")
            except ValueError as e:
                raise ValueError(f"invalid JSON on line {n}: {e}") from e


def convert(fmt, lines, title, *, follow=False):
    from .adapters.registry import convert as read
    return read(fmt, lines, title, follow=follow)


def validated(events, audit=None):
    audit = audit or Check()
    for event in events:
        try:
            audit.accept(event)
        except (ValueError, TypeError, OverflowError, RecursionError) as exc:
            where = f" ({event.location})" if isinstance(event, Record) else ""
            raise ValueError(f"event {audit.total+1}{where}: {exc}") from exc
        yield event
    require(audit.end, "missing finish event (incomplete trace)")
