"""Read-only, file-based analysis using the same validated adapters as the CLI."""
from __future__ import annotations

from array import array
from collections import Counter
from contextlib import ExitStack, closing
import gzip
import hashlib
import io
import json
from os import PathLike
from pathlib import Path
import sqlite3
from statistics import median
import zlib

from . import formulakey
from ._index import IdSet, Index
from .audit import varying_fields, capabilities, compare_headers, controls, observe
from .protocol import Check, convert, encode, validated

SCHEMA = "prooftrace/analysis-v1"
_PROOF = {"proved", "unsatisfiable"}
_INDETERMINATE = {"unknown", "timeout", "cancelled", "error", "invalid"}


class _HashReader(io.RawIOBase):
    """Hash the exact bytes being read, including any gzip header and footer."""

    def __init__(self, raw, digest):
        self.raw, self.digest = raw, digest

    def readable(self):
        return True

    def readinto(self, buf):
        size = self.raw.readinto(buf)
        self.digest.update(memoryview(buf)[:size])
        return size


def utf8_lines(source):
    # TextIO reads ahead. Use surrogateescape and report the actual bad line.
    for n, line in enumerate(source, 1):
        if not line.isascii():
            try:
                line.encode("utf-8")
            except UnicodeEncodeError as exc:
                raise ValueError(f"line {n}: invalid UTF-8") from exc
        yield line


def file_events(path: Path, fmt="auto", title=None, digest=None):
    """Finite-file reader shared with check/serve/report/convert."""
    compressed = path.suffix.lower() == ".gz"
    title = title or (path.with_suffix("") if compressed else path).stem
    with ExitStack() as stack:
        raw = stack.enter_context(path.open("rb", buffering=0))
        source = io.BufferedReader(raw if digest is None else _HashReader(raw, digest))
        stack.enter_context(source)
        if compressed:
            source = stack.enter_context(gzip.GzipFile(fileobj=source, mode="rb"))
        text = stack.enter_context(io.TextIOWrapper(
            source, encoding="utf-8-sig", newline="", errors="surrogateescape"))
        numbered = enumerate(utf8_lines(text), 1)
        for event in convert(fmt, (line for _, line in numbered), title):
            if isinstance(event, dict) and event.get("type") == "finish":
                # Also check the CRC and reject concatenated journals when
                # the reader normally stops at finish without waiting for EOF.
                for n, line in numbered:
                    if line.strip():
                        raise ValueError(f"line {n}: record after finish")
            yield event


def _distribution(values):
    return (dict(count=len(values), median=median(values), max=max(values))
            if values else None)


def _proof(check, nodes, selected, timeline, mode, keys):
    """Walk known parent links, deduplicating shared premises by node ID."""
    root = check.end.get("root")
    if not check.proof_complete:
        return None
    derived = chosen = 0
    gaps = array("Q")
    with closing(IdSet([root])) as used:
        stack = [root]
        while stack:
            key = stack.pop()
            born, formula, parents, _ = json.loads(nodes.get(key))
            if keys is not None:
                keys.add(formulakey.key(formula, mode))
            derived += bool(parents)
            step = selected.get(key)
            if step is not None:
                chosen += 1
                if timeline:
                    gaps.append(step - born - 1)
            for parent in parents:
                if parent not in used:
                    used.put_new(parent)
                    stack.append(parent)
        return dict(root=root, nodes=len(used), derived=derived, wait_steps=_distribution(gaps),
                    selected_nodes=chosen if check.header["selection"] != "none" else None)


def _intern(pool, key):
    """One exact key table per pair limits repeated large premise payloads."""
    handle = pool.get(key)
    if handle is None:
        handle = len(pool) + 1
        pool.put_new(key, handle)
    return handle


def _derivation(nodes, node, mode, pool):
    """Rule and multiset of direct parent keys, including repeated premises."""
    _, _, parents, rule = json.loads(nodes.get(node))
    if not parents:
        return None
    keys = []
    for parent in parents:
        value = nodes.get(parent)
        if value is None:
            return None
        keys.append(_intern(pool, formulakey.key(json.loads(value)[1], mode)))
    return encode([rule, sorted(keys)])


class _Lane:
    """Only pairwise analysis needs an ordered sequence and a distinct-key set."""

    def __init__(self, stack, pool):
        self.header = None
        self.pool = pool
        self.paired = pool is not None
        if self.paired:
            self.order = stack.enter_context(closing(Index()))
            self.keys = stack.enter_context(closing(IdSet()))
            self.derivations = stack.enter_context(closing(Index()))
            self.proof_keys = stack.enter_context(closing(IdSet()))

    def read(self, path, mode, fmt):
        if not path.is_file():
            raise ValueError("expected a regular trace file")
        digest = hashlib.sha256()
        check = Check()
        gaps = array("Q")
        counts = {}
        normalized = 0
        fallbacks = Counter()
        with ExitStack() as stack:
            nodes = stack.enter_context(closing(Index()))
            selected = stack.enter_context(closing(Index()))
            stack.enter_context(closing(check.seen))
            stack.enter_context(closing(check.missing))
            source = stack.enter_context(closing(file_events(path, fmt, digest=digest)))
            for row in validated(source, check):
                observe(counts, row)
                if row["type"] == "start":
                    timeline = row["selection"] != "none" and row.get("x-order") != "separate"
                elif row["type"] == "node":
                    formula = row["formula"] if self.paired or mode == "structure" else None
                    rule = row["rule"] if self.paired else None
                    nodes.put_new(row["id"], encode([check.steps, formula, row["parents"], rule]))
                elif row["type"] == "select":
                    node = row["id"]
                    born, original, _, _ = json.loads(nodes.get(node))
                    if node not in selected:
                        selected.put_new(node, check.steps)
                    if timeline:
                        gaps.append(check.steps - born - 1)
                    if self.paired or mode == "structure":
                        formula = row.get("formula", original)
                        info = formulakey.analyze(formula, mode)
                        if mode == "structure":
                            if info["normalized"]:
                                normalized += 1
                            else:
                                fallbacks[info["reason"]] += 1
                        if self.paired:
                            key = _intern(self.pool, info["key"])
                            exact = key if mode == "exact" else _intern(self.pool, formulakey.body(formula))
                            self.order.put_new(check.steps, encode([key, exact, node]))
                            self.keys.add(key)

            header = check.header
            stats = check.summary()
            counts.update(steps=check.steps, nodes=stats["nodes"], missing_parents=len(check.missing),
                          proof_complete=check.proof_complete)
            proof = _proof(check, nodes, selected, timeline, mode,
                           self.proof_keys if self.paired else None)
            if self.paired:
                # Derive only selected formulas, after late references have resolved.
                for node in selected:
                    signature = _derivation(nodes, node, mode, self.pool)
                    if signature is not None:
                        self.derivations.put_new(node, signature)
            self.header = header
            return dict(source=path.name, trace_sha256=digest.hexdigest(),
                        problem=header["problem"], prover=header["prover"],
                        selection=header["selection"], **stats, proof=proof, controls=controls(header),
                        vary=varying_fields(header),
                        distinct_selected=len(selected) if header["selection"] != "none" else None,
                        capabilities=capabilities(header, check.end, counts),
                        wait_steps=_distribution(gaps), normalized=normalized,
                        fallbacks=sum(fallbacks.values()), fallback_reasons=dict(fallbacks))


def _overlap(a, b):
    small, large = sorted((a, b), key=len)
    common = sum(key in large for key in small)
    union = len(small) + len(large) - common
    return dict(both=common, union=union, onlyA=len(a) - common, onlyB=len(b) - common,
                ratio=common / union if union else None)


def _align(a, b, left, right):
    audit = compare_headers(a.header, b.header) if a.header and b.header else None
    result = dict(left=left, right=right, audit=audit, alignment="invalid",
                  interpretation="exploratory", first_divergence=None,
                  first_exact_divergence=None, same=None, count=None, jaccard=None,
                  exact_same=None, unpaired=None, proof_overlap=None, inference=None)
    if not audit:
        return result
    if audit["status"] == "consistent":
        result["interpretation"] = "consistent"
    if a.proof_keys and b.proof_keys:
        result["proof_overlap"] = _overlap(a.proof_keys, b.proof_keys)
    count = min(len(a.order), len(b.order))
    if not count:
        result["alignment"] = "no_choices"
        return result
    if a.header["selection"] != b.header["selection"]:
        result["alignment"] = "selection_mismatch"
        return result
    first = first_exact = first_inference = None
    same = exact_same = compared = matching = 0
    for step in range(1, count + 1):
        x, raw_x, node_x = json.loads(a.order.get(step))
        y, raw_y, node_y = json.loads(b.order.get(step))
        if x == y:
            same += 1
            dx = a.derivations.get(node_x)
            dy = b.derivations.get(node_y)
            if dx is not None and dy is not None:
                compared += 1
                if dx == dy:
                    matching += 1
                elif first_inference is None:
                    first_inference = step
        elif first is None:
            first = step
        if raw_x == raw_y:
            exact_same += 1
        elif first_exact is None:
            first_exact = step
    result.update(alignment="aligned", first_divergence=first, first_exact_divergence=first_exact,
                  same=same, exact_same=exact_same, count=count, unpaired=abs(len(a.order)-len(b.order)),
                  inference=dict(first_difference=first_inference, same=matching, count=compared),
                  jaccard=_overlap(a.keys, b.keys)["ratio"])
    return result


def _summary(runs, pairs):
    statuses = Counter(r["status"] for r in runs)
    diverged = [p["first_divergence"] for p in pairs if p["first_divergence"] is not None]
    observations = dict(both=0, left_only=0, right_only=0, neither=0)
    inconclusive = conflicts = consistent = 0
    status_pairs = {}
    for pair in pairs:
        a, b = (runs[pair[k]]["status"] for k in ("left", "right"))
        status_pairs.setdefault(a, Counter())[b] += 1
        undecided = a in _INDETERMINATE or b in _INDETERMINATE
        inconclusive += undecided
        if pair["interpretation"] != "consistent":
            continue
        consistent += 1
        if not undecided and (a in _PROOF) != (b in _PROOF):
            # A reported refutation and a reported model cannot both settle
            # the same problem. Never promote this disagreement to a win.
            conflicts += 1
        if a in _PROOF:
            observations["both" if b in _PROOF else "left_only"] += 1
        else:
            observations["right_only" if b in _PROOF else "neither"] += 1
    return dict(runs=len(runs), pairs=len(pairs), statuses=dict(statuses),
                errors=statuses["invalid"] + statuses["error"],
                aligned_pairs=sum(p["alignment"] == "aligned" for p in pairs),
                diverged_pairs=len(diverged),
                first_divergence_median=median(diverged) if diverged else None,
                consistent_pairs=consistent, observed_proofs=observations,
                indeterminate_pairs=inconclusive, contradictory_pairs=conflicts,
                status_pairs={a: dict(values) for a, values in status_pairs.items()})


class Dataset:
    """A set of explicit local files and ordered pairs. Never scans directories."""

    def __init__(self, paths=(), *, pairs=(), format="auto"):
        if isinstance(paths, (str, PathLike)):
            paths = (paths,)
        self.pairs = []
        for pair in pairs:
            if isinstance(pair, (str, PathLike)):
                raise ValueError("provide pairs of two paths")
            left, right = pair
            self.pairs.append((Path(left), Path(right)))
        self.paths = tuple(dict.fromkeys([*(Path(p) for p in paths),
                                         *(p for pair in self.pairs for p in pair)]))
        if not self.paths:
            raise ValueError("provide at least one file or pair")
        self.format = format

    @classmethod
    def load(cls, paths=(), *, pairs=(), format="auto"):
        """Prepare a batch without opening its files until analyze()."""
        return cls(paths, pairs=pairs, format=format)

    def analyze(self, *, mode="exact"):
        """Build one JSON-serializable report. Invalid files retain their slots."""
        if mode not in ("exact", "structure"):
            raise ValueError("mode must be exact or structure")
        runs = {}
        pairs = []
        slots = {path: i for i, path in enumerate(self.paths)}

        def read(path, stack, pool=None):
            lane = _Lane(stack, pool)
            try:
                row = lane.read(path, mode, self.format)
            except (OSError, ValueError, OverflowError, EOFError, zlib.error, sqlite3.Error,
                    RecursionError) as exc:
                reason = exc.strerror if isinstance(exc, OSError) and exc.strerror else str(exc)
                row = dict(source=path.name, trace_sha256=None, status="invalid",
                           error=reason or type(exc).__name__)
            if path in runs and runs[path] != row:
                raise ValueError(f"source changed while processing batch: {path.name}")
            runs[path] = row
            return lane

        for left, right in self.pairs:
            with ExitStack() as stack:
                pool = stack.enter_context(closing(Index()))
                a = read(left, stack, pool)
                b = a if left == right else read(right, stack, pool)
                pairs.append(_align(a, b, slots[left], slots[right]))
        for path in self.paths:
            if path not in runs:
                with ExitStack() as stack:
                    read(path, stack)
        rows = [runs[path] for path in self.paths]
        return dict(schema=SCHEMA, mode=mode, summary=_summary(rows, pairs), runs=rows, pairs=pairs)


def analyze(path, *, mode="exact", format="auto"):
    """Return one run row. Invalid input is represented by status='invalid'."""
    return Dataset([path], format=format).analyze(mode=mode)["runs"][0]


def compare(left, right, *, mode="exact", format="auto"):
    """Return a batch report with one explicit, ordered pair."""
    return Dataset(pairs=[(left, right)], format=format).analyze(mode=mode)
