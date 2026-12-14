"""Local integration contract. These tests use fixtures, not installed provers."""
from __future__ import annotations

import hashlib
import json
import os
import sys
import tempfile
import unittest
from contextlib import closing
from http.client import HTTPConnection
from pathlib import Path
from threading import Event, Thread
from time import monotonic, sleep
from unittest.mock import patch

from prooftrace.protocol import SCHEMA, validated
from prooftrace.report import offline
from prooftrace.runtime import API, Busy, Engine, Problem, Runtime, Unavailable, engines, public_problems
from prooftrace.runtime_http import PREFIX
from prooftrace.server import PrefixConflict, server
from tools.samples import inputs


def head(title):
    return dict(type="start", schema=SCHEMA, problem=title, prover="Fixture", mode="search", selection="given")


def node(n):
    return dict(type="node", id=str(n), parents=[], role="input", rule="input", formula=f"p({n})")


def simple(binary, path, seconds, title, stop, **kwargs):
    yield head(title)
    yield node(1)
    yield dict(type="select", id="1", step=1)
    yield dict(type="finish", status="unknown")


class Cases(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.base = Path(folder.name).resolve()
        self.problem = Problem("my.test-1+", b"cnf(a,axiom,p).")
        self.params = dict(engine="custom", problem=self.problem.key, input_sha256=self.problem.sha256)
        self.release = Event()

    def runtime(self, driver=simple, *, provider=None, **options):
        impl = provider or Engine("custom", "Test", sys.executable, driver)
        rt = Runtime(options.pop("history", self.base), [impl], [self.problem], **options)
        self.addCleanup(rt.close)
        self.addCleanup(self.release.set)
        return rt

    def hold(self, *args, **opts):
        rows = list(simple(*args, **opts))
        yield from rows[:-1]
        stop = args[4]
        while not self.release.wait(.01) and not stop.is_set():
            pass
        yield dict(type="finish", status="cancelled" if stop.is_set() else "unknown")

    def wait(self, rt, key, timeout=5):
        end = monotonic()+timeout
        while monotonic()<end:
            info = rt.info(key)
            if info["status"] != "running":
                return info
            sleep(.01)
        self.fail("run did not finish")

    def events(self, rt, key):
        with rt.reader(key) as tape:
            data, token = tape.read_page(0)
        meta, *rows = map(json.loads, data.splitlines())
        self.assertTrue(meta["done"])
        self.assertEqual(rt.info(key)["trace_sha256"], token)
        self.assertEqual(rows, list(validated(rows)))
        return rows

    def test_installed_inputs_are_the_checked_in_bytes(self):
        target = Path(__file__).resolve().parents[1]/"prooftrace/problems.json"
        self.assertEqual(target.read_text(encoding="utf8"), inputs())
        registered = list(public_problems())
        self.assertEqual(len(registered),10)
        for p in registered:
            self.assertEqual(p.content,(target.parents[1]/"examples/recordings"/(p.key+".p")).read_bytes())
        self.assertNotIn("data-runtime=", offline().split("<head>")[0])
        self.assertNotIn(PREFIX, offline())
        self.assertNotIn(PREFIX, offline(list(simple("", "", 20, "one", Event())), runtime=True))
        self.assertIn('data-runtime="on"', offline(runtime=True))

    def test_program_and_problem_registration(self):
        self.assertEqual(list(engines(discover=False)),[])
        self.assertEqual([p.key for p in engines(sys.executable,sys.executable,["Third="+sys.executable])],
                         ["iprover","vampire","Third"])
        for key in ("", "two words", "../other", "a/b", "a:b", "X"*99):
            with self.assertRaises(ValueError):
                Problem(key,b"x")
        p = self.base/"other.p"
        p.write_bytes(b"cnf(a,axiom,a).")
        other=Problem.local(p)
        rt=self.runtime()
        rt.register(other)
        rt.register(other)
        p.write_bytes(b"changed")
        with self.assertRaises(ValueError):
            rt.register(Problem.local(p))
        self.assertEqual(rt.problems["other"].content,b"cnf(a,axiom,a).")
        p.write_bytes(b"% example\n include ('Axioms/a.ax').")
        with self.assertRaises(ValueError):
            Problem.local(p)
        with self.assertRaises(ValueError):
            Runtime(self.base,[],[other,other])
        with self.assertRaises(ValueError):
            Runtime(self.base,[*rt.providers.values(),*rt.providers.values()])
        for limit in (0,21,True,1.4):
            with self.assertRaises(ValueError):
                self.runtime(seconds=limit)
        with self.assertRaises(ValueError):
            list(engines(adapters=["run without executable"]))
        with self.assertRaises(ValueError):
            list(engines(iprover=str(self.base/"missing")))

    def test_snapshot_private_metadata_and_replay(self):
        witnessed=[]
        def provider(*args, **opts):
            witnessed.append((Path(args[1]),Path(args[1]).read_bytes(),args[2],opts["raw"]))
            yield from simple(*args,**opts)
        rt=self.runtime(provider)
        key=rt.start(**self.params)["id"]
        info=self.wait(rt,key)
        rows=self.events(rt,key)
        self.assertNotIn(str(self.base),json.dumps([rows,rt.capabilities(),info]))
        self.assertEqual(witnessed[0][1:],(self.problem.content,20,None))
        self.assertFalse(witnessed[0][0].exists())
        self.assertEqual(info["input_sha256"],self.problem.sha256)
        self.assertEqual(info["events"],4)
        self.assertEqual(info["selections"],1)
        self.assertEqual(info["outcome"],"unknown")
        self.assertEqual(rows[0]["x-run-id"],key)
        self.assertIn("adapter_sha256",rows[0]["x-experiment"])
        self.assertNotIn("solver_sha256",rows[0]["x-experiment"])
        self.assertEqual(set(p.name for p in (self.base/key).iterdir()),{"run.json","events.jsonl"})
        rt.close()
        with closing(Runtime(self.base,[])) as reader:
            self.assertEqual(reader.recent(),[info])
            self.assertEqual(self.events(reader,key),rows)
            f=self.base/key/"events.jsonl"
            f.write_bytes(f.read_bytes().replace(b"p(1)",b"q(1)"))
            with self.assertRaises(PrefixConflict):
                self.events(reader,key)

    def test_executable_drift_and_interrupted_archive(self):
        with patch("prooftrace.runtime._fingerprint",return_value="f"*64):
            rt=self.runtime()
        with self.assertRaises(Unavailable):
            rt.start(**self.params)
        self.assertFalse(rt.recent())
        key="pt-"+"4"*32
        folder=self.base/key
        folder.mkdir()
        (folder/"run.json").write_text(json.dumps(dict(id=key,schema=API,started="2020",status="running")))
        self.assertEqual(rt.info(key)["status"],"interrupted")
        with self.assertRaises(Unavailable):
            self.events(rt,key)

    def test_recent_survives_corrupt_neighbors(self):
        rt=self.runtime()
        valid=self.wait(rt,rt.start(**self.params)["id"])
        for n,patches in enumerate([{"started":[]},{"trace_sha256":[]},{"problem":None},
                                    {"outcome":{}},{"id":None},{"events":True},{"prover":"\ud800"}]):
            key="pt-"+str(n)*32
            root=self.base/key
            root.mkdir()
            (root/"run.json").write_text(json.dumps({**valid,"id":key,**patches}),encoding="utf-8")
            with self.assertRaises(ValueError):
                rt.info(key)
        self.assertEqual(rt.recent(),[valid])
        self.assertEqual(self.events(rt,valid["id"])[-1]["status"],"unknown")

    def test_cancel_and_exclusive_across_hosts(self):
        shared=self.base/"shared.lock"
        a=self.runtime(self.hold,lock_path=shared)
        b=self.runtime()
        c=self.runtime(history=self.base/"different",lock_path=shared)
        key=a.start(**self.params)["id"]
        with a.reader(key) as tape:
            tape.page(0,1000)
            for rt in (a,b,c):
                with self.assertRaises(Busy):
                    rt.start(**self.params)
            self.assertEqual(b.info(key)["status"],"unavailable")
            with self.assertRaises(KeyError):
                a.cancel("pt-"+"f"*32)
            a.cancel(key)
            self.assertEqual(self.wait(a,key)["outcome"],"cancelled")
            self.assertTrue(json.loads(tape.page(0).splitlines()[0])["done"])
        self.assertEqual(self.events(b,key)[-1]["status"],"cancelled")
        self.assertEqual(self.wait(c,c.start(**self.params)["id"])["outcome"],"unknown")
        self.assertEqual(self.wait(b,b.start(**self.params)["id"])["outcome"],"unknown")

    def test_cached_readers_and_close(self):
        rt=self.runtime()
        ids=[]
        for i in range(6):
            key=rt.start(**self.params)["id"]
            ids.append(key)
            self.wait(rt,key)
        with rt.reader(ids[0]) as earliest:
            for key in ids[1:]:
                self.events(rt,key)
            self.assertLessEqual(len(rt.cache),3)
            self.assertFalse(earliest.file.closed)
        self.assertTrue(earliest.file.closed)
        with self.assertRaises(KeyError):
            rt.info("../../bad")
        self.assertEqual(len(set(ids)),6)
        other=self.runtime(self.hold)
        key=other.start(**self.params)["id"]
        other.close()
        self.assertEqual(self.events(rt,key)[-1]["status"],"cancelled")

    @patch("prooftrace.runtime.traceback.print_exc")
    def test_invalid_providers_never_publish_a_premature_success(self, report):
        start=head(self.problem.key)
        proof=dict(type="finish",status="unsatisfiable",root="1")
        for values in ([],[head("wrong")],[{**start,"x-experiment":{"input_sha256":"0"*64}}],
                       [start,node(1)], [start,node(1),node(1)], [start,dict(type="select",step=1,id="1")],
                       [start,node(1),proof,node(2)], [start,proof]):
            rt=self.runtime(lambda *a,**kw:iter(values))
            key=rt.start(**self.params)["id"]
            self.assertEqual(self.wait(rt,key)["outcome"],"error")
            self.assertEqual(self.events(rt,key)[-1]["status"],"error")
        self.assertEqual(report.call_count,8)

    @unittest.skipUnless(os.name=="posix","executable shebang fixture")
    def test_tstp_example_is_proof_only_and_preserves_both_hashes(self):
        root=Path(__file__).resolve().parents[1]
        wrapper=self.base/"example adapter"
        wrapper.write_bytes((root/"examples/tstp_adapter.py").read_bytes())
        wrapper.chmod(0o700)
        fixture=self.base/"sample provider"
        fixture.write_text("""#!/bin/sh
test -r "$1" || exit 2
cat <<'TSTP'
% SZS status Unsatisfiable
cnf(a,axiom,p).
cnf(b,axiom,~p).
cnf(r,plain,$false,inference(resolution,[],[a,b])).
TSTP
""",encoding="utf-8")
        fixture.chmod(0o700)
        with patch.dict(os.environ, TSTP_PROVER=str(fixture), PYTHONPATH=str(root),
                        PATH=str(Path(sys.executable).parent)+os.pathsep+os.environ.get("PATH","")):
            rt=self.runtime(provider=Engine("custom","Example",str(wrapper)))
            info=self.wait(rt,rt.start(**self.params)["id"])
            events=self.events(rt,info["id"])
        self.assertEqual((info["outcome"],info["nodes"],info["selections"]),("unsatisfiable",3,0))
        self.assertEqual(events[0]["mode"],"proof")
        self.assertEqual(events[0]["selection"],"none")
        self.assertEqual(events[-1]["root"],"r")
        self.assertEqual(events[-2]["parents"],["a","b"])
        meta=events[0]["x-experiment"]
        self.assertEqual(meta["solver_sha256"],hashlib.sha256(fixture.read_bytes()).hexdigest())
        self.assertEqual(meta["adapter_sha256"],hashlib.sha256(wrapper.read_bytes()).hexdigest())

    @unittest.skipUnless(os.name=="posix","executable shebang fixture")
    def test_third_party_command_exit_timeout_and_stream(self):
        tool=self.base/"test adapter"
        def driver(payload,limit=5):
            tool.write_text("#!/usr/bin/env python3\n"+payload,encoding="utf8")
            tool.chmod(0o700)
            return self.runtime(provider=Engine("custom","Third",str(tool)),seconds=limit,diagnostics=True)
        code="""import sys,os,time,json
assert sys.argv[2] in ("1","5")
with open(sys.argv[1],"rb") as f:assert f.read() == b"cnf(a,axiom,p)."
print(json.dumps(dict(type="start",schema="prooftrace/v1",problem=os.environ["PROOFTRACE_PROBLEM"],
                      prover="Third",mode="search",selection="given")),flush=True)
print('{"type":"node","id":"A","parents":[],"role":"input","rule":"axiom","formula":"p"}',flush=True)
"""
        end="""print('{"type":"finish","status":"proved","root":"A"}')\n"""
        for script,outcome in [(code+end,"proved"),(code+end+"sys.exit(3)","error"),(code+"time.sleep(25)","timeout")]:
            rt=driver(script,limit=1 if outcome=="timeout" else 5)
            key=rt.start(**self.params)["id"]
            self.assertEqual(self.wait(rt,key,7)["outcome"],outcome)
            self.assertEqual(self.events(rt,key)[-1]["status"],outcome)
            self.assertTrue((self.base/key/"diagnostic.log").is_file())
        rt=driver(code+"time.sleep(25)")
        key=rt.start(**self.params)["id"]
        with rt.reader(key) as tape:
            self.assertFalse(json.loads(tape.page(0,750).splitlines()[0])["done"])
        rt.cancel(key)
        self.assertEqual(self.wait(rt,key)["outcome"],"cancelled")

    def host(self,rt=None):
        service=server(0,runtime=rt)
        worker=Thread(target=service.serve_forever,args=(.02,),daemon=True)
        worker.start()
        def close():
            service.shutdown()
            service.server_close()
            worker.join()
        self.addCleanup(close)
        self.port=service.server_port

    def request(self,path="",code=200,body=None,**headers):
        with closing(HTTPConnection("127.0.0.1",self.port,timeout=4)) as conn:
            if body is not None:
                headers.setdefault("Content-Type","application/json")
                if not isinstance(body,str):
                    body=json.dumps(body)
            conn.request("GET" if body is None else "POST",path,body,headers)
            res=conn.getresponse()
            data=res.read()
            self.assertEqual(res.status,code,data[:160])
            self.assertEqual(res.getheader("Cache-Control"),"no-store")
            return res,data

    def test_read_only_server(self):
        self.host()
        self.assertNotIn(b'data-runtime="on"',self.request("/")[1])
        self.request(PREFIX,404)
        self.request(PREFIX+"/runs",404,body=self.params)

    def test_origin_allowlist_and_post_contract(self):
        rt=self.runtime()
        self.host(rt)
        self.assertIn(b'data-runtime="on"',self.request("/")[1])
        self.assertNotIn(PREFIX.encode(),self.request("/report.html")[1])
        cap=json.loads(self.request(PREFIX)[1])
        run=PREFIX+"/runs"
        auth={"X-ProofTrace-Token":cap["token"]}
        self.assertEqual(cap["schema"],API)
        self.assertEqual(cap["seconds"],20)
        for extra in [{"Origin":"null"},{"Origin":"https://invalid.example"},{"Host":"invalid.example"},
                      {"Sec-Fetch-Site":"cross-site"},{"Origin":f"http://localhost:{self.port}"}]:
            self.request(PREFIX,403,**extra)
            self.request(run,403,body=self.params,**auth,**extra)
        self.request(run,403,body=self.params)
        self.request(run,403,body=self.params,**{"X-ProofTrace-Token":"bad"})
        self.request(run,400,body=self.params,**auth,**{"Content-Type":"text/plain"})
        self.request(run,400,body="x"*2048,**auth)
        self.request(run+"?path=example",400,body=self.params,**auth)
        for bad in ([],{},'null',dict(self.params, executable="other"),dict(self.params, seconds=10),
                    dict(self.params,input_sha256="a"*64),dict(self.params,problem=None),dict(self.params,engine=[])):
            self.request(run,400,body=bad,**auth)
        for bad in (dict(self.params,engine="unknown"),dict(self.params,problem="../other")):
            self.request(run,404,body=bad,**auth)
        self.assertEqual(rt.recent(),[])

    def test_http_follow_resume_cancel_and_reload(self):
        rt=self.runtime(self.hold)
        self.host(rt)
        root=PREFIX+"/runs"
        auth={"X-ProofTrace-Token":rt.token}
        info=json.loads(self.request(root,202,self.params,**auth)[1])
        url=root+"/"+info["id"]
        self.request(root,409,self.params,**auth)
        self.request(url+"/cancel",403,body={})
        self.request(url+"/cancel",400,body={"engine":"other"},**auth)
        self.request(url+"/events.jsonl",404)
        for q in ("?from=-1","?from=0&from=0","?bad=1","?wait_ms=2001","?prefix=bad"):
            self.request(url+"/events"+q,400)
        self.request(url+"/events?prefix="+"0"*64,409)
        res,data=self.request(url+"/events?from=0&wait_ms=800")
        meta=json.loads(data.splitlines()[0])
        token=res.getheader("X-Proof-Prefix")
        self.assertEqual(res.getheader("X-Proof-Trace"),info["id"])
        self.assertEqual(token,hashlib.sha256(data.split(b"\n",1)[1]).hexdigest())
        self.assertFalse(meta["done"])
        self.assertGreater(meta["next"],0)
        self.request(url+"/cancel",202,body={},**auth)
        self.wait(rt,info["id"])
        res,data=self.request(url+"/events?from="+str(meta["next"])+"&prefix="+token)
        self.assertEqual(res.getheader("X-Proof-Resume"),token)
        self.assertTrue(json.loads(data.splitlines()[0])["done"])
        self.assertEqual(json.loads(data.splitlines()[-1])["status"],"cancelled")
        self.request(url+"/cancel",404,body={},**auth)
        self.assertEqual(json.loads(self.request(url)[1])["outcome"],"cancelled")
        self.assertEqual(len(json.loads(self.request(root)[1])["runs"]),1)
