"""Offline browser parity with Python analysis, including reattachment by digest."""
import argparse
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright
from bundle import BASE, offline
from prooftrace import Dataset
from prooftrace.analysis import file_events


def trace(path, variant=False):
    name = "x" if variant else "a"
    controls = dict(input_sha256="a"*64, solver_sha256="b"*64, budget_s=20, seed=0,
                    preprocessor="off", strategy="one" if variant else "two",
                    vary=["strategy"], collection="callback", model="none", intervention="none")
    rows = [
        {"type":"start","schema":"prooftrace/v1","problem":"<img src=bad>","prover":"Demo",
         "selection":"decision","mode":"search","x-experiment":controls},
        dict(type="node",id=name,role="input",rule="input",parents=[],
             formula="p(X) | q(X)" if variant else "q(Y)|p(Y)"),
        dict(type="node",id="b",role="derived",rule="alt" if variant else "resolve",
             parents=[name, name],formula="f(a)"),
        dict(type="select",id=name,step=1,queue=dict(score=0,rank=1)),
        dict(type="select",id="b",step=2),
        dict(type="select",id="b",step=3,formula="a => b" if variant else "c => b"),
        dict(type="finish",status="proved",root="b")]
    path.write_text("".join(json.dumps(row)+"\n" for row in rows),encoding="utf8")
    return rows


def check(page, directory):
    errors=[]
    page.on("pageerror",lambda error:errors.append(str(error)))
    page.set_default_timeout(9000)
    q=page.locator
    a,b=directory/"lhs.jsonl",directory/"rhs.jsonl"
    viewer=directory/"pair.html"
    viewer.write_text(offline(trace(a),trace(b,True)),encoding="utf8")
    batch=Dataset(pairs=[(a,b)]).analyze(mode="structure")
    result=directory/"result.json"
    result.write_text(json.dumps(batch),encoding="utf8")
    page.goto(viewer.as_uri()+"?lang=en")
    expect(q(".xp-audit")).to_have_attribute("data-status","consistent")
    expect(q(".pt-anchors")).to_contain_text("First split #1")
    q("#match-mode").select_option("structure")
    expect(q(".pt-anchors")).to_contain_text("First split #3")
    expect(q(".pt-anchors")).to_contain_text("First text difference #1")
    expect(q(".xp-strip output")).to_contain_text("Text fallback 2")
    expect(q(".pt-preview").first).to_have_text("q(Y)|p(Y)")
    q('.pt-anchors button[data-step="2"]').click()
    expect(q(".pt-story")).to_contain_text("Different rule or direct premises")
    with page.expect_download() as file:
        q(".xp-strip button").click()
    actual=json.loads(file.value.path().read_text(encoding="utf8"))
    expected=batch["pairs"][0]
    for key in ("first_divergence","first_exact_divergence","inference","audit","same","exact_same",
                "count","unpaired","proof_overlap","jaccard"):
        assert actual[key]==expected[key],key
    q("#exports").click()
    with page.expect_download() as share:
        q("#share").click()
    download=directory/"copy.html"
    share.value.save_as(download)
    page.goto(download.as_uri())
    expect(q("#match-mode")).to_have_value("structure")
    expect(q(".pt-anchors")).to_contain_text("#3")
    blank=directory/"blank.html"
    blank.write_text(offline(),encoding="utf8")
    page.goto(blank.as_uri()+"?lang=en")
    q("#experiments").click()
    q("#lab input[type=file]").set_input_files(result)
    expect(q("#lab .xp-scroll").first.locator("tbody tr")).to_have_count(2)
    expect(q("#lab img")).to_have_count(0)
    action=q("#lab .xp-scroll").last.locator(".xp-jump")
    with page.expect_file_chooser() as picker:
        action.click()
    picker.value.set_files([a])
    expect(q(".xp-error")).to_contain_text("Digest mismatch")
    expect(q("#session")).to_be_hidden()
    with page.expect_file_chooser() as picker:
        action.click()
    picker.value.set_files([b,a])
    expect(q("#match-mode")).to_have_value("structure")
    expect(q(".pt-anchors")).to_contain_text("First split #3")
    q("#experiments").click()
    q("#lab").get_by_text("Open traces",exact=True).click()
    q("#lab input[type=search]").fill("lhs")
    expect(q("#lab tbody tr")).to_have_count(1)
    q("#lab td:nth-child(5) button").click()
    expect(q("#position")).to_have_value("3")
    q("#find-choice").click()
    q(".xp-find select").first.select_option("score")
    q(".xp-find input[type=number]").fill("0")
    q(".xp-find form button").click()
    expect(q(".xp-find tbody tr")).to_have_count(1)
    q(".xp-find .xp-jump").click()
    expect(q("#position")).to_have_value("1")
    q("#coverage").click()
    expect(q("#lab")).to_contain_text("1 / 3")
    page.keyboard.press("Escape")
    paths=[BASE/"examples"/f"path-{n}.jsonl" for n in ("iprover","vampire")]
    viewer=directory/"other.html"
    viewer.write_text(offline(*(file_events(p) for p in paths)),encoding="utf8")
    page.goto(viewer.as_uri()+"?match=structure")
    expect(q(".xp-proof strong")).to_be_visible()
    expect(q(".pt-plot")).to_have_count(0)
    with page.expect_download() as proof:
        q(".xp-strip button").click()
    comparison=json.loads(proof.value.path().read_text(encoding="utf8"))
    assert comparison["proof_overlap"]==Dataset(pairs=[paths]).analyze(mode="structure")["pairs"][0]["proof_overlap"]
    q(".xp-groups button").nth(1).click()
    expect(q(".xp-witness code")).to_have_count(2)
    page.set_viewport_size(dict(width=375,height=800))
    assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
    q(".xp-witness .xp-jump").first.click()
    expect(q("#contribution")).to_be_visible()
    assert not errors, errors


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser",choices=("chromium","webkit","firefox"),default="chromium")
    parser.add_argument("--channel")
    args=parser.parse_args()
    with TemporaryDirectory() as folder,sync_playwright() as p:
        browser=getattr(p,args.browser).launch(channel=args.channel)
        check(browser.new_page(),Path(folder))
        browser.close()
    print("Experiment checks passed",args.browser)
