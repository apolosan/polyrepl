"""RF-2001 / RF-2002 / RF-2004 / RF-2006 / RF-2007 / RF-2016 / RNF-2006 / RNF-2011.

SQL read projection for the v3 learner: the write side became SQL-authoritative when
`__polyrepl_bodies_enabled__` was rolled out to true, but every reader kept reading JSONL, so
ACTION_UNIVERSE / ENVIRONMENT_UNIVERSE / pairs always reported zero and the floor could never be
reached. These tests pin the symmetric read side (CQRS projection per storage mode).
"""
import json
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import unittest

_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path:
    sys.path.insert(0, _PY)

from learning import config as CFG
from learning import pairs as PV
from learning import recommend as RC
from learning import universes as UNI
from learning.store import Store

CWD = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))


def _flag(root, enabled):
    os.makedirs(os.path.join(root, ".agent"), exist_ok=True)
    with open(os.path.join(root, ".agent", "polyrepl-state.json"), "w", encoding="utf-8") as fh:
        json.dump({"__polyrepl_bodies_enabled__": enabled}, fh)


class SqlProjectionCase(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="uni-sql-")
        self.store = Store(self.root)
        _flag(self.root, True)

    def tearDown(self):
        self.store.close()
        shutil.rmtree(self.root, ignore_errors=True)


class TestUniverseSqlProjection(SqlProjectionCase):
    def test_rf_2001_action_universe_reads_sql_rows_when_bodies_are_authoritative(self):
        """RF-2001: with bodies_enabled=true the SQL write must be visible to load_action_universe."""
        tid = UNI.write(self.store, kind="action", text="load csv and fillna status", latent=[0.25] * 48)
        self.store.conn.commit()
        rows = UNI.load_action_universe(self.root)
        self.assertEqual([r["id"] for r in rows], [tid])
        self.assertEqual(rows[0]["kind"], "action")
        self.assertEqual(rows[0]["text"], "load csv and fillna status")

    def test_rf_2002_kind_separates_the_two_universes(self):
        """RF-2002: an environment row must never leak into the ACTION_UNIVERSE (and vice versa)."""
        env_tid = UNI.write(self.store, kind="environment", text="situation narrative", latent=[0.1] * 48)
        act_tid = UNI.write(self.store, kind="action", text="context narrative", latent=[0.2] * 48)
        self.store.conn.commit()
        envs = UNI.load_env_universe(self.root)
        acts = UNI.load_action_universe(self.root)
        self.assertEqual([r["id"] for r in envs], [env_tid])
        self.assertEqual([r["id"] for r in acts], [act_tid])

    def test_rf_2001_latent_round_trip_preserves_dimension_and_precision(self):
        """RF-2001: the latent must survive the SQL float32 round trip (clustering depends on it)."""
        latent = [round(i / 100.0, 3) for i in range(48)]
        tid = UNI.write(self.store, kind="environment", text="env", latent=latent)
        self.store.conn.commit()
        row = UNI.load_env_universe(self.root)[0]
        self.assertEqual(row["id"], tid)
        self.assertEqual(len(row["latent"]), 48)
        for got, want in zip(row["latent"], latent):
            self.assertAlmostEqual(got, want, places=5)

    def test_rnf_2006_missing_store_degrades_without_side_effects(self):
        """RNF-2006: no DB => empty universes, no exception and no DB created by a read."""
        empty = tempfile.mkdtemp(prefix="uni-empty-")
        try:
            _flag(empty, True)
            self.assertEqual(UNI.load_env_universe(empty), [])
            self.assertEqual(UNI.load_action_universe(empty), [])
            self.assertEqual(PV.load_pairs(empty), [])
            self.assertFalse(os.path.exists(os.path.join(empty, ".agent", "learning", "learning.sqlite")))
        finally:
            shutil.rmtree(empty, ignore_errors=True)


class TestPairReadSymmetry(SqlProjectionCase):
    def test_rf_2004_load_pairs_sees_pairs_appended_by_the_writer(self):
        """RF-2004: append_pair -> load_pairs must round-trip (the floor counts these)."""
        env = UNI.write(self.store, kind="environment", text="env", latent=[0.1] * 48)
        act = UNI.write(self.store, kind="action", text="act", latent=[0.2] * 48)
        PV.append_pair(self.store, env_id=env, action_id=act, score=6.0)
        pairs = PV.load_pairs(self.root)
        self.assertEqual(len(pairs), 1)
        self.assertEqual((int(pairs[0]["env_id"]), int(pairs[0]["action_id"])), (env, act))
        self.assertEqual(float(pairs[0]["score"]), 6.0)

    def test_rf_2004_sql_pairs_are_read_even_after_the_jsonl_cutover(self):
        """RF-2004: after pairs_cutover_done the JSONL half stops; the SQL half must still be read."""
        env = UNI.write(self.store, kind="environment", text="env", latent=[0.1] * 48)
        act = UNI.write(self.store, kind="action", text="act", latent=[0.2] * 48)
        self.store.conn.execute("INSERT INTO meta (key, value) VALUES ('pairs_cutover_done', '1')")
        self.store.conn.commit()
        PV.append_pair(self.store, env_id=env, action_id=act, score=3.0)
        self.assertFalse(os.path.exists(os.path.join(self.root, "pairs.jsonl")))
        pairs = PV.load_pairs(self.root)
        self.assertEqual(len(pairs), 1)
        self.assertEqual(float(pairs[0]["score"]), 3.0)

    def test_rf_2004_the_same_pair_mirrored_in_both_stores_is_counted_once(self):
        """RF-2004: a pair mirrored in JSONL and SQL must not inflate the floor progress."""
        env = UNI.write(self.store, kind="environment", text="env", latent=[0.1] * 48)
        act = UNI.write(self.store, kind="action", text="act", latent=[0.2] * 48)
        PV.append_pair(self.store, env_id=env, action_id=act, score=4.0)
        row = PV.load_pairs(self.root)
        self.assertEqual(len(row), 1, "the same (env_id, action_id) must not be counted twice")

    def test_rf_2004_the_append_only_log_counts_every_recorded_pair(self):
        """RF-2004: `record_pair` appends; repeated pairs of the same key keep counting (K17/K18)."""
        env = "env-hash"
        act = "action-hash"
        for _ in range(6):
            out = PV.record_pair(self.root, env_id=env, action_id=act, score=9.0)
            self.assertTrue(out["ok"], out)
        self.assertEqual(len(PV.load_pairs(self.root)), 6)


class TestRecommendUsesTheSqlUniverse(SqlProjectionCase):
    def test_rf_2006_at_the_floor_the_engine_recommends_the_stored_action_text(self):
        """RF-2006/RF-2007: with the SQL universe visible the engine clusters and recommends."""
        env_ids, act_ids = [], []
        for i in range(5):
            env_ids.append(UNI.write(self.store, kind="environment", text="environment %d" % i, latent=[0.1 * (i + 1)] + [0.0] * 47))
            act_ids.append(UNI.write(self.store, kind="action", text="action body %d" % i, latent=[0.2] * 48))
            PV.append_pair(self.store, env_id=env_ids[-1], action_id=act_ids[-1], score=float(i + 1))
        self.store.conn.commit()
        out = RC.recommend(self.root, env_latent=[0.1] + [0.0] * 47, min_samples=5, top_k=3)
        self.assertGreaterEqual(out["clusters"], 1, "SQL environment universe must be clusterable")
        self.assertTrue(out["active"], "floor reached => active recommendations: %s" % out)
        self.assertTrue(out["recommendations"])
        self.assertTrue(out["recommendations"][0]["text"].startswith("action body"))


class TestConfigPersistence(SqlProjectionCase):
    def test_rf_2016_a_crash_mid_write_cannot_corrupt_the_persisted_config(self):
        """RF-2016: the config write must be atomic — a failed write keeps the previous document."""
        path = os.path.join(self.root, ".agent", "learning", "config.json")
        os.makedirs(os.path.dirname(path), exist_ok=True)
        previous = {"auto_consolidate": True, "sentinel": "keep-me"}
        with open(path, "w", encoding="utf-8") as fh:
            json.dump(previous, fh, indent=2, sort_keys=True)
        original = CFG.json.dump

        def explode(_obj, fh, *args, **kwargs):
            fh.write('{"partially')
            raise RuntimeError("disk full (injected)")

        CFG.json.dump = explode
        try:
            with self.assertRaises(RuntimeError):
                CFG.ensure(self.root)
        finally:
            CFG.json.dump = original
        with open(path, encoding="utf-8") as fh:
            survived = json.load(fh)
        self.assertEqual(survived, previous, "an interrupted write must leave the previous config intact")

    def test_rf_2016_a_reader_repairs_the_merged_key_view_without_rewriting_the_file(self):
        """RF-2016: a corrupted document must not hide the derived schema from readers.

        `learning_config.test.py` (RF-532) pins "config must not be rewritten", so the repair is
        VIEW-level: `ensure()`/`read()` merge the derived defaults over whatever was stored. The
        merged legacy key survives (additive contract) but can no longer mask `config_version`.
        """
        d = os.path.join(self.root, ".agent", "learning")
        os.makedirs(d, exist_ok=True)
        path = os.path.join(d, "config.json")
        corrupted = '{"config_versionaudit_max_error_rate": 0.3, "min_cluster": 3}'
        with open(path, "w", encoding="utf-8") as fh:
            fh.write(corrupted)
        cfg = CFG.ensure(self.root)
        self.assertEqual(cfg["config_version"], CFG._derived(0)["config_version"])
        self.assertGreaterEqual(cfg["min_cluster"], 12)
        self.assertEqual(CFG.read(self.root)["config_version"], CFG._derived(0)["config_version"])
        with open(path, encoding="utf-8") as fh:
            self.assertEqual(fh.read(), corrupted, "RF-532: an untouched config must not be rewritten")
        self.assertEqual([f for f in os.listdir(d) if f.endswith(".tmp")], [])

    def test_rf_2016_the_sanctioned_migration_rewrite_is_atomic_and_normalised(self):
        """RF-2016: the ONE sanctioned rewrite (v3 migration) persists the derived schema atomically."""
        d = os.path.join(self.root, ".agent", "learning")
        os.makedirs(d, exist_ok=True)
        path = os.path.join(d, "config.json")
        with open(path, "w", encoding="utf-8") as fh:
            fh.write('{"auto_consolidate": true, "config_versionaudit_max_error_rate": 0.3}')
        cfg = CFG.ensure(self.root)
        self.assertFalse(cfg["auto_consolidate"])
        self.assertTrue(cfg["v3_migrated"])
        with open(path, encoding="utf-8") as fh:
            stored = json.load(fh)
        self.assertIn("config_version", stored)
        self.assertTrue(stored["v3_migrated"])
        self.assertGreaterEqual(stored["min_cluster"], 12)
        self.assertEqual([f for f in os.listdir(d) if f.endswith(".tmp")], [])


if __name__ == "__main__":
    unittest.main(verbosity=2)
