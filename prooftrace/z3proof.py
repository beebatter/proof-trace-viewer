"""Optional Z3Py bridge for proof DAGs with explicit Boolean conclusions."""
from __future__ import annotations


def from_z3(proof, title="Z3 proof"):
    """Convert a Z3 refutation, sharing repeated premises by AST identity.

    Accepts a proof object from solver.proof(), not an AST dump or solver.
    This represents the proof dependency graph, never the search chronology.
    """
    import z3
    if not z3.is_app(proof) or proof.sort().name() != "Proof" or not proof.num_args() \
            or not z3.is_false(proof.arg(proof.num_args() - 1)):
        raise ValueError("expected a Z3 refutation ending in false")
    yield dict(type="start", schema="prooftrace/v1", prover="Z3", problem=title,
               mode="proof", selection="none", **{"x-version": z3.get_version_string()})
    ids = {}
    stack = [(proof, False)]
    while stack:
        node, emit = stack.pop()
        key = node.get_id()
        if key in ids:
            continue
        if not z3.is_app(node):
            raise ValueError("unsupported non-application proof term")
        rule = str(node.decl().name())
        args = node.children()
        if not args or not z3.is_bool(args[-1]):
            raise ValueError(f"unsupported Z3 proof rule without Boolean conclusion: {rule}")
        parents = [p for p in args[:-1] if p.sort().eq(proof.sort())]
        if not emit:
            stack.append((node, True))
            stack.extend((p, False) for p in reversed(parents))
            continue
        ids[key] = f"z{len(ids) + 1}"
        result = args[-1]
        role = ("contradiction" if z3.is_false(result) else "input" if rule == "asserted"
                else "goal" if rule == "hypothesis" else "derived")
        yield dict(type="node", id=ids[key], rule=rule, role=role, formula=result.sexpr(),
                   parents=[ids[p.get_id()] for p in parents])
    yield dict(type="finish", status="unsatisfiable", root=ids[proof.get_id()],
               detail="Z3 · unsat")
