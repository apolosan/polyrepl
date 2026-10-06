"""RF-2019 / RF-2020 / RNF-2014: turn bookkeeping between the universes and the pair index.

Reported symptom: after 4 turns the [LEARNING] card showed "8 actions, 8 environments, 4 pairs".
The pair index was correct (1 pair per turn) and both universes were DOUBLE-counted, because
`learn_turn` wrote the same turn row TWICE per universe into the same JSONL file:

  1. `universes.record_env` / `record_action` - legacy UUID row, id unrelated to any pair;
  2. `universes.write`                        - canonical content-addressed row (turn_id == pair id).

Only row (2) carries the id referenced by `pairs.env_id` / `pairs.action_id`, so row (1) is pure
duplicate bookkeeping: it inflates `counts()` and breaks the universe <-> pair join.

Contract pinned by this battery:
  RF-2019  a turn records exactly ONE row per universe; `counts()` equals the turn stream and the
           counters published in `v3_status.json` agree with it.
  RF-2020  the id persisted in the JSONL cold fallback IS the pair-index id (env_id / action_id).
  RNF-2014 regime parity: bodies off (JSONL cold fallback) and bodies on (SQL authoritative) publish
           identical counters for the same turn stream; an absent flag behaves like the default.
"""
import json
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

LAT_ENV = [0.1] * 48
LAT_ACT = [0.2] * 48


def _set_bodies_enabled(root, enabled):
    """Write the regime flag read by universes._bodies_enabled (default is False)."""
    path = os.path.join(root, ".agent", "polyrepl-state.json")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as fh:
        json.dump({"__polyrepl_bodies_enabled__": enabled}, fh)


def _jsonl_rows(root, name):
    path = os.path.join(root, ".agent", "learning", name)
    if not os.path.exists(path):
        return []
    with open(path, encoding="utf-8") as fh:
        return [json.loads(line) for line in fh if line.strip()]


def _register_turns(root, count, offset=0, env_text=None, action_text=None):
    """Register `count` DISTINCT turns and return the per-turn (env_id, action_id).

    `offset` keeps the narratives unique across successive calls: the universe identity is
    content-addressed (`blake2b(kind + text)`), so a repeated narrative maps to the same turn_id and
    is de-duplicated by the SQL mirror (while the append-only JSONL log keeps one line per write).
    """
    ids = []
    for i in range(offset, offset + count):
        env_text_i = env_text(i) if callable(env_text) else "environment narrative %d" % i
        act_text_i = action_text(i) if callable(action_text) else "action narrative %d" % i
        out = rc.learn_turn(root, env_text_i, act_text_i, score=5.0,
                            env_latent=LAT_ENV, action_latent=LAT_ACT)
        assert out["pair"].get("ok"), "pair registration failed: %r" % (out["pair"],)
        ids.append((int(out["env"]["id"]), int(out["action"]["id"])))
    return ids


class _Rooted(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="learn-turn-bk-")

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)


class TestTurnBookkeepingJsonlFallback(_Rooted):
    """RF-2019/RF-2020: the JSONL cold fallback counts one row per turn, keyed by the pair id."""

    def setUp(self):
        super().setUp()
        _set_bodies_enabled(self.root, False)

    def test_RF_2019_records_exactly_one_row_per_universe_per_turn(self):
        _register_turns(self.root, 4)
        self.assertEqual(len(_jsonl_rows(self.root, "env_universe.jsonl")), 4,
                         "4 turns must leave 4 environment rows, not 8 (duplicate bookkeeping)")
        self.assertEqual(len(_jsonl_rows(self.root, "action_universe.jsonl")), 4,
                         "4 turns must leave 4 action rows, not 8 (duplicate bookkeeping)")

    def test_RF_2019_counts_equal_the_turn_stream(self):
        _register_turns(self.root, 4)
        counts = uni.counts(self.root)
        self.assertEqual((counts["environment"], counts["action"], counts["pairs"]), (4, 4, 4),
                         "universes and pair index must agree with the 4 registered turns: %r" % (counts,))

    def test_RF_2019_universe_grows_by_exactly_one_per_turn(self):
        for i in range(1, 5):
            _register_turns(self.root, 1, offset=i)
            counts = uni.counts(self.root)
            self.assertEqual(counts["environment"], i,
                             "turn %d must grow the environment universe by exactly 1" % i)
            self.assertEqual(counts["action"], i,
                             "turn %d must grow the action universe by exactly 1" % i)
        ids = [row["id"] for row in _jsonl_rows(self.root, "env_universe.jsonl")]
        self.assertEqual(len(set(ids)), len(ids), "every persisted env row must carry a distinct id")

    def test_RF_2020_jsonl_fallback_row_ids_are_the_pair_index_ids(self):
        turn_ids = _register_turns(self.root, 3)
        pairs = pv.load_pairs(self.root)
        env_ids = {row["id"] for row in _jsonl_rows(self.root, "env_universe.jsonl")}
        act_ids = {row["id"] for row in _jsonl_rows(self.root, "action_universe.jsonl")}
        self.assertEqual(env_ids, {env_id for env_id, _ in turn_ids},
                         "persisted env ids must equal the pair-index env_id values")
        self.assertEqual(act_ids, {action_id for _, action_id in turn_ids},
                         "persisted action ids must equal the pair-index action_id values")
        self.assertEqual({(int(p["env_id"]), int(p["action_id"])) for p in pairs},
                         {(env_id, action_id) for env_id, action_id in turn_ids},
                         "every registered turn must be joinable through the pair index")

    def test_RF_2020_every_env_row_joins_its_own_turn_pair(self):
        turn_ids = _register_turns(self.root, 3)
        pairs = {(int(p["env_id"]), int(p["action_id"])) for p in pv.load_pairs(self.root)}
        for env_id, action_id in turn_ids:
            self.assertIn((env_id, action_id), pairs,
                          "the (env_id, action_id) of turn %s must exist in the pair index" % env_id)

    def test_RF_2019_identical_env_and_action_texts_never_share_a_row(self):
        _register_turns(self.root, 1, env_text=lambda i: "same narrative",
                        action_text=lambda i: "same narrative")
        env_rows = _jsonl_rows(self.root, "env_universe.jsonl")
        act_rows = _jsonl_rows(self.root, "action_universe.jsonl")
        self.assertEqual((len(env_rows), len(act_rows)), (1, 1),
                         "one turn records one env row and one action row, even for identical texts")
        self.assertNotEqual(env_rows[0]["id"], act_rows[0]["id"],
                            "the kind-prefixed identity must keep env and action rows apart")

    def test_RF_2019_published_status_counters_agree_with_the_turn_stream(self):
        _register_turns(self.root, 4)
        rc.recommend(self.root, env_latent=LAT_ENV)
        with open(rc.status_path(self.root), encoding="utf-8") as fh:
            status = json.load(fh)
        self.assertEqual(status["action_universe_size"], 4,
                         "published action counter must equal the 4 registered turns")
        self.assertEqual(status["env_universe_size"], 4,
                         "published environment counter must equal the 4 registered turns")
        self.assertEqual(status["pair_count"], 4,
                         "published pair counter must equal the 4 registered turns")


class TestRegimeParity(_Rooted):
    """RNF-2014: the two storage regimes must publish identical counters for one turn stream."""

    def _counts_after(self, turns, bodies):
        root = tempfile.mkdtemp(prefix="learn-turn-regime-")
        try:
            if bodies is not None:
                _set_bodies_enabled(root, bodies)
            _register_turns(root, turns)
            return uni.counts(root)
        finally:
            shutil.rmtree(root, ignore_errors=True)

    def test_RNF_2014_absent_flag_behaves_like_the_disabled_regime(self):
        absent = self._counts_after(2, None)
        disabled = self._counts_after(2, False)
        self.assertEqual(absent, disabled,
                         "an absent __polyrepl_bodies_enabled__ must behave like the default regime")
        self.assertEqual((absent["environment"], absent["action"], absent["pairs"]), (2, 2, 2),
                         "2 turns must publish 2 envs, 2 actions and 2 pairs: %r" % (absent,))

    def test_RNF_2014_both_regimes_publish_identical_counters(self):
        jsonl_regime = self._counts_after(3, False)
        sql_regime = self._counts_after(3, True)
        self.assertEqual(jsonl_regime, sql_regime,
                         "the same turn stream must publish the same counters in both regimes")

    def test_RNF_2014_regime_switch_mid_stream_keeps_counters_monotone(self):
        _set_bodies_enabled(self.root, False)
        _register_turns(self.root, 2, offset=0)
        _set_bodies_enabled(self.root, True)
        _register_turns(self.root, 2, offset=2)
        counts = uni.counts(self.root)
        self.assertEqual((counts["environment"], counts["action"], counts["pairs"]), (4, 4, 4),
                         "4 turns split across regimes must still publish 4/4/4: %r" % (counts,))


if __name__ == "__main__":
    unittest.main(verbosity=2)
