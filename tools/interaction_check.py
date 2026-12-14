"""Check the public observation API against the offline viewer's shared cursor."""
from argparse import ArgumentParser
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

from bundle import offline


def check(page, folder):
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.set_default_timeout(6000)
    q = page.locator
    local = folder / "viewer.html"
    # Suspend a late evidence read in the test document only. Exercise the
    # same retry contract as an evicted page, without depending on disk speed.
    html = offline()
    point = "box.replaceChildren(line);"
    assert html.count(point) == 1
    delay = """
      if (window.suspendList) {
        window.suspendList = false;
        throw new PTArchive.Miss({task: async (fn, valid) => {
          await new Promise(resolve => window.resumeList=resolve);
          if (valid()) return fn();
        }}, 0);
      }
    """
    local.write_text(html.replace(point, point + delay), encoding="utf-8")
    page.goto(local.as_uri() + "?lang=en")
    page.evaluate("""() => {
      window.stopWatching = ProofTraceObserver.subscribe(f => {window.frameSeen = f})
    }""")
    page.wait_for_function("window.frameSeen?.view === 'empty'")
    assert page.evaluate("frameSeen.focus === null && frameSeen.choice === null")

    base = dict(type="start", schema="prooftrace/v1", prover="Synthetic",
                mode="search", selection="activation")
    seed = dict(type="node", role="input", id="A", parents=[], rule="source", formula="p(X)")
    side = dict(seed, id="B", formula="q(a)")
    derived = dict(seed, role="derived", id="C", parents=["A", "B"], rule="combine", formula="r(a)")
    first = dict(type="select", step=1, id="A", formula="p(a)")
    second = dict(first, step=2, formula="p(b)", queue=dict(name="Q", size=3, rank=1, score=0))
    last = dict(type="select", step=3, id="C")
    end = dict(type="finish", status="unknown")

    def load(name, *events, **settings):
        rows = [dict(base, problem=name, **settings), *events, end]
        q("#file").set_input_files(dict(name=name + ".jsonl", mimeType="text/plain",
                                       buffer="".join(json.dumps(r) + "\n" for r in rows).encode()))
        page.wait_for_function("s => window.frameSeen?.trace?.problem === s", arg=name)
        expect(q("#alert")).to_be_hidden()

    def frame(pos, level="global"):
        page.wait_for_function("""([p, l]) => window.frameSeen?.cursor?.pos === p &&
                               frameSeen.level === l""", arg=[pos, level])
        f = page.evaluate("frameSeen")
        assert f["schema"] == "prooftrace/observation-v1"
        expect(q("#scales")).to_have_attribute("data-focus", f["focus"]["id"])
        expect(q("#scales")).to_have_attribute("data-pos", str(pos))
        expect(q("#scales")).to_have_attribute("data-level", level)
        return f

    load("interleaved", seed, side, dict(first, at_ms=4), derived, dict(second, at_ms=15), last)
    # Start at the end and rewind by playing. Use the slow rate to allow
    # pausing even on a busy CI runner, without fixed sleeps.
    q("#last").evaluate("b => b.click()")
    q("#rate").select_option("2500")
    q("#play").click()
    expect(q("#transport")).to_have_attribute("data-state", "playing")
    page.evaluate("document.activeElement.blur()")
    page.keyboard.press("Space")
    expect(q("#transport")).to_have_attribute("data-state", "idle")
    f = frame(3)
    assert f["cursor"] == dict(pos=3, type="select", nodes=2, selections=1, at_ms=4)
    assert f["choice"]["step"] == 1 and f["focus"]["formula"] == "p(a)"
    expect(q(".sc-delta")).to_have_count(0)
    page.keyboard.press("ArrowRight")
    f = frame(5)
    assert f["cursor"] == dict(pos=5, type="select", nodes=3, selections=2, at_ms=15)
    assert f["choice"]["queue"] == second["queue"]
    expect(q(".sc-delta")).to_have_attribute("data-nodes", "1")
    expect(q(".sc-delta")).to_have_attribute("data-edges", "2")
    expect(q(".sc-duration")).to_contain_text("11 ms")

    for level, selector in [("global", ".sc-raw"), ("branch", ".sc-raw"),
                            ("step", ".sc-formula"), ("formula", ".mx-raw .mx-formula")]:
        q(f'.sc-tab[data-level="{level}"]').click()
        f = frame(5, level)
        assert f["choice"]["step"] == 2 and f["choice"]["formula_changed"] is True
        assert f["focus"]["registered_formula"] == "p(X)" and f["focus"]["formula"] == "p(b)"
        expect(q(selector).first).to_have_text(f["focus"]["formula"])
    q("#next").click()
    f = frame(6, "formula")
    assert f["choice"]["formula_changed"] is None and f["focus"]["parents"] == ["A", "B"]
    q("#last").click()
    assert frame(7, "formula")["cursor"]["status"] == "unknown"

    # Use the common position input, pause to search and inspect the
    # original activation even when viewing the entire recording.
    q("#position").fill("1")
    q("#position").press("Enter")
    frame(3, "formula")
    q("#play").click()
    q(".sc-query").focus()
    expect(q("#transport")).to_have_attribute("data-state", "idle")
    expect(q(".sc-query")).to_be_focused()
    frame(5, "formula")
    q("#last").click()
    q(".sc-query").fill("#2")
    q(".sc-query").press("Enter")
    assert frame(7, "step")["choice"]["step"] == 2
    q("#evidence-switch").click()
    q("#audit > summary").click()
    q("#evidence details summary").click()
    expect(q("#evidence pre")).to_be_visible()
    assert json.loads(q("#evidence pre").text_content()) == dict(second, at_ms=15)
    page.evaluate("window.suspendList=true")
    q("#next").click()
    page.wait_for_function("document.documentElement.dataset.historyBusy==='1' && !!window.resumeList")
    # While the list waits, every visible panel should remain on step 2.
    assert frame(7, "step")["choice"]["step"] == 2
    expect(q("#decisions .step.on small")).to_contain_text("#2")
    expect(q(".sc-formula").first).to_have_text("p(b)")
    page.evaluate("resumeList()")
    assert frame(6, "step")["choice"]["step"] == 3
    expect(q("#decisions .step.on small")).to_contain_text("#3")
    # A superseding seek invalidates a cold read that finishes late.
    page.evaluate("window.suspendList=true")
    q("#prev").click()
    page.wait_for_function("document.documentElement.dataset.historyBusy==='1'")
    q("#last").click()
    page.evaluate("resumeList()")
    assert frame(7, "step")["choice"]["step"] == 3
    q("#evidence-switch").click()

    load("separate", seed, side, derived, first, second, **{"x-order": "separate"})
    q("#prev").click()
    q("#next").click()
    f = frame(5)
    assert f["trace"]["order"] == "separate" and "at_ms" not in f["cursor"]
    expect(q(".sc-delta")).to_have_count(0)
    expect(q("#stamp")).to_be_hidden()

    load("proof", seed, side, derived, mode="proof", selection="none")
    q("#prev").click()
    f = frame(2)
    assert f["trace"]["order"] == "proof" and f["cursor"]["selections"] == 0
    assert f["choice"] is None and f["focus"]["id"] == "B"
    expect(q("#unit")).to_have_text("File node")
    page.evaluate("stopWatching()")
    q("#next").click()
    expect(q("#scales")).to_have_attribute("data-focus", "C")
    assert page.evaluate("frameSeen.revision") == f["revision"]
    assert not errors, errors
    print("Offline playback, four scales, observation, repeated activations and ordering passed.")


if __name__ == "__main__":
    parser = ArgumentParser()
    parser.add_argument("--channel")
    args = parser.parse_args()
    with sync_playwright() as pw, TemporaryDirectory() as folder:
        browser = pw.chromium.launch(channel=args.channel)
        try:
            check(browser.new_page(), Path(folder))
        finally:
            browser.close()
