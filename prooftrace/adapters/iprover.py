"""Stream one iProver Observatory events.jsonl journal, from its first line.

Only a 'given' record represents a selection. A candidate's score request,
a proof-output registration and a requested intervention are not selections.
We omit command lines and redact TPTP file sources by default. Formulas
can contain other identifying text, so review exports before sharing.
"""
from __future__ import annotations

import hashlib
import math
import re
from collections.abc import Iterable, Iterator

from ..protocol import MAX_SAFE_INTEGER, Record, finite, parse_json, safe_integer

_FILE = re.compile(r"""(?<![\w$])file\s*\(\s*(?:'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|[^,()'"\s]+)""")
_FALSE = re.compile(r"[(\s]*\$false[)\s]*")
_STATUSES = {
    "CENSORED": "timeout", "TIMEOUT": "timeout",
    "TECHNICAL_FAILURE": "error", "INCOMPLETE_PROOF": "error",
    "CANCELLED": "cancelled", "SATISFIABLE": "satisfiable",
    "COUNTERSATISFIABLE": "satisfiable", "UNKNOWN": "unknown",
    "THEOREM": "proved", "UNSATISFIABLE": "unsatisfiable",
}


def _name(number: int) -> str:
    if type(number) is not int or number < 0:
        raise ValueError("invalid numeric clause ID")
    return f"c_{number}"


def _digest(value):
    return isinstance(value, str) and re.fullmatch(r"[A-Fa-f0-9]{64}", value)


def experiment(data: dict) -> dict:
    """Project a native_started payload onto portable launch evidence.

    Never read paths named by an imported log. The intervention is a plan.
    A separate given event and queue receipt establish actual execution.
    """
    result = {}
    for source, key in (("problem_sha256", "input_sha256"), ("binary_sha256", "solver_sha256")):
        value = data.get(source)
        if _digest(value):
            result[key] = value.lower()
    budget = data.get("budget_s")
    if finite(budget) and 0 < budget <= MAX_SAFE_INTEGER:
        result["budget_s"] = budget
    for key in ("strategy", "model"):
        tag = data.get(key)
        if isinstance(tag, str) and re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}", tag):
            result[key] = tag
    model = data.get("model_metadata")
    if isinstance(model, dict) and _digest(model.get("model_sha256")):
        result["model"] = result.get("model", "model") + "@" + model["model_sha256"].lower()
    # A fitted model's seed does not describe the solver search seed.
    if safe_integer(data.get("seed")):
        result["seed"] = data["seed"]
    argv = data.get("argv")
    if isinstance(argv, list) and argv.count("--preprocessing_flag") == 1:
        position = argv.index("--preprocessing_flag") + 1
        if position < len(argv) and argv[position] in ("true", "false"):
            result["preprocessor"] = "on" if argv[position] == "true" else "off"
    version, pace = data.get("queue_format"), data.get("pace_seconds")
    if (safe_integer(version) and version > 0 and finite(pace)
            and 0 <= pace <= MAX_SAFE_INTEGER):
        result["collection"] = f"observatory/queue-v{int(version)}/pace-{float(pace)}s"
    plan = data.get("intervention")
    if (isinstance(plan, dict) and plan.get("arm") in ("keep", "force")
            and all(safe_integer(plan.get(k)) and plan[k] >= 0
                    for k in ("step", "target", "winner")) and plan["step"] > 0):
        result["intervention"] = (f'{plan["arm"]}@{int(plan["step"])} '
                                  f'winner={_name(int(plan["winner"]))} target={_name(int(plan["target"]))}')
        result["vary"] = ["intervention"]
    return result


def _redact(formula: str) -> str:
    """Find the third outer comma, skipping quoted text and nested terms.

    A predicate called file in the clause body must remain unchanged.
    """
    if "file" not in formula:
        return formula
    depth = commas = 0
    quote = ""
    escape = False
    for offset, ch in enumerate(formula):
        if quote:
            if escape:
                escape = False
            elif ch == "\\":
                escape = True
            elif ch == quote:
                quote = ""
        elif ch in ("'", '"'):
            quote = ch
        elif ch in "([":
            depth += 1
        elif ch in ")]":
            depth -= 1
        elif ch == "," and depth == 1:
            commas += 1
            if commas == 3:
                tail = _FILE.sub("file('redacted'", formula[offset + 1:])
                return formula[:offset + 1] + tail
    return formula


def _ms(row: dict) -> dict:
    seconds = row["data"].get("elapsed_s", row.get("elapsed_s"))
    if seconds is None:
        return {}
    if type(seconds) not in (int, float) or seconds < 0 or not math.isfinite(seconds * 1000):
        raise ValueError("invalid elapsed time")
    return {"at_ms": round(seconds * 1000, 6)}


def _node(data: dict) -> dict:
    parents = [_name(i) for i in data.get("parents", [])]
    rule = data.get("rule") or data.get("source_kind") or ("inference" if parents else "input")
    if not isinstance(rule, str):
        raise ValueError("invalid clause rule")
    if _FALSE.fullmatch(data.get("body", "")):
        role = "contradiction"
    elif data.get("role") in ("conjecture", "negated_conjecture"):
        role = "goal"
    elif parents or data.get("source_kind") == "inference":
        role = "derived"
    else:
        role = "input"
    return {"type": "node", "id": _name(data["id"]), "parents": parents,
            "formula": _redact(data["formula"]), "rule": rule, "role": role}


def _choice(data: dict, step: int) -> dict:
    entry = {"type": "select", "step": step, "id": _name(data["id"])}
    receipt = (data.get("trace") or {}).get("queue")
    if not receipt or receipt.get("error"):
        return entry
    q, size = receipt.get("queue"), receipt.get("member_count")
    if type(q) is not int or q < 1 or type(size) is not int or size < 1:
        raise ValueError("invalid queue receipt")
    entry["queue"] = {"name": f"Q{q}", "size": size}
    reasons = []
    if receipt.get("order"):
        reasons.append(receipt["order"])
    popped = receipt.get("id")
    if popped is not None and popped != data["id"]:
        reasons.append(f"after simplification of {_name(popped)}")
    action = receipt.get("intervention") or {}
    if action.get("arm") == "force" and action.get("step") == step:
        target = action.get("target")
        # A forced pop can be rejected before this step accepts a different clause.
        if (target == popped == data["id"] and receipt.get("rejected", 0) == 0
                and action.get("queue", q) == q):
            entry["forced"] = True
            reasons.insert(0, f"override {_name(action['winner'])} → {_name(target)}")
    if reasons:
        entry["reason"] = " · ".join(reasons)
    return entry


def _finish(data: dict, empty: set[int], nodes: int, steps: int) -> dict:
    raw = str(data.get("status", "UNKNOWN")).upper()
    status = _STATUSES.get(raw, "unknown")
    for key, expected in (("given_count", steps), ("clause_count", nodes)):
        value = data.get(key, expected)
        if type(value) is not int or value != expected:
            raise ValueError("journal totals disagree with finish")
    if status in ("proved", "unsatisfiable") and (not nodes or data.get("proof_complete") is not True):
        return {"type": "finish", "status": "unknown", "detail": "iProver: incomplete proof evidence"}
    event = {"type": "finish", "status": status,
             "detail": "iProver: " + (raw if raw in _STATUSES else "UNKNOWN")}
    if status in ("proved", "unsatisfiable"):
        for cid in data.get("empty_clause_ids", []):
            if cid in empty and cid in data.get("proof_ids", [cid]):
                event["root"] = _name(cid)
                break
    return event


def convert(lines: Iterable[str], title: str = "iProver") -> Iterator[dict]:
    """Yield events immediately. Stop on finish, even if the input stays open."""
    seen: dict[int, bytes] = {}
    empty: set[int] = set()
    steps = 0
    started = False
    expected = 1
    for lineno, line in enumerate(lines, 1):
        if lineno == 1:
            line = line.removeprefix("\ufeff")
        if not line.strip():
            continue
        try:
            row = parse_json(line)
            kind, data = row["type"], row["data"]
            if not isinstance(data, dict) or kind not in ("native_started", "clause", "given", "proof", "finish"):
                raise ValueError("expected an Observatory event")
            if "seq" in row and (type(row["seq"]) is not int or row["seq"] != expected):
                raise ValueError(f"expected event {expected}")
            expected += 1
            if not started:
                started = True
                start = {"type": "start", "schema": "prooftrace/v1", "prover": "iProver",
                         "problem": title, "mode": "search", "selection": "given"}
                if kind == "native_started" and (metadata := experiment(data)):
                    start["x-experiment"] = metadata
                yield start
            elif kind == "native_started":
                raise ValueError("unexpected second run")
            if kind == "finish":
                yield _finish(data, empty, len(seen), steps)
                return
            if kind in ("proof", "native_started"):
                continue
            cid = data["id"]
            _name(cid)
            formula = data.get("formula")
            if kind == "clause" or formula is not None:
                if not isinstance(formula, str) or not formula.strip():
                    raise ValueError("missing clause formula")
                fingerprint = hashlib.sha256(formula.encode()).digest()
                if cid in seen and seen[cid] != fingerprint:
                    raise ValueError("conflicting formula for clause ID")
            if kind == "clause":
                if cid in seen:
                    continue
                event = _node(data)
                seen[cid] = fingerprint
                if event["role"] == "contradiction":
                    empty.add(cid)
            else:
                if cid not in seen:
                    raise ValueError("selection before clause registration")
                steps += 1
                if type(data.get("step")) is not int or data["step"] != steps:
                    raise ValueError(f"expected selection {steps}")
                event = _choice(data, steps)
            yield Record({**event, **_ms(row)}, f"line {lineno}")
        except (KeyError, TypeError, AttributeError, ValueError, OverflowError) as exc:
            # Do not repeat arbitrary malformed journal contents or paths.
            raise ValueError(f"Invalid iProver event on line {lineno}") from exc
    if not started:
        raise ValueError("Empty iProver journal")
    yield {"type": "finish", "status": "unknown", "detail": "iProver: stream ended before finish"}
