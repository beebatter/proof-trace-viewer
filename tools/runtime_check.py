"""Exercise the picker in a real browser using controlled, solver-free providers."""
from __future__ import annotations
import argparse
from contextlib import closing, contextmanager
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from threading import Event, Thread
from time import monotonic

from playwright.sync_api import expect, sync_playwright

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from prooftrace.runtime import Engine, Problem, Runtime, public_problems
from prooftrace.server import server


@contextmanager
def hosting(runtime):
    with closing(runtime), server(0, runtime=runtime) as httpd:
        worker=Thread(target=httpd.serve_forever,args=(.03,),daemon=True)
        worker.start()
        try:
            yield f"http://127.0.0.1:{httpd.server_port}/"
        finally:
            httpd.shutdown()
            worker.join()


def run(browser, base):
    release=Event()
    invocations=[]
    errors=[]
    def fixture(binary,path,seconds,title,stop,*,raw=None,wall_clock=False):
        assert Path(path).stem==title and wall_clock and raw is None
        invocations.append((title,Path(path).read_bytes()))
        yield dict(type="start",schema="prooftrace/v1",problem=title,prover="Fixture",mode="search",selection="given")
        yield dict(type="node",id="a",formula="p(x)",rule="input",role="input",parents=[])
        yield dict(type="select",step=1,id="a")
        deadline=monotonic()+seconds
        while not release.wait(.01) and not stop.is_set() and monotonic()<deadline:
            pass
        if stop.is_set():
            yield dict(type="finish",status="cancelled")
        else:
            yield dict(type="node",id="b",formula="$false",rule="test",role="contradiction",parents=["a"])
            yield dict(type="finish",status="unsatisfiable",root="b")
    def alternative(*args,**kwargs):
        for row in fixture(*args,**kwargs):
            if row["type"]=="start":
                row.update(prover="Alternative",selection="activation")
            yield row
    providers=[Engine("one","Fixture",sys.executable,fixture),Engine("two","Alternative",sys.executable,alternative)]
    custom=Problem("local.test",b"cnf(q,axiom,q).\n")
    records=base/"history"
    runtime=Runtime(records,providers,[*public_problems(),custom])
    first=next(public_problems())
    posts=[]
    page=browser.new_page(viewport=dict(width=1340,height=950), accept_downloads=True)
    q=page.locator
    page.set_default_timeout(9000)
    page.on("pageerror",lambda err:errors.append(str(err)))
    page.on("request",lambda req:posts.append((req.url,req.post_data)) if req.method=="POST" else None)
    with hosting(runtime) as url:
        page.goto(url+"?view=examples&lang=zh&problem=never-run&engine=one")
        expect(q(".eg-engine")).to_be_visible()
        expect(q(".eg-row .eg-go")).to_have_count(len(list(public_problems())))
        expect(q(".eg-row .eg-go").first).to_have_text("开始运行")
        expect(q(".eg-row .eg-result").first).to_be_disabled()
        for width in (1024,880,720,390,320):
            page.set_viewport_size(dict(width=width,height=780))
            assert page.evaluate("""()=>document.documentElement.scrollWidth<=innerWidth &&
              [...document.querySelectorAll('.eg-row button')].every(e=>e.scrollWidth<=e.clientWidth+1)"""),width
        page.set_viewport_size(dict(width=1340,height=950))
        q(".eg-lane b").first.click()
        expect(q("#caption")).to_contain_text("回放")
        assert not posts and not invocations
        q("#examples").click()
        q(".eg-row .eg-title").first.click()
        expect(q("#native-run")).to_have_attribute("data-status","running")
        expect(q("#native-run .pt-meta")).to_contain_text("1 选句")
        expect(q("#outcome")).to_have_text("运行中")
        run=q("#native-run").get_attribute("data-run")
        assert run in page.url and len(posts)==1
        assert json.loads(posts[0][1])==dict(problem=first.key,engine="one",input_sha256=first.sha256)
        # A second reader can see the same prefix. A second start must fail.
        reader=browser.new_page()
        reader.goto(page.url)
        expect(reader.locator(".pt-meta")).to_contain_text("1 选句")
        reader.locator("#examples").click()
        reader.locator(".eg-row .eg-go").first.click()
        expect(reader.locator(".eg-feedback")).to_contain_text("另一个证明")
        reader.close()
        assert len(invocations)==1
        page.reload()
        expect(q(".pt-meta")).to_contain_text("1 选句")
        assert len(invocations)==len(posts)==1
        q(".pt-cancel").click()
        expect(q("#outcome")).to_have_attribute("data-status","cancelled")
        assert runtime.info(run)["outcome"]=="cancelled"
        assert posts[-1][0].endswith("/"+run+"/cancel")
        expect(q("#play")).to_have_text("开始运行")
        expect(q("#play")).to_have_attribute("data-action","run")
        expect(q("#replay")).to_have_text("回放")
        q("#examples").click()
        expect(q(".eg-result[data-run]").first).to_have_text("已取消")
        q(".eg-engine").select_option("two")
        expect(q(".eg-row .eg-result").first).to_be_disabled()
        q(".eg-engine").select_option("one")
        q(".eg-row .eg-result").first.click()
        assert len(invocations)==1 and len(posts)==2
        # Lose one response between frames. A GET retry must neither lose
        # the committed prefix nor start a new solver.
        dropped=[]
        def cut(route):
            if not dropped and "prefix=" in route.request.url:
                dropped.append(route.request.url)
                route.abort()
            else:
                route.continue_()
        page.route("**/events?*",cut)
        q("#play").click()
        expect(q("#native-run")).not_to_have_attribute("data-run",run)
        expect(q("#native-run")).to_have_attribute("data-status","running")
        expect(q(".pt-meta")).to_contain_text("1 选句")
        repeat=q("#native-run").get_attribute("data-run")
        assert repeat!=run
        for _ in range(100):
            if dropped:
                break
            page.wait_for_timeout(20)
        release.set()
        expect(q("#outcome")).to_have_attribute("data-status","unsatisfiable")
        expect(q("#outcome")).to_have_text("证明结果 · 不可满足")
        q("#replay").click()
        expect(q("#outcome")).to_have_text("证明结果 · 不可满足")
        assert dropped and len(invocations)==2,(dropped,len(invocations))
        page.unroute("**/events?*",cut)
        q(".pt-other").click()
        expect(q("#match-mode")).to_have_value("structure")
        expect(q(".xp-proof strong")).to_be_visible()
        assert len(invocations)==3 and len(posts)==4 and "against=" in page.url
        assert all(v==(first.key,first.content) for v in invocations)
        pair=page.url.split("?",1)[1]
        page.reload()
        expect(q(".xp-proof strong")).to_be_visible()
        q("#exports").click()
        with page.expect_download() as saved:
            q("#share").click()
        data=saved.value.path().read_bytes()
        assert b"/api/prooftrace/" not in data and runtime.token.encode() not in data
        assert b'window.PROOF_COLLECTION =' not in data and b'data-runtime="on"' not in data
        q("#examples").click()
        q(".eg-runtime .eg-go").click()
        expect(q("#title")).to_contain_text(custom.key)
        expect(q("#outcome")).to_have_attribute("data-status","unsatisfiable")
        assert invocations[-1]==(custom.key,custom.content)
        assert len(runtime.recent())==4 and len(posts)==5
    with hosting(Runtime(records,[])) as url:
        page.goto(url+"?lang=zh&"+pair)
        expect(q(".xp-proof strong")).to_be_visible()
        q("#examples").click()
        expect(q(".eg-engine")).to_have_count(0)
        expect(q(".eg-feedback")).to_contain_text("未配置")
        assert len(posts)==5 and not errors,errors
    page.close()
    print("Local runtime passed. Live prefixes, concurrent reader, lock, cancel, recovery, second engine, offline export, custom input and restart.")


def verdicts(browser,base):
    # No solver process. The same input ID may get a different result on the next run.
    cases=[("satisfiable","可满足"),("timeout","超时"),("unknown","未知"),
           ("error","运行出错"),("unsatisfiable","不可满足"),("proved","已证明")]
    calls=[]
    def fixture(binary,path,seconds,title,stop,**kwargs):
        status=cases[len(calls)][0]
        calls.append(title)
        yield dict(type="start",schema="prooftrace/v1",problem=title,prover="Fixture",mode="search",selection="given")
        if status in ("unsatisfiable","proved"):
            yield dict(type="node",id="b",formula="$false",rule="test",role="contradiction",parents=[])
            yield dict(type="finish",status=status,root="b")
        else:
            yield dict(type="finish",status=status)
    one=Engine("one","Fixture",sys.executable,fixture)
    choice=next(public_problems())
    records=base/"results"
    page=browser.new_page()
    page.set_default_timeout(8000)
    errors=[]
    page.on("pageerror",lambda error:errors.append(str(error)))
    q=page.locator
    with hosting(Runtime(records,[one])) as url:
        page.goto(url+"?view=examples&lang=zh")
        saved=[]
        for i,(status,label) in enumerate(cases):
            if i==0:q(".eg-row .eg-go").first.click()
            else:q("#play").click()
            expect(q("#outcome")).to_have_attribute("data-status",status)
            expect(q("#outcome")).to_have_text("证明结果 · "+label)
            expect(q("#play")).to_have_text("开始运行")
            expect(q("#play")).to_be_enabled()
            rid=q("#native-run").get_attribute("data-run")
            assert rid and rid not in saved
            saved.append(rid)
            expect(q("#sources option:checked")).to_contain_text(label)
            q("#examples").click()
            badge=q(".eg-row .eg-result").first
            expect(badge).to_have_text(label)
            expect(badge).to_have_attribute("data-run",rid)
            badge.click()
            expect(q("#outcome")).to_have_text("证明结果 · "+label)
            assert calls==[choice.key]*(i+1)
        page.goto(url+"?lang=zh&run_id="+saved[0])
        expect(q("#outcome")).to_contain_text(cases[0][1])
        q("#examples").click()
        expect(q(".eg-row .eg-result").first).to_have_attribute("data-run",saved[-1])
        page.goto(url+"?view=examples&lang=en")
        expect(q(".eg-row .eg-result").first).to_have_text("Proved")
        expect(q(".eg-row .eg-go").first).to_have_text("Start run")
    changed=Problem(choice.key,b"cnf(other,axiom,q).")
    with hosting(Runtime(records,[one],[changed])) as url:
        page.goto(url+"?view=examples&lang=zh")
        expect(q(".eg-engine")).to_be_visible()
        expect(q(".eg-row .eg-go")).to_have_count(0)
        expect(q(".eg-result[data-run]")).to_have_count(0)
        # An archive can supply a terminal event without a launchable provider.
        page.add_init_script("""window.PTWorkbench={
            sources:async()=>[{id:"archive",status:"finished",outcome:"unknown",title:"Earlier run",
                               started:"2025-01-01T00:00:00Z",steps:2}],
            follow:async(id,consume)=>consume([
              {type:"start",schema:"prooftrace/v1",problem:"Earlier",prover:"Reader",mode:"search",selection:"given"},
              {type:"node",id:"a",formula:"p(a)",parents:[],rule:"input",role:"input"},
              {type:"select",id:"a",step:1},
              {type:"select",id:"a",step:2},
              {type:"finish",status:"timeout"}
            ],true,{after:5,last_seq:5,status:"finished"})
        }""")
        page.goto(url+"?lang=zh&run_id=archive")
        expect(q("#outcome")).to_have_text("证明结果 · 超时")
        expect(q("#sources option:checked")).to_contain_text("超时")
        expect(q("#play")).to_have_attribute("data-action","replay")
        q("#prev").click()
        expect(q("#position")).to_have_value("1")
        expect(q("#outcome")).to_have_text("证明结果 · 超时")
        expect(q(".pt-other")).to_have_count(0)
    assert len(calls)==len(cases) and not errors,(calls,errors)
    page.close()
    print("Result checks passed. Distinct SAT, timeout, unknown, error, UNSAT, proved, no choices, latest by provider and digest.")


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser",choices=("chromium","firefox","webkit"),default="chromium")
    parser.add_argument("--channel")
    args=parser.parse_args()
    with TemporaryDirectory() as tmp,sync_playwright() as p:
        options={"channel":args.channel} if args.channel else {}
        with getattr(p,args.browser).launch(**options) as browser:
            run(browser,Path(tmp))
            verdicts(browser,Path(tmp))
