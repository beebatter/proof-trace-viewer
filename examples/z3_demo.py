"""Install z3-solver separately, then run with python -m examples.z3_demo."""
import z3
from prooftrace.protocol import encode
from prooftrace.z3proof import from_z3


def meeting():
    ctx = z3.Context(proof=True)
    x, y = z3.Ints("x y", ctx=ctx)
    solver = z3.Solver(ctx=ctx)
    solver.add(x >= 40, y >= 30, x + y <= 60)
    if solver.check() != z3.unsat:
        raise RuntimeError("expected unsat")
    return from_z3(solver.proof(), "Two meetings in an hour")


if __name__ == "__main__":
    for event in meeting():
        print(encode(event))
