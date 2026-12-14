"""Time actual historical prefixes, check view linkage and compare an independent export.

Run against an empty standalone viewer and a complete prooftrace/v1 JSONL[.gz].
Only the test driver needs Playwright. The tab and its storage are temporary.
"""
import argparse
import gzip
import hashlib
from itertools import zip_longest
import json
import math
from pathlib import Path
import time

from playwright.sync_api import sync_playwright


def records(path):
    opener = gzip.open if path.suffix.lower() == '.gz' else open
    with opener(path, 'rt', encoding='utf-8-sig') as stream:
        for line in stream:
            if line.strip():
                yield json.loads(line)


def sha256(path):
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda: stream.read(1 << 20), b''):
            digest.update(block)
    return digest.hexdigest()


def windows(source, width):
    """Keep only expected records needed by the probe, even for a large input."""
    total = count = 0
    for count, event in enumerate(records(source), 1):
        if count == 1 and (event.get('schema') != 'prooftrace/v1' or event.get('type') != 'start'):
            raise ValueError('Expected prooftrace/v1 JSONL')
        total += event['type'] == 'select'
    if total < 2 or event['type'] != 'finish':
        raise ValueError('Need a complete search with two or more selection events')
    starts = sorted({min(total - 1, 1 + (total - 1) * p // 100) for p in (1, 25, 50, 75)})
    wanted = {i for first in starts for i in range(first, min(total, first + width) + 1)}
    rows = {}
    nodes = edges = 0
    for pos, event in enumerate(records(source)):
        if not pos:
            separate = event.get('x-order') == 'separate'
        if event['type'] == 'node':
            nodes += 1
            edges += len(set(event['parents']))
        if event['type'] == 'select' and event['step'] in wanted:
            rows[event['step']] = dict(step=event['step'], pos=pos, id=event['id'],
                                       choice=event.get('formula'), nodes=nodes, edges=edges)
    ids = {row['id'] for row in rows.values()}
    formulas = {e['id']: e['formula'] for e in records(source) if e['type'] == 'node' and e['id'] in ids}
    for row in rows.values():
        row['original'] = formulas[row['id']]
        if separate:
            row.update(nodes=nodes, edges=edges)
    groups = [[rows[i] for i in range(first, min(total, first + width) + 1)] for first in starts]
    return dict(events=count, nodes=nodes, choices=total, separate=separate), groups


STORAGE = """()=>{
 const d=document.documentElement.dataset;
 const number=k=>d[k]===undefined?null:Number(d[k]);
 return {mode:d.history||"legacy",reads:number('historyReads'),writes:number('historyWrites'),
         resident:number('historyResident'),pending:number('historyPending')};
}"""

# Mutations during asynchronous page-in must finish before either frame counts.
# A synchronous old viewer and an asynchronous disk viewer take the same path.
PROBE = r"""async rows=>{
 const storage=STORAGE, q=s=>document.querySelector(s), text=s=>q(s)?.textContent;
 const tick=()=>new Promise(resolve=>requestAnimationFrame(resolve));
 const elapsed=start=>+(performance.now()-start).toFixed(3);
 function mismatch(row,level) {
   const {id,step,pos,original,choice,nodes,edges}=row, formula=choice??original;
   const s=q('#scales').dataset;
   if(!s.ready||s.focus!==id||+s.step!==step||+s.pos!==pos||s.level!==level)return 'cursor';
   if(q('#inspection').hidden||text('#detail .formula')!==formula)return 'evidence';
   if(text('#lens .sm-code')!==(id.length>32?id.slice(0,31)+'…':id)||
      +q('#lens .sm-index')?.value!==step)return 'diagram';
   if(!text('#decisions .step.on small')?.startsWith('#'+step+' · '+id))return 'history';
   if(q('#canvas .node.active')?.title!==id+' · '+formula)return 'graph';
   if(q('.sc-key')?.title!==id)return 'summary';
   if(level==='step'){
     if(text('.sc-formula')!==formula||+q('.sc-frame.sc-on')?.dataset.index!==step)return 'step';
     if(formula!==original&&text('.sc-original .sc-formula')!==original)return 'registration';
   }else if(level==='formula'){
     if([...document.querySelectorAll('.mx-raw .mx-formula')].at(-1)?.textContent!==formula)return 'formula';
   }else{
     const m=JSON.parse(text('.sc-main metadata')||'{}');
     if(m.position!==pos||m.step!==step||m.focus!==id)return 'metadata';
     if(level==='branch'&&q(".sc-main [data-col='1']")?.dataset.key!==id)return 'branch';
     if(level==='global'&&(m.nodes!==nodes||m.edges+m.missing!==edges||
        m.tiles.reduce((sum,t)=>sum+t.count,0)!==nodes||
        m.links.reduce((sum,e)=>sum+e.count,m.internal)!==m.edges))return 'global';
   }
 }
 const samples=[];
 async function action(kind,row,level='step') {
   const before=storage(), start=performance.now();
   if(kind==='next')q('.sc-next').click();
   else if(kind==='scale')q('.sc-tab[data-level="'+level+'"]').click();
   else {
     const input=q('#range');
     input.value=row.pos;
     input.dispatchEvent(new Event('input'));
   }
   const dispatch_ms=elapsed(start);
   if(mismatch(row,level)){
     await new Promise((resolve,reject)=>{
       const observer=new MutationObserver(()=>{
         if(!mismatch(row,level)){observer.disconnect();clearTimeout(timer);resolve();}
       });
       const timer=setTimeout(()=>{
         observer.disconnect();
         reject(Error('Unlinked '+level+' at step '+row.step+': '+mismatch(row,level)));
       },30000);
       observer.observe(q('#session'),{subtree:true,childList:true,attributes:true,characterData:true});
     });
   }
   const ready_ms=elapsed(start);
   await tick();await tick();
   const two_raf_ms=elapsed(start), after=storage(), issue=mismatch(row,level);
   if(issue||document.hidden)throw Error('Frame invalid at step '+row.step+': '+(issue||'hidden'));
   const reads=after.reads===null||before.reads===null?null:after.reads-before.reads;
   if(reads<0)throw Error('Read counter moved backwards');
   samples.push({kind,level,step:row.step,variant:!!row.choice&&row.choice!==row.original,
     dispatch_ms,ready_ms,two_raf_ms,reads,mode:after.mode});
 }
 await tick();await tick();
 await action('jump',rows[0]);
 for(const row of rows.slice(1))await action('next',row);
 await action('revisit',rows[0]);
 for(const level of ['formula','branch','global','step'])await action('scale',rows[0],level);
 return samples;
}""".replace('STORAGE', STORAGE)


def stats(samples):
    def metric(name):
        values = sorted(r[name] for r in samples)
        return {k: values[math.ceil(len(values)*p)-1] for k,p in
                [('p50',.5),('p95',.95),('max',1)]} if values else {}
    return dict(n=len(samples), ready_ms=metric('ready_ms'), two_raf_ms=metric('two_raf_ms'))


def verify_export(page, source, count):
    with page.expect_download(timeout=180000) as download:
        page.locator('#save').evaluate('button=>button.click()')
    checked = 0
    for checked, (a, b) in enumerate(zip_longest(records(source), records(download.value.path())), 1):
        if a != b:
            raise AssertionError(f'Export differs from input at record {checked}')
    if checked != count:
        raise AssertionError('Export length mismatch')
    return checked


def check(browser, args):
    meta, groups = windows(args.trace, args.steps)
    page = browser.new_page(viewport=dict(width=1370, height=960))
    page.set_default_timeout(180000)
    errors = []
    page.on('pageerror', lambda err: errors.append(str(err)))
    page.goto(args.viewer.resolve().as_uri())
    q = page.locator
    start = time.monotonic()
    q('#file').set_input_files(args.trace)
    page.wait_for_function("""()=>document.querySelector('#loading').hidden &&
        (document.querySelector('#scales').dataset.ready || !document.querySelector('#alert').hidden)""")
    if q('#alert').is_visible() and not q('#scales[data-ready]').count():
        raise ValueError(q('#alert').inner_text())
    if q('#inspection').is_hidden():
        q('#evidence-switch').click()
    q('.sc-tab[data-level="step"]').click()
    page.mouse.move(0, 0)
    page.wait_for_function("""()=>document.querySelector('#scales[data-ready][data-level="step"]')
        && !document.querySelector('.sm-survey[aria-busy="true"]')
        && !Number(document.documentElement.dataset.historyPending)""")
    load_ms = round((time.monotonic()-start)*1000, 1)
    initial = page.evaluate(STORAGE)
    samples = [row for group in groups for row in page.evaluate(PROBE, group)]
    final = page.evaluate(STORAGE)
    matched = None if args.skip_export else verify_export(page, args.trace, meta['events'])
    if errors:
        raise AssertionError(errors)
    by_kind = {}
    for kind in ('jump','next','revisit','scale'):
        subset = [r for r in samples if r['kind'] == kind]
        by_kind[kind] = dict(all=stats(subset),
            with_reads=stats([r for r in subset if r['reads']]),
            without_reads=stats([r for r in subset if r['reads'] == 0]))
    return dict(version=q('footer span').first.text_content(), source_sha256=sha256(args.trace),
                viewer_sha256=sha256(args.viewer), probe_sha256=sha256(Path(__file__)),
                browser=browser.version, expanded=True, **meta, load_and_settle_ms=load_ms,
                before=initial, after=final, first_jump=samples[0], summary=by_kind,
                export_matched=matched, samples=samples, errors=errors,
                note='True event-prefix jumps plus adjacent steps. Ready includes asynchronous fetch and '
                     'link checks. Two rAF includes a rendering opportunity, not display scanout. Read '
                     'counts are viewer-reported, not OS cache misses. Null means uninstrumented.')


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    for name in ('viewer','trace','out'):
        cli.add_argument(name, type=Path)
    cli.add_argument('--steps', type=int, default=32, help='adjacent steps per window')
    cli.add_argument('--channel', default='chrome')
    cli.add_argument('--skip-export', action='store_true')
    args = cli.parse_args()
    if args.steps < 1:
        cli.error('--steps must be positive')
    if args.out.resolve() in (args.viewer.resolve(), args.trace.resolve()):
        cli.error('Report path conflicts with an input file')
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel=args.channel)
        try:
            result = check(browser, args)
        finally:
            browser.close()
    args.out.write_text(json.dumps(result, indent=2)+'\n', encoding='utf-8')
    print(json.dumps({key:result[key] for key in ('first_jump','summary','export_matched')}))
