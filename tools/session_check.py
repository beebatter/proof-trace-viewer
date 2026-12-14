"""Verify a saved search in fresh browser processes using one disposable profile.

With no input an isolated synthetic search is used, including repeated selections,
duplicate parents and UTF-8 activation variants. A complete prooftrace/v1 search
can be supplied as --trace. The viewer never receives the input after restart.
"""
import argparse
from contextlib import closing, contextmanager
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
import time
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import sync_playwright

from bundle import offline
from history_check import PROBE, records, sha256, stats, verify_export, windows
from reconnect_check import EVENTS, Tape, serve

SAVED_ROW = '#saved-history .saved-row'
SETTLED = """()=>{
 const d=document.documentElement.dataset, q=s=>document.querySelector(s);
 return q('#loading').hidden && q('#scales').dataset.ready &&
   d.historyBusy!=='1' && !Number(d.historyPending) && !Number(d.historyIndexPending);
}"""
STATE = r"""()=>Object.fromEntries(Object.entries(document.documentElement.dataset)
  .filter(([k])=>k.startsWith('history')).map(([k,v])=>[k,/^\d+$/.test(v)?Number(v):v]))"""


def require(ok, message):
    if not ok:
        raise AssertionError(message)


def elapsed(start):
    return round((time.monotonic()-start)*1000, 2)


def fixture(path, nodes):
    """Write incrementally, without keeping a second copy of a large trace."""
    with path.open('w', encoding='utf-8') as f:
        def emit(**event):
            f.write(json.dumps(event, ensure_ascii=False, separators=(',', ':'))+'\n')

        emit(type='start', schema='prooftrace/v1', mode='search', selection='activation',
             problem='Stored search', prover='Synthetic')
        step = 0
        for i in range(nodes):
            key = f'n{i}'
            parents = [] if not i else [f'n{i//2}', f'n{i//4}']
            emit(type='node', id=key, role='derived' if i else 'input', parents=parents,
                 rule='derive' if i else 'input', formula=f'p(t({i}),X)', at_ms=i)
            if i % 8 == 7:
                step += 1
                # Repeat the previous registration without merging the two actions.
                chosen = f'n{i-8}' if step % 17 == 0 else key
                emit(type='select', id=chosen, formula=f"p(t({i}),'雪')", step=step,
                     queue={'rank': 1, 'size': 3, 'x-extra': [True, i]}, at_ms=i)
        emit(type='finish',status='unknown', **{'x-annotation':'</script> ✓'})


@contextmanager
def site(html):
    """Serve the viewer only. No requests can fetch a copy of the trace."""
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_GET(self):
            if urlsplit(self.path).path != '/':
                return self.send_error(404)
            self.send_response(200)
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Type', 'text/html; charset=utf-8')
            self.send_header('Content-Length', str(len(html)))
            self.end_headers()
            self.wfile.write(html)

    with ThreadingHTTPServer(('127.0.0.1', 0), Handler) as http:
        worker = Thread(target=http.serve_forever, args=(.02,), daemon=True)
        worker.start()
        try:
            yield f'http://127.0.0.1:{http.server_port}/?lang=en'
        finally:
            http.shutdown()
            worker.join()


class Profile:
    """Leave no live browser, context or page between successive visits."""
    def __init__(self, pw, args, directory):
        self.path = directory
        self.engine = getattr(pw, args.browser)
        self.options = {'viewport': dict(width=1370,height=960)}
        if args.browser == 'chromium' and args.channel:
            self.options['channel'] = args.channel
        self.processes = []

    @contextmanager
    def launch(self):
        errors = []
        start = time.monotonic()
        context = self.engine.launch_persistent_context(self.path, **self.options)
        try:
            proc = dict(launch_ms=elapsed(start), engine=self.engine.name)
            if context.browser:
                proc['version'] = context.browser.version
                if self.engine.name == 'chromium':
                    cdp = context.browser.new_browser_cdp_session()
                    rows = cdp.send('SystemInfo.getProcessInfo')['processInfo']
                    proc['pid'] = next(r['id'] for r in rows if r['type'] == 'browser')
                    cdp.detach()
                    if self.processes:
                        require(proc['pid'] != self.processes[-1]['pid'], 'Browser was not restarted')
            self.processes.append(proc)
            page = context.pages[0] if context.pages else context.new_page()
            page.set_default_timeout(180000)
            page.on('pageerror', lambda error: errors.append(str(error)))
            yield page
            require(not errors, errors)
        finally:
            context.close()


def ready(page, level=None):
    page.wait_for_function(SETTLED)
    if level:
        page.wait_for_function("s=>document.querySelector('#scales').dataset.level===s",arg=level)
    require(page.locator('#alert').is_hidden(), page.locator('#alert').text_content())


def select_level(page, level):
    page.locator(f'.sc-tab[data-level="{level}"]').click()
    ready(page, level)


def focus(page, row, level):
    q = page.locator
    position = q('#scales').evaluate("""el=>{
      const {pos,step,level,focus}=el.dataset;
      return {pos:+pos,step:+step,id:focus,level,expanded:!document.querySelector('#inspection').hidden};
    }""")
    expected = dict(pos=row['pos'], step=row['step'], id=row['id'], level=level, expanded=True)
    require(position==expected, f'Unexpected cursor {position}, expected {expected}')
    formula = row['choice'] or row['original']
    require(q('#detail .formula').first.text_content()==formula, 'Wrong selected formula')
    require(q('#canvas .node.active').get_attribute('title')==row['id']+' · '+formula,
            'Graph missing selected formula')
    require(q('.sc-key').get_attribute('title')==row['id'], 'Stale summary')
    require(int(q('#lens .sm-index').input_value())==row['step'], 'Stale diagram')
    if level == 'formula':
        require(q('.mx-raw .mx-formula').last.text_content()==formula, 'Stale formula detail')
    elif level == 'branch':
        require(q(".sc-main [data-col='1']").first.get_attribute('data-key')==row['id'], 'Stale branch')
    return position


def saved(page, count, position=None):
    page.wait_for_function("""([n,pos])=>{
      const d=document.documentElement.dataset;
      return document.querySelector('#keep-history').getAttribute('aria-pressed')==='true'
        && +d.historySaved===n && (!pos || (+d.historySavedPos===pos.pos &&
        +d.historySavedStep===pos.step && d.historySavedLevel===pos.level &&
        d.historySavedExpanded===String(pos.expanded)));
    }""", arg=[count,position], timeout=90000)
    return page.evaluate(STATE)


def library(page):
    page.locator('#library').click()
    page.locator('#shelf').wait_for()


def resume(page):
    library(page)
    button = page.locator(SAVED_ROW+' button.resume')
    button.wait_for(timeout=20000)
    start = time.monotonic()
    button.evaluate('button=>button.click()')
    page.locator('#shelf').wait_for(state='hidden')
    return start


def full_graph(page, meta):
    page.evaluate("""pos=>{
        const slider=document.querySelector('#range');
        slider.value=pos;
        slider.dispatchEvent(new Event('input'));
    }""", meta['events']-1)
    ready(page)
    select_level(page,'global')
    graph = json.loads(page.locator('.sc-main metadata').text_content())
    require(graph['position']==meta['events']-1 and graph['nodes']==meta['nodes'],
            'Final graph did not cover the whole trace')
    require(graph['edges']+graph['missing']==meta['edges'], 'Final edge counts changed')
    require(sum(g['count'] for g in graph['tiles'])==meta['nodes'], 'Graph tile mismatch')
    require(sum(e['count'] for e in graph['links'])+graph['internal']==graph['edges'],
            'Graph edge weights changed')
    # Identical totals can hide changed links. Compare every tile and weight.
    structure = {k:graph[k] for k in ('columns','layers','tiles','links')}
    digest = hashlib.sha256(json.dumps(structure, sort_keys=True).encode()).hexdigest()
    return dict(structure_sha256=digest, **{k:graph[k] for k in ('nodes','edges','missing','internal')})


def check_lock(page, url):
    """A concurrent reader must neither steal nor roll back the active cursor."""
    other = page.context.new_page()
    try:
        other.goto(url)
        library(other)
        other.locator(SAVED_ROW+' button.resume').click(timeout=15000)
        other.wait_for_function("""()=>{
          const b=document.querySelector('#saved-history .resume');
          return b && !b.disabled && document.querySelector('.saved-message').textContent;
        }""", timeout=10000)
        require(other.locator('#shelf').is_visible() and not other.locator('#scales[data-ready]').count(),
                'A second reader took ownership of the saved trace')
    finally:
        other.close()


def open_check(profile, url, source, width, require_index):
    meta, groups = windows(source, width)
    meta['edges'] = sum(len(set(e['parents'])) for e in records(source) if e['type']=='node')
    first, second = groups[-1][0], groups[0][-1]
    result = dict(**meta, source_sha256=sha256(source), processes=profile.processes)
    with profile.launch() as page:
        page.goto(url)
        start = time.monotonic()
        page.locator('#file').set_input_files(source)
        ready(page)
        if page.locator('#inspection').is_hidden():
            page.locator('#evidence-switch').click()
            ready(page)
        result['load_ms'] = elapsed(start)
        result['graph'] = full_graph(page,meta)
        select_level(page,'step')
        page.evaluate(PROBE,[first])
        select_level(page,'formula')
        position = focus(page,first,'formula')
        start = time.monotonic()
        page.locator('#keep-history').click()
        result['saved'] = saved(page,meta['events'],position)
        result['save_ms'] = elapsed(start)
        result['version'] = page.locator('footer span').first.text_content()
        result['cursor'] = position
        check_lock(page,url)
        result['exclusive_owner'] = True

    with profile.launch() as page:
        page.goto(url)
        start = resume(page)
        ready(page)
        result['restore_ms'] = elapsed(start)
        require(focus(page,first,'formula')==position, 'First cursor changed')
        require(page.locator('#file').evaluate('el=>el.files.length')==0,'Unexpected re-import')
        result['restored'] = page.evaluate(STATE)
        select_level(page,'step')
        page.mouse.move(0,0)
        samples = [row for group in groups for row in page.evaluate(PROBE,group)]
        result['after_replay'] = page.evaluate(STATE)
        if require_index:
            state = result['after_replay']
            require(state.get('historyTier')=='disk', 'No disk-backed graph and selection index')
            require(result['saved'].get('historyIndexWrites',0)>0, 'No index writes before closing')
            require(state.get('historyIndexReads',0)>0, 'No index page fault after reopening')
            require(state.get('historyIndexPending')==0, 'Index still has pending writes')
        result['first_jump'] = samples[0]
        result['summary'] = {kind:stats([s for s in samples if s['kind']==kind])
                             for kind in ('jump','next','revisit','scale')}
        result['samples'] = samples
        require(full_graph(page,meta)==result['graph'],'Full graph changed after restart')
        page.locator('#exports').click()
        page.locator('#exporter #save').wait_for()
        result['export_matched'] = verify_export(page,source,meta['events'])
        select_level(page,'step')
        page.evaluate(PROBE,[second])
        select_level(page,'branch')
        position = focus(page,second,'branch')
        result['updated_cursor'] = position
        saved(page,meta['events'],position)

    with profile.launch() as page:
        page.goto(url)
        start = resume(page)
        ready(page)
        result['second_restore_ms'] = elapsed(start)
        require(focus(page,second,'branch')==position, 'Second cursor changed')
        # A start-only prefix has neither a focused node nor a selected step.
        page.locator('#range').evaluate("""bar=>{
          bar.value=0;bar.dispatchEvent(new Event('input',{bubbles:true}));
        }""")
        saved(page,meta['events'],dict(pos=0,step=0,level='branch',expanded=True))
    with profile.launch() as page:
        page.goto(url)
        resume(page)
        page.wait_for_function("""()=>document.querySelector('#scales').dataset.pos==='0'
            && !document.querySelector('#session').hidden""")
        require(page.locator('#alert').is_hidden(),page.locator('#alert').text_content())
        require(page.locator('#scales').is_hidden(), 'Unexpected focus at start')
        require(page.locator('#range').input_value()=='0', 'Start cursor changed')
        page.locator('#next').click()
        ready(page,'branch')
        require(page.locator('#scales').get_attribute('data-step')=='1','First step unreachable')
        result['start_restored'] = True
        library(page)
        drop = page.locator(SAVED_ROW+' button.drop')
        drop.click()
        drop.click()
        page.locator(SAVED_ROW).wait_for(state='detached', timeout=10000)

    with profile.launch() as page:
        page.goto(url)
        library(page)
        page.wait_for_function("""()=>{
          const list=document.querySelector('#saved-history');
          return list.dataset.ready==='1' || list.getAttribute('aria-busy')==='false';
        }""", timeout=10000)
        require(page.locator(SAVED_ROW).count()==0,'Deleted history returned after restart')
        page.wait_for_function("""async()=>!indexedDB.databases ||
            !(await indexedDB.databases()).some(db=>db.name?.startsWith('prooftrace-history-'))""",
            timeout=10000)
    result['removed'] = True
    return result


def live_check(profile, directory, changed=False):
    """Restart both reader and tape. The very first request must carry the old digest."""
    cursor = 5
    expected = directory/'expected.jsonl'
    expected.write_text(''.join(json.dumps(event)+'\n' for event in EVENTS), encoding='utf-8')
    with closing(Tape()) as tape, serve(tape) as http:
        for event in EVENTS[:cursor]:
            tape.append(event)
        prefix = tape.prefix(cursor)
        port = http.server_port
        url = f'http://127.0.0.1:{port}/?lang=en&evidence=1'
        with profile.launch() as page:
            page.goto(url+'&persist=1')
            page.wait_for_function("n=>+document.documentElement.dataset.cursor===n", arg=cursor, timeout=20000)
            ready(page)
            saved(page,cursor)
    # Start on the empty same-origin workbench rather than implicitly subscribing
    # to a new feed. Attach the replacement tape before opening the saved prefix.
    queries = []
    with closing(Tape()) as rebuilt, serve(None,port) as http:
        for i,event in enumerate(EVENTS):
            rebuilt.append(dict(event, formula='other') if changed and i==1 else event)
        rebuilt.finish()
        with profile.launch() as page:
            def observe(request):
                url = urlsplit(request.url)
                if url.path=='/events':
                    queries.append(parse_qs(url.query))
            page.on('request', observe)
            page.goto(url)
            http.tape = rebuilt
            start = resume(page)
            target = 'conflict' if changed else 'complete'
            page.wait_for_function("s=>document.documentElement.dataset.connection===s",
                                   arg=target, timeout=20000)
            result = dict(restart_to_status_ms=elapsed(start), prefix_records=cursor,
                          outcome=target, processes=profile.processes)
            require(queries and queries[0].get('prefix')==[prefix]
                    and queries[0].get('from')==[str(cursor)], 'Missing committed prefix on restart')
            observed = int(page.locator('html').get_attribute('data-cursor'))
            if changed:
                require(observed==cursor and page.locator('#save').is_disabled(),
                        'A mismatched suffix reached the viewer')
            else:
                require(observed==len(EVENTS),'Restore did not consume the exact suffix')
                ready(page)
                page.locator('#exports').click()
                page.locator('#exporter #save').wait_for()
                result['export_matched'] = verify_export(page,expected,len(EVENTS))
            result['final_cursor'] = observed
            return result


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--viewer', type=Path, help='blank standalone HTML viewer, default is this checkout')
    cli.add_argument('--trace', type=Path, help='complete search JSONL or JSONL.gz instead of the fixture')
    cli.add_argument('--out', type=Path, help='write a detailed JSON report')
    cli.add_argument('--nodes', type=int, default=70000, help='synthetic node count')
    cli.add_argument('--steps', type=int, default=32, help='adjacent steps per window')
    cli.add_argument('--browser', choices=['chromium','firefox','webkit'], default='chromium')
    cli.add_argument('--channel', default='chrome', help='Chromium channel, e.g. chrome or chromium')
    cli.add_argument('--require-index', action='store_true',
                     help='require disk index writes before closing and reads after restart')
    cli.add_argument('--live', action='store_true', help='also test the source HTTP server and prefix conflicts')
    args = cli.parse_args()
    if args.steps<1 or (not args.trace and args.nodes<16):
        cli.error('Use positive --steps and at least 16 synthetic nodes')
    if args.out and args.out.resolve() in {p.resolve() for p in (args.trace,args.viewer) if p}:
        cli.error('Report path conflicts with an input file')
    html = args.viewer.read_bytes() if args.viewer else offline(include_examples=False).encode()
    with TemporaryDirectory() as temp, sync_playwright() as pw:
        folder = Path(temp)
        source = args.trace or folder/'fixture.jsonl'
        if not args.trace:
            fixture(source,args.nodes)
        with site(html) as url:
            result = open_check(Profile(pw,args,folder/'profile'), url, source, args.steps, args.require_index)
        result.update(viewer_sha256=hashlib.sha256(html).hexdigest(),
                      probe_sha256=sha256(Path(__file__)), history_probe_sha256=sha256(
                          Path(__file__).with_name('history_check.py')))
        if args.live:
            for changed, name in [(False,'resume'),(True,'conflict')]:
                result[name] = live_check(Profile(pw,args,folder/name),folder,changed)
    if args.out:
        args.out.write_text(json.dumps(result,indent=2)+'\n',encoding='utf-8')
    print(json.dumps({k:v for k,v in result.items() if k!='samples'}))


if __name__ == '__main__':
    main()
