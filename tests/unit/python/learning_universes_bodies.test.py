"""T-univ-01..03: universes writer inserts both vectors AND bodies.

Status: RED — implementation not yet written per docs/REDESIGN_NEW_UNSUPERVISED_LEARNING.md Passo 2.
"""
import os, sys, json, struct, tempfile, shutil, unittest
_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path: sys.path.insert(0, _PY)

import zstandard as zstd
from learning.store import Store
from learning import universes as uni


def _stub_latent(dim=48):
    return struct.pack(f"{dim}f", *([0.1] * dim))


class TestUniversesBodies(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="learn-uni-bodies-")
        self.st = Store(self.root)

    def tearDown(self):
        self.st.close(); shutil.rmtree(self.root, ignore_errors=True)

    def test_univ_01_write_inserts_vector_and_body(self):
        """T-univ-01: universes.write inserts vectors row AND bodies row for same turn_id."""
        text = "fetch CSV payments, fillna status_pagamento"
        latent = _stub_latent()
        turn_id = uni.write(self.st, kind="action", text=text, latent=latent)
        self.assertIsNotNone(turn_id)
        v = self.st.conn.execute(
            "SELECT turn_id FROM vectors WHERE turn_id = ?", (turn_id,)
        ).fetchone()
        b = self.st.conn.execute(
            "SELECT turn_id FROM bodies WHERE turn_id = ?", (turn_id,)
        ).fetchone()
        self.assertIsNotNone(v, "vectors row missing")
        self.assertIsNotNone(b, "bodies row missing (write must persist compressed text)")

    def test_univ_02_zstd_failure_leaves_vectors_intact(self):
        """T-univ-02: if zstd.compress raises, vectors row is rolled back (no orphan)."""
        original = zstd.compress

        def boom(_):
            raise RuntimeError("simulated zstd failure")
        zstd.compress = boom
        try:
            with self.assertRaises(RuntimeError):
                uni.write(self.st, kind="action", text="x", latent=_stub_latent())
        finally:
            zstd.compress = original
        count = self.st.conn.execute("SELECT COUNT(*) FROM vectors").fetchone()[0]
        self.assertEqual(count, 0, "no vectors row should remain after rollback")

    def test_univ_03_idempotent_same_input(self):
        """T-univ-03: writing same text twice produces same body bytes (deterministic)."""
        text = "stable text"
        t1 = uni.write(self.st, kind="action", text=text, latent=_stub_latent())
        t2 = uni.write(self.st, kind="action", text=text, latent=_stub_latent())
        b1 = self.st.conn.execute(
            "SELECT body_zstd FROM bodies WHERE turn_id = ?", (t1,)
        ).fetchone()[0]
        b2 = self.st.conn.execute(
            "SELECT body_zstd FROM bodies WHERE turn_id = ?", (t2,)
        ).fetchone()[0]
        self.assertEqual(b1, b2, "zstd compression must be deterministic for identical input")



if __name__ == "__main__":
    unittest.main(verbosity=2)
