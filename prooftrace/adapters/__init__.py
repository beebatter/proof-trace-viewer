"""Adapters produce one stream of prooftrace/v1 dictionaries per run."""

from hashlib import sha256
import os
from pathlib import Path
from shutil import which


def _fingerprint(path):
    """Hash readable regular files in bounded space, before starting the clock."""
    try:
        path = Path(path)
        if not path.is_file():
            return None
        digest = sha256()
        with path.open("rb") as source:
            before = os.fstat(source.fileno())
            for block in iter(lambda: source.read(1024 * 1024), b""):
                digest.update(block)
            after = path.stat()
            if (os.path.samestat(before, after) and before.st_size == after.st_size
                    and before.st_mtime_ns == after.st_mtime_ns):
                return digest.hexdigest()
    except OSError:
        # An executable may be runnable without being readable.
        return None
    return None


def capture(binary, problem, **reported):
    """Return launch declarations only. No absolute path or command is exported."""
    executable = binary if os.path.dirname(binary) else which(binary)
    for key, path in (("input_sha256", problem), ("solver_sha256", executable)):
        if path and (digest := _fingerprint(path)):
            reported[key] = digest
    return reported
