"""Create an offline HTML viewer and source archive from a fixed allowlist."""
import argparse
import sys
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

BASE = Path(__file__).resolve().parents[1]
WEB = BASE / "prooftrace/web"
FILES = """
prooftrace/problems.json prooftrace/runtime.py prooftrace/runtime_http.py prooftrace/adapters/external.py
prooftrace/web/runtime.js tests/test_runtime.py tools/runtime_check.py docs/workbench.md
tools/Launcher.swift tools/desktop.py tools/macos_app.py examples/tstp_adapter.py
.gitattributes examples/recordings/catalog.json examples/recordings/NOTICE.md
prooftrace/web/gallery.js prooftrace/web/gallery.css tools/gallery_check.py tests/test_recordings.py tests/gallery.test.js
prooftrace/web/checksum.js tests/checksum.test.js
prooftrace/web/experiments.css prooftrace/web/experiments.js tests/experiments.test.js tools/experiments_check.py
prooftrace/formulakey.py prooftrace/web/formulakey.js tests/test_formulakey.py tests/formulakey.test.js docs/keys.md
prooftrace/audit.py prooftrace/web/audit.js tests/test_audit.py tests/audit.test.js docs/audit.md
prooftrace/analysis.py tests/test_analysis.py docs/analysis.md
prooftrace/web/evolution.js tests/evolution.test.js docs/exploration.md
prooftrace/web/contribution.js prooftrace/web/contribution.css tests/contribution.test.js
prooftrace/web/tier.js tests/tier.test.js prooftrace/web/sessions.js tests/sessions.test.js tools/session_check.py
prooftrace/web/archive.js tools/history_check.py tools/storage_check.py tests/archive.test.js docs/history.md
prooftrace/_index.py prooftrace/web/stream.js tests/stream.test.js tests/test_large_stream.py
tests/test_reconnect.py tools/reconnect_check.py tests/test_platform.py tools/platform_check.py docs/platforms.md
tools/soak_check.py docs/scale.md
prooftrace/event.schema.json prooftrace/producer.py prooftrace/adapters/interactive.py
tests/protocol_cases.json tests/test_protocol.py tests/test_producer.py tests/test_interactive.py
tools/protocol_check.py tools/interaction_check.py docs/producer.md docs/live.md
LICENSE CITATION.cff README.md CONTRIBUTING.md docs/CASE-STUDY.md docs/media/social-preview.png pyproject.toml .gitignore .github/workflows/tests.yml
docs/protocol.md docs/README.en.md docs/README.zh-CN.md
docs/media/problem-gallery.png docs/media/iprover-replay.png docs/media/proof-comparison.png docs/media/first-divergence-en.png schema/event.schema.json tools/bundle.py
examples/path.p examples/garden.p examples/producer.py examples/path-vampire.jsonl
examples/path-iprover.jsonl examples/path-tstp.jsonl
prooftrace/__init__.py prooftrace/__main__.py prooftrace/protocol.py prooftrace/server.py
prooftrace/adapters/__init__.py prooftrace/adapters/vampire.py
prooftrace/adapters/iprover.py prooftrace/adapters/tstp.py
prooftrace/web/index.html prooftrace/web/viewer.css prooftrace/web/demos.js prooftrace/web/viewer.js
tests/test_core.py tests/test_iprover.py tests/test_vampire.py tests/test_tstp.py
tests/test_examples.py tools/browser_check.py tools/compat_check.py tests/turns.test.js
prooftrace/web/turns.js prooftrace/web/turns.css prooftrace/web/turnview.js
prooftrace/web/transport.js prooftrace/web/observer.js tests/observer.test.js docs/observer.md prooftrace/web/atlas.js prooftrace/web/imports.js prooftrace/web/reading.js prooftrace/web/samples.js
prooftrace/z3proof.py prooftrace/report.py prooftrace/adapters/registry.py prooftrace/adapters/graph.py
tests/test_report.py tests/test_formats.py tests/imports.test.js tests/atlas.test.js docs/adapters.md
examples/graph.json examples/graph.csv examples/z3_demo.py examples/meetings.jsonl examples/garden-notes.json tools/samples.py
prooftrace/web/board_profiles.js prooftrace/web/sem_board.js prooftrace/web/sem_math.js prooftrace/web/sem_relations.js prooftrace/web/semantics.js prooftrace/web/figure.js prooftrace/web/lens.js prooftrace/web/lens.css
prooftrace/web/sem_chain.js tests/sem_chain.test.js prooftrace/web/sem_struct.js prooftrace/web/profile.js prooftrace/web/research.js prooftrace/web/research.css
prooftrace/web/space.js prooftrace/web/micro.js prooftrace/web/micro.css prooftrace/web/scales.css prooftrace/web/desk.css prooftrace/web/scales.js
tests/space.test.js tests/micro.test.js tools/scale_check.py tools/latency_check.py tools/follow_check.py docs/scales.md
tests/sem_struct.test.js tests/profile.test.js docs/boards.md docs/research.md tools/research_check.py
tests/sem_math.test.js tests/sem_relations.test.js tests/sem_board.test.js tests/semantics.test.js docs/semantics.md tools/semantic_check.py
examples/composition.jsonl examples/sets.p examples/route.p examples/logic.p examples/semantic.py
examples/semantic/geometry.jsonl examples/semantic/route.jsonl examples/semantic/sets.jsonl examples/semantic/bounds.jsonl examples/semantic/budget.jsonl examples/semantic/equality.jsonl examples/semantic/logic.jsonl
""".split()


sys.path.insert(0, str(BASE))
from prooftrace.report import offline
from tools.samples import build, inputs, recordings


def release_files():
    index, _ = recordings()
    return FILES + ["examples/recordings/" + ref["file"] for case in index["cases"]
                    for ref in [case["input"], *case["traces"]]]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("destination", type=Path, nargs="?", default=BASE / "dist")
    output = parser.parse_args().destination
    if ((WEB / "samples.js").read_text(encoding="utf-8") != build() or
            (WEB.parent / "problems.json").read_text(encoding="utf-8") != inputs()):
        raise ValueError("Catalog changed. Run python tools/samples.py before packaging.")
    files = release_files()
    output.mkdir(exist_ok=True, parents=True)
    (output / "Proof-Trace.html").write_text(offline(), encoding="utf-8")
    name = "proof-trace-viewer-1.0.0"
    with ZipFile(output / f"{name}.zip", "w", compression=ZIP_DEFLATED) as z:
        for rel in files:
            path = BASE / rel
            if not path.is_file() or path.resolve() != path:
                raise ValueError(f"Missing or linked release file: {rel}")
            z.write(path, name + "/" + rel)
    print(f"{len(files)} source files and a standalone HTML viewer in {output}")


if __name__ == "__main__":
    main()
