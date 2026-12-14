"""Read one Vampire 5.1 saturation run with ordinary (non-TPTP) proof output.

Only an actual [SA] active line emits a selection. In particular, the ordering
of passive insertions and the order of printed proof steps are not selections.
Vampire can print preprocessing parents for the first time in its final proof.
"""
from __future__ import annotations

import re
import subprocess
import time
from collections.abc import Iterable, Iterator
from pathlib import Path
from threading import Event, Thread
from typing import TextIO

from . import capture
from .._index import Index
from ..protocol import Record


def command(executable: str, problem: str, seconds: int) -> list[str]:
    """Arguments for a single, non-portfolio run. Pass directly to Popen."""
    if type(seconds) is not int or seconds <= 0:
        raise ValueError("seconds must be a positive integer")
    return [
        str(executable), "--mode", "vampire", "--avatar", "off",
        "--show_new", "on", "--show_active", "on", "--show_passive", "on",
        "--proof", "on", "--proof_extra", "off", "--output_mode", "szs",
        "--time_limit", f"{seconds}s", str(Path(problem).absolute()),
    ]


_SA = re.compile(r"^\[SA\]\s+(new|active|passive):\s*(.*)$")
_RECORD = re.compile(r"^([sS]?\d+)\.\s+(.+)$")
# Match only a trailing inference. Formulas can contain [X0,X1] or quoted
# strings, and a printed input annotation can include a local source path.
_ANNOTATION = re.compile(r"\s+\[([^\[\]]+)\]$")
_INPUT = re.compile(r"\s+\[(input\([^)]*\))")
_PARENTS = re.compile(r"\s+([sS]?\d+(?:\s*,\s*[sS]?\d+)*)$")
_STATUS = re.compile(r"^%\s*SZS status (\w+)")
_PROOF = re.compile(r"^%\s*SZS output (start|end) (CNFRefutation|Proof)\b")
_REFUTATIONS = {
    "Theorem": "proved",
    "Unsatisfiable": "unsatisfiable",
    "ContradictoryAxioms": "unsatisfiable",
}
_OTHER = {
    "CounterSatisfiable": "satisfiable",
    "Satisfiable": "satisfiable",
    "Timeout": "timeout",
    "InputError": "error",
    "SyntaxError": "error",
    "Error": "error",
    "MemoryOut": "error",
}


def _node(record: str) -> dict | None:
    match = _RECORD.fullmatch(record)
    if not match:
        return None
    cid, text = match.groups()
    annotation = _ANNOTATION.search(text)
    if not annotation and text.endswith("]"):
        # A source path may have brackets. Do not let an input-like string
        # inside a quoted formula consume the real trailing annotation.
        matches = list(_INPUT.finditer(text))
        annotation = matches[-1] if matches else None
    if not annotation:
        return None
    formula = text[:annotation.start()].strip()
    if not formula:
        return None
    rule = annotation[1].strip()
    parents = []
    if not rule:
        return None
    if rule.startswith("input("):
        if ")" not in rule:
            return None
        # Drop the optional name and path even when the file name contains [].
        rule = rule[:rule.index(")") + 1]
        role = "goal" if "conjecture" in rule else "input"
    else:
        deps = _PARENTS.search(rule)
        if deps:
            parents = [item.strip() for item in deps[1].split(",")]
            rule = rule[:deps.start()].strip()
        role = "goal" if rule == "negated conjecture" else "derived"
    if formula == "$false":
        role = "contradiction"
    return dict(type="node", id=cid, formula=formula, rule=rule,
                parents=parents, role=role)


def _literals(formula: str) -> list[str]:
    """Only compare permutations of outer disjuncts. Preserve multiplicities."""
    literals = []
    start = depth = 0
    quote = ""
    escape = False
    for pos, char in enumerate(formula):
        if quote:
            if escape:
                escape = False
            elif char == "\\":
                escape = True
            elif char == quote:
                quote = ""
        elif char in "'\"":
            quote = char
        elif char in "([{":
            depth += 1
        elif char in ")]}":
            depth -= 1
        elif char == "|" and depth == 0:
            literals.append(formula[start:pos].strip())
            start = pos + 1
    literals.append(formula[start:].strip())
    return sorted(literals)


class _EmptyLog(ValueError):
    pass


def _missing_evidence(seen, root):
    """Only inspect the reported proof. Other search branches can be partial."""
    pending, visited = [root], set()
    while pending:
        key = pending.pop()
        if key in visited:
            continue
        stored = seen.get(key)
        if stored is None:
            return key
        visited.add(key)
        parents = stored.split("\n", 3)[2]
        if parents:
            pending.extend(parents.split(","))
    return None


def convert(lines: Iterable[str], title: str = "Vampire", *, strict=False) -> Iterator[dict]:
    """Convert stdout incrementally. Require SZS and a closed refutation for success."""
    yield dict(type="start", schema="prooftrace/v1", prover="Vampire",
               problem=title, mode="search", selection="activation")
    seen = Index()
    step = 0
    status = None
    in_proof = None
    closed = False
    root = None
    error = None
    malformed = None
    for n, raw in enumerate(lines, 1):
        if n == 1:
            raw = raw.removeprefix("\ufeff")
        line = raw.strip()
        if not line:
            continue
        if match := _STATUS.match(line):
            if status is not None:
                error = f"line {n}: Multiple SZS statuses. Use one Vampire run per trace."
            status = match[1]
            continue
        if match := _PROOF.match(line):
            if match[1] == "start":
                if in_proof or closed:
                    error = f"line {n}: Multiple proof blocks. Use one Vampire run per trace."
                in_proof = match[2]
            elif in_proof == match[2]:
                closed, in_proof = True, None
            else:
                error = f"line {n}: Unmatched end of Vampire proof."
            continue
        if line.startswith(("User error:", "Vampire error:", "Fatal error:")):
            error = f"line {n}: Vampire reported an error."
            continue
        if match := _SA.match(line):
            action, payload = match.groups()
        elif line.startswith("[SA]") and strict:
            error = f"line {n}: Unsupported Vampire saturation record."
            continue
        elif in_proof and not line.startswith("%"):
            action, payload = "proof", line
        else:
            continue
        if malformed:
            error, malformed = malformed, None
        node = _node(payload)
        if node is None:
            malformed = f"line {n}: Unsupported or truncated Vampire clause record."
            continue
        cid = node["id"]
        # Vampire may move selected literals to the front on activation.
        # Keep the initial registration immutable and show the activation text.
        # All four fields come from a single matched line. Parent IDs are
        # restricted to numeric / s-prefixed names. Compare exact text before
        # testing the permitted change in literal order.
        packed = "\n".join((node["role"], node["rule"], ",".join(node["parents"]), node["formula"]))
        previous = seen.get(cid)
        if previous is None:
            seen.put_new(cid, packed)
            yield Record(node, f"line {n}")
        elif previous != packed:
            old, formula = previous.rsplit("\n", 1)
            if old != packed.rsplit("\n", 1)[0] or _literals(formula) != _literals(node["formula"]):
                error = f"line {n}: Conflicting Vampire records for clause {cid}."
                continue
        if action == "active":
            step += 1
            selection = dict(type="select", id=cid, step=step)
            if previous is not None and previous != packed:
                selection["formula"] = node["formula"]
            yield Record(selection, f"line {n}")
        elif action == "proof" and node["role"] == "contradiction":
            root = cid

    if error or (malformed and status != "Timeout"):
        yield dict(type="finish", status="error", detail=error or malformed)
    elif malformed:
        yield dict(type="finish", status="timeout", detail=f"SZS Timeout. {malformed}")
    elif strict and not seen and status is None:
        raise _EmptyLog("line 1: no Vampire clause or SZS status found")
    elif status is None:
        yield dict(type="finish", status="unknown", detail="No SZS status before EOF.")
    elif status in _REFUTATIONS:
        if closed and root is not None and not in_proof:
            missing = _missing_evidence(seen, root)
            if missing:
                yield dict(type="finish", status="unknown", root=root,
                           detail=f"SZS {status}. Refutation references unreported clause {missing}.")
            else:
                yield dict(type="finish", status=_REFUTATIONS[status],
                           detail=f"SZS {status}. Solver-reported refutation.", root=root)
        else:
            yield dict(type="finish", status="unknown",
                       detail=f"SZS {status} without a complete printed refutation.")
    elif (in_proof or closed) and _OTHER.get(status) == "satisfiable":
        yield dict(type="finish", status="error", detail="Satisfiable status with a refutation block.")
    else:
        yield dict(type="finish", status=_OTHER.get(status, "unknown"),
                   detail=f"SZS {status}.")


def run(binary: str, problem: str, seconds: int, title: str, stop: Event, *,
        raw: TextIO | None = None, wall_clock: bool = False) -> Iterator[dict]:
    """Stream one trusted local run. Timestamps measure collector receipt.

    The prover receives its own time limit. An independent wall-clock guard
    also terminates a stalled or silent binary, even while the pipe blocks.
    A trace only reports success once the child has exited successfully.
    """
    argv = command(binary, problem, seconds)
    if stop.is_set():
        yield next(convert((), title))
        yield dict(type="finish", status="cancelled", detail="Cancelled before launch.")
        return
    metadata = capture(argv[0], problem, budget_s=seconds, strategy="vampire/avatar-off",
                       intervention="none", collection="saturation-stdout/v1" +
                       ("+raw" if raw is not None else ""))
    started = time.monotonic()
    epoch = time.time()*1000 if wall_clock else None
    deadline = started + seconds
    done = Event()
    cutoff = None
    received = 0.0
    partial = False
    with subprocess.Popen(argv, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE) as child:
        def guard():
            nonlocal cutoff
            while child.poll() is None:
                remaining = deadline - time.monotonic()
                if stop.is_set() or remaining <= 0:
                    cutoff = "cancelled" if stop.is_set() else "timeout"
                    child.kill()
                    return
                if done.wait(min(0.05, remaining)):
                    return

        def lines():
            nonlocal received, partial
            for data in child.stdout:
                received = round((time.monotonic() - started) * 1000, 3)
                partial = not data.endswith(b"\n")
                # A forced stop may split a line. Do not infer an activation
                # from an unterminated prefix, including a split UTF-8 token.
                if partial and cutoff:
                    if raw is not None:
                        if hasattr(raw, "buffer"):
                            raw.flush()
                            raw.buffer.write(data)
                        else:
                            raw.write(data.decode("utf-8", "backslashreplace"))
                    continue
                line = data.decode("utf-8")
                if raw is not None:
                    raw.write(line)
                yield line

        watcher = Thread(target=guard, daemon=True)
        watcher.start()
        try:
            try:
                for event in convert(lines(), title, strict=True):
                    if event["type"] == "finish":
                        final = event
                    else:
                        if event["type"] == "start":
                            event["x-experiment"] = metadata
                            if epoch is not None:
                                event["x-start-unix-ms"] = epoch
                        event["at_ms"] = received
                        yield event
            except _EmptyLog as exc:
                final = dict(type="finish", status=cutoff or "error", detail=str(exc))
            code = child.wait()
        finally:
            done.set()
            watcher.join()
            if child.poll() is None:
                child.kill()
        if raw is not None:
            raw.flush()
    if cutoff:
        detail = "Wall-clock limit reached." if cutoff == "timeout" else "Cancelled."
        if partial:
            detail += " Truncated final stdout line."
        if final["status"] == "error":
            detail += " " + final["detail"]
            cutoff = "error"
        final = dict(type="finish", status=cutoff, detail=detail)
    elif code and final["status"] not in ("error", "timeout"):
        final = dict(type="finish", status="error", detail=f"Vampire exited with code {code}.")
    final["at_ms"] = round((time.monotonic() - started) * 1000, 3)
    yield final
