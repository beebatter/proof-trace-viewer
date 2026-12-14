"""Read annotated TPTP formulae in TSTP proofs without inventing search steps.

This is a trace reader, not a logic parser or proof checker. It never opens
include/file sources. Only the formula field and named derivation links are
retained. Nested anonymous inferences are projected onto their named premises.
"""
from __future__ import annotations

import re
from collections.abc import Iterable, Iterator
from graphlib import CycleError, TopologicalSorter

from ..protocol import Record


_OPEN = re.compile(r"(?:cnf|fof|tff|tcf|thf)(?=\s*(?:\(|/\*|%|$))", re.I)
_SZS = re.compile(r"^\s*[%#]*\s*SZS\s+(status|output\s+(?:start|end))\s+(\w+)", re.I)
_ALIGN = {"(": ")", "[": "]", "{": "}"}
_PLAIN = re.compile(r"(?:[\w$][-\w$]*|[+-]?\d+)")
_FALSE = re.compile(r"(?:\(\s*)*\$false(?:\s*\))*")
_STATUS = {
    "theorem": "proved", "unsatisfiable": "unsatisfiable",
    "contradictoryaxioms": "unsatisfiable", "satisfiable": "satisfiable",
    "countersatisfiable": "satisfiable", "timeout": "timeout",
    "resourceout": "unknown", "gaveup": "unknown", "unknown": "unknown",
    "error": "error", "inputerror": "error", "syntaxerror": "error",
    "typeerror": "error", "memoryout": "error", "oserror": "error",
    "user": "cancelled", "forced": "cancelled", "stopped": "cancelled",
}


class _Invalid(ValueError):
    """Messages are constants so malformed input cannot echo file metadata."""


def _records(lines: Iterable[str]) -> Iterator[tuple[str, str]]:
    parts: list[str] = []
    stack: list[str] = []
    block = False
    quoted = ""
    for index, item in enumerate(lines):
        if not index:
            item = item.removeprefix("\ufeff")
        for line in item.splitlines() or [""]:
            if not block and not parts:
                marker = _SZS.match(line)
                if marker:
                    tag = marker[1].lower().split()[-1]
                    yield tag, marker[2]
                    continue
            i = 0
            while i < len(line):
                if block:
                    j = line.find("*/", i)
                    if j < 0:
                        break
                    i, block = j + 2, False
                    continue
                c = line[i]
                if quoted:
                    if c == "\\":
                        parts.append(line[i:i+2])
                        i += 2
                        continue
                    if c == quoted:
                        quoted = ""
                elif c == "%" or (not parts and c == "#"):
                    break
                elif line.startswith("/*", i):
                    block = True
                    if parts:
                        parts.append(" ")
                    i += 2
                    continue
                elif not parts and c.isspace():
                    i += 1
                    continue
                elif not parts and not _OPEN.match(line, i):
                    # Unrelated solver output, options and include directives.
                    break
                elif c in "'\"":
                    quoted = c
                elif c in _ALIGN:
                    stack.append(_ALIGN[c])
                elif c in ")]}":
                    if not stack or stack.pop() != c:
                        raise _Invalid("Mismatched delimiters")
                elif c == "." and not stack:
                    yield "formula", "".join(parts).strip()
                    parts.clear()
                    i += 1
                    continue
                parts.append(c)
                i += 1
            if parts:
                parts.append("\n")
    if block or parts:
        raise _Invalid("Truncated formula or comment")


def _fields(text: str, delimiter: str = ",") -> list[str]:
    """Top-level fields of an already balanced term, list or annotation."""
    result = []
    start = depth = 0
    quoted = ""
    escaped = False
    for i, c in enumerate(text):
        if quoted:
            if escaped:
                escaped = False
            elif c == "\\":
                escaped = True
            elif c == quoted:
                quoted = ""
        elif c in "'\"":
            quoted = c
        elif c in _ALIGN:
            depth += 1
        elif c in ")]}":
            depth -= 1
        elif depth == 0 and c == delimiter:
            result.append(text[start:i].strip())
            start = i+1
    result.append(text[start:].strip())
    return result


def _name(text: str) -> str:
    if _PLAIN.fullmatch(text):
        return text
    if text[1:-1].strip() and re.fullmatch(r"'(?:[^'\\]|\\.)+'", text):
        return re.sub(r"\\(['\\])", r"\1", text[1:-1])
    raise _Invalid("Missing or invalid formula name")


def _source(text: str) -> tuple[str, list[str]]:
    """Ignore inference info, parent annotations and external sources."""
    parents = {}
    pending = [text]
    rule = ""
    while pending:
        part = _fields(pending.pop(), ":")[0]
        if not part or part == "unknown":
            continue
        if part.startswith("[") and part.endswith("]"):
            pending.extend(reversed(_fields(part[1:-1])))
        elif re.match(r"inference\s*\(", part):
            args = _fields(part[part.index("(")+1:-1])
            if len(args) != 3 or not args[2].startswith("[") or not args[2].endswith("]"):
                raise _Invalid("Malformed inference annotation")
            rule = rule or _name(args[0])
            pending.append(args[2])
        elif _PLAIN.fullmatch(part) or part.startswith("'"):
            parents.setdefault(_name(part), None)
        elif re.match(r"introduced\s*\(", part):
            rule = rule or "introduced"
        # file(...), theory(...), creator(...) and other metadata are opaque.
    return rule or ("reference" if parents else "input"), list(parents)


def _node(text: str) -> dict:
    if not text.endswith(")") or "(" not in text:
        raise _Invalid("Malformed annotated formula")
    fields = _fields(text[text.index("(")+1:-1])
    if len(fields) not in (3, 4, 5) or not fields[2]:
        raise _Invalid("Malformed annotated formula fields")
    ident, kind, body = fields[:3]
    rule, parents = _source(fields[3]) if len(fields) >= 4 else ("input", [])
    if _FALSE.fullmatch(body):
        role = "contradiction"
    elif kind.lower() in ("conjecture", "negated_conjecture", "question"):
        role = "goal"
    elif parents or rule != "input":
        role = "derived"
    else:
        role = "input"
    return dict(type="node", id=_name(ident), role=role, formula=body,
                rule=rule, parents=parents)


def convert(lines: Iterable[str], title: str = "TSTP") -> Iterator[dict]:
    """Convert one TSTP document. Only SZS status supplies a solver verdict."""
    yield dict(type="start", schema="prooftrace/v1", prover="TSTP", problem=title,
               mode="proof", selection="none", **{"x-syntax":"tptp"})
    seen, refs, false_ids = set(), set(), []
    dag = TopologicalSorter()
    status, szs = "unknown", ""
    section = ""
    number = 1

    def numbered_lines():
        nonlocal number
        for number, line in enumerate(lines, 1):
            yield line

    try:
        for tag, text in _records(numbered_lines()):
            if tag == "status":
                if text.lower() in {"started", "inprogress", "ended"}:
                    continue
                if szs and szs.lower() != text.lower():
                    raise _Invalid("Multiple SZS outcomes in one trace")
                szs = text
                status = _STATUS.get(text.lower(), "unknown")
            elif tag == "start":
                if section:
                    raise _Invalid("Overlapping SZS output sections")
                section = text.lower()
            elif tag == "end":
                if section and text.lower() != section:
                    raise _Invalid("Mismatched SZS output sections")
                section = ""
            else:
                node = _node(text)
                if node["id"] in seen:
                    raise _Invalid("Duplicate formula identifier")
                if node["id"] in node["parents"]:
                    raise _Invalid("Self-referential formula")
                dag.add(node["id"], *node["parents"])
                seen.add(node["id"])
                refs.update(node["parents"])
                if node["role"] == "contradiction":
                    false_ids.append(node["id"])
                yield Record(node, f"line {number}")
        if section:
            raise _Invalid("Truncated SZS output section")
        if not seen and not szs:
            raise _Invalid("No annotated formula or SZS status found")
        try:
            dag.prepare()
        except CycleError as exc:
            raise _Invalid("Cyclic formula references") from exc
    except _Invalid as exc:
        yield dict(type="finish", status="error", detail=f"line {number}: {exc}")
        return
    detail = ["SZS " + szs if szs else "No SZS status", "proof text only"]
    missing = len(refs - seen)
    if missing:
        detail.append(f"{missing} unresolved premise IDs")
    if not seen:
        detail.append("no proof nodes")
    finish = dict(type="finish", status=status, detail=", ".join(detail))
    if len(false_ids) == 1 and status in ("proved", "unsatisfiable"):
        finish["root"] = false_ids[0]
    yield finish
