"""Private parent pipe for the local macOS wrapper. Never read browser-supplied paths."""
from __future__ import annotations

from hashlib import sha256
import json
import sys
from contextlib import closing
from pathlib import Path
from threading import Thread

from prooftrace.runtime import Problem, Runtime, engines
from prooftrace.server import server


def send(**fields):
    print(json.dumps(fields), flush=True)


def main():
    solvers = Path(__file__).resolve().parent / "solvers"
    manifest = json.loads((solvers.parent/"solvers.json").read_bytes())
    for name, digest in manifest.items():
        if sha256((solvers/name).read_bytes()).hexdigest() != digest:
            raise ValueError("Bundled program or library has changed")
    other = solvers / "vampire"
    providers = engines(solvers/"iproveropt", other if other.is_file() else None, discover=False)
    with closing(Runtime(Path.home()/".prooftrace"/"runs", providers)) as runtime, server(0, runtime=runtime) as httpd:
        worker = Thread(target=httpd.serve_forever, args=(.1,), daemon=True)
        worker.start()
        try:
            send(port=httpd.server_port)
            for line in sys.stdin:
                try:
                    path = Path(json.loads(line)["add"])
                    problem = Problem.local(path)
                    runtime.register(problem)
                    send(added=problem.key)
                except (KeyError, ValueError, TypeError, OSError) as exc:
                    send(error=f"Could not add the problem: {exc}")
        finally:
            httpd.shutdown()
            worker.join()


if __name__ == "__main__":
    main()
