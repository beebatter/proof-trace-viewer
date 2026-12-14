"""Run independently generated examples without display hints or per-step labels.

From source, use python -m examples.semantic NEW_DIRECTORY.
Requires a local Vampire and the optional z3-solver package.
"""
import argparse
import subprocess
from pathlib import Path

from prooftrace.adapters.vampire import command, convert
from prooftrace.protocol import encode, validated
from prooftrace.z3proof import from_z3

BASE = Path(__file__).resolve().parent


def smt():
    import z3
    ctx = z3.Context(proof=True)
    x, y, speed, a, b, c = z3.Ints("x y speed a b c", ctx=ctx)
    for key, facts in [
        ("bounds", [speed >= 75, speed <= 60]),
        ("equality", [a == b, b == c, a != c]),
        ("budget", [2*x + 3*y <= 23, x >= 6, y >= 4]),
    ]:
        solver = z3.Solver(ctx=ctx)
        solver.add(*facts)
        if solver.check() != z3.unsat:
            raise RuntimeError("expected unsat")
        yield key, from_z3(solver.proof(), " ∧ ".join(map(str, facts)))


def geometry(a=(0, 0), b=(3, 0), c=(3, 4)):
    """Exact integer dot product. No general-purpose geometry prover implied."""
    yield dict(type="start", schema="prooftrace/v1", prover="Integer dot product",
               problem="AB ⟂ BC ?", mode="proof", selection="none")
    for name, (x,y) in zip("abc", (a,b,c)):
        yield dict(type="node", id=name, formula=f"point({name},{x},{y})", role="input",
                   parents=[], rule="input")
    u, v = (a[0]-b[0], a[1]-b[1]), (c[0]-b[0], c[1]-b[1])
    if u == (0,0) or v == (0,0) or u[0]*v[0] + u[1]*v[1] != 0:
        yield dict(type="finish", status="unknown")
        return
    yield dict(type="node", id="p", formula="perpendicular(a,b,c)", parents=list("abc"),
               role="derived", rule="dot product")
    yield dict(type="finish", status="proved", root="p")


def problems():
    for name, problem in [("sets", "member(pip,living) ?"), ("route", "reachable(a,d) ?"),
                          ("logic", "lit ?")]:
        result = subprocess.run(command("vampire", str(BASE / (name + ".p")), 20),
                                capture_output=True, text=True, check=True, timeout=24)
        yield name, convert(result.stdout.splitlines(), problem, strict=True)
    yield "geometry", geometry()
    yield from smt()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("directory", type=Path)
    folder = parser.parse_args().directory
    folder.mkdir(parents=True, exist_ok=False)
    for name, events in problems():
        records = list(validated(events))
        if records[-1]["status"] not in ("proved", "unsatisfiable"):
            raise ValueError(records[-1])
        print(name, len(records), records[-1])
        (folder / f"{name}.jsonl").write_text("".join(encode(e)+"\n" for e in records), encoding="utf-8")
