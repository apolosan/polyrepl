import os, sys, json, math, time, random, tempfile, shutil, unittest
_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path: sys.path.insert(0, _PY)

from learning import pairs as pv  # RF-2004 / RNF-2008
from learning import recommend as rc  # noqa: E402
from learning import universes as uni  # noqa: E402

LAT = [0.1] * uni.LATENT_DIM
LAT2 = [0.2] * uni.LATENT_DIM


class TestPairValidation(unittest.TestCase):
    def test_RNF_2008_accepts_only_finite_numbers_in_range(self):
        for score in (-10, -3.5, 0, 4, 10, 10.0):
            ok, reason = pv.validate_score(score)
            self.assertTrue(ok, f"score={score!r} reason={reason}")
        for bad in (None, "5", "", [], {}, True, False, 10.5, -10.5, 11, float("nan"), float("inf"), -float("inf")):
            ok, reason = pv.validate_score(bad)
            self.assertFalse(ok, f"score={bad!r} must be rejected")
            self.assertTrue(reason)


class TestPairIndex(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp()

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def _turn(self, env, action, score, root=None):
        return rc.learn_turn(root or self.root, env, action, score, env_latent=LAT, action_latent=LAT2)

    def test_RF_2004_records_pair_with_all_three_fields(self):
        r = self._turn("e1", "a1", 7.5)
        self.assertTrue(r["pair"]["ok"], r["pair"].get("error"))
        rows = pv.load_pairs(self.root)
        self.assertEqual(len(rows), 1)
        self.assertEqual((rows[0]["env_id"], rows[0]["action_id"], rows[0]["score"]),
                         (r["env"]["id"], r["action"]["id"], 7.5))

    def test_RF_2004_rejects_missing_score(self):
        r = self._turn("e1", "a1", None)
        self.assertFalse(r["pair"]["ok"])
        self.assertIn("score", r["pair"]["error"])
        self.assertEqual(pv.pair_count(self.root), 0)

    def test_RF_2004_rejects_out_of_range_and_nan(self):
        for bad in (11, -11, float("nan")):
            r = self._turn("e", "a", bad)
            self.assertFalse(r["pair"]["ok"], f"score={bad!r}")
        self.assertEqual(pv.pair_count(self.root), 0)

    def test_RF_2004_rejects_missing_ids(self):
        # RF-3109: ids are content-addressed from the narratives, so a missing id is a blank narrative.
        self.assertFalse(self._turn("", "a1", 1)["pair"]["ok"])
        self.assertFalse(self._turn("e1", None, 1)["pair"]["ok"])

    def test_RF_2004_pair_count_grows_and_persists_across_calls(self):
        for i in range(5):
            self._turn(f"e{i}", f"a{i}", i)
        self.assertEqual(pv.pair_count(self.root), 5)
        self.assertEqual(len(pv.load_pairs(self.root)), 5)

    def test_RNF_2004_pairs_are_project_scoped(self):
        other = tempfile.mkdtemp()
        try:
            self._turn("e1", "a1", 1)
            self.assertEqual(pv.pair_count(other), 0)
        finally:
            shutil.rmtree(other, ignore_errors=True)

    def test_RF_2004_duplicate_pair_inside_same_turn_is_rejected(self):
        # RF-3109: a repeated (env, action) pair is ONE SQLite row (UNIQUE(env_id, action_id)).
        self.assertTrue(self._turn("e1", "a1", 2)["pair"]["ok"])
        self._turn("e1", "a1", 2)
        self.assertEqual(pv.pair_count(self.root), 1)


if __name__ == "__main__":
    unittest.main(verbosity=2)
