"""Portable, self-contained interactive reports. No network requests or JS dependencies."""
from __future__ import annotations

import base64
import gzip
import io
import json
from importlib.metadata import distribution
from pathlib import Path

from .protocol import encode, validated

WEB = Path(__file__).parent / "web"
STYLES = ("viewer.css", "turns.css", "lens.css", "research.css", "micro.css", "scales.css", "desk.css", "contribution.css", "experiments.css", "gallery.css")
SCRIPTS = ("samples.js", "formulakey.js", "checksum.js", "audit.js", "experiments.js", "turns.js", "turnview.js", "imports.js", "reading.js",
           "atlas.js", "board_profiles.js", "sem_board.js", "sem_math.js", "sem_relations.js", "sem_chain.js","sem_struct.js", "semantics.js", "figure.js", "lens.js", "profile.js", "evolution.js", "research.js", "micro.js", "space.js", "scales.js", "sessions.js", "archive.js", "stream.js", "tier.js", "transport.js", "observer.js", "contribution.js", "gallery.js", "runtime.js", "viewer.js")


def _license():
    local = WEB.parents[1] / "LICENSE"
    if local.is_file() and (WEB.parents[1] / "tools/bundle.py").is_file():
        return local.read_text(encoding="utf-8")
    return distribution("prooftrace-viewer").read_text("licenses/LICENSE")


def _packed(events):
    buf = io.BytesIO()
    with gzip.GzipFile(fileobj=buf, mode="wb", compresslevel=3, mtime=0) as stream:
        for event in validated(events):
            stream.write((encode(event)+"\n").encode("utf-8"))
    return base64.b64encode(buf.getvalue()).decode("ascii")


def offline(*traces, compress=False, include_examples=True, runtime=False):
    """Return standalone HTML for zero or more complete v1 event iterables."""
    page = (WEB / "index.html").read_text(encoding="utf-8")
    page = page.replace("<!doctype html>", "<!doctype html>\n<!--\n" + _license() + "-->", 1)
    styles, scripts = [], []
    for name in STYLES:
        raw = (WEB / name).read_text(encoding="utf-8")
        page = page.replace(f'<link rel="stylesheet" href="{name}">', '')
        styles.append(f"<style data-asset>{raw}</style>")
    for name in SCRIPTS:
        page = page.replace(f'<script defer src="{name}"></script>', "")
        if name == "runtime.js":
            # Never copy a launch client into an exported report or file viewer.
            if runtime and not traces and include_examples:
                code = (WEB / name).read_text(encoding="utf-8").replace("</script", "<\\/script")
                scripts.append(f"<script>{code}</script>")
            continue
        # An opt-in catalog belongs to the empty viewer only. A report,
        # including one shared again in a browser, carries just the chosen runs.
        if name == "samples.js" and (traces or not include_examples):
            continue
        tag = "data-examples" if name == "samples.js" else "data-asset"
        code = (WEB / name).read_text(encoding="utf-8").replace("</script", "<\\/script")
        scripts.append(f"<script {tag}>{code}</script>")
    # Keep a clean shell so that browser re-export cannot include another trace,
    # the search box, a running server address or other page state.
    layout = json.dumps(page).replace("<", r"\u003c")
    scripts.insert(0, '<script id="layout" type="application/json">' + layout + '</script>')
    if traces and compress:
        data = json.dumps([_packed(events) for events in traces])
        scripts.insert(0, '<script id="packed" type="application/json">' + data + '</script>')
    elif traces:
        # Escape raw text terminators and HTML comment openers even in extension values.
        data = json.dumps([list(validated(events)) for events in traces], ensure_ascii=True,
                          allow_nan=False, separators=(",", ":")).replace("<", r"\u003c")
        scripts.insert(0, '<script id="embedded" type="application/json">' + data + '</script>')
    page = page.replace("</head>", "\n".join(styles) + "\n</head>")
    if runtime and not traces and include_examples:
        page = page.replace('data-stream="off"', 'data-stream="off" data-runtime="on"', 1)
    return page.replace("</body>", "\n".join(scripts) + "\n</body>")


def save_report(events, path, *, compare_with=None, compress=False):
    """Write a new HTML file. Input traces are embedded in full, including metadata."""
    traces = (events,) if compare_with is None else (events, compare_with)
    content = offline(*traces, compress=compress)
    target = Path(path)
    with target.open("x", encoding="utf-8") as output:
        output.write(content)
    return target
