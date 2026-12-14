"""Measure linked replay on an arbitrary complete v1 search in a standalone viewer."""
import argparse
import gzip
import hashlib
import json
import math
from pathlib import Path
from playwright.sync_api import sync_playwright

# One action per paint opportunity, then a separate synchronous stress test.
PROBE = """async ({rows, frame})=>{
 const q=s=>document.querySelector(s), next=()=>new Promise(resolve=>requestAnimationFrame(resolve));
 const jump=i=>{const e=q('.sc-index'); e.value=i; e.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}));};
 const result=[];
 const ready=async()=>{
   if(document.documentElement.dataset.historyBusy!=="1")return;
   await new Promise((resolve,reject)=>{
     const observer=new MutationObserver(()=>{
       if(document.documentElement.dataset.historyBusy==="1")return;
       clearTimeout(timer);observer.disconnect();resolve();
     });
     const timer=setTimeout(()=>{observer.disconnect();reject(Error("Cold view timeout"));},15000);
     observer.observe(document.documentElement,{attributes:true,attributeFilter:["data-history-busy"]});
   });
 };
 jump(rows[0][0]-1);
 await ready();
 if(frame) {await next();await next();}
 for(const [i,id,f] of rows){
   const start=performance.now();
   q('.sc-next').click();
   if(document.documentElement.dataset.historyBusy==='1')await ready();
   const end=performance.now();
   const state=q('#scales').dataset;
   if(state.focus!==id||+state.step!==i||q('.sc-formula')?.textContent!==f||
      q('#detail .formula')?.textContent!==f||q('#lens .sm-code')?.textContent!==id||
      !q('#decisions .step.on small')?.textContent.startsWith('#'+i+' · '+id)||
      !q('#canvas .node.active small')?.textContent.startsWith(id+'  · ')||
      +q('.sc-frame.sc-on')?.dataset.index!==i)throw Error("Linked views diverged at "+i);
   if(frame){await next();await next();}
   result.push([end-start,performance.now()-start]);
 }
 return result;
}"""


def stats(items):
    items = sorted(items)
    return dict(n=len(items), **{key:round(items[math.ceil(len(items)*p)-1], 3)
        for key,p in [('median_ms',0.5),('p95_ms',0.95),('max_ms',1)]})


def check(browser, html, source):
    formulas, choices, errors = {}, [], []
    opener = gzip.open if source.suffix == '.gz' else open
    with opener(source, 'rt', encoding='utf-8') as handle:
        for event in map(json.loads, handle):
            if event['type']=='node':
                formulas[event['id']]=event['formula']
            if event['type']=='select':
                choices.append([event['step'],event['id'],event.get('formula', formulas[event['id']])])
    if len(choices)<2:
        raise ValueError("Need two or more recorded selections")
    page=browser.new_page(viewport=dict(width=1370,height=960))
    page.on('pageerror',lambda e: errors.append(str(e)))
    q=page.locator
    page.goto(html.resolve().as_uri())
    q("#file").set_input_files(source)
    q("#scales[data-ready]").wait_for(timeout=60000)
    q("#evidence-switch").click()
    if len(choices)<=20000:
        q(".sm-survey[data-complete=true]").wait_for(timeout=60000)
    q('.sc-tab[data-level="step"]').click()
    page.mouse.move(0,0)
    usable=len(choices)-1
    def sample(frame,length):
        size=min(length,max(1,usable//4))
        results=[]
        for i in range(min(4,usable)):
            start=1+i*usable//4
            block=choices[start:start+size]
            for j in range(0,len(block),32):
                results.extend(page.evaluate(PROBE,dict(rows=block[j:j+32],frame=frame)))
        return results
    framed=sample(True,32)
    burst=sample(False,256)
    assert not errors,errors
    return dict(version=q('footer span').first.text_content(),source_sha256=hashlib.sha256(source.read_bytes()).hexdigest(),
        browser=browser.version,expanded=True,choices=len(choices),errors=errors,
        synchronous_burst=stats(x[0] for x in burst),synchronous_paced=stats(x[0] for x in framed),
        two_raf=stats(x[1] for x in framed),
        note="Contiguous windows in each quarter. Scripted next click. Burst includes any asynchronous page reads and excludes deferred layout. Two rAF includes checks and one rendering opportunity, not display scanout.")


if __name__=='__main__':
    cli=argparse.ArgumentParser(description=__doc__)
    for name in ('viewer','trace','out'):
        cli.add_argument(name,type=Path)
    cli.add_argument('--channel',default='chrome')
    args=cli.parse_args()
    with sync_playwright() as pw:
        b=pw.chromium.launch(channel=args.channel)
        try:
            data=check(b,args.viewer,args.trace)
        finally:
            b.close()
    args.out.write_text(json.dumps(data,indent=2)+'\n')
    print(data)
