"""Neutral proof DAGs, ordered decision records and tabular proof nodes."""
from __future__ import annotations

import csv
import json
import re
from dataclasses import dataclass
from threading import Lock

from ..protocol import SCHEMA, Record, nonblank, parse_json, require, safe_integer


@dataclass
class _Location:
    """Recover JSON array item positions lazily, only on a failed validation."""
    source: str
    field: str
    index: int

    def __str__(self):
        # The document is known to be valid JSON. Skip entire earlier
        # values with raw_decode so quoted brackets cannot confuse offsets.
        decode = json.JSONDecoder().raw_decode
        def skip(index):
            return re.compile(r"\s*").match(self.source, index).end()
        pos = skip(skip(0) + 1)
        if self.field != "events":
            while True:
                name, pos = decode(self.source, pos)
                pos = skip(skip(pos) + 1)
                if name == self.field:
                    pos = skip(pos + 1)
                    break
                _, pos = decode(self.source, pos)
                pos = skip(skip(pos) + 1)
        for _ in range(self.index):
            _, pos = decode(self.source, pos)
            pos = skip(skip(pos) + 1)
        line = self.source.count("\n", 0, pos) + 1
        return f"line {line}, {self.field}[{self.index}]"


def _id(value, where):
    if safe_integer(value):
        return str(int(value))
    if not nonblank(value):
        raise ValueError(f"{where}: expected a nonempty string or safe integer ID")
    return value


def _fields(row, *names):
    return {k: row[k] for k in names if k in row}


def _node(row, where):
    if not isinstance(row, dict):
        raise ValueError(f"{where}: expected a node object")
    parents = row.get("parents", [])
    if not isinstance(parents, list):
        raise ValueError(f"{where}: parents must be an array")
    return Record(dict(type="node", id=_id(row.get("id"), where),
                       formula=row.get("formula"),
                       parents=[_id(p, where) for p in parents],
                       role=row.get("role", "derived" if parents else "input"),
                       rule=row.get("rule", "inference" if parents else "input"),
                       **_fields(row, "label", "at_ms")), where)


def read_json(lines, title):
    """A complete JSON document. Use JSONL for a live event stream."""
    source = "".join(lines).removeprefix("\ufeff")
    try:
        doc = parse_json(source)
    except json.JSONDecodeError as exc:
        raise ValueError(f"invalid JSON on line {exc.lineno}, column {exc.colno}: {exc.msg}") from exc
    if isinstance(doc, list):
        for i, event in enumerate(doc):
            where = _Location(source, "events", i)
            if not isinstance(event, dict):
                raise ValueError(f"{where}: expected an event object")
            yield Record(event, where)
        return
    require(isinstance(doc, dict), "expected a graph object or a v1 event array")
    version = doc.get("schema")
    if isinstance(version, str) and version.startswith("prooftrace/"):
        require(version == SCHEMA, f"unsupported event schema, expected {SCHEMA}")
    require(doc.get("type") != "start", "expected events in an array or JSONL")
    nodes = doc.get("nodes")
    require(isinstance(nodes, list) and nodes, "nodes must be a nonempty array")
    choices = doc.get("selections", [])
    require(isinstance(choices, list), "selections must be an array")
    selection = doc.get("selection", "decision") if choices else "none"
    require(not choices or selection in ("decision", "given", "activation"), "bad selection")
    header = dict(type="start", schema=SCHEMA, prover=doc.get("prover", "Graph"),
                  problem=doc.get("problem", title), mode="search" if choices else "proof",
                  selection=selection, **_fields(doc, "x-board", "x-syntax", "x-experiment"))
    if choices:
        header["x-order"] = "separate"
    yield Record(header, "graph header")
    for i, node in enumerate(nodes):
        yield _node(node, _Location(source, "nodes", i))
    for i, item in enumerate(choices):
        where = _Location(source, "selections", i)
        if not isinstance(item, dict):
            raise ValueError(f"{where}: expected a selection object")
        yield Record(dict(type="select", id=_id(item.get("id"), where),
                          step=item.get("step", i + 1),
                          **_fields(item, "at_ms", "formula", "queue", "reason", "forced")), where)
    finish = dict(type="finish", status=doc.get("status", "unknown"), **_fields(doc, "detail"))
    if "root" in doc:
        finish["root"] = _id(doc["root"], "root")
    yield finish


_csv_lock = Lock()


def _csv_records(lines):
    # csv.field_size_limit is process-wide. Restore it before handing a row
    # back to the caller, including on exceptions and early termination.
    reader = csv.reader((line.removeprefix("\ufeff") if i == 0 else line
                         for i, line in enumerate(lines)), strict=True)
    while True:
        start = reader.line_num + 1
        with _csv_lock:
            limit = csv.field_size_limit()
            try:
                csv.field_size_limit(max(limit, 16 * 1024 * 1024))
                row = next(reader, None)
            except csv.Error as exc:
                raise ValueError(f"invalid CSV at line {start}: {exc}") from exc
            finally:
                csv.field_size_limit(limit)
        if row is None:
            return
        if row and not (len(row) == 1 and not row[0].strip()):
            yield start, row


def read_csv(lines, title):
    """One node per logical record. Physical line numbers include quoted rows."""
    rows = _csv_records(lines)
    number, raw = next(rows, (1, []))
    header = [name.strip() for name in raw]
    require({"id", "formula"}.issubset(header), f"line {number}: CSV requires id and formula")
    require(all(header) and len(header) == len(set(header)), f"line {number}: empty or duplicate CSV column")
    yield dict(type="start", schema=SCHEMA, prover="CSV", problem=title,
               mode="proof", selection="none")
    count = 0
    for n, fields in rows:
        require(len(fields) == len(header), f"line {n}: expected {len(header)} CSV fields")
        row = {key: value if key == "formula" else value.strip()
               for key, value in zip(header, fields)}
        parents = row.get("parents", "")
        node = dict(id=row["id"], formula=row["formula"],
                    parents=[p.strip() for p in parents.split("|")] if parents else [])
        for key in ("rule", "role", "label"):
            if row.get(key):
                node[key] = row[key]
        yield _node(node, f"line {n}")
        count += 1
    require(count, f"line {number}: CSV has no nodes")
    yield dict(type="finish", status="unknown")
