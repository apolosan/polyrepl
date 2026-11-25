"""RF-OS-09..12: the per-pair throughput (B/s) is persisted, migrated, ranked-through and published.

  RF-OS-09  record-turn stores `throughput` with the pair; absent/invalid values store NULL.
  RF-OS-10  a pre-throughput database gains the column on open without losing pairs.
  RF-OS-11  the bucket representative (best-scoring pair) decides the published throughput.
  RF-OS-12  recommendations.json lines carry `throughput`; legacy pairs publish none.
"""
import json
import os
import shutil
import sqlite3
import sys
import tempfile
import unittest

_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path:
    sys.path.insert(0, _PY)

from learning import pairs as pv       # noqa: E402
from learning import recommend as rc   # noqa: E402
from learning import worker            # noqa: E402
from learning.store import Store       # noqa: E402

DIM = 48


def _vec(head):
    out = [0.0] * DIM
    out[0] = float(head)
    return out


class ThroughputTest(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="tp-")

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def _learn(self, action, score, throughput, head=1.0):
        return rc.learn_turn(self.root, "env text", action, score, env_latent=_vec(head),
                             action_latent=_vec(head), throughput=throughput)

    def _pad(self):
        """The recommender floor is 5 pairs (resolve_min_samples clamps to >= 5)."""
        for i in range(5):
            self._learn("padding action %d" % i, 1, 10.0, head=-1.0)

    def test_rf_os_09_throughput_persisted_with_pair(self):
        self.assertTrue(self._learn("act a", 8, 60416.0)["pair"]["ok"])
        self.assertEqual([p["throughput"] for p in pv.load_pairs(self.root)], [60416.0])

    def test_rf_os_09_absent_or_invalid_throughput_is_null(self):
        for i, bad in enumerate([None, float("nan"), -5.0, 0.0, "x"]):
            self._learn("act %d" % i, 5, bad)
        self.assertEqual([p["throughput"] for p in pv.load_pairs(self.root)], [None] * 5)

    def test_rf_os_10_legacy_db_gains_column_and_keeps_rows(self):
        db_dir = os.path.join(self.root, ".agent", "learning")
        os.makedirs(db_dir)
        con = sqlite3.connect(os.path.join(db_dir, "learning.sqlite"))
        con.execute("CREATE TABLE pairs (env_id INTEGER NOT NULL, action_id INTEGER NOT NULL, "
                    "score REAL NOT NULL, freq INTEGER NOT NULL DEFAULT 1, ts TEXT, UNIQUE(env_id, action_id))")
        con.execute("INSERT INTO pairs (env_id, action_id, score, freq) VALUES (1, 2, 7.0, 1)")
        con.commit()
        con.close()
        Store(self.root).close()
        rows = pv.load_pairs(self.root)
        self.assertEqual([(p["env_id"], p["action_id"], p["score"], p["throughput"]) for p in rows],
                         [(1, 2, 7.0, None)])

    def test_rf_os_11_12_published_line_carries_best_pair_throughput(self):
        self._pad()
        self._learn("shared intent act", 4, 100.0)
        self._learn("shared intent act", 9, 5000.0)   # same action id, replaced by the better pair
        out = rc.recommend(self.root, env_latent=_vec(1.0), min_samples=1)
        self.assertTrue(out["active"])
        rec = [r for r in out["recommendations"] if r["score"] == 9.0][0]
        self.assertEqual(rec["throughput"], 5000.0)
        with open(rc.recommendations_path(self.root), encoding="utf-8") as fh:
            lines = json.load(fh)["lines"]
        self.assertIn(5000.0, [l.get("throughput") for l in lines])

    def test_rf_os_12_legacy_pair_publishes_no_throughput_key(self):
        self._pad()
        self._learn("legacy act", 6, None)
        rc.recommend(self.root, env_latent=_vec(1.0), min_samples=1)
        with open(rc.recommendations_path(self.root), encoding="utf-8") as fh:
            lines = json.load(fh)["lines"]
        legacy = [l for l in lines if l["score"] == 6.0]
        self.assertTrue(legacy)
        self.assertNotIn("throughput", legacy[0])

    def test_rf_os_09_cli_and_worker_wire_throughput(self):
        self.assertEqual(rc._cli_argv(["--record-turn", "--throughput", "2048"])["throughput"], 2048.0)
        self.assertIsNone(rc._cli_argv(["--throughput", "abc"])["throughput"])
        self.assertEqual(worker._request_to_opts({"op": "record-turn", "throughput": 7})["throughput"], 7)


class MigrationRaceTest(unittest.TestCase):
    """RF-OS-10: two workers opening a legacy DB at once must both survive the ALTER TABLE."""

    def test_rf_os_10_duplicate_column_from_a_concurrent_migrator_is_tolerated(self):
        root = tempfile.mkdtemp(prefix="tp-race-")
        try:
            Store(root).close()                       # first opener migrates
            store = Store(root)
            # Simulate the loser of the race: the column "was absent" when it looked, present when it ALTERs.
            real = store._columns
            store._columns = lambda conn, table: set() if table == "pairs" else real(conn, table)
            store._migrate()                          # must not raise "duplicate column name"
            store.close()
        finally:
            shutil.rmtree(root, ignore_errors=True)


if __name__ == "__main__":
    unittest.main()
