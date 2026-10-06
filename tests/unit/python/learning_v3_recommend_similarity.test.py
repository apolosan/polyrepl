"""RF-2021 / RF-2022 / RF-2023 / RNF-2015: the similarity factor of every recommendation item.

User request: the [RECOMMENDED_ACTIONS] section must show, for each suggested action, the
similarity factor between the consulted element (the current [SITUATION] environment) and the
term returned by the k-NN search (or the X-Means cluster pass), rendered as
`-- Similarity: 0.9547`.

Contract pinned here:
  RF-2021  every published recommendation carries a finite `similarity` in [0, 1].
  RF-2022  that value IS the cosine similarity between the current environment latent and the
           latent of the stored environment row matched by the pair (k-NN semantics in `knn` mode,
           unchanged per-pair geometry in `xmeans` mode).
  RF-2023  the value reaches the read model: `.agent/learning/recommendations.json` exposes
           `similarity` rounded to 4 decimals, so the renderer never recomputes it.
  RNF-2015 degradation: absent/zero-norm/mismatched vectors yield 0.0 (never NaN, never an
           exception) and the entry is still published.
"""
import json
import math
import os
import shutil
import sys
import tempfile
import unittest

_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path:
    sys.path.insert(0, _PY)

from learning import pairs as pv      # noqa: E402
from learning import recommend as rc  # noqa: E402
from learning import universes as uni  # noqa: E402
from learning.store import Store       # noqa: E402

DIM = 48


def _vec(head, tail=0.0):
    """48-dim latent whose first two components are `head` and `tail`."""
    out = [0.0] * DIM
    out[0], out[1] = float(head), float(tail)
    return out


def _set_mode(root, mode):
    path = os.path.join(root, ".agent", "polyrepl-state.json")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    state = {}
    if os.path.exists(path):
        with open(path, encoding="utf-8") as fh:
            state = json.load(fh)
    state[rc.STATE_MODE] = mode
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(state, fh)


def _seed(root, rows):
    """Register one turn per (env_latent, action_text, score) and return action_id -> env_latent."""
    store = Store(root)
    try:
        for env_latent, action_text, score in rows:
            env_id = uni.write(store, kind="environment", text="env " + action_text, latent=env_latent)
            act_id = uni.write(store, kind="action", text=action_text, latent=_vec(0.1, 0.2))
            pv.append_pair(store, env_id=env_id, action_id=act_id, score=score, freq=1)
    finally:
        store.close()


class _Rooted(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="learn-sim-")

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)


class TestRecommendationSimilarity(_Rooted):
    """RF-2021/RF-2022: the published similarity is the k-NN cosine of the matched environment."""

    def setUp(self):
        super().setUp()
        _set_mode(self.root, "knn")
        _seed(self.root, [
            (_vec(1.0, 0.0), "action identical direction", 9.0),
            (_vec(0.6, 0.8), "action partial direction", 7.0),
            (_vec(0.0, 1.0), "action orthogonal direction", 5.0),
            (_vec(-1.0, 0.0), "padding anti aligned one", 2.0),
            (_vec(-1.0, 0.0), "padding anti aligned two", 1.0),
            (_vec(-1.0, 0.0), "padding anti aligned three", 1.0),
        ])
        self.out = rc.recommend(self.root, env_latent=_vec(1.0, 0.0), min_samples=1)
        self.recs = self.out["recommendations"]

    def test_RF_2021_every_recommendation_carries_a_finite_similarity(self):
        self.assertTrue(self.recs, "the seeded pairs must produce recommendations: %r" % (self.out,))
        for entry in self.recs:
            self.assertIn("similarity", entry, "entry without similarity: %r" % (entry,))
            value = entry["similarity"]
            self.assertIsInstance(value, float, "similarity must be a float: %r" % (value,))
            self.assertTrue(math.isfinite(value), "similarity must be finite: %r" % (value,))
            self.assertGreaterEqual(value, 0.0)
            self.assertLessEqual(value, 1.0)

    def test_RF_2022_similarity_is_the_cosine_to_the_matched_environment_row(self):
        got = {entry["text"]: entry["similarity"] for entry in self.recs}
        self.assertEqual(list(got)[:3], ["action identical direction", "action partial direction",
                                          "action orthogonal direction"],
                         "the three seeded directions must lead the ranking: %r" % (self.recs,))
        self.assertAlmostEqual(got["action identical direction"], 1.0, places=6)
        self.assertAlmostEqual(got["action partial direction"], 0.6, places=6)
        self.assertAlmostEqual(got["action orthogonal direction"], 0.0, places=6)

    def test_RF_2022_the_published_order_follows_descending_similarity(self):
        sims = [entry["similarity"] for entry in self.recs]
        self.assertEqual(sims, sorted(sims, reverse=True),
                         "similarity must lead the ranking: %r" % (sims,))
        self.assertAlmostEqual(sims[0], 1.0, places=6)

    def test_RF_2023_recommendations_json_exposes_the_similarity(self):
        with open(rc.recommendations_path(self.root), encoding="utf-8") as fh:
            payload = json.load(fh)
        lines = payload.get("lines") or []
        self.assertEqual(len(lines), len(self.recs),
                         "the read model must carry one line per recommendation")
        for line, entry in zip(lines, self.recs):
            self.assertIn("similarity", line, "read-model line without similarity: %r" % (line,))
            self.assertAlmostEqual(float(line["similarity"]), float(entry["similarity"]), places=6)

    def test_RF_2023_similarity_is_rounded_to_four_decimals_in_the_read_model(self):
        root = tempfile.mkdtemp(prefix="learn-sim-round-")
        try:
            _set_mode(root, "knn")
            _seed(root, [(_vec(1.0, 0.2), "action fine grained", 4.0)]
                  + [(_vec(-1.0, 0.0), "rounding padding %d" % i, 1.0) for i in range(5)])
            rc.recommend(root, env_latent=_vec(1.0, 0.0), min_samples=1)
            with open(rc.recommendations_path(root), encoding="utf-8") as fh:
                line = json.load(fh)["lines"][0]
            exact = 1.0 / math.sqrt(1.0 + 0.04)
            self.assertAlmostEqual(float(line["similarity"]), round(exact, 4), places=6)
            self.assertAlmostEqual(float(line["similarity"]), 0.9806, places=6)
            self.assertNotAlmostEqual(float(line["similarity"]), exact, places=8)
        finally:
            shutil.rmtree(root, ignore_errors=True)


class TestSimilarityInBothRankers(_Rooted):
    """RF-2022: the similarity survives BOTH ranking modes (k-NN and the X-Means cluster pass)."""

    def test_RF_2022_xmeans_mode_publishes_the_pair_similarity(self):
        _set_mode(self.root, "xmeans")
        _seed(self.root, [
            (_vec(1.0, 0.0), "cluster action near", 8.0),
            (_vec(1.0, 0.0), "cluster action near twin", 6.0),
            (_vec(0.0, 1.0), "cluster action far", 3.0),
            (_vec(-1.0, 0.0), "cluster padding one", 2.0),
            (_vec(-1.0, 0.0), "cluster padding two", 1.0),
            (_vec(-1.0, 0.0), "cluster padding three", 1.0),
        ])
        original = rc.kx.xmeans
        rc.kx.xmeans = lambda latents, k_max=1, seed=0: {
            "k": 1, "centroids": [_vec(1.0, 0.0)], "labels": [0] * len(latents), "degraded": None}
        try:
            out = rc.recommend(self.root, env_latent=_vec(1.0, 0.0), min_samples=1)
        finally:
            rc.kx.xmeans = original
        recs = out["recommendations"]
        self.assertTrue(recs, "xmeans mode must still publish recommendations: %r" % (out,))
        got = {entry["text"]: entry["similarity"] for entry in recs}
        self.assertAlmostEqual(got["cluster action near"], 1.0, places=6)
        self.assertAlmostEqual(got["cluster action near twin"], 1.0, places=6)
        self.assertAlmostEqual(got["cluster action far"], 0.0, places=6)


class TestSimilarityDegradation(_Rooted):
    """RNF-2015: degraded geometry reports 0.0 instead of NaN, and never raises."""

    def test_RNF_2015_zero_norm_query_vector_reports_zero_similarity(self):
        _set_mode(self.root, "knn")
        _seed(self.root, [(_vec(1.0, 0.0), "action zero query", 5.0)]
              + [(_vec(float(i + 1), 1.0), "zero query padding %d" % i, 1.0) for i in range(5)])
        out = rc.recommend(self.root, env_latent=_vec(0.0, 0.0), min_samples=1)
        recs = out["recommendations"]
        self.assertTrue(recs, "a zero query vector must still publish entries: %r" % (out,))
        for entry in recs:
            self.assertEqual(entry["similarity"], 0.0)
            self.assertFalse(math.isnan(entry["similarity"]))

    def test_RNF_2015_missing_current_vector_publishes_no_similarity_claim(self):
        _set_mode(self.root, "knn")
        _seed(self.root, [(_vec(1.0, 0.0), "action no query", 5.0)]
              + [(_vec(float(i + 1), 1.0), "no query padding %d" % i, 1.0) for i in range(5)])
        out = rc.recommend(self.root, min_samples=1)
        self.assertEqual(out.get("recommendations"), [],
                         "without a current vector the section must stay empty: %r" % (out,))
        self.assertIn("reason", out)


if __name__ == "__main__":
    unittest.main(verbosity=2)
