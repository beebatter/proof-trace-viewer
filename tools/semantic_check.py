"""Browser integration check for semantic diagrams in the standalone report."""
from argparse import ArgumentParser
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import xml.etree.ElementTree as ET

from playwright.sync_api import sync_playwright
from bundle import offline
from tools.samples import catalog


def check(page, folder):
    samples = catalog()
    fail = []
    page.on("pageerror", lambda err: fail.append(str(err)))
    page.on("request", lambda r: fail.append(r.url) if r.url.startswith("http") else None)
    page.set_default_timeout(5000)
    case = folder/"proof.html"
    case.write_text(offline(), encoding="utf-8")
    view = case.as_uri()
    lens = page.locator("#lens")
    field = lens.locator(".sm-index")
    mode = lens.locator(".sm-mode")
    count = 0

    def download(selector):
        with page.expect_download() as wait:
            lens.locator(selector).click()
        return wait.value.path().read_bytes()

    for key in ["sets", "route", "logic", "bounds", "budget", "equality", "geometry"]:
        raw = samples[key]
        page.goto(view+"?demo="+key)
        page.locator("#evidence-switch").click()
        assert mode.input_value() == "proof", key
        assert lens.locator(".sm-code").text_content() == raw[-1]["root"]
        answers = json.loads(download(".sm-survey .sm-save"))
        assert sum(answers["counts"].values()) == len(answers["rows"])
        xml = ET.fromstring(download(".sm-top .sm-save"))
        evidence = json.loads(xml.find(".//{*}metadata").text)
        assert evidence["formula"] == raw[-2]["formula"]
        assert evidence["id"] == raw[-1]["root"]
        assert [p["id"] for p in evidence["parents"]] == raw[-2]["parents"]
        for width in (375, 1280):
            page.set_viewport_size({"width":width, "height":900})
            assert page.evaluate("document.documentElement.scrollWidth<=innerWidth+1"), (key,width)
        for kind in ("node", "select"):
            rows = [e for e in raw if e["type"] == kind]
            if not rows:
                continue
            page.goto(view+"?demo="+key)
            page.locator("#evidence-switch").click()
            mode.select_option(kind)
            assert int(field.get_attribute("max")) == len(rows)
            for i, row in enumerate(rows, 1):
                field.evaluate("(el,i)=>{el.value=i;el.dispatchEvent(new Event('change'))}",i)
                assert field.input_value() == str(i)
                assert lens.locator(".sm-code").text_content() == row["id"], (key, kind, i)
                assert lens.get_attribute("data-kind") != "structure", (key,i)
                assert lens.locator("svg.sm-visual").evaluate("""s=>s.childElementCount>0 &&
                    !/NaN|Infinity|undefined/.test(s.outerHTML)"""), (key,kind,i)
                lens.locator(".sm-raw summary").evaluate("el=>el.click()")
                source = lens.locator(".sm-raw pre").first.text_content()
                assert source == row.get("formula", next(e["formula"] for e in raw
                    if e["type"] == "node" and e["id"] == row["id"]))
                count += 1
    assert count == 120
    case.write_text(offline(samples["route"],compress=True),encoding="utf-8")
    page.goto(view+"?step=5")
    page.locator("#evidence-switch").click()
    assert field.input_value()=="5"
    assert mode.input_value()=="select"
    assert lens.locator(".sm-survey").count()==0
    page.locator("#last").click()
    assert lens.locator(".sm-survey").count()==1
    lens.locator(".sm-key").first.click()
    assert field.input_value()=="1"
    assert not fail, fail
    print(count, "unannotated node/selection diagrams, SVG, category data, evidence, small screens, gzip OK")


if __name__ == "__main__":
    parser = ArgumentParser()
    parser.add_argument("--channel")
    args = parser.parse_args()
    with TemporaryDirectory() as d, sync_playwright() as pw:
        browser = pw.chromium.launch(channel=args.channel)
        try:
            check(browser.new_page(), Path(d))
        finally:
            browser.close()
