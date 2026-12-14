"""Explicit in-process readers. Trace data never selects Python imports."""
from __future__ import annotations

import csv
from collections.abc import Callable, Iterable, Iterator
from functools import partial
from itertools import chain
import re

from ..protocol import decode, parse_json, require
from . import graph, iprover, tstp, vampire

Reader = Callable[[Iterable[str], str], Iterable[dict]]
_readers: dict[str, tuple[Reader, str]] = {}


def register(name: str, reader: Reader, *, description: str) -> None:
    """Register a trusted reader before starting the CLI or worker threads."""
    require(isinstance(name, str) and re.fullmatch(r"[a-z][a-z0-9_-]*", name),
            "invalid format name")
    require(name != "auto" and name not in _readers, "reserved or duplicate format name")
    require(callable(reader), "reader must be callable")
    require(isinstance(description, str) and description.strip(), "expected a description")
    _readers[name] = reader, description


def formats() -> dict[str, str]:
    """Return a snapshot, never the mutable registry."""
    return {name: info for name, (_, info) in _readers.items()}


register("jsonl", lambda lines, title: decode(lines), description="prooftrace/v1 event stream")
register("json", graph.read_json, description="JSON graph or prooftrace/v1 event array")
register("csv", graph.read_csv, description="UTF-8 table with id,formula and optional parents")
register("iprover", iprover.convert, description="iProver Observatory events.jsonl")
register("vampire", partial(vampire.convert, strict=True), description="Vampire [SA] saturation log and printed proof")
register("tstp", tstp.convert, description="Annotated TPTP formulas or SZS status")


def _detect(lines, *, follow):
    """Replay every probed line, including blank lines used for diagnostics."""
    source = iter(lines)
    prefix = []
    size = 0
    possible_tstp = False
    first = None
    for n, raw in enumerate(source, 1):
        prefix.append(raw)
        size += len(raw)
        line = (raw.removeprefix("\ufeff") if n == 1 else raw).strip()
        if line and first is None:
            first = n
            if line.startswith("{"):
                try:
                    obj = parse_json(line)
                except ValueError:
                    # Pretty-printed graph objects need the full document.
                    fmt = "jsonl" if follow else "json"
                else:
                    if obj.get("type") in ("native_started", "clause", "given", "proof", "finish") and "data" in obj:
                        fmt = "iprover"
                    else:
                        stream = obj.get("type") == "start" or ("type" in obj and "nodes" not in obj)
                        fmt = "jsonl" if stream else "json"
                return fmt, chain(prefix, source)
            if line.startswith("[") and not line.startswith("[SA]"):
                return "json", chain(prefix, source)
            if "," in line:
                try:
                    columns = {s.strip() for s in next(csv.reader([line], strict=True))}
                except csv.Error:
                    columns = set()
                if {"id", "formula"} <= columns:
                    return "csv", chain(prefix, source)
        if line.startswith("[SA]") or (possible_tstp and vampire._RECORD.match(line)):
            return "vampire", chain(prefix, source)
        if tstp._OPEN.match(line):
            return "tstp", chain(prefix, source)
        if tstp._SZS.match(line) or line.startswith("/*"):
            possible_tstp = True
        if (follow and line) or n >= 4096 or size >= 4 * 1024 * 1024:
            break
    if possible_tstp:
        return "tstp", chain(prefix, source)
    if first is None:
        raise ValueError("empty input or excessive leading whitespace")
    raise ValueError(f"line {first}: unrecognized trace format; specify --format")


def convert(fmt: str, lines: Iterable[str], title: str, *, follow=False) -> Iterator[dict]:
    if fmt == "auto":
        fmt, lines = _detect(lines, follow=follow)
    if follow:
        require(fmt in ("jsonl", "iprover"), "--follow requires a JSONL or iProver file")
    require(fmt in _readers, "unknown format")
    reader, _ = _readers[fmt]
    return iter(reader(lines, title))
