"""T-rec-01..03: recommend.py queries pairs JOIN bodies (SQL).

Status: RED — implementation not yet written per docs/REDESIGN_NEW_UNSUPERVISED_LEARNING.md Passo 4.
"""
import os, sys, struct, tempfile, shutil, unittest
_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path: sys.path.insert(0, _PY)

import zstandard as zstd
from learning.store import Store
from learning import recommend as rcmd


def _seed_full(st, turn_id, dim=48, body_text=None, body_status="present"):
    vec = struct.pack(f"{dim}f", *([0.1] * dim))
    st.conn.execute(
        "INSERT INTO vectors (turn_id, dim, vec, norm, body_status) VALUES (?, ?, ?, ?, ?)",
        (turn_id, dim, vec, 0.0, body_status),
    )
    if body_text is not None and body_status == "present":
        compressed = zstd.compress(body_text.encode("utf-8"))
        st.conn.execute(
            "INSERT INTO bodies (turn_id, body_zstd, length) VALUES (?, ?, ?)",
            (turn_id, compressed, len(compressed)),
        )
    st.conn.commit()


def _seed_pair(st, env_id, action_id, score, freq=1):
    st.conn.execute(
        "INSERT INTO pairs (env_id, action_id, score, freq) VALUES (?, ?, ?, ?)",
        (env_id, action_id, score, freq),
    )
    st.conn.commit()


class TestRecommendSQL(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="learn-rec-")
        for fn in os.listdir(self.root):
            os.remove(os.path.join(self.root, fn))
        self.st = Store(self.root)

    def tearDown(self):
        self.st.close(); shutil.rmtree(self.root, ignore_errors=True)

    def test_rec_01_sql_join_orders_by_score_then_freq(self):
        """T-rec-01: SQL JOIN returns pairs ordered by (score DESC, freq DESC)."""
        env_id = 100
        _seed_full(self.st, env_id, body_text="env narrative")
        # Three pairs: (low, high freq), (high, low freq), (high, high freq)
        _seed_full(self.st, 201, body_text="low score high freq action")
        _seed_full(self.st, 202, body_text="high score low freq action")
        _seed_full(self.st, 203, body_text="high score high freq action")
        _seed_pair(self.st, env_id, 201, score=0.3, freq=10)
        _seed_pair(self.st, env_id, 202, score=0.9, freq=1)
        _seed_pair(self.st, env_id, 203, score=0.9, freq=5)
        top = rcmd.topk_for_env(self.st, env_id=env_id, k=3)
        ids = [t["action_id"] for t in top]
        # First two ties (score=0.9) ordered by freq DESC: 203 (freq=5) then 202 (freq=1)
        self.assertEqual(ids[0], 203)
        self.assertEqual(ids[1], 202)
        self.assertEqual(ids[2], 201)

    def test_rec_02_decompressed_text_matches_original(self):
        """T-rec-02: decompressed text in recommendation == original stored text."""
        env_id = 300
        original = "fillna status_pagamento before groupby"
        _seed_full(self.st, env_id, body_text="env")
        _seed_full(self.st, 301, body_text=original)
        _seed_pair(self.st, env_id, 301, score=0.8, freq=1)
        top = rcmd.topk_for_env(self.st, env_id=env_id, k=1)
        self.assertEqual(len(top), 1)
        recovered = zstd.decompress(top[0]["body_zstd"]).decode("utf-8")
        self.assertEqual(recovered, original)

    def test_rec_03_missing_body_surfaces_marker(self):
        """T-rec-03: body_status='missing' returns placeholder marker instead of failing."""
        env_id = 400
        _seed_full(self.st, env_id, body_text="env")
        _seed_full(self.st, 401, body_status="missing")  # no body inserted
        _seed_pair(self.st, env_id, 401, score=0.7, freq=1)
        top = rcmd.topk_for_env(self.st, env_id=env_id, k=1)
        self.assertEqual(len(top), 1)
        self.assertEqual(top[0]["action_id"], 401)
        self.assertTrue(top[0]["body_missing"])
        self.assertEqual(
            top[0]["body_text"],
            "[no saved context — pre-bodies migration]",
        )




class TestLearnTurnMigration(unittest.TestCase):
    """CRIT-3 (REDESIGN_NEW_UNSUPERVISED_LEARNING §5): learn_turn() must populate
    the SQL pairs/vectors/bodies tables via uni.write + pv.append_pair, not only
    the JSONL files. The legacy JSONL writes remain as cold fallback.
    """

    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="learn-mig-")
        for fn in os.listdir(self.root):
            os.remove(os.path.join(self.root, fn))
        self.st = Store(self.root)

    def tearDown(self):
        self.st.close()
        shutil.rmtree(self.root, ignore_errors=True)

    def test_mig_01_learn_turn_writes_pair_to_sql_table(self):
        """T-mig-01: learn_turn() inserts 1 row into SQL pairs with the recorded
        (env_id, action_id, score, freq) using integer turn_ids from uni.write.
        """
        env_latent = [0.1] * 48
        action_latent = [0.2] * 48
        out = rcmd.learn_turn(
            self.root,
            env_text="user asked to debug a TypeError",
            action_text="run pytest -v on the failing test file",
            score=0.75,
            env_latent=env_latent,
            action_latent=action_latent,
        )
        self.assertTrue(out.get("pair", {}).get("ok"), f"pair failed: {out.get('pair')}")
        rows = self.st.conn.execute(
            "SELECT env_id, action_id, score, freq FROM pairs"
        ).fetchall()
        self.assertEqual(len(rows), 1, f"expected 1 pair row, got {len(rows)}: {rows}")
        env_id, action_id, score, freq = rows[0]
        self.assertAlmostEqual(float(score), 0.75, places=5)
        self.assertEqual(int(freq), 1)
        self.assertIsInstance(env_id, int)
        self.assertIsInstance(action_id, int)
        self.assertEqual(int(env_id), int(out["env"]["id"]))
        self.assertEqual(int(action_id), int(out["action"]["id"]))

    def test_mig_02_learn_turn_writes_vectors_and_bodies_for_env_and_action(self):
        """T-mig-02: learn_turn() inserts 2 rows into SQL vectors and 2 rows into
        bodies (one per turn: env + action), via uni.write.
        """
        env_latent = [0.1] * 48
        action_latent = [0.2] * 48
        out = rcmd.learn_turn(
            self.root,
            env_text="env narrative",
            action_text="action narrative",
            score=0.5,
            env_latent=env_latent,
            action_latent=action_latent,
        )
        vec_rows = self.st.conn.execute(
            "SELECT turn_id, dim, body_status FROM vectors ORDER BY turn_id"
        ).fetchall()
        self.assertEqual(len(vec_rows), 2, f"expected 2 vector rows, got {len(vec_rows)}")
        statuses = [r[2] for r in vec_rows]
        self.assertTrue(all(s == "present" for s in statuses))
        body_count = self.st.conn.execute("SELECT COUNT(*) FROM bodies").fetchone()[0]
        self.assertEqual(body_count, 2)
        # Each body_zstd roundtrips to the original text via decompress
        for turn_id in [int(out["env"]["id"]), int(out["action"]["id"])]:
            row = self.st.conn.execute(
                "SELECT body_zstd, length FROM bodies WHERE turn_id = ?", (turn_id,)
            ).fetchone()
            self.assertIsNotNone(row)
            decompressed = zstd.decompress(bytes(row[0])).decode("utf-8")
            self.assertIn(decompressed, ("env narrative", "action narrative"))

    def test_mig_03_learn_turn_end_to_end_topk_returns_recorded_pair(self):
        """T-mig-03: after learn_turn(), topk_for_env returns the recorded pair with
        body_text matching the action_text verbatim (zstd roundtrip).
        """
        env_text = "user asked for help with feature X"
        action_text = "agent suggested approach Y"
        env_latent = [0.1] * 48
        action_latent = [0.2] * 48
        out = rcmd.learn_turn(
            self.root, env_text, action_text, score=0.9,
            env_latent=env_latent, action_latent=action_latent,
        )
        env_turn_id = int(out["env"]["id"])
        top = rcmd.topk_for_env(self.st, env_id=env_turn_id, k=3)
        self.assertEqual(len(top), 1)
        self.assertEqual(int(top[0]["action_id"]), int(out["action"]["id"]))
        self.assertAlmostEqual(top[0]["score"], 0.9, places=5)
        self.assertFalse(top[0]["body_missing"])
        self.assertEqual(top[0]["body_text"], action_text)


if __name__ == "__main__":
    unittest.main(verbosity=2)
