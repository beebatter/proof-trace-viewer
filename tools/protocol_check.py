"""Optional release check. Install jsonschema and Playwright in the test environment."""
from argparse import ArgumentParser
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory

from jsonschema import Draft202012Validator
from playwright.sync_api import expect, sync_playwright

from bundle import BASE, offline
from prooftrace.protocol import event_schema

sys.path.insert(0, str(BASE / "tests"))
from test_protocol import cases, inputs, parse


def check(page, folder):
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.set_default_timeout(5000)
    schema = event_schema()
    Draft202012Validator.check_schema(schema)
    validator = Draft202012Validator(schema)
    view = folder / "offline.html"
    view.write_text(offline(include_examples=False), encoding="utf-8")
    page.goto(view.as_uri() + "?lang=en")
    loc = page.locator
    count = 0

    def load(name, fmt, source):
        loc("#file").set_input_files(dict(name=f"{name}.{fmt}", mimeType="application/json",
                                          buffer=source.encode("utf-8")))
        expect(loc("#loading")).to_be_hidden()

    for name, kind, events in cases():
        assert all(validator.is_valid(e) for e in events) == (kind != "event"), name
        for fmt, source in inputs(events):
            try:
                data = parse(source)
            except ValueError:
                assert kind != "ok", name
            else:
                assert kind == "ok" and data == events, name
            load(name, fmt, source)
            if kind in ("event", "run"):
                assert loc("#alert").is_visible(), (name, fmt, "unexpected browser acceptance")
            elif kind == "partial":
                expect(loc("#quality")).to_contain_text("Missing finish")
                expect(loc("#save")).to_be_disabled()
            else:
                assert not loc("#alert").is_visible(), (name, fmt, loc("#alert").text_content())
                expect(loc("#save")).to_be_enabled()
                # Limit repeated downloads. Verify lossless round trips for
                # extensions, integer precision, formula versions and Unicode.
                if name in {"legacy-annotations", "safe-limit", "formula-version", "unicode"}:
                    loc("#exports").click()
                    with page.expect_download() as capture:
                        loc("#exporter #save").click()
                    with capture.value.path().open(encoding="utf-8") as stream:
                        assert list(map(json.loads, stream)) == events, (name, fmt, "lossy export")
            count += 1
    for prefix in ["", '"type":"start",']:
        load("ambiguous", "json", '{' + prefix + '"schema":"prooftrace/v2","nodes":[{"id":"a","formula":"p"}]}')
        expect(loc("#alert")).to_be_visible()
    assert not errors, errors
    print(f"Schema, Python, browser import and JSONL export passed {count} v1 cases plus graph checks.")


if __name__ == "__main__":
    cli = ArgumentParser(description=__doc__)
    cli.add_argument("--channel")
    args = cli.parse_args()
    with TemporaryDirectory() as folder, sync_playwright() as pw:
        browser = pw.chromium.launch(channel=args.channel)
        try:
            check(browser.new_page(), Path(folder))
        finally:
            browser.close()
