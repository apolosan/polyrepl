"""tests/unit/python/learning_learn_turn_input_guard.test.py

RF-3108 / RNF-2008 (+ RF-2001 / RF-2004 / RF-2020 regression net): `learn_turn` is the single
choke point of BOTH record-turn transports (CLI `main` and the warm `worker`, via `run_request`).
A turn whose ENVIRONMENT narrative is blank, or whose score is outside the [-10, +10] contract, is
REJECTED before anything is written: a blank environment is content-addressed to ONE shared row
(blake2b of the empty text), so every sub-LLM failure used to pile pairs onto a meaningless
"blank environment". Accepted scores are persisted exactly, with no transformation.

Evidence 2026-11-16: the live store held 24 of 339 pairs on a single env_id whose text was "".
"""
import math
import os
import shutil
import sqlite3
import sys
import tempfile
import unittest

_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path:
    sys.path.insert(0, _PY)

from learning import recommend as rc    # noqa: E402
from learning import universes as uni   # noqa: E402

LAT = [0.1] * uni.LATENT_DIM
BLANK_ENVS = ["", None, "   ", "\n\t  \r\n"]
BAD_SCORES = [10.5, 11, -11, 50, -99, float("nan"), float("inf"), -float("inf"), True, False, None, "5"]
GOOD_SCORES = [-10, -10.0, -3.5, 0, 7, 9.9, 10]


class _Root(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="learn-turn-guard-")

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def _db_rows(self):
        db = os.path.join(self.root, ".agent", "learning", "learning.sqlite")
        if not os.path.exists(db):
            return {"vectors": 0, "bodies": 0, "pairs": 0}
        c = sqlite3.connect(db)
        try:
            return {t: c.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0] for t in ("vectors", "bodies", "pairs")}
        finally:
            c.close()

    def _assert_nothing_written(self, out, before, label):
        self.assertFalse(out["pair"].get("ok"), (label, out))
        self.assertFalse(out["env"].get("ok"), label)
        self.assertFalse(out["action"].get("ok"), label)
        self.assertEqual(self._db_rows(), before, f"{label}: a rejected turn must not write the store")
        self.assertEqual(uni.counts(self.root), {"action": 0, "environment": 0, "pairs": 0}, label)


class TestBlankEnvironmentIsRejected(_Root):
    def test_RF_3108_blank_environment_narratives_never_reach_the_store(self):
        before = self._db_rows()
        for env in BLANK_ENVS:
            out = rc.learn_turn(self.root, env, "a real action narrative", 5, env_latent=LAT, action_latent=LAT)
            self._assert_nothing_written(out, before, repr(env))
            self.assertIn("env", str(out["pair"].get("error", "")).lower(), repr(env))

    def test_RF_3108_blank_environment_is_rejected_even_without_precomputed_latents(self):
        out = rc.learn_turn(self.root, "  ", "a real action narrative", 5)
        self._assert_nothing_written(out, {"vectors": 0, "bodies": 0, "pairs": 0}, "no latents")

    def test_RF_3108_the_cli_transport_without_env_text_records_nothing(self):
        res = rc.run_request({"project_root": self.root, "record_turn": True, "env_text": None,
                              "action_text": "act", "score": 4.0, "turn": "t1", "top_k": None})
        self.assertFalse(res["ok"], res)
        self.assertEqual(self._db_rows(), {"vectors": 0, "bodies": 0, "pairs": 0})

    def test_RF_3108_repeated_blank_environment_turns_never_accumulate_pairs(self):
        for i in range(10):
            rc.learn_turn(self.root, "", f"distinct action {i}", 3, env_latent=LAT, action_latent=LAT)
        self.assertEqual(self._db_rows()["pairs"], 0)


class TestScoreContract(_Root):
    def test_RNF_2008_out_of_range_or_non_numeric_scores_are_rejected_never_coerced(self):
        before = self._db_rows()
        for score in BAD_SCORES:
            out = rc.learn_turn(self.root, "env narrative", "action narrative", score, env_latent=LAT, action_latent=LAT)
            self._assert_nothing_written(out, before, repr(score))
            self.assertIn("score", str(out["pair"].get("error", "")).lower(), repr(score))

    def test_RNF_2008_the_cli_transport_rejects_an_out_of_range_score(self):
        res = rc.run_request({"project_root": self.root, "record_turn": True, "env_text": "env",
                              "action_text": "act", "score": 50.0, "turn": None, "top_k": None})
        self.assertFalse(res["ok"], res)
        self.assertEqual(self._db_rows()["pairs"], 0)

    # ---- regression net (green before and after) ----

    def test_RF_2004_in_range_scores_are_persisted_exactly_without_transformation(self):
        for i, score in enumerate(GOOD_SCORES):
            out = rc.learn_turn(self.root, f"env {i}", f"action {i}", score, env_latent=LAT, action_latent=LAT)
            self.assertTrue(out["pair"]["ok"], (score, out))
            c = sqlite3.connect(os.path.join(self.root, ".agent", "learning", "learning.sqlite"))
            stored = c.execute("SELECT score FROM pairs WHERE env_id=? AND action_id=?",
                               (out["env"]["id"], out["action"]["id"])).fetchone()[0]
            c.close()
            self.assertEqual(stored, float(score), score)
            self.assertFalse(math.isnan(stored))


class TestRegressionNet(_Root):
    def test_RF_2004_a_complete_turn_writes_one_env_one_action_and_one_pair(self):
        out = rc.learn_turn(self.root, "the environment", "the action", 6, env_latent=LAT, action_latent=LAT)
        self.assertTrue(out["pair"]["ok"], out)
        self.assertEqual(self._db_rows(), {"vectors": 2, "bodies": 2, "pairs": 1})

    def test_RF_2020_a_blank_action_is_still_rejected_with_an_action_error(self):
        for action in ("", "   ", None):
            out = rc.learn_turn(self.root, "env narrative", action, 5, env_latent=LAT, action_latent=LAT)
            self.assertFalse(out["pair"].get("ok"), repr(action))
            self.assertIn("action", str(out["pair"].get("error", "")).lower(), repr(action))
        self.assertEqual(self._db_rows()["pairs"], 0)

    def test_RF_2001_distinct_turns_stay_distinct_rows(self):
        for i in range(5):
            self.assertTrue(rc.learn_turn(self.root, f"env {i}", f"act {i}", i, env_latent=LAT, action_latent=LAT)["pair"]["ok"])
        self.assertEqual(self._db_rows(), {"vectors": 10, "bodies": 10, "pairs": 5})


if __name__ == "__main__":
    unittest.main(verbosity=2)
