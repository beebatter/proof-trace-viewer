"""Private scratch indexes for streams. The JSONL trace remains authoritative."""
from __future__ import annotations

from array import array
from collections.abc import MutableSet
import sqlite3
from weakref import finalize


class Index:
    """Exact lookup with bounded Python storage. Values are opaque text, bytes or ints.

    Keep small proofs and the newest batch in memory. Larger batches move to a
    private temporary SQLite database. No persistence, cache service or environment
    setup is required. Exactly one serialized writer/reader owns this index.
    """
    _rows = 4096
    _bytes = 2 << 20
    _mask = (1 << 19) - 1

    def __init__(self):
        self.hot = {}
        self.size = self.stored = 0
        self.db = None
        self._finalizer = None
        self._filter = None

    def _flush(self):
        if self.db is None:
            # An empty filename creates a private file deleted by sqlite on close.
            # The cache budget is in KiB. This scratch data is never recovered.
            db = sqlite3.connect("", check_same_thread=False)
            self._finalizer = finalize(self, db.close)
            db.executescript("""
                pragma cache_size=-2048;
                pragma journal_mode=off;
                pragma synchronous=off;
                create table entries(k primary key, v) without rowid;
                begin;
            """)
            self.db = db
            self._filter = bytearray(self._mask + 1)
        self.db.executemany("insert into entries values (?, ?)", self.hot.items())
        # Negative lookup filter only. A positive hit, including a collision
        # or a stale bit from a removed ID, always goes through exact SQLite.
        for key in self.hot:
            self._filter[hash(key) & self._mask] = 1
        self.stored += len(self.hot)
        self.hot.clear()
        self.size = 0

    def put_new(self, key, value=1):
        """Caller must already have ruled out duplicates."""
        self.hot[key] = value
        self.size += len(key) if isinstance(key, str) else 8
        self.size += 8 if isinstance(value, int) else len(value)
        if len(self.hot) >= self._rows or self.size >= self._bytes:
            try:
                self._flush()
            except sqlite3.Error as exc:
                raise OSError(f"Unable to write temporary trace index: {exc}") from exc

    def __len__(self):
        return self.stored + len(self.hot)

    def __iter__(self):
        if self.db is not None:
            for key, in self.db.execute("select k from entries"):
                yield key
        yield from self.hot

    def get(self, key):
        v = self.hot.get(key)
        if v is not None or self.db is None or not self._filter[hash(key) & self._mask]:
            return v
        row = self.db.execute("select v from entries where k=?", (key,)).fetchone()
        return row[0] if row else None

    def __contains__(self, key):
        if key in self.hot:
            return True
        return bool(self.db is not None and self._filter[hash(key) & self._mask] and self.db.execute(
            "select 1 from entries where k=?", (key,)).fetchone())

    def discard(self, key):
        if key in self.hot:
            value = self.hot.pop(key)
            self.size -= len(key) if isinstance(key, str) else 8
            self.size -= 8 if isinstance(value, int) else len(value)
        elif self.db is not None and self._filter[hash(key) & self._mask]:
            self.stored -= self.db.execute("delete from entries where k=?", (key,)).rowcount

    def close(self):
        if self._finalizer:
            self._finalizer()
        self.hot.clear()
        self.db = None
        self.stored = self.size = 0
        self._filter = None


class IdSet(Index, MutableSet):
    """Exact set surface for inspectors using Check.seen and Check.missing."""

    def __init__(self, keys=()):
        super().__init__()
        for key in keys:
            self.add(key)

    def add(self, key):
        if key not in self:
            self.put_new(key)


class ForwardGraph:
    """Compact, nonrecursive cycle check for a suffix with forward references.

    Only nodes depending (possibly indirectly) on unresolved IDs can form a
    cycle. Ordinals are assigned at first reference. A predecessor may never
    arrive, which leaves a vertex with an empty span and a missing-ID warning.
    """

    def __init__(self):
        self.ids, self.where = Index(), Index()
        self.lazy_locations = []
        self.span, self.links = array("Q"), array("Q")

    def _ordinal(self, key):
        n = self.ids.get(key)
        if n is None:
            n = len(self.ids)
            self.ids.put_new(key, n)
            self.span.extend((0, 0))
        return n

    def add(self, key, parents, missing, location):
        left = len(self.links)
        for parent in parents:
            idx = self._ordinal(parent) if parent in missing else self.ids.get(parent)
            if idx is not None:
                self.links.append(idx)
        if left == len(self.links):
            return
        i = self._ordinal(key)
        self.span[i*2] = left
        self.span[i*2+1] = len(self.links)
        if not isinstance(location, str):
            # JSON document positions scan the file lazily on failure. Leave
            # them deferred, even when the ordinal lookup moved to disk.
            self.lazy_locations.append(location)
            location = len(self.lazy_locations)-1
        self.where.put_new(i, location)

    def touches_missing(self, root, missing):
        """Follow only the part of the graph that could still be incomplete.

        Closed prefixes cannot reach a missing ID. A forward reference may
        have since resolved to a leaf, so an empty span alone is not evidence
        of a missing node.
        """
        start = self.ids.get(root)
        if start is None:
            return False
        marked = bytearray(len(self.ids))
        stack = array("Q", [start])
        marked[start] = 1
        while stack:
            index = stack.pop() * 2
            for j in range(self.span[index], self.span[index + 1]):
                other = self.links[j]
                if not marked[other]:
                    marked[other] = 1
                    stack.append(other)
        return any(marked[self.ids.get(key)] for key in missing)

    def cycle_location(self):
        seen = bytearray(len(self.ids))
        path, cursor = array("Q"), array("Q")
        for i in range(len(seen)):
            if seen[i]:
                continue
            seen[i] = 1
            path.append(i)
            cursor.append(self.span[2*i])
            while path:
                vertex = path[-1]
                if cursor[-1] == self.span[2*vertex+1]:
                    seen[vertex] = 2
                    path.pop()
                    cursor.pop()
                    continue
                other = self.links[cursor[-1]]
                cursor[-1] += 1
                if seen[other] == 1:
                    loc = self.where.get(other)
                    return loc if isinstance(loc, str) else str(self.lazy_locations[loc])
                if not seen[other]:
                    seen[other] = 1
                    path.append(other)
                    cursor.append(self.span[2*other])
        return None
