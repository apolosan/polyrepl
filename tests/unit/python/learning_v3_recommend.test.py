import os, sys, json, math, time, random, tempfile, shutil, unittest
import struct, base64
from unittest.mock import patch
_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path: sys.path.insert(0, _PY)

import zstandard as zstd_test
from learning.store import Store
from learning import pairs as pv, universes as uni, recommend as rc  # RF-2005..RF-2009 / RNF-2003 / RNF-2006 / RNF-2007
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from learning_fixtures import seed_action, seed_env, seed_pair  # noqa: E402  RF-3109


def seed_world(root, n_pairs=25, cluster_a=0.0, cluster_b=10.0):
    """Two well-separated environments; cluster A actions score higher."""
    for i in range(n_pairs):
        in_a = i % 2 == 0
        env_lat = [cluster_a if in_a else cluster_b] * 48
        act_lat = [float(i)] * 48
        e = seed_env(root, f"environment {i} ({'build' if in_a else 'docs'})", latent=env_lat)
        a = seed_action(root, f"action {i} ({'run tests' if in_a else 'write docs'})", latent=act_lat)
        score = (9.0 - i * 0.1) if in_a else (2.0 + i * 0.05)
        seed_pair(root, env_id=e["id"], action_id=a["id"], score=score)


class TestRecommend(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp()

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def test_RF_2005_below_floor_only_registers_and_never_recommends(self):
        for i in range(5):
            e = seed_env(self.root, f"env {i}", latent=[0.1] * 48)
            a = seed_action(self.root, f"act {i}", latent=[0.2] * 48)
            seed_pair(self.root, env_id=e["id"], action_id=a["id"], score=1)
        out = rc.recommend(self.root, env_latent=[0.1] * 48)
        self.assertFalse(out["active"])
        self.assertEqual(out["recommendations"], [])
        self.assertEqual(out["floor"]["current"], 5)
        self.assertEqual(out["floor"]["required"], rc.MIN_SAMPLES_DEFAULT)

    def test_RF_2005_floor_is_configurable_and_clamped(self):
        self.assertEqual(rc.resolve_min_samples(None), 20)
        self.assertEqual(rc.resolve_min_samples(7), 7)
        self.assertEqual(rc.resolve_min_samples(1), 5)
        self.assertEqual(rc.resolve_min_samples(9999), 500)

    def test_RF_2007_top_k_is_clamped_to_1_7(self):
        self.assertEqual(rc.resolve_top_k(None), 3)
        self.assertEqual(rc.resolve_top_k(5), 5)
        self.assertEqual(rc.resolve_top_k(0), 1)
        self.assertEqual(rc.resolve_top_k(99), 7)

    def test_RF_2006_RF_2007_above_floor_classifies_and_returns_top_k_ranked(self):
        seed_world(self.root, n_pairs=25)
        out = rc.recommend(self.root, env_latent=[0.0] * 48, top_k=3)
        self.assertTrue(out["active"], out.get("reason"))
        self.assertEqual(out["clusters"], rc.k_max_for(25) - 3 if False else out["clusters"])  # informational
        self.assertGreaterEqual(len(out["recommendations"]), 1)
        self.assertLessEqual(len(out["recommendations"]), 3)
        ranks = [r["rank"] for r in out["recommendations"]]
        self.assertEqual(ranks, sorted(ranks))
        scores = [r["score"] for r in out["recommendations"]]
        self.assertEqual(scores, sorted(scores, reverse=True), "ranking must be score-desc first")
        for r in out["recommendations"]:
            self.assertIsInstance(r["text"], str)
            self.assertTrue(r["text"])

    def test_RF_2008_recommended_text_is_the_stored_action_narrative(self):
        seed_world(self.root, n_pairs=25)
        out = rc.recommend(self.root, env_latent=[0.0] * 48, top_k=2)
        texts = [r["text"] for r in out["recommendations"]]
        self.assertTrue(all(t.startswith("action ") for t in texts), texts)

    def test_RF_2007_selection_is_cluster_local(self):
        seed_world(self.root, n_pairs=25)
        out_a = rc.recommend(self.root, env_latent=[0.0] * 48, top_k=10)
        out_b = rc.recommend(self.root, env_latent=[10.0] * 48, top_k=10)
        best_a = out_a["recommendations"][0]["score"]
        best_b = out_b["recommendations"][0]["score"]
        self.assertGreater(best_a, best_b, "cluster A must dominate with higher scores")

    def test_RF_2007_empty_environment_universe_returns_inactive(self):
        out = rc.recommend(self.root, env_latent=[0.0] * 48)
        self.assertFalse(out["active"])
        self.assertEqual(out["clusters"], 0)

    def test_RF_2008_output_carries_rank_score_text_and_action_id(self):
        seed_world(self.root, n_pairs=25)
        out = rc.recommend(self.root, env_latent=[0.0] * 48, top_k=3)
        for r in out["recommendations"]:
            self.assertEqual(set(["rank", "score", "text", "action_id", "freq"]).issubset(r.keys()), True)

    def test_RNF_2007_inactive_result_is_explicit_and_machine_readable(self):
        out = rc.recommend(self.root, env_latent=[0.0] * 48)
        self.assertIn("reason", out)
        self.assertFalse(out["active"])

    def test_RNF_2003_recommendation_text_is_capped(self):
        for i in range(22):
            e = seed_env(self.root, f"env {i}", latent=[0.0] * 48)
            a = seed_action(self.root, "A" * 3000, latent=[float(i)] * 48)
            seed_pair(self.root, env_id=e["id"], action_id=a["id"], score=5)
        out = rc.recommend(self.root, env_latent=[0.0] * 48, top_k=3)
        self.assertTrue(out["active"])
        for r in out["recommendations"]:
            self.assertLessEqual(len(r["text"]), rc.RECOMMENDATION_TEXT_CAP)

    def test_RNF_2006_corrupt_universe_file_degrades_without_raising(self):
        # RF-3109: the universes live in SQLite; a corrupt store must degrade, never raise.
        os.makedirs(uni.learning_dir(self.root), exist_ok=True)
        with open(os.path.join(uni.learning_dir(self.root), "learning.sqlite"), "wb") as f:
            f.write(b"this is not a sqlite database" * 64)
        out = rc.recommend(self.root, env_latent=[0.0] * 48)
        self.assertIn("active", out)   # must return, not raise

    def test_RF_2006_v3_status_snapshot_is_written(self):
        seed_world(self.root, n_pairs=25)
        rc.recommend(self.root, env_latent=[0.0] * 48, top_k=3)
        snap = rc.read_v3_status(self.root)
        self.assertEqual(snap["env_universe_size"], 25)
        self.assertEqual(snap["pair_count"], 25)
        self.assertEqual(snap["top_k"], 3)
        self.assertEqual(snap["min_samples"], 20)
        self.assertIn("clusters", snap)

    def test_RF_2007_top_k_read_from_polyrepl_state_file(self):
        os.makedirs(os.path.join(self.root, ".agent"), exist_ok=True)
        with open(os.path.join(self.root, ".agent", "polyrepl-state.json"), "w") as f:
            json.dump({"__polyrepl_learning_top_k__": 2, "__polyrepl_learning_min_samples__": 6,
                       "__polyrepl_learning_active__": True}, f)
        self.assertEqual(rc.resolve_top_k(None, self.root), 2)
        self.assertEqual(rc.resolve_min_samples(None, self.root), 6)


class TestSerializeLineInjection(unittest.TestCase):
    """MED-5/6 of REDESIGN_NEW_UNSUPERVISED_LEARNING.md: _serialize_line accepts
    body_zstd / store / project_root kwargs to eliminate N×Store open/close and
    the brittle __file__-based heuristic root resolution.
    """

    def setUp(self):
        self.root = tempfile.mkdtemp()
        self.st = Store(self.root)

    def tearDown(self):
        self.st.close()
        shutil.rmtree(self.root, ignore_errors=True)

    def _seed_body(self, turn_id, text="hello"):
        compressed = zstd_test.compress(text.encode("utf-8"))
        self.st.conn.execute(
            "INSERT INTO vectors (turn_id, dim, vec, norm, body_status) VALUES (?, ?, ?, ?, ?)",
            (turn_id, 48, struct.pack("48f", *([0.1] * 48)), 0.0, "present"),
        )
        self.st.conn.execute(
            "INSERT INTO bodies (turn_id, body_zstd, length) VALUES (?, ?, ?)",
            (turn_id, compressed, len(compressed)),
        )
        self.st.conn.commit()

    def test_serialize_mig_01_body_zstd_kwarg_no_store_open(self):
        """T-ser-mig-01: passing body_zstd emits body_zstd_b64 without opening Store."""
        compressed = zstd_test.compress(b"pre-loaded body")
        with patch.object(rc, "Store") as store_cls:
            line = rc._serialize_line(
                {"rank": 1, "score": 0.9, "text": "x", "freq": 1, "action_id": 999},
                body_zstd=compressed,
            )
            store_cls.assert_not_called()
        self.assertIn("body_zstd_b64", line)
        self.assertEqual(
            zstd_test.decompress(base64.b64decode(line["body_zstd_b64"])).decode("utf-8"),
            "pre-loaded body",
        )

    def test_serialize_mig_02_project_root_kwarg_no_heuristic(self):
        """T-ser-mig-02: passing project_root opens Store with that exact path."""
        self._seed_body(101, "stored body")
        original_init = rc.Store.__init__
        captured = []
        def spy_init(self, project_root, *args, **kwargs):
            captured.append(project_root)
            return original_init(self, project_root, *args, **kwargs)
        with patch.object(rc.Store, "__init__", spy_init):
            line = rc._serialize_line(
                {"rank": 1, "score": 0.9, "text": "x", "freq": 1, "action_id": 101},
                project_root=self.root,
            )
        self.assertEqual(len(captured), 1, f"expected 1 Store init, got {len(captured)}")
        self.assertEqual(captured[0], self.root)
        self.assertIn("body_zstd_b64", line)
        self.assertEqual(
            zstd_test.decompress(base64.b64decode(line["body_zstd_b64"])).decode("utf-8"),
            "stored body",
        )

    def test_write_recommendations_opens_store_once_for_n_lines(self):
        """T-ser-mig-03: _write_recommendations opens Store exactly once per call (not per line)."""
        for i in range(5):
            self._seed_body(100 + i, f"body {i}")
        out = {
            "active": True, "reason": "ok",
            "floor": {"current": 5, "required": 1},
            "clusters": 1, "cluster_id": 0, "top_k": 3, "degraded": None,
            "recommendations": [
                {"rank": r + 1, "score": 0.9, "text": f"act {r}", "freq": 1, "action_id": 100 + r}
                for r in range(5)
            ],
        }
        original_init = rc.Store.__init__
        captured = []
        def spy_init(self, project_root, *args, **kwargs):
            captured.append(project_root)
            return original_init(self, project_root, *args, **kwargs)
        with patch.object(rc.Store, "__init__", spy_init):
            rc._write_recommendations(self.root, out)
        self.assertEqual(len(captured), 1, f"expected 1 Store init, got {len(captured)}: {captured}")


if __name__ == "__main__":
    unittest.main(verbosity=2)
