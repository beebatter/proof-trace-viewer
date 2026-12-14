"""Comparison of reported experimental controls and observed trace coverage.

These pure helpers mirror web/audit.js. They never resolve producer-supplied
paths, infer a control from a filename or equate two missing values.
"""
from __future__ import annotations

import re

from .protocol import MAX_SAFE_INTEGER, finite, nonblank, safe_integer

_TREATMENTS = ("strategy", "model", "intervention")
_FIELDS = ("problem", "input_sha256", "prover", "solver_sha256", "preprocessor",
           "seed", "budget_s", "collection", "selection", *_TREATMENTS)
_COUNTERS = ("queues", "ranks", "scores", "forced")
_LEGACY = {"budget_s": "x-budget-s", "strategy": "x-profile"}
_PLACEHOLDER = re.compile(r"[\s\ufeff]*(unknown|unspecified|\?)[\s\ufeff]*")


def _mapping(obj):
    return obj if isinstance(obj, dict) else {}


def _value(header, metadata, key):
    if key in ("problem", "prover", "selection"):
        value = header.get(key)
    elif key in _LEGACY and key not in metadata:
        value = header.get(_LEGACY[key])
    else:
        value = metadata.get(key)
    if key == "budget_s":
        if key in metadata and "x-budget-s" in header:
            legacy = header["x-budget-s"]
            if not finite(legacy) or legacy != value:
                return None
        return value if finite(value) and 0 < value <= MAX_SAFE_INTEGER else None
    if key == "seed" and safe_integer(value):
        return int(value)
    if not nonblank(value) or _PLACEHOLDER.fullmatch(value.lower()):
        return None
    if key in ("input_sha256", "solver_sha256"):
        return value.lower() if re.fullmatch(r"[A-Fa-f0-9]{64}", value) else None
    return value


def _vary(metadata):
    items = metadata.get("vary", [])
    if isinstance(items, list) and all(key in _TREATMENTS for key in items):
        return set(items)
    return None


def varying_fields(header: dict) -> list[str] | None:
    """Keep invalid declarations unknown, and omit any unsupported metadata."""
    items = _vary(_mapping(_mapping(header).get("x-experiment")))
    return sorted(items) if items is not None else None


def controls(header: dict) -> dict:
    """Normalized values from a single v1 start record. Missing fields are None."""
    header = _mapping(header)
    metadata = _mapping(header.get("x-experiment"))
    return {key: _value(header, metadata, key) for key in _FIELDS}


def compare_headers(a: dict, b: dict) -> dict:
    """Audit two v1 start records, keeping exploration separate from attribution."""
    a, b = _mapping(a), _mapping(b)
    left, right = (_mapping(h.get("x-experiment")) for h in (a, b))
    x, y = _vary(left), _vary(right)
    agreed = x is not None and x == y
    vary = x if agreed else set()
    fields = []
    missing = not agreed
    conflict = False
    for key in _FIELDS:
        lval, rval = _value(a, left, key), _value(b, right, key)
        if lval is None or rval is None:
            state = "unknown"
        else:
            state = "same" if lval == rval else "different"
        role = "context" if key == "problem" else "treatment" if key in vary else "control"
        fields.append(dict(key=key, left=lval, right=rval, state=state, role=role))
        missing |= role != "context" and state == "unknown"
        conflict |= role == "control" and state == "different"
    return dict(status="conflict" if conflict else "unknown" if missing else "consistent",
                fields=fields, vary_agreed=agreed)


def observe(counts: dict, event: dict) -> dict:
    """Increment optional coverage counters as validated events arrive. O(1) space."""
    if event["type"] == "start":
        counts.update(dict.fromkeys(_COUNTERS, 0))
    elif event["type"] == "select":
        queue = event.get("queue", {})
        counts["queues"] = counts.get("queues", 0) + int(any(
            key in queue for key in ("name", "size", "rank", "score")))
        counts["ranks"] = counts.get("ranks", 0) + int("rank" in queue)
        counts["scores"] = counts.get("scores", 0) + int("score" in queue)
        counts["forced"] = counts.get("forced", 0) + int(event.get("forced") is True)
    return counts


def capabilities(header: dict, finish: dict | None, counts: dict) -> dict:
    """Describe evidence present at a single cursor. No proof is independently checked."""
    header, counts = _mapping(header), _mapping(counts)
    selection = header.get("selection")
    events = header.get("mode") == "search" and selection in ("activation", "given", "decision")

    def count(name):
        n = counts.get(name)
        return int(n) if safe_integer(n) and n >= 0 else None

    choices = count("steps" if "steps" in counts else "selections") if events else None
    missing = count("missing_parents")
    end = _mapping(finish)
    proof = "unavailable"
    if end.get("status") in ("proved", "unsatisfiable") and nonblank(end.get("root")):
        proof = "available" if missing == 0 or counts.get("proof_complete") is True else "partial"
    data = dict(selection=selection, choices=choices, finished=bool(end.get("status")),
                proof=proof, timeline=bool(choices) and header.get("x-order") != "separate",
                missing_parents=missing)
    for name in _COUNTERS:
        n = count(name)
        data[name] = n if choices is not None and n is not None and n <= choices else None
    return data
