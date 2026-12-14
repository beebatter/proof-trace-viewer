"""Verify catalog navigation, original downloads and linked replay against the source files."""
from argparse import ArgumentParser
from hashlib import sha256
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlencode

from playwright.sync_api import expect, sync_playwright
from bundle import BASE, offline
from tools.samples import recordings
from prooftrace import Dataset

ROOT = BASE / "examples/recordings"
# Check the visible evidence after each normal next-step action. Do not read
# the application's private model as a substitute for rendered data.
STEPS = """rows=>{
  const q=s=>document.querySelector(s), text=s=>q(s)?.textContent;
  const check=(ok,issue,row)=>{if(!ok)throw Error(row.id+' #'+row.step+' '+issue);};
  for(const row of rows){
    if(row.step===1){
      q('#position').value='1';
      q('#position').dispatchEvent(new Event('change'));
    }else q('#next').click();
    const s=q('#scales').dataset;
    check(s.ready&&s.focus===row.id&&+s.step===row.step&&+s.pos===row.pos,'cursor',row);
    check(text('.sc-formula')===row.formula,'choice formula',row);
    check(text('#detail .formula')===row.formula,'evidence',row);
    check(text('#lens .sm-code')===row.id,'diagram',row);
    check(q('#canvas .node.active')?.title===row.id+' · '+row.formula,'graph',row);
    check(+q('.sc-frame.sc-on')?.dataset.index===row.step,'selected step',row);
    if(row.formula!==row.original)
      check(text('.sc-original .sc-formula')===row.original,'registered spelling',row);
  }
  return rows.length;
}"""


def steps(records):
    nodes = {r["id"]: r["formula"] for r in records if r["type"] == "node"}
    return [dict(pos=i, id=r["id"], step=r["step"], original=nodes[r["id"]],
                 formula=r.get("formula", nodes[r["id"]]))
            for i, r in enumerate(records) if r["type"] == "select"]


def check(page, url, folder):
    catalog, traces = recordings()
    cases = catalog["cases"]
    pairs = [[ROOT / t["file"] for t in c["traces"]] for c in cases]
    data = Dataset(pairs=pairs).analyze(mode="structure")
    q = page.locator
    errors = []
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    if url.startswith("file:"):
        page.on("request", lambda req: errors.append(req.url) if req.url.startswith("http") else None)
    page.set_default_timeout(10000)
    page.set_viewport_size(dict(width=1350, height=920))
    page.goto(url + "?view=examples&lang=zh")
    expect(q(".eg-row")).to_have_count(len(cases))
    expect(q("#session")).to_be_hidden()
    expect(q("#gallery")).to_be_visible()
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    q(".eg-search").fill(cases[0]["id"].lower())
    expect(q(".eg-row:visible")).to_have_count(1)
    q(".eg-search").fill("no matching example anywhere")
    q(".eg-reset").click()
    expect(q(".eg-row:visible")).to_have_count(len(cases))
    q(".eg-header button").first.click()
    values = q(".eg-row").evaluate_all("rows=>rows.map(row=>+row.querySelector('.eg-lane b').textContent)")
    assert values == sorted(values, reverse=True)
    q(".eg-header button").first.click()
    q(".eg-header button").first.click()
    assert q(".eg-row").first.get_attribute("data-problem") == cases[0]["id"]
    q("#lang").click()
    expect(q(".eg-title").first).to_contain_text(cases[0]["title"][1])
    q(".eg-search").fill(cases[0]["topic"][1])
    expect(q(".eg-row").first).to_be_visible()
    q(".eg-search").fill("")
    for width in (375, 320):
        page.set_viewport_size(dict(width=width, height=720))
        assert page.evaluate("""()=>document.documentElement.scrollWidth<=innerWidth &&
          [...document.querySelectorAll('.eg-row button')].every(e=>e.scrollWidth<=e.clientWidth+1)""")
    q("#lang").click()
    page.set_viewport_size(dict(width=1350, height=920))

    def download(locator):
        with page.expect_download() as saved:
            locator.click()
        return saved.value

    def picker():
        if not q("#gallery").is_visible():
            q("#examples").click()
            expect(q("#example-picker")).to_be_visible()

    totals = dict(inputs=0, runs=0, events=0, choices=0, versions=0, pairs=0, nodes_without_choices=0)
    for case, pair in zip(cases, data["pairs"], strict=True):
        picker()
        row = q('.eg-row[data-problem="' + case["id"] + '"]')
        file = download(row.locator(".eg-file"))
        assert file.suggested_filename == case["input"]["file"]
        assert sha256(file.path().read_bytes()).hexdigest() == case["input"]["sha256"]
        totals["inputs"] += 1
        for ref in case["traces"]:
            picker()
            records = traces[ref["key"]]
            actions = steps(records)
            lane = row.locator('.eg-lane[data-key="' + ref["key"] + '"]')
            expect(lane.locator("b")).to_have_text(str(len(actions)))
            expect(lane.locator("i")).to_have_count(len(actions))
            lane.locator("b").click()
            expect(q("#title")).to_contain_text(case["id"])
            expect(q("#tabs button.on")).to_have_text(records[0]["prover"])
            expect(q("#outcome")).to_have_attribute("data-status", records[-1]["status"])
            expect(q("#contribution")).to_be_visible()
            expect(q("#scales")).to_have_attribute("data-focus", records[-1]["root"])
            q("#exports").click()
            raw = download(q("#save")).path().read_bytes()
            assert list(map(json.loads, raw.splitlines())) == records, ref["key"]
            totals["events"] += len(records)
            totals["runs"] += 1
            if not actions:
                expect(q("#find-choice")).to_be_hidden()
                expect(q("#unit")).to_have_text("文件节点")
                count = sum(e["type"] == "node" for e in records)
                expect(q("#position")).to_have_attribute("max", str(count))
                totals["nodes_without_choices"] += count
                continue
            q('.sc-tab[data-level="step"]').click()
            if not q("#inspection").is_visible():
                q("#evidence-switch").click()
            assert page.evaluate(STEPS, actions) == len(actions)
            totals["choices"] += len(actions)
            totals["versions"] += sum(r["formula"] != r["original"] for r in actions)
            q("#evidence-switch").click()
        picker()
        row.locator(".eg-compare").click()
        expect(q("#match-mode")).to_have_value("structure")
        expect(q(".pt-plot")).to_have_count(0)
        expect(q(".xp-proof strong")).to_be_visible()
        result = json.loads(download(q(".xp-strip button")).path().read_bytes())
        for key in ("alignment", "proof_overlap", "audit"):
            assert result[key] == pair[key], (case["id"], key, result[key], pair[key])
        totals["pairs"] += 1
    # Exporting selected runs must not copy the catalog, inputs or other runs.
    q("#exports").click()
    saved = download(q("#share")).path().read_bytes()
    assert b"window.PROOF_COLLECTION =" not in saved and b"window.PROOF_SAMPLES =" not in saved
    assert cases[0]["id"].encode() not in saved
    out = folder / "two.html"
    out.write_bytes(saved)
    page.goto(out.as_uri())
    expect(q("#examples")).to_be_hidden()
    expect(q(".xp-proof strong")).to_be_visible()
    key = cases[0]["traces"][0]["key"]
    args = urlencode(dict(demo=key, view="compare", match="structure"))
    page.goto(url + "?" + args)
    expect(q(".xp-proof strong")).to_be_visible()
    picker()
    page.keyboard.press("Escape")
    expect(q("#example-picker")).to_be_hidden()
    picker()
    first = q(".eg-row").first
    first.locator(".eg-lane").first.locator("i").nth(1).click()
    expect(q("#scales")).to_have_attribute("data-step", "2")
    expect(q(".sc-formula").first).to_have_text(steps(traces[key])[1]["formula"])
    picker()
    q(".eg-search").fill(cases[-1]["id"])
    q(".eg-search").press("Enter")
    expect(q("#title")).to_contain_text(cases[-1]["id"])
    expect(q("#tabs button")).to_have_count(2)
    page.set_viewport_size(dict(width=375, height=740))
    picker()
    assert q("#example-picker").evaluate("e=>e.scrollWidth<=e.clientWidth")
    q(".eg-compare").first.click()
    expect(q(".xp-proof strong")).to_be_visible()
    assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
    assert not errors, errors
    return totals


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--browser", choices=("chromium", "webkit", "firefox"), default="chromium")
    parser.add_argument("--channel")
    parser.add_argument("--viewer", type=Path)
    parser.add_argument("--url")
    args = parser.parse_args()
    with TemporaryDirectory() as tmp, sync_playwright() as p:
        folder = Path(tmp)
        viewer = args.viewer or (folder / "viewer.html")
        if not args.viewer and not args.url:
            viewer.write_text(offline(), encoding="utf-8")
        browser = getattr(p, args.browser).launch(channel=args.channel)
        result = check(browser.new_page(), args.url or viewer.resolve().as_uri(), folder)
        browser.close()
    print("Recording gallery passed", args.browser, json.dumps(result))
