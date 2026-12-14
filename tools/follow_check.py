"""Live browser contract over the installed HTTP transport, using only synthetic events."""
from argparse import ArgumentParser
from contextlib import closing
import json
from pathlib import Path
import sys
from threading import Thread

from playwright.sync_api import expect, sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from prooftrace.server import Tape, server


def node(key, formula, *parents):
    return dict(type="node", id=key, formula=formula, parents=list(parents),
                role="derived" if parents else "input", rule="custom")


def check(page, url, tape):
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    q = page.locator
    root = q("#scales")
    page.set_default_timeout(6000)

    def level(name):
        q(f'.sc-tab[data-level="{name}"]').click()
        expect(root).to_have_attribute("data-level", name)

    def focus(pos, step, key, formula):
        expect(root).to_have_attribute("data-pos", str(pos))
        expect(root).to_have_attribute("data-focus", key)
        expect(root).to_have_attribute("data-step", str(step))
        expect(q("#lens .sm-code")).to_have_text(key)
        expect(q("#lens .sm-index")).to_have_value(str(step))
        expect(q("#detail .formula").first).to_have_text(formula)
        expect(q("#decisions .step.on small")).to_have_text(f"#{step} · {key}")
        expect(q("#rs-overview .rs-note")).to_contain_text(f"#{step}")

    # First HTTP page ends at a registration rather than a choice.
    tape.append(dict(type="start", schema="prooftrace/v1", prover="Synthetic",
                     problem="Stream", mode="search", selection="decision"))
    tape.append(node("seed", "p(X)"))
    tape.append(dict(type="select", step=1, id="seed", formula="p(a)"))
    tape.append(node("first", "q(a)", "seed"))
    page.goto(url + "?lang=en&evidence=1")
    expect(q("#inspection")).to_be_visible()
    focus(3, 1, "seed", "p(a)")
    expect(q(".sc-main")).to_have_attribute("data-nodes", "2")
    expect(q("#stage strong")).to_contain_text("#1")

    # Wait for ingestion, independent of HTTP packet and connection boundaries.
    # The visible prefix must remain frozen while the reader advances.
    expect(q("#transport")).to_have_attribute("data-state", "live")
    expect(q("#play")).to_have_text("Pause live")
    q("#play").click()
    expect(q("#transport")).to_have_attribute("data-state", "idle")
    tape.append(dict(type="select", step=2, id="seed", formula="p(b)"))
    tape.append(node("late", "q(b)", "seed"))
    expect(q("html")).to_have_attribute("data-cursor", "6")
    expect(q("#next")).to_be_enabled()
    expect(q("#scrub")).to_have_attribute("max","2")
    expect(q("#position")).to_have_value("1")
    level("branch")
    focus(3, 1, "seed", "p(a)")
    expect(q(".sc-main")).to_have_attribute("data-children", "1")
    expect(q('.sc-graph [data-key="first"]')).to_have_count(1)
    expect(q('.sc-graph [data-key="late"]')).to_have_count(0)
    branch = json.loads(q(".sc-graph metadata").text_content())
    assert {item["id"] for item in branch["displayed"]} == {"seed", "first"}
    expect(q("#canvas .node")).to_have_count(2)
    expect(q("#decisions .step")).to_have_count(1)

    expect(q("#last")).to_have_accessible_name("Follow stream")
    q("#last").click()
    expect(q("#transport")).to_have_attribute("data-state", "live")
    focus(5, 2, "seed", "p(b)")
    expect(q(".sc-main")).to_have_attribute("data-children", "2")
    expect(q('.sc-graph [data-key="late"]')).to_have_count(1)
    level("step")
    expect(q(".sc-index")).to_have_value("2")
    expect(q(".sc-formula").first).to_have_text("p(b)")
    expect(q(".sc-original .sc-formula")).to_have_text("p(X)")
    level("formula")
    expect(q(".mx-raw .mx-formula").last).to_have_text("p(b)")

    # Following survives scale changes and also works on a batch of nodes alone.
    tape.append(dict(type="select", step=3, id="late"))
    focus(6, 3, "late", "q(b)")
    expect(q(".mx-raw .mx-formula").last).to_have_text("q(b)")
    tape.append(node("tail", "s(b)", "late"))
    focus(7, 3, "late", "q(b)")
    level("global")
    expect(q(".sc-main")).to_have_attribute("data-nodes", "4")
    expect(q(".sc-main")).to_have_attribute("data-edges", "3")
    tape.append(dict(type="finish", status="unknown"))
    tape.finish()
    focus(8, 3, "late", "q(b)")
    expect(q("#outcome")).to_have_attribute("data-status", "unknown")
    expect(q("#transport")).to_have_attribute("data-state", "idle")
    expect(q("#play")).to_have_text("Play")
    expect(q("#last")).to_have_accessible_name("View full trace")
    assert json.loads(q(".sc-graph metadata").text_content())["complete"]
    expect(q("#alert")).to_be_hidden()
    assert not errors, errors
    print("Live follow, independent graph and selection cursors, paused prefix, repeated choices and completion passed.")


if __name__ == "__main__":
    parser = ArgumentParser()
    parser.add_argument("--channel")
    args = parser.parse_args()
    with sync_playwright() as pw, closing(Tape()) as tape, server(0, tape) as httpd:
        browser = pw.chromium.launch(channel=args.channel)
        worker = Thread(target=httpd.serve_forever, args=(0.05,), daemon=True)
        worker.start()
        try:
            check(browser.new_page(), f"http://127.0.0.1:{httpd.server_port}/", tape)
        finally:
            browser.close()
            httpd.shutdown()
            worker.join()
