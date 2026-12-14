"""Only 'run' and the opt-in 'workbench' subcommands can start provers."""
from __future__ import annotations

import argparse
from contextlib import nullcontext
import gzip
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import sys
from threading import Event, Thread
import zlib

from . import __version__
from .analysis import Dataset, file_events, utf8_lines
from .adapters.registry import formats
from .protocol import Check, convert, encode, validated
from .server import Tape, server


def parser():
    p = argparse.ArgumentParser(prog="prooftrace")
    p.add_argument("--version", action="version", version=__version__)
    sub = p.add_subparsers(dest="action", required=True)
    sub.add_parser("schema",help="print the installed prooftrace/v1 JSON Schema")
    sub.add_parser("formats",help="list registered readers")
    work = sub.add_parser("workbench", help="launch named local provers from the problem picker")
    work.add_argument("--port", type=int, default=8774, help="loopback port (0 chooses a free port)")
    work.add_argument("--open", action="store_true", help="open the system browser")
    work.add_argument("--study", help="optional link to a local HTML case study")
    work.add_argument("--iprover", help="interactive iProver executable")
    work.add_argument("--vampire", help="single-process Vampire executable")
    work.add_argument("--no-discover", action="store_true", help="use only explicitly named executables")
    work.add_argument("--adapter", action="append", default=[], metavar="NAME=EXECUTABLE",
                      help="register a trusted v1 stdout adapter (repeatable)")
    work.add_argument("--problem", action="append", default=[], type=Path,
                      help="add a trusted, self-contained .p file (repeatable)")
    work.add_argument("--seconds", type=int, default=20, help="wall-clock limit per launch, 1 to 20")
    work.add_argument("--history", type=Path, default=Path.home()/".prooftrace"/"runs",
                      help="private run directory (default: ~/.prooftrace/runs)")
    work.add_argument("--lock-file", type=Path, help="optional shared local solver lock")
    work.add_argument("--diagnostics", action="store_true", help="retain private raw logs, including paths")
    for name, help_text in [
        ("serve","open built-in examples, or visualize a trace as it arrives"),
        ("run","trace iProver or Vampire on a trusted TPTP problem"),
        ("convert","convert a log or proof to validated JSON Lines"),
        ("report","save a standalone HTML viewer for one or two traces"),
        ("analyze","summarize traces and explicit pairs as research JSON"),
        ("check","check the trace structure, not the mathematics"),
    ]:
        q = sub.add_parser(name,help=help_text)
        q.set_defaults(fmt="auto", out=None, follow=False)
        if name == "run":
            q.add_argument("problem",type=Path)
            q.add_argument("--prover", choices=("iprover","vampire"), help="default: vampire")
            exe = q.add_mutually_exclusive_group()
            exe.add_argument("--vampire", help="Vampire executable, implies --prover vampire")
            exe.add_argument("--iprover", help="interactive iProver executable, implies --prover iprover")
            q.add_argument("--raw", type=Path, help="new private diagnostics file (may include paths and original formulas)")
            q.add_argument("--wall-clock",action="store_true",
                           help="include Unix start time for local latency measurements")
            q.add_argument("--seconds",type=int,default=20)
            q.add_argument("--serve",action="store_true",help="keep a local viewer open")
        elif name == "analyze":
            q.add_argument("files", nargs="*", type=Path, help="finite local traces")
            q.add_argument("--pair", nargs=2, metavar=("LEFT","RIGHT"), action="append",
                           default=[], type=Path, help="ordered pair of traces (repeatable)")
            q.add_argument("--mode", choices=("exact","structure"), default="exact",
                           help="formula matching policy (default: exact)")
            q.add_argument("-o","--out",type=Path,help="new analysis JSON file (default: stdout)")
        elif name == "serve":
            q.add_argument("file",nargs="?",help="optional input path or - for stdin")
            q.add_argument("--study",help="link an optional local HTML case study at http://127.0.0.1:port/name.html")
            q.add_argument("--follow",action="store_true",help="tail a growing JSONL or iProver log from the start")
        else:
            q.add_argument("file",help="input path or - for stdin")
        if name != "run":
            q.add_argument("--format",dest="fmt",choices=("auto", *formats()),default="auto",
                           help="auto detects built-in readers by content (default)")
        if name == "check":
            q.add_argument("--capabilities",action="store_true",
                           help="include observed evidence coverage in the JSON summary")
        if name not in ("analyze","check"):
            q.add_argument("--title",default=None)
        if name in ("convert","run","serve"):
            q.add_argument("-o","--out",type=Path,help="save a new v1 JSONL file (.gz optional)")
        if name == "report":
            q.add_argument("-o","--out",dest="output",required=True,type=Path,
                           help="new HTML file only")
            q.add_argument("--compress",action="store_true",help="embed gzip streams for modern browsers")
            q.add_argument("--compare",metavar="FILE",help="second trace to compare side by side")
            q.add_argument("--compare-format",choices=("auto", *formats()),
                           help="optional reader for the second trace (default: auto)")
        if name in ("run","serve"):
            q.add_argument("--port",type=int,default=8774)
    return p


def new_file(path):
    if path.suffix.lower()==".gz":
        return gzip.open(path,"xt",encoding="utf-8",newline="\n",compresslevel=1)
    return path.open("x",encoding="utf-8",newline="\n")


def launch(args,stop):
    if args.prover=="iprover":
        from .adapters.interactive import run
    else:
        from .adapters.vampire import run
    with new_file(args.raw) if args.raw else nullcontext(None) as raw:
        yield from run(args.executable, str(args.problem), args.seconds,
                       args.title or args.problem.stem, stop, raw=raw, wall_clock=args.wall_clock)


class FollowError(ValueError):
    """Only constant diagnostics from the append-only file reader may reach HTTP."""


def _file_prefix(source, length):
    source.seek(0)
    digest = hashlib.sha256()
    while length:
        block = source.read(min(65536, length))
        if not block:
            raise FollowError("source was truncated")
        digest.update(block)
        length -= len(block)
    return digest


def _seams(source, offset):
    """Recheck both ends of the observed span, leaving the cursor at offset."""
    width = min(4096, offset)
    source.seek(0)
    head = source.read(width)
    if width == offset:
        return head, head
    source.seek(offset-width)
    return head, source.read(width)


def tail(file, stop):
    """Follow append-only bytes. Only newline-terminated records are committed.

    On atomic replacement, verify the complete committed prefix before seeking
    past it. Split UTF-8 and an uncommitted final line can safely be rewritten.
    """
    path = Path(file.name)
    current = file
    committed = file.tell()
    digest = _file_prefix(current, committed)
    previous = os.fstat(current.fileno())
    partial = bytearray()
    head, anchor = _seams(current, committed)
    try:
        while not stop.is_set():
            try:
                stat = path.stat()
            except FileNotFoundError:
                # A rename and reopen can span separate filesystem operations.
                stop.wait(.1)
                continue
            if stat.st_size < committed:
                raise FollowError("source was truncated")
            offset = current.tell()
            replaced = not os.path.samestat(previous, stat)
            changed = (stat.st_size != previous.st_size or stat.st_mtime_ns != previous.st_mtime_ns)
            # Check the seam on normal append, avoiding a rescan on each poll.
            # If a writer replaced its last partial record, discard those bytes.
            restart = replaced or stat.st_size < offset
            if not restart and changed and anchor:
                restart = _seams(current, offset) != (head, anchor)
            if not restart and changed and stat.st_size <= previous.st_size:
                restart = True
            if restart:
                if current is not file:
                    current.close()
                current = path.open("rb")
                stat = os.fstat(current.fileno())
                if _file_prefix(current, committed).digest() != digest.digest():
                    raise FollowError("source prefix changed")
                partial.clear()
                offset = committed
                head, anchor = _seams(current, offset)
            previous = stat
            if offset == stat.st_size:
                stop.wait(.1)
                continue
            data = current.read(min(65536, stat.st_size - offset))
            if not data:
                raise FollowError("source was truncated")
            head += data[:4096-len(head)]
            anchor = (anchor + data[-4096:])[-4096:]
            last = data.rfind(b"\n")
            end = len(partial) + last + 1
            partial.extend(data)
            if last < 0:
                continue
            complete = bytes(partial[:end])
            del partial[:end]
            digest.update(complete)
            committed += end
            for line in complete[:-1].split(b"\n"):
                yield (line+b"\n").decode("utf-8", errors="surrogateescape")
    finally:
        if current is not file:
            current.close()


def read_events(args,stop):
    if args.action=="run":
        yield from launch(args,stop)
        return
    if args.file=="-":
        handle=nullcontext(sys.stdin)
        default_title="stdin"
    elif args.follow:
        handle=open(args.file,"rb")
        default_title=Path(args.file).stem
    else:
        yield from file_events(Path(args.file),args.fmt,getattr(args,"title",None))
        return
    with handle as file:
        source=utf8_lines(tail(file,stop) if args.follow else file)
        title=getattr(args,"title",None) or default_title
        for event in convert(args.fmt,source,title,follow=args.follow):
            yield event
            if args.follow and isinstance(event,dict) and event.get("type")=="finish":
                break


def report(args,stop):
    from .report import save_report
    failed=False

    def records(options):
        nonlocal failed
        for event in read_events(options,stop):
            if isinstance(event,dict) and event.get("type")=="finish" and event.get("status")=="error":
                failed=True
                print("prooftrace:",encode(event.get("detail","trace reported error")),file=sys.stderr)
            yield event

    other=None
    if args.compare:
        second=argparse.Namespace(action="report",file=args.compare,follow=False,
                                  fmt=args.compare_format or "auto")
        other=records(second)
    print(save_report(records(args),args.output,compare_with=other,compress=args.compress))
    return int(failed)


def pipeline(args,stop,tape=None):
    audit=Check()
    coverage=getattr(args,"capabilities",False)
    if coverage:
        from .audit import capabilities, observe
        counts={}
    writer=nullcontext(None)
    if args.out:
        writer=new_file(args.out)
    elif args.action in ("run","convert") and not tape:
        writer=nullcontext(sys.stdout)
    with writer as dest:
        for event in validated(read_events(args,stop),audit):
            if coverage:
                observe(counts,event)
            if dest:
                print(encode(event),file=dest,flush=True)
            if tape:
                tape.append(event)
    if args.action=="check" or tape:
        summary=audit.summary()
        if coverage:
            summary["capabilities"]=capabilities(audit.header,audit.end,
                {**summary,**counts,"proof_complete":audit.proof_complete})
        print(encode(summary),file=sys.stderr if tape else sys.stdout,flush=True)
    if audit.missing:
        print(f"prooftrace: {len(audit.missing)} unresolved parent IDs",file=sys.stderr)
    if audit.end["status"]=="error" and audit.end.get("detail"):
        print("prooftrace:",encode(audit.end["detail"]),file=sys.stderr)
    return 1 if audit.end["status"]=="error" else 0


def live(args,stop):
    tape=Tape() if args.action=="run" or args.file else None
    failed=Event()
    def produce():
        try:
            if pipeline(args,stop,tape):
                failed.set()
            tape.finish()
        except Exception as exc:
            failed.set()
            print(f"Trace source failed: {exc}",file=sys.stderr,flush=True)
            # Do not echo arbitrary local exception text in a client page.
            tape.finish(str(exc) if isinstance(exc,FollowError)
                        else "Invalid or interrupted input. Check the terminal.")
    with server(args.port,tape,getattr(args,"study",None)) as httpd:
        print(f"Proof Trace   http://127.0.0.1:{httpd.server_port}/   Ctrl+C to stop",file=sys.stderr,flush=True)
        worker=Thread(target=produce,daemon=True) if tape else None
        if worker:
            worker.start()
        try:
            httpd.serve_forever(.2)
        except KeyboardInterrupt:
            pass
        finally:
            stop.set()
            if worker:
                worker.join(timeout=3)
                tape.close()
    return int(failed.is_set())


def workbench(args):
    import webbrowser
    from contextlib import closing
    from .runtime import Problem, Runtime, engines, public_problems
    providers = list(engines(args.iprover, args.vampire, args.adapter, discover=not args.no_discover))
    problems = [*public_problems(), *(Problem.local(path) for path in args.problem)]
    runtime = Runtime(args.history, providers, problems, seconds=args.seconds,
                      lock_path=args.lock_file, diagnostics=args.diagnostics)
    with closing(runtime), server(args.port, study=args.study, runtime=runtime) as httpd:
        url = f"http://127.0.0.1:{httpd.server_port}/?view=examples"
        print(f"Proof Trace   {url}   Ctrl+C to stop", file=sys.stderr, flush=True)
        if not providers:
            print("Replay only. Set --iprover PATH, --vampire PATH or --adapter NAME=PATH.", file=sys.stderr)
        if args.open:
            Thread(target=webbrowser.open, args=(url,), daemon=True).start()
        try:
            httpd.serve_forever(.2)
        except KeyboardInterrupt:
            pass
    return 0


def main(argv=None):
    # Pipes use the v1 UTF-8 wire encoding even under a legacy Windows code
    # page. Don't reconfigure streams owned by a Python caller or test runner.
    if argv is None:
        for stream, default, errors in ((sys.stdin, sys.__stdin__, "surrogateescape"),
                                        (sys.stdout, sys.__stdout__, "strict"),
                                        (sys.stderr, sys.__stderr__, "backslashreplace")):
            if stream is default and hasattr(stream, "reconfigure"):
                stream.reconfigure(encoding="utf-8", errors=errors)
    p=parser()
    args=p.parse_args(argv)
    if args.action=="workbench":
        try:
            return workbench(args)
        except (OSError, ValueError, OverflowError) as exc:
            print(f"prooftrace: {exc}", file=sys.stderr)
            return 2
    if args.action=="schema":
        from .protocol import event_schema
        print(encode(event_schema()))
        return 0
    if args.action=="formats":
        for name, description in formats().items():
            print(f"{name:10} {description}")
        return 0
    if args.action=="run":
        if not args.problem.is_file() or args.seconds<=0:
            p.error("provide an existing problem and positive integer budget")
        implied = "iprover" if args.iprover is not None else "vampire" if args.vampire is not None else None
        if implied and args.prover and args.prover != implied:
            p.error("executable does not match --prover")
        args.prover = args.prover or implied or "vampire"
        binary, label = ("iproveropt","iProver") if args.prover=="iprover" else ("vampire","Vampire")
        specified = getattr(args,args.prover)
        args.executable = shutil.which(specified if specified is not None else binary)
        if not args.executable:
            p.error(f"{label} not found. Set --{args.prover} PATH or put {binary} on PATH.")
        if args.raw and (args.raw.exists() or (args.out and args.out.resolve()==args.raw.resolve())):
            p.error("--raw requires a separate new file")
    elif args.action=="analyze":
        if not (args.files or args.pair):
            p.error("provide at least one file or --pair LEFT RIGHT")
    elif args.action=="serve" and args.out and args.file is None:
        p.error("serve -o needs a trace file or - for stdin")
    elif args.follow and (args.fmt not in ("auto","jsonl","iprover") or args.file in (None,"-")
                          or Path(args.file).suffix.lower()==".gz"):
        p.error("--follow requires an uncompressed JSONL or iProver file; use - for a pipe")
    elif args.file not in (None,"-") and not Path(args.file).is_file():
        p.error("input file not found")
    if args.action=="report":
        if args.compare_format and not args.compare:
            p.error("--compare-format requires --compare")
        if args.file=="-" and args.compare=="-":
            p.error("only one input can be stdin")
        if args.compare not in (None,"-") and not Path(args.compare).is_file():
            p.error("comparison file not found")
    output=getattr(args,"output",args.out)
    if output and output.exists():
        p.error("output already exists; choose a new file")
    stop=Event()
    try:
        if args.action=="serve" or getattr(args,"serve",False):
            return live(args,stop)
        if args.action=="analyze":
            data=Dataset(args.files,pairs=args.pair,format=args.fmt).analyze(mode=args.mode)
            with new_file(args.out) if args.out else nullcontext(sys.stdout) as dest:
                print(encode(data),file=dest)
            return int(bool(data["summary"]["errors"]))
        if args.action=="report":
            return report(args,stop)
        return pipeline(args,stop)
    except (OSError, ValueError, OverflowError, EOFError, zlib.error) as e:
        print(f"prooftrace: {e}",file=sys.stderr)
        return 2
    except KeyboardInterrupt:
        return 130
    finally:
        stop.set()


if __name__=="__main__":
    sys.exit(main())
