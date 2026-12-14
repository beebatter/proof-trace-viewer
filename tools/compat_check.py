"""Exercise desktop + mobile offline pages, shareable reports and the HTTP viewer."""
import argparse
import gzip
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread

from playwright.sync_api import expect, sync_playwright

from bundle import offline
from prooftrace.server import server
from tools.samples import catalog


def check(page, folder):
    errors, network = [], []
    page.set_default_timeout(4000)
    page.on("requestfailed", lambda r: errors.append((r.url,r.failure)))
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("request", lambda r: network.append(r.url) if r.url.startswith("http") else None)
    local = folder / "viewer.html"
    local.write_text(offline(), encoding="utf-8")
    view = local.as_uri()
    loc = page.locator
    samples = catalog()

    def load(name, data):
        path = folder / name
        if isinstance(data, bytes):
            path.write_bytes(data)
        else:
            path.write_text(data if isinstance(data, str) else json.dumps(data), encoding="utf-8")
        loc("#file").set_input_files(path)
        expect(loc("#loading")).to_be_hidden()

    def share(name):
        loc("#exports").click()
        with page.expect_download(timeout=5000) as result:
            loc("#share").click()
        target = folder / name
        result.value.save_as(target)
        assert "window.PROOF_SAMPLES =" not in target.read_text(encoding="utf-8")
        return target

    def overview(records):
        rows = [r for r in records if r["type"] == "node"]
        edges = sum(len(set(r["parents"])) for r in rows)
        expect(loc("#scales .sc-total")).to_contain_text(f"{len(rows)} 节点")
        expect(loc("#scales .sc-total")).to_contain_text(f"{edges} 引用")
        graph = json.loads(loc("#scales .sc-graph metadata").text_content())
        assert graph["nodes"] == len(rows) and graph["edges"] == edges
        assert sum(t["count"] for t in graph["tiles"]) == len(rows)
        assert sum(l["count"] for l in graph["links"]) + graph["internal"] == edges
        expect(loc("#scales [data-tile]").first).to_be_visible()
        return graph

    def contradiction():
        graph = overview(samples["z3"])
        assert graph["complete"] and graph["focus"] == samples["z3"][-1]["root"]
        expect(loc("#detail")).to_contain_text("70")
        expect(loc("#detail .formula")).to_have_text("false")
        expect(loc("#decisions .step")).to_have_count(0)

    for key in ["z3", "transit", "owl", "timeout"]:
        page.goto(view + "?lang=zh&demo=" + key)
        loc("#evidence-switch").click()
        for width in [320, 555, 1360]:
            page.set_viewport_size({"width": width, "height": 810})
            page.wait_for_timeout(60)
            assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"), (key,width)
        if key == "transit":
            records = samples[key]
            graph = overview(records)
            assert graph["complete"] and graph["nodes"] == 125
            tile = next(t for t in graph["tiles"] if t["lo"] == 2 and t["selected"])
            loc(f'[data-tile="{tile["id"]}"]').click()
            hit = loc(".sc-hit").first
            key_id = hit.locator("b").text_content()
            node = next(r for r in records if r.get("id") == key_id and r["type"] == "node")
            choice = next(r for r in records if r.get("id") == key_id and r["type"] == "select")
            hit.click()
            expect(loc("#scales")).to_have_attribute("data-level", "branch")
            branch = json.loads(loc(".sc-graph metadata").text_content())
            assert branch["focus"] == key_id and branch["parents"] == len(node["parents"])
            expect(loc("#detail .formula")).to_have_text(node["formula"])
            loc("#prev").click()
            previous = next(i for i,r in enumerate(records) if r.get("step") == choice["step"] - 1)
            loc('.sc-tab[data-level="global"]').click()
            prefix = overview(records[:previous+1])
            assert not prefix["complete"] and prefix["position"] == previous
            expect(loc("#outcome")).to_have_attribute("data-status", "")
        if key == "z3":
            contradiction()
    expect(loc("#stage")).to_contain_text("超时")
    expect(loc("#trail")).to_be_hidden()
    loc("#library").click()
    loc(".example-shelf summary").click()
    loc(".book").filter(has_text="皮皮").click()
    expect(loc("#title")).to_contain_text("皮皮")
    expect(loc(".step.sidebranch")).to_have_count(1)

    load("trace.csv.gz",gzip.compress('id,formula,parents,label\n9,"a,b",,甲\nb,p,9,乙\n'.encode()))
    expect(loc("#canvas .node")).to_have_count(2)
    expect(loc("#stage")).to_contain_text("未知")
    load("case.tstp","% SZS status Unsatisfiable\ncnf(a,axiom,p).\ncnf(b,axiom,~p).\n"
         "cnf(c,plain,$false,inference(resolution,[],[a,b])).\n")
    expect(loc("#stage")).to_contain_text("不可满足")
    expect(loc("#canvas svg>path")).to_have_count(2)
    load("fragment.json",{"nodes":[{"id":"x","formula":"p","parents":["missing"]}],
                          "status":"proved","root":"x"})
    expect(loc("#quality")).to_contain_text("缺少 1")
    expect(loc("#trail")).to_be_hidden()
    load("cycle.json",{"nodes":[{"id":1,"formula":"p","parents":[2]},
                                {"id":2,"formula":"q","parents":[1]}]})
    expect(loc("#alert")).to_contain_text("循环引用")
    expect(loc("#title")).to_have_text("fragment")
    load("partial.jsonl","\n".join(json.dumps(e) for e in samples["owl"][:-1]))
    expect(loc("#quality")).to_contain_text("仅展示")
    expect(loc("#save")).to_be_disabled()
    expect(loc("#share")).to_be_hidden()
    load("broken.jsonl","{}\n")
    expect(loc("#alert")).to_contain_text("第 1 行")
    expect(loc("#quality")).to_contain_text("仅展示")
    page.reload()
    loc("#evidence-switch").click()
    injection = '</script><script>window.bad=true</script><!--$&<em>example</em>'
    graph = {"problem":"Test Ω", "prover":"Custom", "status":"timeout",
             "nodes":[{"id":"__proto__","formula":injection,"at_ms":1},
                      {"id":"B","formula":"y","parents":["__proto__"],"at_ms":999}],
             "selections":[{"id":"__proto__","formula":"p_then","at_ms":3},{"id":"B","at_ms":2000}]}
    load("one.json",graph)
    expect(loc("#quality")).to_contain_text("分开")
    loc(".step").first.click()
    loc("#mode").click()
    for selector in ["#canvas .active", "#stage", "#detail .formula:first-of-type >> nth=0", ".step.on"]:
        expect(loc(selector)).to_contain_text("p_then")
    loc("#audit summary").first.click()
    loc("#evidence summary").click()
    expect(loc("#evidence pre")).to_contain_text('"type": "select"')
    expect(loc("#detail .formula").last).to_have_text(injection)
    graph["selections"].reverse()
    graph["nodes"][1]["formula"]="other_trace_only"
    load("two.json",graph)
    loc("#compare").click()
    expect(loc(".pt-story")).to_contain_text("#1")
    expect(loc(".pt-tree")).to_have_count(0)
    expect(loc("#pair")).to_contain_text("分开记录")
    pair = share("both.html")
    page.goto(pair.as_uri())
    expect(loc(".twins")).to_be_visible()
    expect(loc(".pt-tree")).to_have_count(0)
    loc(".twins .mapfoot button").last.click()
    single = share("single.html")
    assert "other_trace_only" not in single.read_text(encoding="utf-8")
    page.goto(single.as_uri())
    loc("#evidence-switch").click()
    expect(loc("#title")).to_have_text("Test Ω")
    assert page.evaluate("!window.bad && !document.querySelector('em')")
    loc(".step").first.click()
    expect(loc("#detail .formula").last).to_have_text(injection)
    assert not network, network
    assert not errors, errors

    with server(0,study="http://127.0.0.1:8773/example.html") as app:
        thread = Thread(target=app.serve_forever,daemon=True)
        thread.start()
        try:
            page.goto(f"http://127.0.0.1:{app.server_port}/?demo=z3&lang=zh")
            loc("#evidence-switch").click()
            assert not errors, errors
            contradiction()
            new = share("from_browser.html")
            assert "8773/example.html" not in new.read_text(encoding="utf-8")
            page.goto(new.as_uri()+"?lang=zh")
            loc("#evidence-switch").click()
            contradiction()
            expect(loc("#study")).to_be_hidden()
        finally:
            app.shutdown()
            thread.join()
    assert not errors, errors


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--channel", help="Use an installed browser, e.g. chrome")
    args = parser.parse_args()
    with sync_playwright() as pw, TemporaryDirectory() as tmp:
        browser = pw.chromium.launch(channel=args.channel)
        check(browser.new_page(), Path(tmp))
        browser.close()
    print("Offline, import, comparison, export, and HTTP checks passed.")
