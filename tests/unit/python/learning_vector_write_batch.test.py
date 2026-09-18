"""tests/unit/python/learning_vector_write_batch.test.py -- RNF-570 / RF-570 (write-path batching).

`Store.put_vector()` commits once per row, and `consolidate()` calls it INSIDE a
`for row in pending` loop. An N-turn corpus therefore costs N commits -- and on a host where fsync is
slow (containers, overlayfs) that turned a 72-turn unit test into a >200 s hang: the persistence layer
issued one fsync per embedding. The fix batches the whole pending set into one transaction.

These tests pin the CONTRACT (persistence is batched, not per-row) rather than the implementation.
"""

import os
import shutil
import sys
import tempfile
import unittest

_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path:
    sys.path.insert(0, _PY)

from learning import store as S  # noqa: E402  RF-570/RNF-570: sqlite-backed learning store


class _CountingConn:
    """Proxy that counts commit() while delegating everything else to the real connection."""

    def __init__(self, conn):
        self._conn = conn
        self.commits = 0

    def commit(self):
        self.commits += 1
        return self._conn.commit()

    def __getattr__(self, name):
        return getattr(self._conn, name)


class TestVectorWriteBatching(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="learn-vbatch-")
        self.store = S.Store(self.root)
        self.counter = _CountingConn(self.store.conn)
        self.store.conn = self.counter

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    # RNF-570: the write path must not pay one durable commit per vector.
    def test_RNF_570_batch_write_commits_at_most_once_for_many_vectors(self):
        before = self.counter.commits
        self.store.put_vectors([(i, [0.1] * 8) for i in range(1, 51)])
        delta = self.counter.commits - before
        self.assertLessEqual(delta, 1, f"50 vectors cost {delta} commits -- that is one fsync each")

    # RF-570: batching must not lose a single vector.
    def test_RF_570_batch_write_persists_every_vector(self):
        self.store.put_vectors([(i, [float(i)] * 8) for i in range(1, 21)])
        for i in range(1, 21):
            got = self.store.get_vector(i)
            self.assertEqual(len(got), 8, f"vector {i} missing")
            self.assertAlmostEqual(got[0], float(i), places=5)

    # RF-570: both write APIs must agree byte-for-byte on the persisted payload.
    def test_RF_570_batch_write_matches_row_by_row_put_vector(self):
        self.store.put_vector(1, [1.5] * 8)
        self.store.put_vectors([(2, [1.5] * 8)])
        self.assertEqual(self.store.get_vector(1), self.store.get_vector(2))

    # RNF-570 (boundary): an empty batch is a no-op, not a stray commit.
    def test_RNF_570_empty_batch_commits_nothing(self):
        before = self.counter.commits
        self.store.put_vectors([])
        self.assertEqual(self.counter.commits - before, 0)

    # RNF-570: the store is a DERIVED cache -- WAL without FULL sync, never one fsync per commit.
    def test_RNF_570_store_runs_in_wal_without_full_sync(self):
        self.assertEqual(
            str(self.store.conn.execute("PRAGMA journal_mode").fetchone()[0]).lower(), "wal")
        self.assertEqual(int(self.store.conn.execute("PRAGMA synchronous").fetchone()[0]), 1,
                         "synchronous must be NORMAL (1), not FULL (2)")

    # RF-570 (variant): the batch is idempotent for a repeated turn_id, like INSERT OR REPLACE.
    def test_RF_570_batch_write_replaces_a_repeated_turn_id(self):
        self.store.put_vectors([(7, [1.0] * 8), (7, [2.0] * 8)])
        self.assertEqual(self.store.get_vector(7)[0], 2.0)


if __name__ == "__main__":
    unittest.main(verbosity=2)
