"""Offline browser checks for scale transitions, linked evidence and prefixes."""
from argparse import ArgumentParser
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import xml.etree.ElementTree as ET

from playwright.sync_api import sync_playwright
from bundle import offline, BASE
from research_check import fixture


def check(page, folder):
    errors=[]
    q=page.locator
    page.on("pageerror",lambda e:errors.append(str(e)))
    page.on("request",lambda r:errors.append(r.url) if r.url.startswith("http") else None)
    page.set_default_timeout(5000)
    root=q("#scales")
    def view(records, query=""):
        file=folder/"report.html"
        file.write_text(offline(records,compress=True),encoding="utf-8")
        page.goto(file.as_uri()+("?lang=zh&"+query.lstrip("?") if query else "?lang=zh"))
        page.locator("#evidence-switch").click()
        q("#scales[data-ready]").wait_for()
    def level(name):
        q('.sc-tab[data-level="'+name+'"]').click()
        assert root.get_attribute("data-level")==name
    def focus(key,step=""):
        assert root.get_attribute("data-focus")==q("#lens .sm-code").text_content()==key
        assert root.get_attribute("data-step")==str(step)
    def download(selector):
        if selector.startswith((".rs-",".sc-")):page.locator("#exports").click()
        with page.expect_download() as result:
            q(selector).click()
        return result.value.path().read_bytes()
    records=list(fixture())
    # A repeated choice with a distinct recorded spelling.
    next(r for r in records if r.get("step")==4)["formula"]="cobalt(k)"
    view(records,"?choice=4&scale=step")
    focus("right",4)
    assert q(".sc-formula").first.text_content()=="cobalt(k)"
    assert q(".sc-original .sc-formula").text_content()=="~tulip(W) | cobalt(W)"
    level("formula")
    assert q(".mx-raw .mx-formula").last.text_content()=="cobalt(k)"
    level("global")
    data=json.loads(download(".sc-data"))
    meta=json.loads(ET.fromstring(download(".sc-svg")).find(".//{*}metadata").text)
    assert data["position"]==meta["position"]==len(records)-1
    assert sorted(key for tile in data["tiles"] for key in tile["ids"])==sorted(
        row["id"] for row in records if row["type"]=="node")
    assert sum(x["count"] for x in data["links"])+data["internal"]==4
    assert meta["step"]==4
    chart=q("#scales .sc-graph")
    initial=chart.get_attribute("viewBox")
    q(".sc-tools select.sc-fit").select_option("2")
    zoom=chart.get_attribute("viewBox")
    assert float(zoom.split()[2]) < float(initial.split()[2])
    q(".sc-tools select.sc-fit").select_option("1")
    assert chart.get_attribute("viewBox")==initial
    tile=next(t for t in data["tiles"] if "u1" in t["ids"])
    q('[data-tile="'+tile["id"]+'"]').click()
    q(".sc-filter").fill("marble")
    q(".sc-hit").click()
    focus("u1",6)
    assert q(".sc-graph [data-col='0']").count()==2
    q(".sc-graph [data-key='left']").click()
    focus("left",2)
    q(".sc-back").click()
    focus("u1",6)
    q(".sc-graph [data-col='1']").click()
    assert q(".sc-formula").first.text_content()=="marble(z(ka))"
    q("#prev").click()
    focus("u2",5)
    q("#next").click()
    level("formula")
    q(".mx-token.mx-var").first.click()
    assert q('.mx-token[aria-pressed="true"]').count()>1
    assert q(".mx-proof").count()==1
    q(".mx-pick").first.click()
    focus("left",2)
    q(".sc-find input").fill("#3")
    q(".sc-find input").press("Enter")
    focus("root",3)
    q(".sc-rewind").click()
    level("global")
    prefix=json.loads(download(".sc-data"))
    assert prefix["nodes"]==3 and prefix["edges"]==0 and not prefix["complete"]
    assert not prefix["focusSources"] and prefix["step"]==3
    assert q("#outcome").get_attribute("data-status")==""
    level("branch")
    assert q(".sc-main").get_attribute("data-children")=="0"
    assert q(".sc-graph [data-col='2']").count()==0
    assert "u1" not in download(".sc-svg").decode()
    level("step")
    assert q(".sc-index").get_attribute("max")==q("#scrub").get_attribute("max")=="6"
    assert q(".sc-index").input_value()==q("#scrub").input_value()=="3"
    assert q(".sc-frame").evaluate_all("items=>items.map(el=>+el.dataset.index)")==[1,2,3]
    q("#next").click()
    focus("right",4)
    assert root.get_attribute("data-pos")==str(next(i for i,r in enumerate(records) if r.get("step")==4))
    q("#scrub").evaluate("e=>{e.value=2;e.dispatchEvent(new Event('input'))}")
    focus("left",2)
    assert q(".sc-frame").count()==2
    q(".sc-index").fill("4")
    q(".sc-index").press("Enter")
    focus("right",4)
    assert q(".sc-frame").count()==4 and q("#scrub").input_value()=="4"
    q(".sm-index").evaluate("e=>{e.value=1;e.dispatchEvent(new Event('change'))}")
    focus("right",1)
    assert q(".sc-formula").first.text_content()=="~tulip(W) | cobalt(W)"
    page.goto((folder/"report.html").as_uri()+"?step=2&scale=branch&lang=en")
    page.locator("#evidence-switch").click()
    q(".sc-graph").wait_for()
    focus("left",2)
    assert q(".sc-main").get_attribute("data-children")=="0"
    for file in sorted((BASE/"examples/semantic").glob("*.jsonl")):
        series=[json.loads(line) for line in file.read_text().splitlines()]
        view(series)
        for width in [320,545,1360]:
            page.set_viewport_size({"width":width,"height":890})
            for name in ("global","branch","step","formula"):
                level(name)
                assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"),(file.name,width,name)
                focus(series[-1]["root"])
                if name=="step" and series[0]["selection"]=="none":
                    assert q(".sc-tab[data-level=step]").inner_text().endswith("逐个节点")
                    assert not q(".sc-gap").inner_text().startswith("#")
                if name=="formula":
                    assert q(".mx-formula").last.text_content()==next(row["formula"] for row in series if row.get("id")==series[-1]["root"])
    assert not errors, errors
    print("All scales, 7 examples, linked playback, repeated choices, metadata, narrow screens and prefix isolation passed.")


if __name__=="__main__":
    parser=ArgumentParser()
    parser.add_argument("--channel")
    args=parser.parse_args()
    with TemporaryDirectory() as temp,sync_playwright() as pw:
        browser=pw.chromium.launch(channel=args.channel)
        try:check(browser.new_page(),Path(temp))
        finally:browser.close()
