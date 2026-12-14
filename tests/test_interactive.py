"""Exercise the actual socket, process boundary, CLI and failure semantics with a stub."""
import gzip
import io
import json
from pathlib import Path
import sys
import tempfile
from threading import Event
import unittest
from unittest.mock import Mock, patch

from prooftrace import __main__ as cli
from prooftrace.adapters import interactive as client
from prooftrace.protocol import validated


STUB = r'''
import json, socket, sys, time
port, mode = sys.argv[1:]
if mode == 'incompatible':
    sys.exit(2)
def send(**msg):
    data = json.dumps(msg).encode()+b'\n\0\n'
    s.sendall(data[:-2])
    s.sendall(data[-2:])
with socket.create_connection(('127.0.0.1',int(port)),timeout=2) as s:
    send(tag='register_clauses',clauses=[
        dict(clause_id=9,clause="cnf(c_9,plain,file('quoted,c_8'),file('/secret/path',seed)).")])
    send(tag='scores_req',clause_ids=[9])
    send(tag='server_queries_start')
    with s.makefile('rb') as r:
        assert json.loads(r.readline())==dict(tag='server_queries_end')
        assert json.loads(r.readline())==dict(tag='scores_res',scores=[0.0])
    send(tag='passive_clauses',clause_ids=[9])
    send(tag='given_clause',clause_ids=[9])
    if mode == 'stalled':
        time.sleep(60)
    if mode == 'partial':
        s.sendall(b'{"tag":')
        sys.exit()
    if mode == 'unsupported':
        send(tag='given_clause_req')
        sys.exit()
    if mode == 'unexpected':
        send(tag='given_clause',clause_ids=[123])
        sys.exit()
    send(tag='given_clause',clause_ids=[9])
    verdict='% SZS status Unsatisfiable for example.p'
    send(tag='szs_result_out',szs_status=verdict)
    send(tag='register_clauses',clauses=[
        dict(clause_id=22,clause="tcf(c_22,plain,($false),inference(custom,[status(thm)],[c_9:[bind(X,c_4)]])).")])
    send(tag='proof_out',clause_ids=[9,22])
print(verdict)
print('% SZS output start CNFRefutation for example.p')
print('cnf(c_9,plain,p).')
print('tcf(c_22,plain,($false)).')
if mode != 'truncated':
    print('% SZS output end CNFRefutation for example.p')
if mode == 'failed':
    sys.exit(2)
'''


class Interactive(unittest.TestCase):
    def simulate(self, mode='ok', seconds=5):
        def command(binary, problem, limit, port):
            return [sys.executable, "-c", STUB, str(port), mode]
        raw = io.StringIO()
        with patch.object(client, 'command', command):
            result = list(validated(client.run('binary', 'example.p', seconds, 'trial', Event(), raw=raw)))
        self.raw = list(map(json.loads, raw.getvalue().splitlines()))
        return result

    def test_stream(self):
        events = self.simulate()
        self.assertNotIn("x-start-unix-ms",events[0])
        self.assertEqual([e['type'] for e in events], ['start','node','select','select','node','finish'])
        self.assertIn("file('quoted,c_8')", events[1]['formula'])
        self.assertNotIn('/secret/path', str(events))
        self.assertIn('/secret/path', str(self.raw))
        self.assertEqual(events[4]['parents'], ['c_9'])
        self.assertEqual(events[5]['status'], 'unsatisfiable')
        self.assertEqual(events[5]['root'], 'c_22')
        self.assertEqual(events[5]['x-handshakes'], 1)
        self.assertEqual([e['at_ms'] for e in events], sorted(e['at_ms'] for e in events))

    def test_conflicts(self):
        session = client.Session()
        msg = dict(tag='register_clauses',clauses=[dict(clause_id=1,clause='cnf(c_1,plain,p).')])
        self.assertEqual(len(list(session.consume(msg, None))), 1)
        self.assertFalse(list(session.consume(msg, None)))
        msg['clauses'][0]['clause'] = 'cnf(c_1,plain,q).'
        with self.assertRaises(ValueError):
            list(session.consume(msg,None))
        for invalid in [{'tag':'scores_req','clause_ids':[False]}, {'tag':'server_queries_start'},
                        {'tag':'proof_out','clause_ids':[12]}, {'tag':'register_clauses','clauses':[None]}]:
            with self.assertRaises(ValueError):
                list(session.consume(invalid, None))

    @unittest.skipUnless(client.os.name == "posix", "process group support")
    def test_stop_only_ignores_permission_error_for_an_exited_child(self):
        child = Mock(pid=123, **{"poll.return_value": None})
        with patch.object(client.os, "killpg", side_effect=PermissionError):
            client._stop(child)
            child.wait.assert_called_once()
            child.wait.side_effect = client.subprocess.TimeoutExpired("test", .1)
            with self.assertRaises(PermissionError):
                client._stop(child)

    def test_error_cases(self):
        for mode in ['incompatible','partial','unexpected','unsupported','truncated','failed']:
            with self.subTest(mode=mode):
                event = self.simulate(mode)[-1]
                self.assertEqual(event['status'], 'unknown' if mode=='truncated' else 'error')
                self.assertNotIn('root',event)
                if mode=='partial':
                    self.assertEqual(event['x-tail-bytes'],7)

    def test_timeout_and_prior_cancellation(self):
        result = self.simulate('stalled', 1)
        self.assertEqual(result[-1]['status'], 'timeout')
        self.assertTrue(self.raw[-1]['message']['timed_out'])
        self.assertEqual(result[-2]['step'], 1)
        stop = Event()
        stop.set()
        self.assertEqual(list(client.run('missing','input.p',1,'test',stop))[-1]['status'],'cancelled')

    def test_cli_record(self):
        with tempfile.TemporaryDirectory() as d:
            out = Path(d)/'run.jsonl.gz'
            raw = Path(d)/'raw.jsonl'
            p = Path(d)/'trusted example.p'
            p.write_text('cnf(a,axiom,p).')
            args = ['run', str(p), '--wall-clock', '--iprover', sys.executable, '--raw', str(raw), '-o', str(out)]
            def command(binary, problem, limit, port):
                return [sys.executable, '-c', STUB, str(port), 'ok']
            with patch.object(client, 'command', command):
                self.assertEqual(cli.main(args), 0)
            with gzip.open(out, 'rt') as f:
                events=list(validated(map(json.loads,f)))
                self.assertEqual(len(events),6)
                self.assertGreater(events[0]["x-start-unix-ms"],0)
            with patch.object(sys,'stderr',io.StringIO()):
                for extra in [[], ['--prover','vampire']]:
                    with self.assertRaises(SystemExit):
                        cli.main(args+extra)

    def test_cli_stream_recording(self):
        with tempfile.TemporaryDirectory() as d:
            source = Path(d)/'run.jsonl'
            trace = self.simulate()
            data = ''.join(json.dumps(e)+'\n' for e in trace)
            args = cli.parser().parse_args(['serve','-','-o',str(source)])
            with patch.object(sys,'stdin',io.StringIO(data)):
                self.assertEqual(cli.pipeline(args, Event()), 0)
            self.assertEqual(list(map(json.loads,source.read_text().splitlines())),trace)
