"""End-to-end synthetic DAG stress test. Requires Playwright and Chrome.
Run with a new output directory. No prover or external dataset required.
--seconds controls graph growth. --hold adds a fixed-graph period during
which choices continue to arrive, cycling through previously selected IDs.
progress.json is a live snapshot. windows.jsonl logs intervals by first visible
frame time in milliseconds (nearest-rank p95). The last interval can be short.
Phase summaries use event cursors, so delayed samples stay in their phase.
transport counts /events fetch attempts (including retries) by Accept header.
Responses count HTTP headers received, including non-2xx replies. Pages count
nonempty prefixes by the actual body reader, even after a stream fallback.
"""
import argparse
from contextlib import ExitStack
from tempfile import TemporaryDirectory
import gzip
import json
import math
import os
import platform
import queue
import re
import sqlite3
import signal
import subprocess
import sys
import threading
import time
from pathlib import Path
from urllib.parse import parse_qsl, urlencode

from playwright.sync_api import sync_playwright

# Record only payloads containing new entries. A later frame may cover multiple
# packets. Sample the most recent committed DOM in rAF before the next paint.
CLOCK = r"""(()=>{
 const now=()=>performance.timeOrigin+performance.now();
 const obs=window.meter={received:[],frames:[],mismatches:[]};
 const net=obs.transport={requests:0,stream_requests:0,poll_requests:0,
   stream_responses:0,poll_responses:0,rejected:0,http_errors:0,
   stream_pages:0,poll_pages:0,last_cursor:0};
 // Register before navigation scripts run. A Monitor is often created only
 // after the first fetch. Do not retain Request, Response or stream objects.
 const send=window.fetch;
 window.fetch=function(input,init){
   const url=new URL(input instanceof Request?input.url:input,document.baseURI);
   if(url.pathname!=='/events')return send.apply(this,arguments);
   const accept=new Headers(init?.headers??input?.headers).get('accept')||'';
   const mode=accept.toLowerCase().includes('application/x-prooftrace-stream')?'stream':'poll';
   net.requests++;
   net[mode+'_requests']++;
   return send.apply(this,arguments).then(response=>{
     net[mode+'_responses']++;
     if(!response.ok)net.http_errors++;
     return response;
   },err=>{net.rejected++;throw err;});
 };
 // Both readers advance a single ordered prefix. One response can deliver
 // many pages; empty keep-alives and duplicate notifications are not packets.
 function receive(mode,from,next,ms){
   if(!Number.isSafeInteger(from)||from<0||!Number.isSafeInteger(next)||next<from||
      !Number.isFinite(ms)){
     obs.failure='Invalid page observation';return;
   }
   if(from===next||next===net.last_cursor)return;
   if(net.last_cursor && from!==net.last_cursor){
     obs.failure='Noncontiguous page observations';return;
   }
   net[mode+'_pages']++;
   net.last_cursor=next;
   obs.received.push([next,ms]);
 }
 window.addEventListener('prooftrace:page',event=>{
   const {from,next,receivedMs}=event.detail||{};
   receive('stream',from,next,receivedMs);
 });
 const read=Response.prototype.text;
 Response.prototype.text=async function(){
   const body=await read.call(this), time=now();
   const url=this.url&&new URL(this.url);
   if(this.ok&&url.pathname==='/events'&&body.endsWith('\n')){
     const n=body.indexOf('\n');
     if(n>=0 && n<body.length-1)receive('poll',Number(url.searchParams.get('from')??net.last_cursor),
       JSON.parse(body.slice(0,n)).next,time);
   }
   return body;
 };
 addEventListener('DOMContentLoaded',()=>{
   const q=s=>document.querySelector(s), root=q('#scales');
   let pending=false;
   new MutationObserver(()=>{
     if(pending)return;
     pending=true;
     requestAnimationFrame(()=>{
       pending=false;
       const {step,focus,level,pos,ready}=root.dataset;
       if(!ready || !step || document.visibilityState!=='visible')return;
       obs.frames.push([+pos+1,now(),+step,focus,level]);
       const text=s=>q(s)?.textContent, formula=text('#detail .formula');
       if(obs.formulas)obs.formulas.push(formula);
       const checks={
         lens:text('#lens .sm-code')===focus && +q('#lens .sm-index')?.value===+step,
         history:text('#decisions .step.on small')?.startsWith('#'+step+' · '+focus),
         graph:text('#canvas .node.active small')?.startsWith(focus+'  · '),
         summary:q('.sc-key')?.title===focus,
         formula:!!formula
       };
       if(level==='global'){
         const meta=JSON.parse(text('.sc-main metadata')||'{}');
         checks.map=meta.focus===focus && meta.position===+pos && meta.step===+step;
       }
       if(level==='branch')checks.branch=q(".sc-main [data-col='1']")?.dataset.key===focus;
       if(level==='step')checks.choice=text('.sc-formula')===formula && +q('.sc-on.sc-frame')?.dataset.index===+step;
       if(level==='formula')checks.raw=[...document.querySelectorAll('.mx-raw .mx-formula')].at(-1)?.textContent===formula;
       const failed=Object.keys(checks).filter(k=>!checks[k]);
       if(failed.length)obs.mismatches.push([+pos,+step,level,failed]);
     });
   }).observe(root,{attributes:true,attributeFilter:['data-ready']});
 });
})();"""


def distribution(values):
    x = sorted(values)
    if not x:
        return {'n': 0}
    return dict(n=len(x), **{name: round(x[math.ceil(len(x)*p)-1], 2)
                             for name,p in [('p50',.5),('p95',.95),('p99',.99),('max',1)]})


def latency(packets, frames):
    """Time to first visible frame containing (or past) each committed prefix."""
    out, j = [], 0
    for cursor, sent in packets:
        while j < len(frames) and frames[j][0] < cursor:
            j += 1
        if j < len(frames):
            out.append(frames[j][1]-sent)
    return out


def validate_dag(data,nodes,steps):
    """Check each visible ID and formula independently against its event cursor."""
    initial=(nodes+7)//8
    boundary=1+nodes+initial
    assert len(data['frames'])==len(data['formulas'])
    for frame,formula in zip(data['frames'],data['formulas']):
        cursor,_,step,key,level=frame
        expected=(cursor-1)//9 if cursor<boundary else min(steps,initial+cursor-boundary)
        index=min(nodes,8*((expected-1)%initial+1))-1
        if step!=expected or key!=f'n{index}' or formula!=f'p(t({index}),X)':
            data['mismatches'].append([cursor-1,step,level,['source']])


MEMORY_KEYS = ('server','renderers','heap','backing','observer')


def compact(row):
    return json.dumps(row,ensure_ascii=False,separators=(',',':'),allow_nan=False)


class Journal:
    """Keep the measurement process bounded even on multi-hour streams.

    Only the writer thread enqueues packets. The main thread drains the queue
    every sample and spills observations to a temporary on-disk SQLite file.
    Percentiles are exact nearest ranks from external sorts, never averages
    across windows. Raw measurements stream to the original gzip format.
    """
    def __init__(self,out,nodes,steps,window):
        self.out,self.nodes,self.steps=out,nodes,steps
        self.boundary=1+nodes+(nodes+7)//8
        self.width=window*1000
        self.sent=queue.Queue(maxsize=8192)
        self.writes=self.packets=self.frames=self.errors=self.samples=0
        self.last_frame=None
        self.last_window=None
        self.current=None
        self.origin=None
        self.db=sqlite3.connect('')
        self.db.executescript("""
            PRAGMA cache_size=-4096;
            PRAGMA temp_store=FILE;
            PRAGMA synchronous=OFF;
            CREATE TABLE feed(kind TEXT,cursor INTEGER,ms REAL,covered REAL);
            CREATE INDEX pending ON feed(cursor) WHERE covered IS NULL;
            CREATE INDEX covered ON feed(covered);
            CREATE TABLE frame(cursor INTEGER,ms REAL,step INTEGER,id TEXT,level TEXT,
                               formula TEXT,interval REAL);
            CREATE INDEX prefix ON frame(cursor);
            CREATE INDEX wall ON frame(ms);
            CREATE TABLE sample(cursor INTEGER,ms REAL,value TEXT,server REAL,
                                renderers REAL,heap REAL,backing REAL,observer REAL);
            CREATE INDEX sampled ON sample(ms);
            CREATE TABLE error(value TEXT);
        """)

    def append(self,row):
        # Fail visibly rather than silently lose timing data or pace the source.
        self.sent.put_nowait(row)

    def _sent(self):
        while True:
            try:
                row=self.sent.get_nowait()
            except queue.Empty:
                break
            self.writes+=1
            yield row

    def add(self,state,batch):
        db=self.db
        validate_dag(batch,self.nodes,self.steps)
        rows=[]
        for f,formula in zip(batch['frames'],batch['formulas']):
            prev=self.last_frame
            if prev and prev[0]>f[0]:
                raise ValueError('Visible cursor regressed')
            interval=f[1]-prev[1] if prev and prev[0]!=f[0] else None
            rows.append((*f,formula,interval))
            self.last_frame=f
        self.errors+=len(batch['mismatches'])
        self.frames+=len(rows)
        self.packets+=len(batch['received'])
        self.samples+=1
        self.current=state
        with db:
            db.execute('INSERT INTO sample VALUES (?,?,?,?,?,?,?,?)',
                       (state['cursor'],state['ms'],compact(state),*(state[k] for k in MEMORY_KEYS)))
            db.executemany('INSERT INTO frame VALUES (?,?,?,?,?,?,?)',rows)
            db.executemany('INSERT INTO error VALUES (?)',((compact(x),) for x in batch['mismatches']))
            db.executemany("INSERT INTO feed VALUES ('sent',?,?,NULL)",self._sent())
            db.executemany("INSERT INTO feed VALUES ('received',?,?,NULL)",batch['received'])
            # Covers bursts and packets queued during the forced outage. The
            # cursor index also finds coverage from a previous sampling period.
            if self.last_frame:
                db.execute("""UPDATE feed SET covered=(
                    SELECT ms FROM frame WHERE frame.cursor>=feed.cursor
                    ORDER BY frame.cursor,frame.rowid LIMIT 1)
                    WHERE covered IS NULL AND cursor<=?""",(self.last_frame[0],))
        if self.origin is None:
            self.origin=self.window_start=state['ms']
        # Match frame and window clocks. The browser drains both arrays
        # and captures this timestamp in one task before yielding again.
        while self.window_start+self.width<state['ms']:
            self.window(self.window_start+self.width)
        self.progress('running')

    def progress(self,status):
        alive=dict(status=status,elapsed_s=round((self.current['ms']-self.origin)/1000,3),
                   target_cursor=2+self.nodes+self.steps,latest=self.current,frames=self.frames,
                   step=self.last_frame[2] if self.last_frame else 0,errors=self.errors,
                   samples=self.samples,packets=self.packets,writes=self.writes,
                   visible_cursor=self.last_frame[0] if self.last_frame else 0,
                   last_window=self.last_window)
        tmp=self.out/'progress.tmp'
        tmp.write_text(compact(alive)+'\n',encoding='utf-8')
        tmp.replace(self.out/'progress.json')

    def quantiles(self,query,args):
        n=self.db.execute('SELECT count(*) FROM ('+query+')',args).fetchone()[0]
        result={'n':n}
        if n:
            ranks={}
            for name,p in [('p50',.5),('p95',.95),('p99',.99),('max',1)]:
                ranks.setdefault(math.ceil(n*p),[]).append(name)
            for i,(x,) in enumerate(self.db.execute(query+' ORDER BY 1',args),1):
                if i in ranks:
                    for name in ranks[i]:
                        result[name]=round(x,2)
        return result

    def summary(self,lo,hi,*,clock=False):
        def clause(key='ms'):
            column=key if clock else 'cursor'
            return f'{column}>? AND {column}<=?'
        interval=(lo,hi)
        levels=dict(self.db.execute('SELECT level,count(*) FROM frame WHERE '+clause()+' GROUP BY level',interval))
        delays='SELECT covered-ms FROM feed WHERE kind=? AND '+clause('covered')+' AND covered IS NOT NULL'
        samples=self.db.execute('SELECT count(*) FROM sample WHERE '+clause(),interval).fetchone()[0]
        medians={}
        for key in MEMORY_KEYS:
            source=' FROM sample WHERE '+clause()+f' AND {key} IS NOT NULL'
            n=self.db.execute('SELECT count(*)'+source,interval).fetchone()[0]
            if n:
                query=f'SELECT {key}'+source+' ORDER BY 1 LIMIT ? OFFSET ?'
                values=self.db.execute(query,(lo,hi,2-n%2,(n-1)//2))
                medians[key]=round(sum(row[0] for row in values)/(2-n%2),2)
        return dict(samples=samples,median_MiB=medians,frames=sum(levels.values()),levels=levels,
                    packet_ms=self.quantiles(delays,('received',lo,hi)),
                    writer_ms=self.quantiles(delays,('sent',lo,hi)))

    def window(self,end):
        start=self.window_start
        result=self.summary(start,end,clock=True)
        first,last=self.db.execute('SELECT min(cursor),max(cursor) FROM frame WHERE ms>? AND ms<=?',
                                   (start,end)).fetchone()
        phase=('idle' if first is None else 'growth' if last<=self.boundary else
               'hold' if first>self.boundary else 'mixed')
        result.update(start_s=round((start-self.origin)/1000,3),end_s=round((end-self.origin)/1000,3),
                      phase=phase,first_cursor=first,last_cursor=last,errors_total=self.errors)
        with (self.out/'windows.jsonl').open('a',encoding='utf-8') as out:
            out.write(compact(result)+'\n')
        self.window_start=end
        self.last_window=result

    def export(self):
        tables={'received':"cursor,ms FROM feed WHERE kind='received'",
                'sent':"cursor,ms FROM feed WHERE kind='sent'",
                'frames':'cursor,ms,step,id,level FROM frame','formulas':'formula FROM frame',
                'mismatches':'value FROM error','memory':'value FROM sample'}
        with gzip.open(self.out/'meter.json.gz','wt',encoding='utf-8',compresslevel=3) as f:
            for i,(key,fields) in enumerate(tables.items()):
                f.write((',' if i else '{')+compact(key)+':[')
                for j,row in enumerate(self.db.execute('SELECT '+fields+' ORDER BY rowid')):
                    raw=row[0] if key in ('mismatches','memory') else compact(row[0] if key=='formulas' else row)
                    f.write((',' if j else '')+raw)
                f.write(']')
            f.write('}')

    def finish(self,extra):
        if self.current['ms']>self.window_start:
            self.window(self.current['ms'])
        self.progress('summarizing')
        peaks={k:None for k in MEMORY_KEYS}
        for raw, in self.db.execute('SELECT value FROM sample'):
            row=json.loads(raw)
            for k in MEMORY_KEYS:
                if row[k] is not None and (peaks[k] is None or peaks[k]<row[k]):
                    peaks[k]=row[k]
        start,end=extra['outage_ms']
        stats=self.summary(-1,extra['cursor'])
        stats.update(host=platform.platform(),errors=self.errors,packets=self.packets,peak_MiB=peaks,
                     interval_ms=self.quantiles('SELECT interval FROM frame WHERE interval IS NOT NULL',()),
                     writer_online_ms=self.quantiles("""SELECT covered-ms FROM feed
                         WHERE kind='sent' AND covered IS NOT NULL AND (ms<? OR ms>=?)""",(start,end)),
                     history={k:v for k,v in self.current.items() if k.startswith('history')},
                     window_seconds=self.width/1000,phases={},**extra)
        for key,lo,hi in [('growth',1,self.boundary),('hold',self.boundary,extra['cursor']-1)]:
            if hi<=lo:
                continue
            size=(hi-lo)/4
            section=self.summary(lo,hi)
            first=section['first_quarter']=self.summary(lo,lo+size)
            last=section['last_quarter']=self.summary(hi-size,hi)
            section['delta_median_MiB']={k:round(v-first['median_MiB'][k],2)
                for k,v in last['median_MiB'].items() if k in first['median_MiB']}
            stats['phases'][key]=section
        self.export()
        (self.out/'metrics.json').write_text(json.dumps(stats,indent=2)+'\n',encoding='utf-8')
        print(json.dumps(stats),flush=True)
        return stats


def rss(pids):
    if not pids:
        return None
    if os.name=='nt':
        import psutil
        sizes=[]
        for p in pids:
            try:
                sizes.append(psutil.Process(p).memory_info().rss)
            except psutil.NoSuchProcess:
                pass
        return round(sum(sizes)/2**20,2) if sizes else None
    ps=subprocess.run(['ps','-o','rss=','-p',','.join(map(str,pids))],
                      capture_output=True,text=True)
    return round(sum(map(int,ps.stdout.split()))/1024,2) if ps.stdout.strip() else None


class Monitor:
    def __init__(self,browser,page,pid,journal=None):
        self.journal=journal
        self.pid, self.page=pid,page
        self.chrome=browser.new_browser_cdp_session()
        self.js=page.context.new_cdp_session(page)
        self.samples=[]
        self.data={}
        self.crashed=False
        page.once('crash',self._crash)

    def _crash(self,*_):
        self.crashed=True

    def check_browser(self):
        if self.crashed or self.page.is_closed():
            raise RuntimeError('Browser page crashed or closed during measurement')

    def sample(self):
        self.check_browser()
        procs=self.chrome.send('SystemInfo.getProcessInfo')['processInfo']
        renderers=[p['id'] for p in procs if p['type']=='renderer']
        heap=self.js.send('Runtime.getHeapUsage')
        # Drain observations periodically so the probe does not itself retain
        # an ever-growing packet/frame history inside the measured renderer.
        state,observations=self.page.evaluate("""()=>{
            const d=document.documentElement.dataset, m=window.meter;
            if(m.failure)throw new Error(m.failure);
            const state={ms:performance.timeOrigin+performance.now(),
              cursor:Number(d.cursor||0),history:d.history||null,transport:m.transport,
              historyTier:d.historyTier||null,historySaved:d.historySaved??null};
            for(const key of ['historyReads','historyWrites','historyResident','historyPending','historyBytes',
                'historyIndexRows','historyIndexBytes','historyIndexReads','historyIndexWrites','historyIndexPending'])
                state[key]=d[key]===undefined?null:Number(d[key]);
            const batch={};
            for(const key of Object.keys(m))if(Array.isArray(m[key])){
                batch[key]=m[key];m[key]=[];
            }
            return [state,batch];
        }""")
        state.update(server=rss([self.pid]),renderers=rss(renderers),
                     heap=round(heap['usedSize']/2**20,2),
                     backing=round(heap.get('backingStorageSize',0)/2**20,2))
        if self.journal is not None:
            state['observer']=rss([os.getpid()])
            self.journal.add(state,observations)
            return
        for key,rows in observations.items():
            self.data.setdefault(key,[]).extend(rows)
        self.samples.append(state)

    def save(self,out,**extra):
        self.check_browser()
        self.page.wait_for_function("""()=>{
            const d=document.documentElement.dataset;
            return !Number(d.historyPending) && !Number(d.historyIndexPending);
        }""",timeout=60000)
        self.page.evaluate('()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))')
        self.sample()
        state=self.journal.current if self.journal is not None else self.samples[-1]
        net=extra['transport']=state['transport']
        packets=self.journal.packets if self.journal is not None else len(self.data['received'])
        if net['stream_pages']+net['poll_pages']!=packets:
            raise RuntimeError('Page counts do not match the packet samples')
        if (self.journal is not None or extra.get('connection')=='complete') and net['last_cursor']!=state['cursor']:
            raise RuntimeError('Missing terminal page observation')
        if self.journal is not None:
            return self.journal.finish(extra)
        data=self.data
        frames=data['frames']
        delays=latency(data['received'],frames)
        frame_ms=[b[1]-a[1] for a,b in zip(frames,frames[1:]) if a[0]!=b[0]]
        peaks={k:max((s[k] for s in self.samples if s[k] is not None),default=None)
               for k in ('server','renderers','heap','backing')}
        stats=dict(host=platform.platform(),frames=len(frames),errors=len(data['mismatches']),
                   levels={k:sum(1 for r in frames if r[4]==k) for k in sorted({r[4] for r in frames})},
                   packet_ms=distribution(delays),packets=len(data['received']),
                   interval_ms=distribution(frame_ms),peak_MiB=peaks,samples=len(self.samples),
                   history={k:v for k,v in self.samples[-1].items() if k.startswith('history')},
                   **extra)
        with gzip.open(out/'meter.json.gz','wt',encoding='utf-8') as f:
            json.dump(dict(**data,memory=self.samples),f)
        (out/'metrics.json').write_text(json.dumps(stats,indent=2)+'\n',encoding='utf-8')
        print(json.dumps(stats),flush=True)
        return stats


def write_dag(stream,nodes,seconds,sent,hold=0,hold_steps=0):
    def emit(**event):
        stream.write(json.dumps(event,separators=(',',':'))+'\n')
    emit(type='start',schema='prooftrace/v1',mode='search',selection='decision',
         prover='Synthetic DAG',problem=f'{nodes:,} nodes',at_ms=0)
    start=time.monotonic()
    total=step=0
    batch=max(8,min(1024,round(nodes/max(1,seconds)/25/8)*8))
    while total<nodes:
        stamp=round((time.monotonic()-start)*1000,2)
        sent.append([1+min(nodes,total+batch)+math.ceil(min(nodes,total+batch)/8),time.time()*1000])
        for i in range(total,min(nodes,total+batch)):
            parents=[] if not i else ['n0'] if i==1 else [f'n{i//2}',f'n{i//4}']
            emit(type='node',id=f'n{i}',formula=f'p(t({i}),X)',parents=parents,
                 role='derived' if parents else 'input',rule='combine' if parents else 'input',at_ms=stamp)
            if i%8==7 or i==nodes-1:
                step+=1
                emit(type='select',step=step,id=f'n{i}',at_ms=stamp)
        total+=batch
        stream.flush()
        time.sleep(max(0,start+seconds*min(total,nodes)/nodes-time.monotonic()))
    if hold_steps:
        # Revisit the original choices in chronological order. The graph
        # and selected set remain fixed while the event log keeps growing.
        initial=step
        batch=max(1,min(1024,round(hold_steps/hold/25)))
        began=time.monotonic()
        for i in range(0,hold_steps,batch):
            end=min(i+batch,hold_steps)
            stamp=round((time.monotonic()-start)*1000,2)
            sent.append([1+nodes+initial+end,time.time()*1000])
            for j in range(i,end):
                step+=1
                index=min(8*(j%initial+1),nodes)-1
                emit(type='select',step=step,id=f'n{index}',at_ms=stamp)
            stream.flush()
            time.sleep(max(0,began+hold*end/hold_steps-time.monotonic()))
    emit(type='finish',status='unknown',at_ms=round((time.monotonic()-start)*1000,2))
    stream.close()


def check(args):
    out=args.output.resolve()
    out.mkdir(parents=True,exist_ok=False)
    cmd=[sys.executable,'-B','-m','prooftrace','serve','-','--port','0','-o',str(out/'trace.jsonl')]
    errors=[]
    initial=(args.nodes+7)//8
    hold_steps=max(1,round((args.hold_rate or initial/args.seconds)*args.hold)) if args.hold else 0
    steps=initial+hold_steps
    count=args.nodes+steps+2
    # Long holds should sample every view repeatedly, not confound memory
    # drift with one view occupying the entire middle of a multi-hour run.
    cycles=max(1,round(args.hold/args.window))
    with sync_playwright() as pw, ExitStack() as cleanup:
        size=dict(width=1440,height=940)
        if args.restart:
            from session_check import Profile, saved, resume, ready, elapsed as duration_ms, STATE, offline
            root=cleanup.enter_context(TemporaryDirectory())
            profile=Profile(pw,argparse.Namespace(browser='chromium',channel=args.channel),root)
            profile.options['viewport']=size
            process=cleanup.enter_context(ExitStack())
            page=process.enter_context(profile.launch())
            browser=page.context.browser
        else:
            browser=pw.chromium.launch(channel=args.channel)
            page=browser.new_page(viewport=size)
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.add_init_script(CLOCK)
        proc=subprocess.Popen(cmd,stdin=subprocess.PIPE,stderr=subprocess.PIPE,text=True,
                              encoding='utf-8',bufsize=2**18)
        journal=None
        try:
            first=proc.stderr.readline()
            url=re.search(r'http://127\.0\.0\.1:\d+/',first)
            if not url:
                raise RuntimeError(first)
            params=dict(parse_qsl(args.query.lstrip('?'),keep_blank_values=True))
            params['evidence']='1'
            if args.restart:
                params['persist']='1'
            page.goto(url[0]+'?'+urlencode(params))
            page.evaluate('()=>{window.meter.formulas=[]}')
            journal=Journal(out,args.nodes,steps,args.window)
            meter=Monitor(browser,page,proc.pid,journal)
            meter.sample()
            start=time.monotonic()
            def write():
                try:
                    write_dag(proc.stdin,args.nodes,args.seconds,journal,args.hold,hold_steps)
                except Exception as exc:
                    errors.append(f'Producer failed: {exc!r}')
            writer=threading.Thread(target=write,daemon=True)
            writer.start()
            outage=[]
            restored=None
            next_sample=0
            last=None
            while True:
                elapsed=time.monotonic()-start
                if elapsed>args.seconds+args.hold+120:
                    raise TimeoutError('No terminal frame')
                d=page.evaluate('()=>({...document.documentElement.dataset})')
                if d.get('connection') in ('conflict','error') or errors:
                    raise RuntimeError((d,errors,page.locator('#alert').text_content()))
                if d.get('connection')=='complete':
                    break
                if elapsed>next_sample:
                    meter.sample()
                    next_sample=elapsed+max(.25,min(2,args.seconds/30))
                if not outage and elapsed>args.seconds*.33:
                    page.context.set_offline(True)
                    outage.append(time.time()*1000)
                if len(outage)==1 and elapsed>args.seconds*.33+min(args.seconds*.15,4):
                    page.context.set_offline(False)
                    outage.append(time.time()*1000)
                if len(outage)==2 and not restored and int(d.get('reconnects',0)):
                    restored=time.time()*1000
                portion=elapsed/args.seconds
                if args.hold and int(d.get('cursor',0))>1+args.nodes+initial:
                    portion=(int(d['cursor'])-1-args.nodes-initial)/hold_steps
                    if portion<1:
                        portion=portion*cycles%1
                level=['global','branch','step','formula','global'][min(4,int(portion*5))]
                if level!=last and page.evaluate("""level=>{
                    const b=document.querySelector('.sc-tab[data-level="'+level+'"]');
                    if(b&&b.getAttribute('aria-pressed')!=='true')b.click();
                    return !!b;
                }""",level):
                    last=level
                page.wait_for_timeout(100)
            writer.join(5)
            if writer.is_alive() or errors:
                raise RuntimeError(('Producer incomplete',errors))
            page.wait_for_function("""steps=>{
                const d=document.querySelector('#scales').dataset;
                const state=document.documentElement.dataset;
                return d.ready && Number(d.step)===steps && !Number(state.historyPending) &&
                    !Number(state.historyIndexPending);
            }""",arg=steps,timeout=60000)
            page.evaluate("""()=>document.querySelector('.sc-tab[data-level="global"]').click()""")
            page.wait_for_function("""steps=>{
                const d=document.querySelector('#scales').dataset;
                return d.ready && d.level==='global' && Number(d.step)===steps &&
                    document.querySelector('.sc-main metadata')!==null;
            }""",arg=steps,timeout=60000)
            page.screenshot(path=out/'screen.png')
            meta=json.loads(page.locator('.sc-main metadata').text_content())
            displayed=page.locator('#detail .formula').first.text_content()
            stats=meter.save(out,seconds=round(time.monotonic()-start,3),
                growth_seconds=args.seconds,hold_seconds=args.hold,hold_steps=hold_steps,
                hold_view_cycles=cycles if args.hold else 0,
                nodes=meta['nodes'],edges=meta['edges'],step=meta['step'],cursor=int(d['cursor']),
                reconnects=int(d['reconnects']),outage_ms=outage,
                resume_observed_ms=round((restored or time.time()*1000)-outage[-1],2),
                browser=browser.version,exceptions=errors)
            assert meta['nodes']==args.nodes and meta['edges']==2*args.nodes-3
            assert sum(x['count'] for x in meta['tiles'])==args.nodes
            assert sum(x['count'] for x in meta['links'])+meta['internal']==meta['edges']
            final_index=min(args.nodes,((steps-1)%initial+1)*8)-1
            assert meta['step']==steps and displayed==f'p(t({final_index}),X)'
            assert int(d['cursor'])==count and int(d['reconnects'])>=1
            assert stats['errors']==0 and not errors and len(stats['levels'])==4
            assert stats['packet_ms']['n']==stats['packets'] and stats['writer_ms']['n']==journal.writes
            assert stats['frames']==journal.frames
            if args.restart:
                position=dict(pos=meta['position'],step=steps,level='global',expanded=True)
                original=saved(page,count,position)
            journal.progress('complete')
        finally:
            if journal is not None:
                journal.db.close()
                if sys.exc_info()[0] is not None and journal.current is not None:
                    try:
                        journal.progress('failed')
                    except OSError:
                        pass  # Still close the browser and collector if the disk filled.
            if proc.poll() is None:
                if os.name=='nt':
                    proc.terminate()
                else:
                    proc.send_signal(signal.SIGINT)
            proc.wait(timeout=8)
            (out/'stderr.txt').write_text(proc.stderr.read(),encoding='utf-8')
            if args.restart:
                process.close()
            else:
                browser.close()
        if args.restart:
            # Same origin, new browser, no trace or event server. The only
            # response allowed is a self-contained viewer without examples.
            with profile.launch() as reopened:
                html=offline(include_examples=False)
                reopened.route('**/*',lambda route: route.fulfill(
                    content_type='text/html; charset=utf-8',body=html)
                    if route.request.url==url[0] else route.abort())
                reopened.goto(url[0])
                begin=resume(reopened)
                ready(reopened,'global')
                restore_ms=duration_ms(begin)
                current=json.loads(reopened.locator('.sc-main metadata').text_content())
                assert current==meta
                assert reopened.locator('#detail .formula').first.text_content()==displayed
                assert reopened.locator('#inspection').is_visible()
                result=dict(processes=profile.processes,restore_ms=restore_ms,saved=original,
                    graph_matched=True,formula_matched=True,cursor=position,events=count,
                    restored=reopened.evaluate(STATE))
                (out/'reopen.json').write_text(json.dumps(result),encoding='utf-8')


if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('output',type=Path)
    p.add_argument('--nodes',type=int,default=1000000)
    p.add_argument('--seconds',type=float,default=300)
    p.add_argument('--hold',type=float,default=0,metavar='SECONDS',
                   help='continue selecting existing nodes after graph growth')
    p.add_argument('--hold-rate',type=float,metavar='CHOICES_PER_SECOND',
                   help='defaults to average choice rate during graph growth')
    p.add_argument('--channel',default='chrome')
    p.add_argument('--restart',action='store_true',help='retain the live trace and reopen it offline in a fresh browser process')
    p.add_argument('--window',type=float,default=300,metavar='SECONDS',
                   help='time windows and approximate view-cycle duration during a hold, default 300 s')
    p.add_argument('--query',default='',help='extra viewer query parameters, e.g. history=memory')
    a=p.parse_args()
    if a.nodes<8 or not math.isfinite(a.seconds) or a.seconds<5:
        p.error('Use at least 8 nodes and 5 seconds.')
    if not math.isfinite(a.hold) or a.hold<0:
        p.error('--hold must be nonnegative and finite.')
    if a.hold_rate is not None and (not a.hold or not math.isfinite(a.hold_rate) or a.hold_rate<=0):
        p.error('--hold-rate requires a hold period and a finite positive choice rate.')
    if not math.isfinite(a.window) or a.window<1:
        p.error('--window requires at least one second.')
    check(a)
