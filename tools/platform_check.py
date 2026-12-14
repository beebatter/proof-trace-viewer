"""Check a local wheel in a fresh venv. Only the optional browser test uses Playwright."""
from argparse import ArgumentParser
from contextlib import contextmanager, ExitStack
import gzip
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import shutil
from subprocess import PIPE, Popen, run
import sys
from tempfile import TemporaryDirectory
from urllib.parse import parse_qs, urlsplit
from urllib.request import build_opener, ProxyHandler
import venv


ROOT = Path(__file__).resolve().parents[1]
SAMPLE = r'''
from prooftrace import TraceWriter
w = TraceWriter("Adapter", "\u641c\u7d22", selection="given")
w.node("a","p(X)",role="input",rule="axiom")
w.select("a",formula="p(\u96e8)")
w.node("b","q(\u96e8)",parents=["a"],role="derived",rule="rule")
w.select("a",formula="p(\u96ea)")
w.finish("unknown")
'''

INDEX_SAMPLE = r'''
from prooftrace import TraceWriter
w = TraceWriter("Long stream", "Index")
for n in range(10000):
    key = f"\u8282\u70b9{n}"
    parents = [f"\u8282\u70b9{n-1}"] if n else []
    w.node(key, f"p({n})", role="derived" if n else "input", rule="chain", parents=parents)
for n in (9999, 0, 1):
    w.select(f"\u8282\u70b9{n}")
w.finish("unknown")
'''


def wheel_path(path):
    if path.is_dir():
        matches = list(path.glob("prooftrace_viewer-*.whl"))
        if len(matches) != 1:
            raise ValueError("Expected exactly one prooftrace_viewer wheel in the directory")
        path = matches[0]
    return path.resolve(strict=True)


@contextmanager
def viewer(python, options):
    # Launch Python directly so a Windows console-script wrapper cannot leave
    # behind a child. Stop only this test's own temporary server.
    with Popen([python, "-m", "prooftrace", "serve", "-", "--port", "0", "-o", "采集 A.jsonl"],
               stdin=PIPE, stdout=PIPE, stderr=PIPE, **options) as proc:
        try:
            line = proc.stderr.readline()
            match = re.search(rb"http://127\.0\.0\.1:\d+/", line)
            if not match:
                raise RuntimeError(f"Unexpected viewer startup: {line!r}")
            yield proc, match[0].decode()
        finally:
            if proc.poll() is None:
                proc.terminate()
            proc.wait(timeout=8)


def follow(python, options, events, report, engine):
    results = {}
    local = build_opener(ProxyHandler({}))
    with ExitStack() as stack:
        if engine:
            from playwright.sync_api import expect, sync_playwright
            pw = stack.enter_context(sync_playwright())
            browser = (pw.chromium.launch(channel="chrome") if engine == "chrome"
                       else getattr(pw, engine).launch())
            stack.callback(browser.close)
            results.update(engine=engine, browser_version=browser.version)
            page = browser.new_page()
            page.set_default_timeout(15000)
            errors, interrupted = [], []
            page.on("pageerror", lambda error: errors.append(str(error)))

            def interrupt(route):
                cursor = parse_qs(urlsplit(route.request.url).query).get("from", ["0"])[0]
                if not interrupted and cursor != "0":
                    interrupted.append(cursor)
                    route.abort()
                else:
                    route.continue_()

            page.route("**/events?*", interrupt)

        proc, base = stack.enter_context(viewer(python, options))
        # Wait for acknowledgement of each event before allowing the next.
        # A tool that waits for EOF would time out on the very first request.
        for i, event in enumerate(events):
            line = json.dumps(event, ensure_ascii=False).encode() + b"\r\n"
            proc.stdin.write(line)
            proc.stdin.flush()
            with local.open(base + f"events?from={i}&wait_ms=2000", timeout=8) as response:
                header, row = response.read().splitlines()
                meta = json.loads(header)
                assert meta["next"] == i + 1 and json.loads(row) == event, i
            if engine and event["type"] == "select":
                if event["step"] == 1:
                    # Inject a failed GET after a non-empty prefix. A single
                    # streaming response could carry this entire tiny input.
                    page.goto(base + "?evidence=1&lang=en&transport=pages")
                expect(page.locator("#scales")).to_have_attribute("data-step", str(event["step"]), timeout=12000)
                expect(page.locator("#detail .formula").first).to_have_text(event["formula"])
        proc.stdin.close()
        summary = proc.stderr.readline()
        assert summary.startswith(b"{"), summary
        assert json.loads(summary)["events"] == len(events)
        path = options["cwd"] / "采集 A.jsonl"
        assert list(map(json.loads, path.read_bytes().splitlines())) == events
        results.update(events=len(events), pipe=True, http=True, recording=True)
        if engine:
            expect(page.locator("#outcome")).to_have_attribute("data-status", "unknown")
            expect(page.locator("#alert")).to_be_hidden()
            assert interrupted, "HTTP failure probe never ran"
            expect(page.locator(".sc-main")).to_have_attribute("data-edges", "1")
            expect(page.locator(".sc-main")).to_have_attribute("data-nodes", "2")
            page.goto(report.as_uri() + "?evidence=1&scale=step&choice=2")
            expect(page.locator(".sc-formula").first).to_have_text(events[-2]["formula"])
            expect(page.locator(".sc-original .sc-formula")).to_have_text(events[1]["formula"])
            page.locator('.sc-tab[data-level="formula"]').click()
            expect(page.locator(".mx-raw .mx-formula").last).to_have_text(events[-2]["formula"])
            assert not errors, errors
            results.update(retry_cursor=int(interrupted[0]), compressed_replay=True, linked_formula=True)
    return results


def verify(wheel, engine, work):
    target = work / "env"
    venv.EnvBuilder(with_pip=True, symlinks=os.name != "nt").create(target)
    scripts = target / ("Scripts" if os.name == "nt" else "bin")
    python = scripts / ("python.exe" if os.name == "nt" else "python")
    cli = scripts / ("prooftrace.exe" if os.name == "nt" else "prooftrace")
    cwd = work / "Proof Trace · 验证"
    cwd.mkdir()
    env = {k: v for k, v in os.environ.items() if not k.startswith("PYTHON")}
    env.update(PYTHONNOUSERSITE="1", PYTHONIOENCODING="cp1252", PYTHONDONTWRITEBYTECODE="1")
    options = dict(cwd=cwd, env=env)

    def invoke(*cmd, data=None):
        return run(cmd, input=data, stdout=PIPE, check=True, timeout=60, **options).stdout

    invoke(python, "-I", "-m", "pip", "--disable-pip-version-check", "install", "--no-index", "--no-deps", wheel)
    version = invoke(cli, "--version").decode().strip()
    assets = ROOT / "prooftrace" / "web"
    installed = invoke(python, "-I", "-c", "from pathlib import Path; import prooftrace,json; "
                       "print(json.dumps(str(Path(prooftrace.__file__).resolve().parent)))")
    site = Path(json.loads(installed))
    assert site.is_relative_to(target.resolve())
    for asset in assets.iterdir():
        if asset.suffix in {".js", ".css", ".html"}:
            assert (site/"web"/asset.name).read_bytes() == asset.read_bytes(), asset.name
    assert json.loads(invoke(cli, "schema")) == json.loads((ROOT/"schema/event.schema.json").read_bytes())
    sample = shutil.copyfile(ROOT/"examples/producer.py", cwd/"emit.py")
    demo = invoke(python, sample)
    assert json.loads(invoke(cli, "check", "-", data=demo))["selections"] > 0
    assert json.loads(invoke(cli, "check", ROOT/"examples/path-vampire.jsonl"))["missing_parents"] == 0
    # Cross several spill boundaries, then revisit records in the first batch.
    with (cwd/"index.jsonl").open("wb") as stream:
        run([python, "-c", INDEX_SAMPLE], stdout=stream, check=True, timeout=60, **options)
    index = json.loads(invoke(cli, "check", "index.jsonl"))
    assert (index["nodes"], index["edges"], index["selections"], index["missing_parents"]) == (10000, 9999, 3, 0)
    events = list(map(json.loads, invoke(python, "-c", SAMPLE).splitlines()))
    assert events[0]["problem"] == "搜索"
    assert events[2]["formula"] == "p(雨)" and events[-2]["formula"] == "p(雪)"
    data = b"\xef\xbb\xbf" + b"".join(json.dumps(r, ensure_ascii=False).encode()+b"\r\n" for r in events)
    packed, report = cwd/"压缩 A.jsonl.gz", cwd/"回放 A.html"
    invoke(cli, "convert", "-", "-o", packed, data=data)
    assert list(map(json.loads, gzip.decompress(packed.read_bytes()).splitlines())) == events
    assert json.loads(invoke(cli, "check", packed))["selections"] == 2
    invoke(cli, "report", packed, "--compress", "-o", report)
    assert b'id="packed"' in report.read_bytes()
    result = dict(system=platform.system(), os_version=platform.release(), machine=platform.machine(),
                  python=platform.python_version(), version=version,
                  wheel_sha256=hashlib.sha256(wheel.read_bytes()).hexdigest(),
                  isolated_wheel=True, assets=True, schema=True, sdk_example=True, unicode=True, gzip=True, index=index)
    result.update(follow(python, options, events, report, engine))
    return result


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--wheel", required=True, type=Path, help="local wheel or folder with a single wheel")
    parser.add_argument("--browser", choices=["chromium", "firefox", "webkit", "chrome"])
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    with TemporaryDirectory() as tmp:
        receipt = verify(wheel_path(args.wheel), args.browser, Path(tmp))
    result = json.dumps(receipt, indent=2) + "\n"
    if args.output:
        args.output.write_text(result, encoding="utf-8")
    print(result, end="")
