"""A tiny forward chainer that streams its own search as Proof Trace v1."""
from collections import deque
from pathlib import Path
import sys

# Support running this example directly from an uninstalled source archive.
source = Path(__file__).resolve().parents[1]
if (source / "prooftrace" / "producer.py").is_file() and str(source) not in sys.path:
    sys.path.insert(0, str(source))

from prooftrace import TraceWriter


def search(facts, rules, goal):
    trace = TraceWriter("Toy forward chainer", f"Can we derive {goal}(pip)?", selection="given")
    for fact in facts:
        trace.node(fact, f"{fact}(pip)", role="input", rule="fact")
    for name, (premise, conclusion) in rules.items():
        trace.node(name, f"forall X. {premise}(X) -> {conclusion}(X)",
                   role="input", rule="axiom")

    pending = deque(facts)
    known = set(facts)
    while pending:
        size = len(pending)
        current = pending.popleft()
        trace.select(current, reason="Oldest pending fact",
                     queue={"name": "FIFO", "size": size, "rank": 1})
        if current == goal:
            trace.finish("proved", root=current)
            return
        for name, (premise, conclusion) in rules.items():
            if premise == current and conclusion not in known:
                known.add(conclusion)
                pending.append(conclusion)
                trace.node(conclusion, f"{conclusion}(pip)", parents=[current, name],
                           role="derived", rule="forward chaining")
    trace.finish("unknown", detail="No more pending facts")


if __name__ == "__main__":
    search(["owl"], {"r1": ("owl", "bird"), "r2": ("owl", "nocturnal"),
                     "r3": ("bird", "animal")}, "animal")
