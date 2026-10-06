"""
RF-2001/RF-2004/RF-2020: learn_turn() must REJECT an empty action narrative instead of
silently collapsing every such turn into ONE content-addressed action row.

Evidence 2026-10-06: 1418 turns produced 1418 environments/pairs but only 1319 actions,
because 96 turns shared the same action text ("" on the JS surface) and
`universes.write` (blake2b(kind + NUL + text) + INSERT OR REPLACE) maps them to one row.
"""
import os
import sys
import tempfile
import unittest

_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path:
    sys.path.insert(0, _PY)

from learning import pairs as pv        # noqa: E402
from learning import recommend as rc    # noqa: E402
from learning import universes as uni   # noqa: E402

LAT = [0.1] * 48


class ActionTextGuard(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="action-guard-")

    def _counts(self):
        return uni.counts(self.root)

    def test_RF_2001_empty_action_text_is_rejected_without_writing(self):
        before = self._counts()
        out = rc.learn_turn(self.root, "env narrative", "", score=5.0,
                            env_latent=LAT, action_latent=LAT)
        self.assertFalse(out["pair"].get("ok"), out)
        self.assertIn("action", str(out["pair"].get("error", "")).lower())
        self.assertFalse(out["env"].get("ok"))
        self.assertFalse(out["action"].get("ok"))
        self.assertEqual(self._counts(), before, "a rejected turn must not half-write the store")

    def test_RF_2001_whitespace_and_none_action_texts_are_rejected(self):
        for value in ("   ", "\n\t", None):
            out = rc.learn_turn(self.root, "env narrative", value, score=5.0,
                                env_latent=LAT, action_latent=LAT)
            self.assertFalse(out["pair"].get("ok"), (value, out))
        self.assertEqual(self._counts(), {"action": 0, "environment": 0, "pairs": 0})

    def test_RF_2001_a_real_action_narrative_still_records_one_of_each(self):
        out = rc.learn_turn(self.root, "env narrative", "agent fixed the parser", score=5.0,
                            env_latent=LAT, action_latent=LAT)
        self.assertTrue(out["pair"].get("ok"), out)
        self.assertEqual(self._counts(), {"action": 1, "environment": 1, "pairs": 1})

    def test_RF_2020_collapse_happens_in_the_sql_regime_only(self):
        # JSONL regime (default): append-only, one line per write — no collapse.
        for _ in range(3):
            rc.learn_turn(self.root, "env narrative", "same action", score=5.0,
                          env_latent=LAT, action_latent=LAT)
        self.assertEqual(self._counts(), {"action": 3, "environment": 3, "pairs": 3})

        # SQL regime (bodies authoritative): identical texts share ONE content-addressed row,
        # which is exactly how the reported divergence appears (actions < environments).
        root = tempfile.mkdtemp(prefix="action-guard-sql-")
        os.makedirs(os.path.join(root, ".agent"), exist_ok=True)
        with open(os.path.join(root, ".agent", "polyrepl-state.json"), "w", encoding="utf-8") as fh:
            fh.write('{"__polyrepl_bodies_enabled__": true}')
        for _ in range(3):
            rc.learn_turn(root, "env narrative", "same action", score=5.0,
                          env_latent=LAT, action_latent=LAT)
        counts = uni.counts(root)
        self.assertEqual(counts["environment"], 1, "identical env texts collapse to one row")
        self.assertEqual(counts["action"], 1, "identical action texts collapse to one row")
        self.assertEqual(counts["pairs"], 3, "pairs stay per turn — hence actions < environments")

    def test_RF_2019_distinct_action_texts_keep_the_universes_in_step(self):
        for i in range(3):
            rc.learn_turn(self.root, "env narrative %d" % i, "action narrative %d" % i, score=5.0,
                          env_latent=LAT, action_latent=LAT)
        self.assertEqual(self._counts(), {"action": 3, "environment": 3, "pairs": 3})


if __name__ == "__main__":
    unittest.main(verbosity=2)
