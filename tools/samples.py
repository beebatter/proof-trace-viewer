"""Build the bilingual sample catalog from small, public inputs only."""
import hashlib
import io
import json
import re
import runpy
import sys
from contextlib import redirect_stdout
from pathlib import Path

BASE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BASE))
from prooftrace.protocol import decode, validated

EX = BASE / "examples"


def read(name):
    return json.loads((EX / name).read_text(encoding="utf-8"))


def annotated(events, title, intro, result, category, notes):
    records = list(validated(events))
    records[0]["x-reading"] = dict(title=title, intro=intro, category=category)
    records[-1]["x-reading"] = dict(result=result)
    for event in records:
        if event["type"] == "node" and event["id"] in notes:
            event["x-reading"] = notes[event["id"]]
    return records


def transit():
    """A branching, acyclic transit network. Apply reachability once per edge."""
    for i in range(1, 32):
        for j in (2*i, 2*i+1):
            yield dict(type="node", id=f"e{j}", rule="edge", role="input", parents=[],
                       formula=f"link(s{i},s{j})", **{"x-reading":dict(label=[f"{i} 站 → {j} 站", f"Stop {i} → {j}"])})
    for i in range(1, 64):
        yield dict(type="node", id=f"s{i}", rule="forward chaining" if i > 1 else "fact",
                   role="derived" if i > 1 else "input", parents=[f"s{i//2}", f"e{i}"] if i > 1 else [],
                   formula=f"reachable(s{i})", **{"x-reading":dict(label=[f"能到达 {i} 站", f"Stop {i} reachable"])})
        yield dict(type="select", id=f"s{i}", step=i, reason="Breadth-first order")


def catalog():
    garden = read("garden-notes.json")
    samples = {}
    for key in ("vampire", "iprover", "tstp"):
        notes = garden["iprover" if key == "iprover" else "vampire"]
        if key == "tstp":
            notes = {"f"+k:v for k,v in notes.items()}
        events = decode((EX / f"path-{key}.jsonl").read_text(encoding="utf-8").splitlines())
        records = annotated(events,
            ["雨后，花园小路会打滑吗？", "Will the garden path be slippery?"],
            ["先假设小路不滑，顺着箭头找矛盾。点节点看它的依据。", "Assume the path isn't slippery. Follow the arrows to a contradiction."],
            ["假设不成立，小路会打滑。", "The assumption fails. The path is slippery."],
            ["反证法", "Contradiction"], notes)
        records[-1]["x-reading"]["summary"] = (
            ["把规则用到花园，再看“下雨”和“不滑”如何冲突。", "Apply the rule to this garden. Rain conflicts with no slipping."]
            if key == "iprover" else ["从“不滑”推出“没有下雨”，与已知的雨冲突。", "No slipping implies no rain, contradicting the given fact."])
        if key == "iprover":
            for e in records:
                if e["type"] == "select":
                    e["x-reading"] = dict(reason=[e["reason"], "Conjecture distance ↑ → symbols ↑ → clause ID ↑"])
        samples[key] = records
    output = io.StringIO()
    with redirect_stdout(output):
        runpy.run_path(str(EX / "producer.py"), run_name="__main__")
    labels = dict(owl=["皮皮是猫头鹰", "Pip is an owl"], r1=["猫头鹰是鸟", "Owls are birds"],
                  r2=["猫头鹰夜间活动", "Owls are nocturnal"], r3=["鸟是动物", "Birds are animals"],
                  bird=["皮皮是鸟", "Pip is a bird"], nocturnal=["皮皮夜间活动", "Pip is nocturnal"],
                  animal=["皮皮是动物", "Pip is an animal"])
    samples["owl"] = annotated(decode(output.getvalue().splitlines()),
        ["怎么知道皮皮是动物？", "Is Pip an animal?"],
        ["从猫头鹰出发，看哪些线索真的用到了。虚线框是绕过的旁支。", "Which facts matter? Dashed boxes are side branches."],
        ["皮皮是鸟，鸟是动物，所以皮皮也是动物。", "Pip is a bird, and birds are animals."],
        ["正向推理", "Forward chaining"], {k:dict(label=v) for k,v in labels.items()})
    events = decode((EX / "meetings.jsonl").read_text(encoding="utf-8").splitlines())
    notes = {}
    for group, label in [
        ([2,4,5], ["第一场至少 40 分钟", "First meeting ≥ 40 min"]),
        ([6,8,9], ["第二场至少 30 分钟", "Second meeting ≥ 30 min"]),
        ([10,12,15,16], ["合计不能超过 60 分钟", "Total ≤ 60 min"]),
        ([17], ["至少需要 70 分钟", "At least 70 minutes needed"])]:
        for i in group:
            notes[f"z{i}"] = dict(label=label)
    notes["z17"]["story"] = ["两场依次开，最短也要 40 + 30 = 70 分钟。比一小时多了 10 分钟，因此三个条件无法同时满足。",
                             "Even the shortest schedule takes 40 + 30 = 70 minutes. The three constraints clash."]
    samples["z3"] = annotated(events, ["两场会议能排进一小时吗？", "Do two meetings fit in an hour?"],
        ["两场依次开，分别至少 40 和 30 分钟。点开下方的红色节点看冲突。", "The meetings need at least 40 and 30 minutes, one after another."],
        ["排不下，至少还差 10 分钟。", "No. We need at least 10 more minutes."],
        ["整数约束", "Integer arithmetic"], notes)
    start = dict(type="start", problem="Transit", prover="Toy reachability", schema="prooftrace/v1",
                 mode="search", selection="given")
    samples["transit"] = annotated([start, *transit(), dict(type="finish", status="proved", root="s63")],
        ["从 1 站能到达 63 站吗？", "Can we reach stop 63 from stop 1?"],
        ["每站有两条岔路。先看全景，再点任一层追踪线路。", "The routes fork at each stop. Pick a layer to inspect a route."],
        ["能。依次经过 1 → 3 → 7 → 15 → 31 → 63 站。", "Yes. Follow stops 1 → 3 → 7 → 15 → 31 → 63."],
        ["分支搜索", "Branching search"], {})
    samples["timeout"] = annotated([dict(start, problem="Transit (timeout)", prover="Synthetic"),
        *list(transit())[62:64], dict(type="finish", status="timeout")],
        ["没找到路线，就代表走不通吗？", "Does a timeout mean no route exists?"],
        ["这份模拟记录只检查了出发站。注意结果和旁支的区别。", "This simulated search checked just the first stop."],
        ["时间到了，能否到达仍未知。", "Time ran out. Reachability is unknown."], ["超时示例", "Timeout"], {})
    # These are direct solver records. Do not add display hints.
    for key in ("geometry", "route", "sets", "bounds", "budget", "equality", "logic"):
        with (EX / "semantic" / (key + ".jsonl")).open(encoding="utf-8") as data:
            samples[key] = list(validated(decode(data)))
    with (EX / "composition.jsonl").open(encoding="utf-8") as data:
        samples["composition"] = list(validated(decode(data)))
    return samples


def recordings(folder=EX / "recordings"):
    """Load only explicitly listed public inputs and their matching v1 traces."""
    index = json.loads((folder / "catalog.json").read_bytes())
    if index.get("schema") != "prooftrace/examples-v1" or not index.get("cases"):
        raise ValueError("Expected a nonempty public recording catalog")
    names, traces, problems, inputs = set(), {}, set(), set()

    def content(item, suffix):
        name = item["file"]
        path = folder / name
        if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9._+-]*", name) or not name.endswith(suffix) or \
                path.resolve() != path.absolute() or name.casefold() in names:
            raise ValueError(f"Invalid, linked or repeated recording file: {name}")
        names.add(name.casefold())
        data = path.read_bytes()
        if hashlib.sha256(data).hexdigest() != item["sha256"]:
            raise ValueError(f"SHA-256 mismatch: {name}")
        return data.decode("utf-8")

    for case in index["cases"]:
        problem, source = case["id"], case["input"]
        if not case["traces"] or problem in problems or source["sha256"] in inputs:
            raise ValueError(f"Repeated or empty example: {problem}")
        problems.add(problem)
        inputs.add(source["sha256"])
        for title in (case["title"], case["topic"]):
            if not isinstance(title, list) or len(title) != 2 or not all(isinstance(s, str) and s.strip() for s in title):
                raise ValueError(f"Missing bilingual label: {problem}")
        source["text"] = content(source, ".p")
        for item in case["traces"]:
            key = item["key"]
            if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9._+-]*", key) or key in traces:
                raise ValueError(f"Invalid or repeated recording key: {key}")
            events = list(validated(decode(io.StringIO(content(item, ".jsonl")))))
            header = events[0]
            if header["problem"] != problem or header.get("x-experiment", {}).get("input_sha256") != source["sha256"]:
                raise ValueError(f"Trace does not describe the declared input: {key}")
            traces[key] = events
    return index, traces


def inputs():
    """Installed runtime data. No JavaScript evaluation or recorded traces."""
    index, _ = recordings()
    return json.dumps([dict(id=row["id"], **row["input"]) for row in index["cases"]],
                      ensure_ascii=False, indent=2) + "\n"


def build():
    samples = catalog()
    index, traces = recordings()
    if samples.keys() & traces.keys() or {s[0]["problem"] for s in samples.values()} & {c["id"] for c in index["cases"]}:
        raise ValueError("Recording conflicts with an existing example")
    samples.update(traces)
    def script(value):
        return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":")).replace("<", r"\u003c")
    return f"window.PROOF_SAMPLES = {script(samples)};\nwindow.PROOF_COLLECTION = {script(index)};\n"


if __name__ == "__main__":
    (BASE / "prooftrace/problems.json").write_bytes(inputs().encode())
    (BASE / "prooftrace/web/samples.js").write_text(build(), encoding="utf-8")
