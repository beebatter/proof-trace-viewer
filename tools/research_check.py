"""End-to-end checks on non-catalog traces. Does not invoke a solver."""
import json
import xml.etree.ElementTree as ET
from argparse import ArgumentParser
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright, expect
from bundle import offline, BASE

def fixture():
    # Non-domain symbols, unfamiliar rule names, multiple selection contexts
    yield dict(type="start",schema="prooftrace/v1",problem="opaque",prover="Other",
               mode="search",selection="decision")
    def node(key,formula,*parents):
        return dict(type="node",id=key,rule="custom",role="derived" if parents else "input",
                    formula=formula,parents=list(parents),at_ms=1)
    def choice(i,key):
        return dict(type="select",step=i,id=key)
    yield node("root","tulip(ka)")
    yield node("left","~tulip(X) | marble(z(X))")
    yield node("right","~tulip(W) | cobalt(W)")
    yield choice(1,"right")
    yield choice(2,"left")
    yield choice(3,"root")
    yield node("u1","marble(z(ka))","left","root")
    yield node("u2","cobalt(ka)","root","right")
    yield choice(4,"right")
    yield choice(5,"u2")
    yield choice(6,"u1")
    yield dict(type="finish",status="unknown")


def check(page,folder):
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    page.on("request",lambda r:errors.append(r.url) if r.url.startswith("http") else None)
    page.set_default_timeout(5000)
    locate=page.locator
    def visit(series):
        target=folder/"trace.html"
        target.write_text(offline(series,compress=True),encoding="utf-8")
        page.goto(target.as_uri()+"?lang=zh")
        page.locator("#evidence-switch").click()
        locate(".sm-title").wait_for()
    def download(selector):
        if selector.startswith((".rs-",".sc-")):page.locator("#exports").click()
        with page.expect_download() as result:
            locate(selector).click()
        return result.value.path().read_bytes()
    def meta(selector):
        data=ET.fromstring(download(selector))
        return json.loads(data.find(".//{*}metadata").text)
    visit(fixture())
    expect(locate(".sm-code")).to_have_text("u2")
    expect(locate(".rs-parent b")).to_have_text("root")
    expect(locate(".rs-list .rs-edge")).to_have_count(2)
    locate(".rs-list .rs-edge").nth(1).click()
    row=meta(".sm-top .sm-save")
    assert row["step"]==6 and row["id"]=="u1" and row["witness"]["pivot"]=="tulip(ka)"
    assert "at_ms" not in row and row["registration_ms"]==1
    locate(".rs-metric").select_option("gap")
    d=meta(".rs-plot-save")
    assert d["metric"]=="gap" and d["focus"]["index"]==6
    assert d["scope"]=="post-run descriptive statistics"
    locate('.rs-hit[data-index="3"]').click()
    expect(locate(".sm-code")).to_have_text("root")
    locate("#rs-rail .rs-top button").last.click()
    snap=json.loads(download(".rs-save"))
    assert not snap["completed"] and "status" not in snap and len(snap["rows"])==3
    assert snap["rows"][-1]["newNodes"]==0 and not snap["groups"] and "u2" not in str(snap)
    locate("#rate").select_option("250")
    locate("#play").click()
    expect(locate(".sm-index")).to_have_value("6")
    expect(locate("#play")).to_have_attribute("aria-pressed","false")
    expect(locate("#scrub")).to_have_value("6")
    expect(locate("#last")).to_be_enabled()
    expect(locate("#outcome")).to_have_attribute("data-status","")
    locate("#last").click()
    expect(locate("#outcome")).to_have_attribute("data-status","unknown")
    expect(locate(".rs-mark[data-kind=revisited]")).to_have_count(1)
    page.locator("#lang").click()
    expect(locate("#rs-overview h2")).to_contain_text("Search")
    page.locator("#lang").click()
    profile=(BASE/"docs/boards.md").read_text(encoding="utf-8").split("\x60\x60\x60jsonl\n")[1].split("\x60\x60\x60")[0]
    events=list(map(json.loads,profile.strip().splitlines()))
    visit(events)
    expect(locate("#lens")).to_have_attribute("data-kind","board")
    assert meta(".sm-top .sm-save")["board"]==events[0]["x-board"]
    # Non-interleaved graph input: display no fictitious time or live parents.
    graph={"nodes":[e for e in events if e["type"]=="node"],
           "selections":[{"id":"b"}],"x-board":events[0]["x-board"]}
    file=folder/"graph.json"
    file.write_text(json.dumps(graph))
    locate("#file").set_input_files(file)
    expect(locate("#quality")).to_contain_text("分开提供")
    expect(locate("#lens")).to_have_attribute("data-kind","board")
    assert json.loads(download(".rs-save"))["mode"]=="separate"
    assert "gap" not in locate(".rs-metric option").evaluate_all("els=>els.map(e=>e.value)")
    locate(".sm-mode").select_option("select")
    expect(locate(".sm-index")).to_have_value("1")
    expect(locate(".sm-code")).to_have_text("b")
    expect(locate(".sm-lag")).to_have_count(0)
    separate=meta(".sm-top .sm-save")
    assert separate["parents"]==[] and separate["order"]=="separate"
    assert "interval" not in separate and "静态" in separate["warning"]
    visit([events[0],events[1],dict(type="finish",status="timeout")])
    expect(locate(".rs-metric")).to_have_value("width")
    # A completed graph can focus a choice without rewinding. Re-enter
    # that same step to inspect the graph as of selection, including its
    # exact growth sample. Hide proof markers from the unfinished prefix.
    proof=list(fixture())
    proof[-1]=dict(type="finish",status="proved",root="u1")
    visit(proof)
    expect(locate(".rs-metric")).to_have_value("evolution")
    expect(locate(".pc-step")).to_have_count(3)
    locate(".pc-step").first.click()
    expect(locate("#position")).to_have_value("2")
    expect(locate("#contribution")).to_be_visible()
    locate("#position").press("Enter")
    expect(locate("#contribution")).to_be_hidden()
    expect(locate(".rs-plot")).to_have_attribute("data-nodes","3")
    expect(locate(".rs-plot")).to_have_attribute("data-extended","0")
    expect(locate("#scales")).to_have_attribute("data-pos","5")
    assert not errors, errors
    print("Independent symbols, fork layout, witness and data export, replay prefix, custom geometry, separate order OK")


if __name__=="__main__":
    parser=ArgumentParser()
    parser.add_argument("--channel")
    with TemporaryDirectory() as dest,sync_playwright() as pw:
        browser=pw.chromium.launch(channel=parser.parse_args().channel)
        try:check(browser.new_page(),Path(dest))
        finally:browser.close()
