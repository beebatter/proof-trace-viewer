"""Optional browser integration smoke test. Use a separate dev environment with Playwright."""
import argparse
import json
from pathlib import Path
from subprocess import check_output
import sys
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright, expect

from bundle import BASE, offline


def check(page):
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("request", lambda req: errors.append(req.url) if req.url.startswith("http") else None)
    with TemporaryDirectory() as tmp:
        path = Path(tmp) / "viewer.html"
        path.write_text(offline(), encoding="utf-8")
        page.goto(path.as_uri())
        expect(page.locator("#empty")).to_be_visible()
        expect(page.locator("html")).to_have_attribute("lang","en")
        expect(page.locator("#open")).to_have_text("Import")
        page.goto(path.as_uri()+"?lang=zh&test=keep")
        expect(page.locator("html")).to_have_attribute("lang","zh-CN")
        expect(page.locator("#open")).to_have_text("导入文件")
        page.locator("#lang").click()
        expect(page.locator("#open")).to_have_text("Import")
        assert "test=keep" in page.url
        expect(page.locator("#scales")).to_be_hidden()
        expect(page.locator("#compare")).to_be_hidden()
        # No dependence on a file extension, recognized title, or bundled example.
        graph = {"problem":"reachable(n,m) ?", "nodes":[{"id":"unknown-key","formula":"foo(X)"}]}
        def upload(data):
            page.locator("#file").set_input_files(dict(name="odd.unknown",mimeType="text/plain",buffer=data))
        upload(json.dumps(graph).encode())
        expect(page.locator("#title")).to_have_text(graph["problem"])
        expect(page.locator("#scales")).to_have_attribute("data-focus","unknown-key")
        expect(page.locator("#compare")).to_be_hidden()
        upload(b"{bad")
        expect(page.locator("#alert")).to_be_visible()
        expect(page.locator("#scales")).to_have_attribute("data-focus","unknown-key")
        page.locator("#library").click()
        page.locator("#catalog .row button.bare").click()
        page.locator("#dismiss").click()
        expect(page.locator("#empty")).to_be_visible()
        expect(page.locator("#tabs button")).to_have_count(0)
        page.goto(path.as_uri()+"?demo=vampire&lang=zh")
        expect(page.locator("#inspection")).to_be_hidden()
        page.locator("#evidence-switch").click()
        node = page.locator("#canvas .node")
        expect(node).to_have_count(7)
        expect(page.locator("#canvas svg>path")).to_have_count(6)
        for width in [320, 555, 1360]:
            page.set_viewport_size(dict(width=width, height=810))
            page.wait_for_timeout(150)
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            expect(page.locator("#scales .sc-graph")).to_be_in_viewport()
            page.locator("#lens .sm-visual").scroll_into_view_if_needed()
            expect(page.locator("#lens .sm-visual")).to_be_in_viewport()
            page.locator(".node.active").scroll_into_view_if_needed()
            expect(page.locator(".node.active")).to_be_in_viewport()
            page.evaluate("window.scrollTo(0,0)")
        page.locator(".step").nth(3).click()
        expect(page.locator("#detail .formula")).to_have_count(2)
        expect(page.locator("#detail .formula").first).to_have_text("wet(path(X0)) | ~rain(X0)")
        expect(node).to_have_count(4)
        page.locator("#last").click()
        page.locator("#tabs button").nth(1).click()
        expect(page.locator(".step")).to_have_count(4)
        page.locator("#compare").click()
        expect(page.locator(".twins .node")).to_have_count(14)
        page.locator(".twins .node").filter(has_text="c_64").click()
        expect(page.locator("#detail .formula")).to_contain_text("inference(instantiation")
        page.locator("#tabs button").nth(2).click()
        expect(page.locator(".step")).to_have_count(0)
        expect(page.locator("#graphTitle")).to_have_text("证明结构")
        page.locator("#lang").click()
        expect(page.locator("#graphTitle")).to_have_text("Proof structure")
        page.locator("#play").click()
        expect(node).to_have_count(1)
        expect(page.locator("#transport")).to_have_attribute("data-state", "playing")
        page.locator("#play").click()
        expect(page.locator("#transport")).to_have_attribute("data-state", "idle")
        page.locator("#last").click()
        file = Path(tmp) / "test.jsonl"
        records = check_output([sys.executable, BASE / "examples/producer.py"])
        file.write_bytes(records)
        page.locator("#file").set_input_files(file)
        expect(page.locator("#decisions .step")).to_have_count(4)
        expect(page.locator(".step.sidebranch")).to_have_count(1)
        page.locator("#search").fill("nocturnal(pip)")
        page.locator(".result").first.click()
        expect(page.locator("#detail .formula")).to_contain_text("nocturnal(pip)")
        page.locator("#exports").click()
        expect(page.locator("#exporter #save")).to_be_visible()
        with page.expect_download() as download:
            page.locator("#save").click()
        actual = Path(download.value.path()).read_bytes()
        assert list(map(json.loads, actual.splitlines())) == list(map(json.loads, records.splitlines()))
        file.write_bytes(records.splitlines()[0])
        page.locator("#file").set_input_files(file)
        expect(page.locator("#alert")).to_contain_text("Missing finish")
        # The same formulas use different IDs. Swap two decisions without changing the proof.
        page.reload()
        pair=[]
        for i in range(2):
            events = [json.loads(raw) for raw in records.splitlines()]
            choices = [e for e in events if e["type"]=="select"]
            if i:
                choices[1]["id"], choices[2]["id"] = choices[2]["id"], choices[1]["id"]
                choices[1]["forced"] = True
            for e in events:
                for field in ("id","root"):
                    if field in e:
                        e[field] = str(i) + e[field]
                if "parents" in e:
                    e["parents"] = [str(i)+key for key in e["parents"]]
            f=Path(tmp)/f"run-{i}.jsonl"
            f.write_text("".join(json.dumps(e)+"\n" for e in events),encoding="utf-8")
            pair.append(f)
        page.locator("#file").set_input_files(pair)
        page.locator("#evidence-switch").click()
        expect(page.locator(".pt-short")).to_have_count(1)
        page.locator("#compare").click()
        expect(page.locator(".pt-story")).to_contain_text("#2")
        card = page.locator(".pt-split-evidence")
        expect(card.locator("h3")).to_contain_text("#2")
        expect(card.locator(".pt-split-columns > div")).to_have_count(2)
        expect(card.locator(".pt-split-queue").first).to_contain_text("FIFO")
        expect(card.locator(".pt-split-reason").first).to_contain_text("Oldest pending fact")
        expect(card.locator(".pt-split-override")).to_have_count(1)
        expect(page.locator(".pt-flag")).to_have_count(1)
        expect(page.locator(".pt-follow > .pt-panel:not(:empty)")).to_have_count(2)
        expect(page.locator(".pt-bar").first).to_contain_text("100.00%")
        page.locator(".pt-raw summary").click()
        expect(page.locator(".pt-raw pre")).to_have_count(2)
        page.locator(".pt-mark[data-step='4']").click()
        expect(page.locator(".pt-story")).to_contain_text("#4")
        page.locator(".pt-slider input[type=number]").fill("1")
        page.locator(".pt-slider input[type=number]").press("Enter")
        expect(page.locator(".pt-story")).to_contain_text("#1")
        expect(card.locator("h3")).to_contain_text("#2")
        card.locator("button").click()
        expect(page.locator(".pt-story")).to_contain_text("#2")
        page.set_viewport_size(dict(width=320, height=740))
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        assert not errors, errors


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--channel", help="e.g. chrome for installed Chrome")
    args = parser.parse_args()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel=args.channel)
        check(browser.new_page())
        browser.close()
    print("Browser smoke test passed.")
