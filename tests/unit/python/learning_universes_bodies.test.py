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



def _set_bodies_enabled(enabled: bool):
    """Helper: write polyrepl-state.json with __polyrepl_bodies_enabled__ flag."""
    import json as _json
    state_path = os.path.join(".agent", "polyrepl-state.json")
    os.makedirs(os.path.dirname(state_path), exist_ok=True)
    state = {"__polyrepl_bodies_enabled__": enabled}
    with open(state_path, "w") as fh:
        _json.dump(state, fh)


class TestUniversesBodiesFallback(unittest.TestCase):
    """MED-4 of REDESIGN_NEW_UNSUPERVISED_LEARNING.md: universes.write must write JSONL
    (cold fallback) when __polyrepl_bodies_enabled__ is false (default state)."""

    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="learn-uni-fb-")
        # Switch cwd so polyrepl-state.json resolution is predictable
        self._orig_cwd = os.getcwd()
        os.chdir(self.root)
        # Mirror Store(project_root) layout: ensure .agent/ exists
        os.makedirs(os.path.join(self.root, ".agent"), exist_ok=True)
        self.st = Store(self.root)

    def tearDown(self):
        self.st.close()
        os.chdir(self._orig_cwd)
        shutil.rmtree(self.root, ignore_errors=True)

    def test_univ_04_write_writes_jsonl_when_bodies_disabled(self):
        """T-univ-04: when __polyrepl_bodies_enabled__=false, universes.write also writes JSONL line."""
        _set_bodies_enabled(False)
        text = "fetch CSV, fillna status_pagamento"
        latent = _stub_latent()
        turn_id = uni.write(self.st, kind="action", text=text, latent=latent)
        # SQL row must exist (existing behavior)
        v = self.st.conn.execute(
            "SELECT turn_id FROM vectors WHERE turn_id = ?", (turn_id,)
        ).fetchone()
        self.assertIsNotNone(v)
        # JSONL line must also exist (cold fallback)
        jsonl_path = os.path.join(self.root, ".agent", "learning", "action_universe.jsonl")
        self.assertTrue(os.path.exists(jsonl_path),
                        "JSONL must be written when bodies_enabled=false (cold fallback)")
        with open(jsonl_path) as fh:
            lines = [ln for ln in fh if ln.strip()]
        self.assertEqual(len(lines), 1)
        rec = json.loads(lines[0])
        self.assertEqual(rec["id"], turn_id)
        self.assertEqual(rec["text"], text)

    def test_univ_05_write_skips_jsonl_when_bodies_enabled(self):
        """T-univ-05: when __polyrepl_bodies_enabled__=true, universes.write skips JSONL."""
        _set_bodies_enabled(True)
        text = "fetch CSV, fillna status_pagamento"
        latent = _stub_latent()
        turn_id = uni.write(self.st, kind="action", text=text, latent=latent)
        # SQL row must still exist
        v = self.st.conn.execute(
            "SELECT turn_id FROM vectors WHERE turn_id = ?", (turn_id,)
        ).fetchone()
        self.assertIsNotNone(v)
        # JSONL must NOT exist (SQL is authoritative)
        jsonl_path = os.path.join(self.root, ".agent", "learning", "action_universe.jsonl")
        self.assertFalse(os.path.exists(jsonl_path),
                         "JSONL must be skipped when bodies_enabled=true")



class TestRecordFallback(unittest.TestCase):
    """MED-4-extended: record_action/record_env (legacy UUID-based path) must also respect
    __polyrepl_bodies_enabled__. When False (default), JSONL is written (cold fallback).
    When True, JSONL is skipped — SQL is authoritative and the legacy writers become silent.
    """

    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="learn-rec-fb-")
        self._orig_cwd = os.getcwd()
        os.chdir(self.root)
        os.makedirs(os.path.join(self.root, ".agent"), exist_ok=True)
        self.st = Store(self.root)

    def tearDown(self):
        self.st.close()
        os.chdir(self._orig_cwd)
        shutil.rmtree(self.root, ignore_errors=True)

    def test_univ_06_record_action_writes_jsonl_when_bodies_disabled(self):
        """T-univ-06: when __polyrepl_bodies_enabled__=false, record_action writes JSONL line."""
        _set_bodies_enabled(False)
        text = "fetch CSV, fillna status_pagamento"
        latent = [0.1] * 48
        out = uni.record_action(self.root, text=text, latent=latent)
        self.assertTrue(out["ok"], f"record_action failed: {out}")
        jsonl_path = os.path.join(self.root, ".agent", "learning", "action_universe.jsonl")
        self.assertTrue(os.path.exists(jsonl_path),
                        "JSONL must be written when bodies_enabled=false (legacy cold fallback)")
        with open(jsonl_path) as fh:
            lines = [ln for ln in fh if ln.strip()]
        self.assertEqual(len(lines), 1)
        rec = json.loads(lines[0])
        self.assertEqual(rec["id"], out["id"])
        self.assertEqual(rec["text"], text)

    def test_univ_07_record_action_skips_jsonl_when_bodies_enabled(self):
        """T-univ-07: when __polyrepl_bodies_enabled__=true, record_action skips JSONL."""
        _set_bodies_enabled(True)
        text = "fetch CSV, fillna status_pagamento"
        latent = [0.1] * 48
        out = uni.record_action(self.root, text=text, latent=latent)
        self.assertTrue(out["ok"], f"record_action failed: {out}")
        jsonl_path = os.path.join(self.root, ".agent", "learning", "action_universe.jsonl")
        self.assertFalse(os.path.exists(jsonl_path),
                         "JSONL must be skipped when bodies_enabled=true (legacy writer silent)")

    def test_univ_08_record_env_writes_jsonl_when_bodies_disabled(self):
        """T-univ-08: when __polyrepl_bodies_enabled__=false, record_env writes JSONL line."""
        _set_bodies_enabled(False)
        text = "user asked to debug TypeError on fillna"
        latent = [0.1] * 48
        out = uni.record_env(self.root, text=text, latent=latent)
        self.assertTrue(out["ok"], f"record_env failed: {out}")
        jsonl_path = os.path.join(self.root, ".agent", "learning", "env_universe.jsonl")
        self.assertTrue(os.path.exists(jsonl_path))
        with open(jsonl_path) as fh:
            lines = [ln for ln in fh if ln.strip()]
        self.assertEqual(len(lines), 1)
        rec = json.loads(lines[0])
        self.assertEqual(rec["id"], out["id"])
        self.assertEqual(rec["text"], text)

    def test_univ_09_record_env_skips_jsonl_when_bodies_enabled(self):
        """T-univ-09: when __polyrepl_bodies_enabled__=true, record_env skips JSONL."""
        _set_bodies_enabled(True)
        text = "user asked to debug TypeError on fillna"
        latent = [0.1] * 48
        out = uni.record_env(self.root, text=text, latent=latent)
        self.assertTrue(out["ok"], f"record_env failed: {out}")
        jsonl_path = os.path.join(self.root, ".agent", "learning", "env_universe.jsonl")
        self.assertFalse(os.path.exists(jsonl_path),
                         "JSONL must be skipped when bodies_enabled=true (legacy writer silent)")



if __name__ == "__main__":
    unittest.main(verbosity=2)
