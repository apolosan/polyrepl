"""RF-785/RF-786/RF-787 + RNF-813/814: learner recommendation mode `knn` vs `xmeans`.

RF-785: mode knob — default `xmeans`, alias `x-means` normalized, invalid/corrupt -> `xmeans`.
RF-786: mode `knn` — X-Means is NEVER invoked (structural: clusters == 0); candidates are the
        usable environment latents; ordering is (-cosine similarity, -score, -freq, -ts);
        intent grouping (RF-2007/2008), top_k and the min-samples floor are honored.
RF-787: mode `xmeans` (default) — pipeline unchanged, final ordering similarity-first
        (amends the score-first clause per the 2026-09-28 user instruction in REQUIREMENTS).
RNF-813: knn ranking completes in < 1500 ms (no clustering in the path).
RNF-814: absent/invalid/corrupt knob degrades to `xmeans` without raising.
"""
import json
import os
import shutil
import sys
import tempfile
import unittest
from unittest import mock

_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path:
    sys.path.insert(0, _PY)

from learning import pairs as pv, universes as uni, recommend as rc  # noqa: E402
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from learning_fixtures import seed_action, seed_env, seed_pair  # noqa: E402  RF-3109

MODE_KEY = "__polyrepl_learning_mode__"
Q = [1.0] + [0.0] * 47                 # query environment latent
NEAR = [0.6, 0.8] + [0.0] * 46         # cosine 0.6 with Q
ORTH = [0.0, 0.0, 1.0] + [0.0] * 45    # cosine 0.0 with Q


def write_mode(root, value=None, corrupt=False):
    os.makedirs(os.path.join(root, ".agent"), exist_ok=True)
    path = os.path.join(root, ".agent", "polyrepl-state.json")
    if corrupt:
        with open(path, "w", encoding="utf-8") as fh:
            fh.write("{not valid json")
        return
    state = {}
    if os.path.exists(path):
        try:
            with open(path, encoding="utf-8") as fh:
                state = json.load(fh)
        except Exception:
            state = {}
    if value is None:
        state.pop(MODE_KEY, None)
    else:
        state[MODE_KEY] = value
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(state, fh)


def add_pair(root, env_lat, score, tag):
    env = seed_env(root, "environment %s" % tag, latent=env_lat)
    act = seed_action(root, "%s artifact" % tag, latent=[float(score)] * 48)
    seed_pair(root, env_id=env["id"], action_id=act["id"], score=score)
    return env, act


class TempRoot(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="mode-knn-")

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)


class TestModeKnob(TempRoot):
    """RF-785 / RNF-814."""

    def test_RF_785_default_mode_is_xmeans_when_knob_absent(self):
        self.assertEqual(rc.resolve_mode(self.root), "xmeans")

    def test_RF_785_knn_is_read_from_the_state_file(self):
        write_mode(self.root, "knn")
        self.assertEqual(rc.resolve_mode(self.root), "knn")

    def test_RF_785_hyphen_alias_and_case_normalize_to_canonical_ids(self):
        write_mode(self.root, "x-means")
        self.assertEqual(rc.resolve_mode(self.root), "xmeans")
        write_mode(self.root, "KNN")
        self.assertEqual(rc.resolve_mode(self.root), "knn")

    def test_RNF_814_invalid_value_or_corrupt_state_degrades_to_xmeans(self):
        write_mode(self.root, "dbscan")
        self.assertEqual(rc.resolve_mode(self.root), "xmeans")
        write_mode(self.root, corrupt=True)
        self.assertEqual(rc.resolve_mode(self.root), "xmeans")


class TestKnnMode(TempRoot):
    """RF-786 / RNF-813."""

    def setUp(self):
        super().setUp()
        write_mode(self.root, "knn")
        # sims with Q: deploy 1.0 (score 3.0) | audit 0.6 (score 9.0)
        #               search/trace/compile 0.0 (scores 9.5 / 1.0 / 0.5)
        add_pair(self.root, Q, 3.0, "deploy")
        add_pair(self.root, NEAR, 9.0, "audit")
        add_pair(self.root, ORTH, 9.5, "search")
        add_pair(self.root, ORTH, 1.0, "trace")
        add_pair(self.root, [0.0, 1.0] + [0.0] * 46, 0.5, "compile")

    def test_RF_786_knn_ranks_similarity_before_score(self):
        out = rc.recommend(self.root, env_latent=list(Q), top_k=5, min_samples=5)
        self.assertTrue(out["active"], out.get("reason"))
        self.assertEqual(out["mode"], "knn")
        scores = [r["score"] for r in out["recommendations"]]
        # similarity 1.0 and 0.6 must outrank the sim-0.0 pair scored 9.5;
        # within the sim-0.0 tie the order falls back to score descending.
        self.assertEqual(scores, [3.0, 9.0, 9.5, 1.0, 0.5], scores)

    def test_RF_786_knn_never_invokes_xmeans(self):
        with mock.patch.object(rc.kx, "xmeans",
                               side_effect=AssertionError("clustering must not run in knn mode")):
            out = rc.recommend(self.root, env_latent=list(Q), top_k=3, min_samples=5)
        self.assertTrue(out["active"], out.get("reason"))
        self.assertEqual(out["clusters"], 0)
        self.assertIsNone(out["cluster_id"])

    def test_RF_786_knn_honors_top_k_with_sequential_ranks(self):
        out = rc.recommend(self.root, env_latent=list(Q), top_k=2, min_samples=5)
        recs = out["recommendations"]
        self.assertEqual(len(recs), 2, recs)
        self.assertEqual([r["rank"] for r in recs], [1, 2])
        self.assertEqual([r["score"] for r in recs], [3.0, 9.0])

    def test_RNF_813_knn_ranking_completes_under_1500ms(self):
        out = rc.recommend(self.root, env_latent=list(Q), top_k=3, min_samples=5)
        self.assertTrue(out["active"], out.get("reason"))
        self.assertLess(out["runtime_ms"], 1500.0, out.get("runtime_ms"))

    def test_RF_786_knn_respects_the_min_samples_floor(self):
        root = tempfile.mkdtemp(prefix="mode-knn-floor-")
        try:
            write_mode(root, "knn")
            for i in range(3):
                add_pair(root, Q, float(i), "filler%d" % i)
            out = rc.recommend(root, env_latent=list(Q), top_k=3, min_samples=5)
            self.assertFalse(out["active"])
            self.assertEqual(out["reason"], "below-floor")
            self.assertEqual(out["recommendations"], [])
        finally:
            shutil.rmtree(root, ignore_errors=True)


class TestXmeansSimilarityFirst(TempRoot):
    """RF-787 (default mode, no knob written)."""

    def test_RF_787_nearest_environment_outranks_a_higher_score(self):
        add_pair(self.root, Q, 3.0, "deploy")       # sim 1.0, low score
        add_pair(self.root, NEAR, 9.0, "audit")     # sim 0.6, high score
        for i, tag in enumerate(("search", "trace", "compile", "profile")):
            add_pair(self.root, ORTH, 9.9 - i, tag)  # sim 0.0, highest scores
        out = rc.recommend(self.root, env_latent=list(Q), top_k=5, min_samples=5)
        self.assertTrue(out["active"], out.get("reason"))
        self.assertEqual(out["mode"], "xmeans")
        self.assertGreaterEqual(out["clusters"], 1)
        self.assertEqual(out["recommendations"][0]["score"], 3.0,
                         "similarity-first: nearest env must win over score 9.0/9.9")

    def test_RF_787_equal_similarity_falls_back_to_score_descending(self):
        seed = ((9.0, "deploy"), (7.0, "audit"), (5.0, "search"), (3.0, "trace"), (1.0, "compile"))
        for score, tag in seed:
            add_pair(self.root, Q, score, tag)      # identical latents -> tied similarity
        out = rc.recommend(self.root, env_latent=list(Q), top_k=3, min_samples=5)
        self.assertTrue(out["active"], out.get("reason"))
        self.assertEqual([r["score"] for r in out["recommendations"]], [9.0, 7.0, 5.0])


if __name__ == "__main__":
    unittest.main()
