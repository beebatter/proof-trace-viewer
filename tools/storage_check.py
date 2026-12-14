"""Offline IndexedDB integration test. Requires Playwright and Chrome or Chromium.

All records are generated locally. Faults affect one temporary browser context only.
"""
from argparse import ArgumentParser
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

from bundle import offline
from history_check import verify_export


# Trigger each fault at the browser boundary, never through the viewer's code.
FAULT = """mode=>{
 const open=IDBFactory.prototype.open;
 IDBFactory.prototype.open=function(name,...args){
   if(mode==='denied' && name.startsWith('prooftrace-history-')){
     window.fault='denied';
     throw new DOMException('Storage unavailable','SecurityError');
   }
   return open.call(this,name,...args);
 };
 const add=IDBObjectStore.prototype.add;
 IDBObjectStore.prototype.add=function(value,key){
   if(mode==='quota' && this.name==='events' && key>=14000){
     window.fault='quota';
     throw new DOMException('Quota exhausted','QuotaExceededError');
   }
   return add.call(this,value,key);
 };
}"""

DATABASES = """async()=> (await indexedDB.databases())
    .map(db=>db.name).filter(name=>name.startsWith('prooftrace-history-'))"""

JUMP = """positions=>{
 const el=document.querySelector('#range');
 const state=document.documentElement.dataset;
 return positions.map(pos=>{
   el.value=pos;
   el.dispatchEvent(new Event('input'));
   return state.historyBusy==='1';
 });
}"""


def fixture(source):
    # Long UTF-8 records exceed a page even if JS string.length looks small.
    payload = '雨☔𝛼' * 23000
    original = "p('cold_search_雪',X)"
    rows = [dict(type='start', schema='prooftrace/v1', prover='Synthetic', problem='記録',
                 mode='search', selection='activation', **{'x-lab': {'tag': 'ab\ncd'}})]
    choices = []
    for i in range(17000):
        parents = [f'n{i-1}'] * 2 if i % 64 else []
        formula = original if i == 1539 else f'p({i})'
        if i == 1500:
            formula = "q('" + payload + "')"
        rows.append(dict(type='node', id=f'n{i}', parents=parents, formula=formula,
                         role='derived' if parents else 'input', rule='r',
                         **{'x-trace': [i, True, None, {'μ': '</script>'}]}))
        if i % 512 == 1 or i in (1539, 1540, 16999):
            key = 'n1539' if i == 1540 else f'n{i}'
            variant = f"π({i})" if i != 1539 else "r('" + payload + "')"
            action = dict(type='select', step=len(choices)+1, id=key, formula=variant,
                          queue=dict(rank=1, size=3, **{'x-values': [0, -1, 2.5]}),
                          **{'x-details': {'why': '初始的选择', 'ordinal': i}})
            choices.append((len(rows), action))
            rows.append(action)
    rows.append(dict(type='finish', status='unknown', **{'x-note': 'end'}))
    with source.open('w', encoding='utf-8') as log:
        for row in rows:
            log.write(json.dumps(row, ensure_ascii=False)+'\n')
    repeated = [item for item in choices if item[1]['id'] == 'n1539']
    return len(rows), original, repeated, choices[-1]


def check_focus(page, expected):
    pos, row = expected
    page.wait_for_function("""([pos,key,step])=>{
        const s=document.querySelector('#scales').dataset;
        return s.ready && +s.pos===pos && s.focus===key && +s.step===step &&
               document.documentElement.dataset.historyBusy!=='1';
    }""", arg=[pos, row['id'], row['step']])
    assert page.locator('#detail .formula').first.text_content() == row['formula']
    assert page.locator('#lens .sm-code').text_content() == row['id']
    assert page.locator('#canvas .node.active').get_attribute('title') == row['id']+' · '+row['formula']


def check(browser, html, source, records, mode):
    total, original, (early, repeat), late = records
    context = browser.new_context()
    page = context.new_page()
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('request', lambda r: errors.append(r.url) if r.url.startswith('http') else None)
    page.set_default_timeout(30000)
    page.goto(html.as_uri()+'?lang=en')
    if mode != 'disk':
        page.evaluate(FAULT, mode)
    q = page.locator
    q('#file').set_input_files(source)
    page.wait_for_function("""()=>document.querySelector('#loading').hidden &&
        document.querySelector('#scales').dataset.ready &&
        !Number(document.documentElement.dataset.historyPending) &&
        document.documentElement.dataset.historyBusy!=='1'""")
    state = page.evaluate('()=>({...document.documentElement.dataset})')
    expected = 'disk' if mode == 'disk' else 'fallback'
    assert state['history'] == expected, state
    expect(q('#history-info')).to_be_visible()
    expect(q('#history-info')).to_contain_text('disk' if mode=='disk' else 'fallback')
    if mode != 'disk':
        assert page.evaluate('window.fault') == mode
    names = page.evaluate(DATABASES)
    if mode == 'denied':
        assert not names and int(state['historyWrites']) == 0
    else:
        assert len(names) == 1 and int(state['historyWrites']) > 0
    if mode == 'disk':
        assert int(state['historyResident']) < total
        # A cold request must actually start before the later intent arrives.
        busy = page.evaluate(JUMP, [early[0], late[0]])
        assert busy[0], 'No asynchronous request in jump race'
        page.wait_for_function('n=>+document.documentElement.dataset.historyReads>n',
                               arg=int(state['historyReads']))
        page.evaluate('()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))')
        # Verify before any new action can mask a stale asynchronous commit.
        cursor = q('#scales').evaluate('e=>({...e.dataset})')
        assert int(cursor['pos']) == late[0] and cursor['focus'] == late[1]['id'], cursor
    else:
        page.evaluate(JUMP, [late[0]])
    if q('#inspection').is_hidden():
        q('#evidence-switch').click()
    check_focus(page, late)
    page.evaluate(JUMP, [early[0]])
    check_focus(page, early)
    if mode == 'quota':
        assert int(q('html').get_attribute('data-history-reads')) > 0
    q('.sc-tab[data-level="step"]').click()
    expect(q('.sc-original')).to_have_count(1)
    assert q('.sc-original .sc-formula').text_content() == original
    assert q('.sc-formula').first.text_content() == early[1]['formula']
    q('#next').click()
    check_focus(page, repeat)
    q('.sc-tab[data-level="global"]').click()
    expect(q('.sc-main metadata')).to_have_count(1)
    meta = json.loads(q('.sc-main metadata').text_content())
    assert meta['nodes'] == 1541 and meta['edges'] == 1541 - (1541+63)//64
    page.evaluate(JUMP, [late[0]])
    check_focus(page, late)
    q('#search').fill('cold_search_雪')
    hit = q('#results .result').first
    expect(hit).to_be_visible()
    hit.click()
    expect(q('#scales')).to_have_attribute('data-step', str(repeat[1]['step']))
    assert q('#detail .formula').first.text_content() == repeat[1]['formula']
    q('#search').clear()
    q('#exports').click()
    expect(q('#exporter #save')).to_be_visible()
    verified = verify_export(page, source, total)
    assert verified == total
    assert not errors and q('#alert').is_hidden(), errors
    if mode == 'quota':
        # Closing a tab with a partially written history must remove its DB.
        observer = context.new_page()
        observer.goto(html.as_uri())
        assert observer.evaluate(DATABASES) == names
        page.close(run_before_unload=True)
    else:
        q('#library').click()
        q('#catalog').get_by_role('button', name='Remove', exact=True).click()
        expect(q('#empty')).to_be_visible()
        observer = page
    observer.wait_for_function('async()=>!(await ('+DATABASES+')()).length', timeout=5000)
    context.close()
    print(f'{mode}: {total} rows match, focus and cleanup verified', flush=True)


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('--channel', default='chrome')
    args = parser.parse_args()
    with TemporaryDirectory() as folder, sync_playwright() as pw:
        html = Path(folder)/'viewer.html'
        html.write_text(offline(include_examples=False), encoding='utf-8')
        source = Path(folder)/'history.jsonl'
        records = fixture(source)
        browser = pw.chromium.launch(channel=args.channel)
        try:
            for mode in ('disk','denied','quota'):
                check(browser, html, source, records, mode)
        finally:
            browser.close()


if __name__ == '__main__':
    main()
