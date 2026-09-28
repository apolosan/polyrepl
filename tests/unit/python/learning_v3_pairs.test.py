import os, sys, json, math, time, random, tempfile, shutil, unittest
_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path: sys.path.insert(0, _PY)

from learning import pairs as pv  # RF-2004 / RNF-2008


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

    def test_RF_2004_records_pair_with_all_three_fields(self):
        r = pv.record_pair(self.root, env_id="e1", action_id="a1", score=7.5)
        self.assertTrue(r["ok"], r.get("error"))
        rows = pv.load_pairs(self.root)
        self.assertEqual(len(rows), 1)
        self.assertEqual((rows[0]["env_id"], rows[0]["action_id"], rows[0]["score"]), ("e1", "a1", 7.5))

    def test_RF_2004_rejects_missing_score(self):
        r = pv.record_pair(self.root, env_id="e1", action_id="a1", score=None)
        self.assertFalse(r["ok"])
        self.assertIn("score", r["error"])
        self.assertEqual(pv.pair_count(self.root), 0)

    def test_RF_2004_rejects_out_of_range_and_nan(self):
        for bad in (11, -11, float("nan")):
            r = pv.record_pair(self.root, env_id="e", action_id="a", score=bad)
            self.assertFalse(r["ok"], f"score={bad!r}")
        self.assertEqual(pv.pair_count(self.root), 0)

    def test_RF_2004_rejects_missing_ids(self):
        self.assertFalse(pv.record_pair(self.root, env_id="", action_id="a1", score=1)["ok"])
        self.assertFalse(pv.record_pair(self.root, env_id="e1", action_id=None, score=1)["ok"])

    def test_RF_2004_pair_count_grows_and_persists_across_calls(self):
        for i in range(5):
            pv.record_pair(self.root, env_id=f"e{i}", action_id=f"a{i}", score=i)
        self.assertEqual(pv.pair_count(self.root), 5)
        self.assertEqual(len(pv.load_pairs(self.root)), 5)

    def test_RNF_2004_pairs_are_project_scoped(self):
        other = tempfile.mkdtemp()
        try:
            pv.record_pair(self.root, env_id="e1", action_id="a1", score=1)
            self.assertEqual(pv.pair_count(other), 0)
        finally:
            shutil.rmtree(other, ignore_errors=True)

    def test_RF_2004_duplicate_pair_inside_same_turn_is_rejected(self):
        r1 = pv.record_pair(self.root, env_id="e1", action_id="a1", score=2, turn="t1")
        r2 = pv.record_pair(self.root, env_id="e1", action_id="a1", score=2, turn="t1")
        self.assertTrue(r1["ok"])
        self.assertFalse(r2["ok"])
        self.assertIn("duplicate", r2["error"])
        self.assertEqual(pv.pair_count(self.root), 1)


if __name__ == "__main__":
    unittest.main(verbosity=2)
