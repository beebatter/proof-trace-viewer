"""Browser integration with interrupted HTTP, server restart, and a different source.

Only synthetic prooftrace/v1 records are used. No network beyond loopback.
"""
from argparse import ArgumentParser
from contextlib import closing, contextmanager
import json
from pathlib import Path
import sys
from threading import Thread
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from prooftrace.server import Tape, server

STREAM_TYPE = "application/x-prooftrace-stream"


def node(key, *parents):
    return dict(type="node", id=key, formula=f"p({key})", parents=list(parents),
                rule="derive" if parents else "seed", role="derived" if parents else "input")


def choice(step, key, formula):
    return dict(type="select", step=step, id=key, formula=formula)


EVENTS = [
    dict(type="start", schema="prooftrace/v1", problem="Recover", prover="Test",
         mode="search", selection="given"),
    node("a"), choice(1, "a", "p(雨)"), node("b", "a"), choice(2, "b", "p(山)"),
    node("c", "b"), choice(3, "b", "p(川)"), node("d", "a", "c"),
    choice(4, "d", "p(水)"), dict(type="finish", status="unknown")
]


@contextmanager
def serve(tape, port=0):
    with server(port, tape) as http:
        worker = Thread(target=http.serve_forever, args=(.02,), daemon=True)
        worker.start()
        try:
            yield http
        finally:
            http.shutdown()
            worker.join()


def check(page):
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    root = page.locator("html")
    scales = page.locator("#scales")

    def state(name):
        expect(root).to_have_attribute("data-connection", name, timeout=11000)

    def through(cursor, pos, step, formula):
        expect(root).to_have_attribute("data-cursor", str(cursor), timeout=11000)
        expect(scales).to_have_attribute("data-pos", str(pos))
        expect(scales).to_have_attribute("data-step", str(step))
        expect(page.locator("#detail .formula").first).to_have_text(formula)

    def download():
        with page.expect_download() as receipt:
            page.locator("#save").evaluate('el=>el.click()')
        with receipt.value.path().open(encoding="utf8") as f:
            assert list(map(json.loads, f)) == EVENTS, "download differs from original stream"

    # Force a cleanly terminated HTTP response with an incomplete final
    # record. A complete-looking record before the truncation must not leak.
    dropped = []
    def truncate(route):
        params = parse_qs(urlsplit(route.request.url).query)
        if params["from"] != ["3"]:
            return route.continue_()
        dropped.append(params)
        route.fulfill(status=200, content_type="application/x-ndjson",
                      body='{"next":5,"count":5,"done":false,"error":null}\n'
                           + json.dumps(EVENTS[3]) + '\n{"type":"select"')

    with closing(Tape()) as first, closing(Tape()) as restarted:
        for record in EVENTS[:3]:
            first.append(record)
        with serve(first) as http:
            port = http.server_port
            # The offline and restart probes need a request after every page.
            url = f"http://127.0.0.1:{port}/?lang=en&evidence=1&transport=pages"
            page.route("**/events?*", truncate)
            page.goto(url)
            state("retrying")
            assert dropped and dropped[0]['prefix'] == [first.prefix(3)]
            through(3, 2, 1, "p(雨)")
            # The producer is ahead while its reader is actually offline.
            page.context.set_offline(True)
            page.unroute("**/events?*", truncate)
            for record in EVENTS[3:5]:
                first.append(record)
            page.wait_for_event("requestfailed", predicate=lambda r: "/events?" in r.url, timeout=7000)
            through(3, 2, 1, "p(雨)")
            page.context.set_offline(False)
            through(5, 4, 2, "p(山)")
            state("following")
            expect(page.locator("#alert")).to_be_hidden()
        # No old process or page state is shared with the new HTTP server.
        state("retrying")
        restarted.append(EVENTS[0])
        with serve(restarted, port):
            state("rebuilding")
            through(5, 4, 2, "p(山)")
            for record in EVENTS[1:8]:
                restarted.append(record)
            through(8, 7, 3, "p(川)")
            for record in EVENTS[8:]:
                restarted.append(record)
            restarted.finish()
            state("complete")
            through(10, 9, 4, "p(水)")
            assert int(root.get_attribute("data-reconnects")) >= 2
            expect(page.locator("#alert")).to_be_hidden()
            expect(page.locator(".sc-main")).to_have_attribute("data-nodes", "4")
            expect(page.locator(".sc-main")).to_have_attribute("data-edges", "4")
            download()
    # A replacement with the same title and IDs but one changed clause
    # must be rejected before the replacement's suffix becomes visible.
    with closing(Tape()) as old, closing(Tape()) as changed, serve(old) as http:
        for record in EVENTS[:5]:
            old.append(record)
        page.goto(f"http://127.0.0.1:{http.server_port}/?lang=en&evidence=1&transport=pages")
        through(5, 4, 2, "p(山)")
        for i, record in enumerate(EVENTS):
            changed.append(dict(record, formula="other") if i == 1 else record)
        changed.finish()
        http.tape = changed
        state("conflict")
        through(5, 4, 2, "p(山)")
        expect(page.locator("#alert")).to_contain_text("prefix changed")
        expect(page.locator("#save")).to_be_disabled()

    # Two complete pages and one complete-looking JSONL page whose final
    # separator is missing. Only the first five events have been committed.
    for conflict in (False, True):
        with closing(Tape()) as source, closing(Tape()) as changed:
            frames = []
            for start, end in ((0, 3), (3, 5), (5, 8)):
                for record in EVENTS[start:end]:
                    source.append(record)
                meta, rows, token = source.page_parts(start)
                header = json.dumps(dict(meta, prefix=token, last=False)).encode()
                frames.append(header + b"\n" + rows + b"\n")
            if conflict:
                for i, record in enumerate(EVENTS):
                    changed.append(dict(record, formula="different") if i == 1 else record)
                changed.finish()

            attempts = []

            def interrupt(route):
                request = route.request
                attempts.append((request.headers.get("accept"), parse_qs(urlsplit(request.url).query)))
                if len(attempts) > 1:
                    return route.continue_()
                route.fulfill(status=200, content_type=STREAM_TYPE,
                              headers={"X-Proof-Trace": source.source},
                              body=b"".join(frames)[:-1])

            def resumed(response):
                url = urlsplit(response.url)
                return url.path == "/events" and parse_qs(url.query).get("from") == ["5"]

            with serve(changed if conflict else source) as http:
                page.route("**/events?*", interrupt)
                try:
                    with page.expect_response(resumed, timeout=11000) as reply:
                        page.goto(f"http://127.0.0.1:{http.server_port}/?lang=en&evidence=1")
                    if conflict:
                        assert reply.value.status == 409
                        state("conflict")
                        through(5, 4, 2, "p(山)")
                        expect(page.locator("#alert")).to_contain_text("prefix changed")
                        expect(page.locator("#save")).to_be_disabled()
                    else:
                        headers = reply.value.headers
                        assert reply.value.status == 200 and headers["content-type"].split(";")[0] == STREAM_TYPE
                        assert headers["x-proof-resume"] == source.prefix(5)
                        through(8, 7, 3, "p(川)")
                        assert int(root.get_attribute("data-reconnects")) >= 1
                        for record in EVENTS[8:]:
                            source.append(record)
                        source.finish()
                        state("complete")
                        through(10, 9, 4, "p(水)")
                        expect(page.locator("#alert")).to_be_hidden()
                        download()
                    assert len(attempts) >= 2 and attempts[0][1]["from"] == ["0"], attempts
                    assert all(mime == STREAM_TYPE for mime, _ in attempts[:2]), attempts
                    assert attempts[1][1]["from"] == ["5"], attempts
                    assert attempts[1][1]["prefix"] == [source.prefix(5)], attempts
                finally:
                    page.unroute("**/events?*", interrupt)

    # A legacy server ignores Accept and returns an ordinary NDJSON page.
    # The client must honor that response type without a URL override.
    with closing(Tape()) as old, serve(old) as http:
        accepted = []

        def legacy(route):
            headers = route.request.headers
            accepted.append(headers.get("accept"))
            route.continue_(headers={**headers, "accept": "application/x-ndjson"})

        for record in EVENTS[:3]:
            old.append(record)
        page.route("**/events?*", legacy)
        try:
            page.goto(f"http://127.0.0.1:{http.server_port}/?lang=en&evidence=1")
            through(3, 2, 1, "p(雨)")
            for record in EVENTS[3:]:
                old.append(record)
            old.finish()
            state("complete")
            through(10, 9, 4, "p(水)")
            assert len(accepted) >= 2 and accepted[0] == STREAM_TYPE, accepted
            download()
        finally:
            page.unroute("**/events?*", legacy)
    assert not errors, errors
    print("Truncated pages and streams, offline catch-up, server restart, exact prefix resume, "
          "conflict isolation, legacy fallback and exact exports passed.")


if __name__=="__main__":
    parser=ArgumentParser(description=__doc__)
    parser.add_argument("--channel")
    parser.add_argument("--browser", choices=["chromium","firefox","webkit"], default="chromium")
    args=parser.parse_args()
    with sync_playwright() as pw:
        browser=getattr(pw,args.browser).launch(channel=args.channel)
        try:
            check(browser.new_page())
        finally:
            browser.close()
