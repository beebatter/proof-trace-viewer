#!/usr/bin/env python3
"""Example for a local solver that accepts one filename and prints SZS + TSTP.

Set TSTP_PROVER to a trusted executable path before starting the workbench.
Extend argv locally for solver-specific flags. The host owns the wall clock.
"""
import os
from pathlib import Path
import subprocess
import sys

from prooftrace.adapters import capture, tstp
from prooftrace.protocol import encode


def main():
    problem, limit = sys.argv[1:]
    solver = str(Path(os.environ["TSTP_PROVER"]).resolve(strict=True))
    name = os.environ["PROOFTRACE_PROBLEM"]
    metadata = capture(solver, problem, budget_s=int(limit), collection="tstp-stdout/v1")
    with subprocess.Popen([solver, problem], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                          text=True, encoding="utf-8") as child:
        try:
            final = None
            for event in tstp.convert(child.stdout, name):
                if event["type"] == "start":
                    event.update(prover=Path(solver).name)
                    event["x-experiment"] = metadata
                if event["type"] == "finish":
                    final = event
                else:
                    print(encode(event), flush=True)
            # A parser may stop at the first malformed statement.
            if not final or final["status"] == "error":
                child.kill()
                return 1
            if child.wait():
                return 1
            print(encode(final), flush=True)
            return 0
        finally:
            if child.poll() is None:
                child.kill()


if __name__ == "__main__":
    raise SystemExit(main())
