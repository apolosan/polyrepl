"""T-store-01..05 + T-backfill-01..03: bodies table (zstd lossless) + backfill.

Status: RED — implementation not yet written per docs/REDESIGN_NEW_UNSUPERVISED_LEARNING.md
Passos 1, 1.5. These tests fail until `Store.put_body`, `Store.get_body`, and the backfill
migration are implemented.
"""
import os, sys, sqlite3, tempfile, shutil, unittest, struct
_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path: sys.path.insert(0, _PY)

import zstandard as zstd
from learning.store import Store


def _seed_turn(st, turn_id, dim=48, body=None):
    vec = struct.pack(f"{dim}f", *([0.1] * dim))
    st.conn.execute(
        "INSERT INTO vectors (turn_id, dim, vec, norm) VALUES (?, ?, ?, ?)",
        (turn_id, dim, vec, 0.0),
    )
    if body is not None:
        st.conn.execute(
            "INSERT INTO bodies (turn_id, body_zstd, length) VALUES (?, ?, ?)",
            (turn_id, body, len(body)),
        )
    st.conn.commit()


class TestBodies(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="learn-bodies-")
        self.st = Store(self.root)

    def tearDown(self):
        self.st.close(); shutil.rmtree(self.root, ignore_errors=True)

    def test_store_01_put_get_body_roundtrip(self):
        """T-store-01: Store.put_body + Store.get_body returns identical bytes; zstd lossless."""
        text = "hello world — 测试 emoji 🚀"
        compressed = zstd.compress(text.encode("utf-8"))
        _seed_turn(self.st, 1)
        self.st.put_body(turn_id=1, body_zstd=compressed, length=len(compressed))
        out = self.st.get_body(turn_id=1)
        self.assertEqual(out, compressed)
        self.assertEqual(zstd.decompress(out).decode("utf-8"), text)

    def test_store_02_length_matches_decompressed(self):
        """T-store-02: length column equals len(zstd_decompress(body_zstd))."""
        text = "x" * 1234
        compressed = zstd.compress(text.encode("utf-8"))
        _seed_turn(self.st, 2, body=compressed)
        row = self.st.conn.execute(
            "SELECT body_zstd, length FROM bodies WHERE turn_id = ?", (2,)
        ).fetchone()
        self.assertIsNotNone(row)
        self.assertEqual(row[1], len(row[0]))
        self.assertEqual(row[1], len(compressed))
        self.assertEqual(len(zstd.decompress(row[0])), 1234)

    def test_store_03_fk_rejects_orphan_turn(self):
        """T-store-03: bodies.turn_id FK rejects turn_id absent from vectors."""
        compressed = zstd.compress(b"orphan")
        with self.assertRaises(sqlite3.IntegrityError):
            self.st.conn.execute(
                "INSERT INTO bodies (turn_id, body_zstd, length) VALUES (?, ?, ?)",
                (999, compressed, len(compressed)),
            )
            self.st.conn.commit()

    def test_store_04_zstd_lossless_empty(self):
        """T-store-04a: zstd roundtrip is exact for empty text."""
        compressed = zstd.compress(b"")
        recovered = zstd.decompress(compressed)
        self.assertEqual(recovered, b"")

    def test_store_04_zstd_lossless_unicode(self):
        """T-store-04b: zstd roundtrip is exact for unicode."""
        text = "测试 — 🚀 — ñ — Ω"
        compressed = zstd.compress(text.encode("utf-8"))
        self.assertEqual(zstd.decompress(compressed).decode("utf-8"), text)

    def test_store_04_zstd_lossless_large(self):
        """T-store-04c: zstd roundtrip is exact for large text (100k chars)."""
        text = "x" * 100_000
        compressed = zstd.compress(text.encode("utf-8"))
        self.assertEqual(zstd.decompress(compressed).decode("utf-8"), text)

    def test_store_05_corrupted_body_raises(self):
        """T-store-05: stored length mismatches actual body_zstd size raises RuntimeError."""
        _seed_turn(self.st, 5, body=b"\x00\x01\x02")
        self.st.conn.execute("UPDATE bodies SET length = 999 WHERE turn_id = ?", (5,))
        self.st.conn.commit()
        with self.assertRaises(RuntimeError):
            self.st.get_body(turn_id=5)


class TestBackfill(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="learn-backfill-")
        self.st = Store(self.root)

    def tearDown(self):
        self.st.close(); shutil.rmtree(self.root, ignore_errors=True)

    def test_backfill_01_marks_missing(self):
        """T-backfill-01: vectors inserted BEFORE bodies get body_status='missing'."""
        _seed_turn(self.st, 10)
        _seed_turn(self.st, 11)
        self.st.conn.commit()
        self.st._migrate()  # idempotent; adds bodies + runs backfill
        rows = self.st.conn.execute(
            "SELECT turn_id, body_status FROM vectors ORDER BY turn_id"
        ).fetchall()
        self.assertTrue(all(r[1] == "missing" for r in rows), f"got: {rows}")

    def test_backfill_02_idempotent(self):
        """T-backfill-02: running _migrate twice preserves body_status."""
        _seed_turn(self.st, 20)
        self.st._migrate()
        first = self.st.conn.execute(
            "SELECT body_status FROM vectors WHERE turn_id = 20"
        ).fetchone()[0]
        self.st._migrate()
        second = self.st.conn.execute(
            "SELECT body_status FROM vectors WHERE turn_id = 20"
        ).fetchone()[0]
        self.assertEqual(first, second)
        self.assertEqual(first, "missing")

    def test_backfill_03_new_bodies_default_present(self):
        """T-backfill-03: rows added via put_body get body_status='present'."""
        compressed = zstd.compress(b"new entry")
        _seed_turn(self.st, 30)
        self.st.put_body(turn_id=30, body_zstd=compressed, length=len(compressed))
        status = self.st.conn.execute(
            "SELECT body_status FROM vectors WHERE turn_id = 30"
        ).fetchone()[0]
        self.assertEqual(status, "present")


if __name__ == "__main__":
    unittest.main(verbosity=2)
