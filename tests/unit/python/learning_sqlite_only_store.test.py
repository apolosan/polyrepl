"""tests/unit/python/learning_sqlite_only_store.test.py

RF-3109 (+ RF-2001 / RF-2002 / RF-2004 / RF-2019 regression net): `.agent/learning/learning.sqlite` is the
ONLY store of the unsupervised learner. Every turn persists its environment, action (latent + zstd body)
and pair in SQLite; no universe/pair JSONL file is ever written or read, whatever the retired
`__polyrepl_bodies_enabled__` key says, and stray legacy JSONL files on disk are inert.
"""
import glob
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

from learning import pairs as pv          # noqa: E402
from learning import recommend as rc      # noqa: E402
from learning import universes as uni     # noqa: E402
from learning.store import Store          # noqa: E402

LEGACY_FILES = ("action_universe.jsonl", "env_universe.jsonl", "pairs.jsonl")
FLAGS = ("absent", False, True)


def lat(i):
    """A distinct, deterministic latent per index (keeps kNN geometry meaningful)."""
    return [((i * 7 + j * 3) % 11) / 11.0 for j in range(uni.LATENT_DIM)]


class _Root(unittest.TestCase):
    flag = "absent"

    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="sqlite-only-")
        if self.flag != "absent":
            os.makedirs(os.path.join(self.root, ".agent"), exist_ok=True)
            with open(os.path.join(self.root, ".agent", "polyrepl-state.json"), "w", encoding="utf-8") as fh:
                json.dump({"__polyrepl_bodies_enabled__": self.flag}, fh)

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def _turn(self, i, score=5):
        out = rc.learn_turn(self.root, f"environment {i}", f"action {i}", score, env_latent=lat(i), action_latent=lat(i + 100))
        self.assertTrue(out["pair"]["ok"], out)
        return out

    def _jsonl_files(self):
        found = glob.glob(os.path.join(self.root, "**", "*.jsonl"), recursive=True)
        return sorted(os.path.relpath(p, self.root) for p in found if not p.endswith(("telemetry.jsonl", "telemetry.jsonl.1")))

    def _sql(self, query):
        c = sqlite3.connect(os.path.join(self.root, ".agent", "learning", "learning.sqlite"))
        try:
            return c.execute(query).fetchall()
        finally:
            c.close()

    def _plant_legacy_jsonl(self):
        d = uni.learning_dir(self.root)
        os.makedirs(d, exist_ok=True)
        bogus = {"id": "deadbeef", "kind": "action", "text": "LEGACY GHOST", "latent": lat(999), "meta": {}}
        for name in LEGACY_FILES:
            with open(os.path.join(d, name), "w", encoding="utf-8") as fh:
                for _ in range(5):
                    fh.write(json.dumps(dict(bogus, env_id=1, action_id=2, score=9.0)) + "\n")
        with open(os.path.join(self.root, "pairs.jsonl"), "w", encoding="utf-8") as fh:
            fh.write(json.dumps({"env_id": 1, "action_id": 2, "score": 9.0}) + "\n")


def _for_each_flag(cls):
    """Run the scenario class once per value of the retired flag: it must make no difference."""
    for flag in FLAGS:
        name = f"{cls.__name__}_flag_{flag}"
        globals()[name] = type(name, (cls,), {"flag": flag})
    return None


class SqliteOnlyScenarios(_Root):
    def test_RF_3109_a_turn_never_writes_a_universe_or_pair_jsonl_file(self):
        for i in range(3):
            self._turn(i)
        self.assertEqual(self._jsonl_files(), [])

    def test_RF_3109_every_turn_lands_in_sqlite_vectors_bodies_and_pairs(self):
        for i in range(4):
            self._turn(i, score=i - 2)
        self.assertEqual(dict(self._sql("SELECT kind, COUNT(*) FROM vectors GROUP BY kind")), {"action": 4, "environment": 4})
        self.assertEqual(self._sql("SELECT COUNT(*) FROM bodies"), [(8,)])
        self.assertEqual(sorted(r[0] for r in self._sql("SELECT score FROM pairs")), [-2.0, -1.0, 0.0, 1.0])

    def test_RF_3109_stray_legacy_jsonl_files_are_never_read(self):
        self._plant_legacy_jsonl()
        for i in range(3):
            self._turn(i)
        self.assertEqual(uni.counts(self.root), {"action": 3, "environment": 3, "pairs": 3})
        texts = [row["text"] for row in uni.load_action_universe(self.root)]
        self.assertNotIn("LEGACY GHOST", texts)
        self.assertEqual(sorted(texts), ["action 0", "action 1", "action 2"])

    def test_RF_3109_the_readers_return_the_sql_bodies_and_ids_joinable_to_pairs(self):
        for i in range(3):
            self._turn(i)
        env_ids = {row["id"] for row in uni.load_env_universe(self.root)}
        act_ids = {row["id"] for row in uni.load_action_universe(self.root)}
        for pair in pv.load_pairs(self.root):
            self.assertIn(pair["env_id"], env_ids)
            self.assertIn(pair["action_id"], act_ids)
        self.assertEqual(sorted(r["text"] for r in uni.load_env_universe(self.root)),
                         ["environment 0", "environment 1", "environment 2"])

    def test_RF_3109_append_pair_is_a_plain_sql_write_with_no_cutover_bookkeeping(self):
        store = Store(self.root)
        try:
            for i in range(120):
                pv.append_pair(store, env_id=i + 1, action_id=i + 10_001, score=(i % 21) - 10)
        finally:
            store.close()
        self.assertEqual(self._sql("SELECT COUNT(*) FROM pairs"), [(120,)])
        self.assertEqual(self._sql("SELECT key FROM meta WHERE key IN ('sql_write_success_count','pairs_cutover_done')"), [])
        self.assertEqual(self._jsonl_files(), [])

    def test_RF_3109_a_repeated_pair_is_counted_once(self):
        self._turn(1)
        self._turn(1)
        self.assertEqual(pv.pair_count(self.root), 1)

    def test_RF_3109_an_empty_project_reads_as_empty_without_creating_the_store(self):
        self.assertEqual(uni.counts(self.root), {"action": 0, "environment": 0, "pairs": 0})
        self.assertFalse(os.path.exists(os.path.join(self.root, ".agent", "learning", "learning.sqlite")))

    def test_RF_3109_a_failed_pair_insert_raises_persists_nothing_and_leaves_the_store_usable(self):
        store = Store(self.root)
        real = store.conn

        class FailingInsert:
            def __init__(self, conn):
                self._conn = conn

            def execute(self, sql, *args, **kwargs):
                if "INTO pairs" in sql:
                    raise RuntimeError("simulated pairs insert failure")
                return self._conn.execute(sql, *args, **kwargs)

            def __getattr__(self, name):
                return getattr(self._conn, name)

        try:
            pv.append_pair(store, env_id=1, action_id=2, score=3)
            store.conn = FailingInsert(real)
            with self.assertRaises(RuntimeError):
                pv.append_pair(store, env_id=5, action_id=6, score=4)
            store.conn = real
            pv.append_pair(store, env_id=7, action_id=8, score=5)
        finally:
            store.conn = real
            store.close()
        self.assertEqual(sorted((p["env_id"], p["action_id"]) for p in pv.load_pairs(self.root)), [(1, 2), (7, 8)])

    # ---- regression net (green before and after) ----

    def test_RF_2019_the_content_addressed_id_is_stable_and_idempotent(self):
        a, b = self._turn(7), self._turn(7)
        self.assertEqual(a["action"]["id"], b["action"]["id"])
        self.assertEqual(self._sql("SELECT COUNT(*) FROM vectors WHERE kind='action'"), [(1,)])

    def test_RF_2001_unicode_narratives_round_trip_through_the_zstd_bodies(self):
        text = "ação ✓ 🚀 日本 — \"quotes\" \\ backslash\nnew line"
        out = rc.learn_turn(self.root, "env ç", text, 3, env_latent=lat(1), action_latent=lat(2))
        self.assertTrue(out["pair"]["ok"])
        self.assertIn(text, [row["text"] for row in uni.load_action_universe(self.root)])

    def test_RNF_2003_a_narrative_is_stored_capped_at_2000_chars_on_both_universes(self):
        out = rc.learn_turn(self.root, "e" * 5000, "a" * 5000, 1, env_latent=lat(1), action_latent=lat(2))
        self.assertTrue(out["pair"]["ok"], out)
        self.assertEqual([len(r["text"]) for r in uni.load_env_universe(self.root)], [2000])
        self.assertEqual([len(r["text"]) for r in uni.load_action_universe(self.root)], [2000])


_for_each_flag(SqliteOnlyScenarios)
del SqliteOnlyScenarios


class TestRecommenderOnSqliteOnly(_Root):
    def test_RF_3109_the_recommender_activates_above_the_floor_from_sqlite_alone(self):
        self._plant_legacy_jsonl()
        for i in range(25):
            self._turn(i, score=(i % 9) - 2)
        out = rc.recommend(self.root, env_latent=lat(3), top_k=3)
        self.assertTrue(out.get("active"), out)
        texts = [r.get("text") for r in out.get("recommendations") or []]
        self.assertTrue(texts)
        self.assertTrue(all(t and t.startswith("action ") for t in texts), texts)
        self.assertNotIn("LEGACY GHOST", texts)


if __name__ == "__main__":
    unittest.main(verbosity=2)
