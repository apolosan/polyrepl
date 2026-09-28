"""RF-2001 / RF-2002 / RNF-2006: `vectors.kind` backfill for rows written before the column existed.

Risk #3: pre-migration rows carried kind=NULL, so the SQL read projection skipped them and the
universes under-counted. The backfill must classify them from EVIDENCE (pair linkage first, then the
blake2b id preimage) and never guess; anything unclassifiable is marked `legacy`, not silently lost.
"""
import hashlib
import json
import os
import shutil
import struct
import sys
import tempfile
import unittest

_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path:
    sys.path.insert(0, _PY)

import zstandard as zstd

from learning import universes as UNI
from learning.store import Store, kind_from_preimage


def _flag(root, enabled):
    os.makedirs(os.path.join(root, ".agent"), exist_ok=True)
    with open(os.path.join(root, ".agent", "polyrepl-state.json"), "w", encoding="utf-8") as fh:
        json.dump({"__polyrepl_bodies_enabled__": enabled}, fh)


def _legacy_vector(store, turn_id, text, dim=48, with_body=True):
    """Insert a row exactly as the pre-`kind` code did: no kind, packed float32 vector, zstd body."""
    packed = struct.pack("%df" % dim, *([0.1] * dim))
    store.conn.execute(
        "INSERT OR REPLACE INTO vectors (turn_id, dim, vec, norm, body_status) VALUES (?,?,?,?,?)",
        (int(turn_id), dim, packed, 0.1, "present"))
    if with_body:
        blob = zstd.compress(str(text).encode("utf-8"))
        store.conn.execute(
            "INSERT OR REPLACE INTO bodies (turn_id, body_zstd, length) VALUES (?,?,?)",
            (int(turn_id), blob, len(blob)))
    store.conn.commit()


def _id_for(kind, text):
    payload = (kind + "\x00" + str(text)).encode("utf-8")
    return int(hashlib.blake2b(payload, digest_size=8).hexdigest(), 16) & 0x7FFFFFFFFFFFFFFF


class BackfillCase(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="legacy-kind-")
        _flag(self.root, True)
        self.store = Store(self.root)
        for table in ("vectors", "bodies", "pairs"):
            self.store.conn.execute("DELETE FROM " + table)
        self.store.conn.commit()

    def tearDown(self):
        self.store.close()
        shutil.rmtree(self.root, ignore_errors=True)

    def _reopen(self):
        self.store.close()
        self.store = Store(self.root)          # __init__ runs _migrate -> backfill
        return self.store

    def _kind(self, turn_id):
        return self.store.conn.execute(
            "SELECT kind FROM vectors WHERE turn_id = ?", (int(turn_id),)).fetchone()[0]


class TestLegacyKindBackfill(BackfillCase):
    def test_rf_2001_pair_linkage_classifies_legacy_rows_and_the_universe_sees_them(self):
        """RF-2001/RF-2002: the pairs table is authoritative for legacy env/action ids."""
        env_id, act_id = _id_for("environment", "e"), _id_for("action", "a")
        _legacy_vector(self.store, env_id, "situation narrative")
        _legacy_vector(self.store, act_id, "context narrative")
        self.store.conn.execute(
            "INSERT INTO pairs (env_id, action_id, score, freq) VALUES (?,?,?,?)",
            (int(env_id), int(act_id), 5.0, 1))
        self.store.conn.commit()
        self._reopen()
        self.assertEqual(self._kind(env_id), "environment")
        self.assertEqual(self._kind(act_id), "action")
        self.assertEqual([r["id"] for r in UNI.load_env_universe(self.root)], [env_id])
        self.assertEqual([r["id"] for r in UNI.load_action_universe(self.root)], [act_id])
        self.assertEqual(UNI.load_env_universe(self.root)[0]["text"], "situation narrative")

    def test_rf_2001_the_id_preimage_classifies_rows_without_any_pair(self):
        """RF-2001: the stored body text reproduces the id exactly, for BOTH kinds."""
        for kind in ("environment", "action"):
            text = "%s narrative without a pair" % kind
            tid = _id_for(kind, text)
            _legacy_vector(self.store, tid, text)
            self._reopen()
            self.assertEqual(self._kind(tid), kind, "preimage must resolve %s exactly" % kind)
        self.assertEqual(kind_from_preimage(_id_for("action", "x"), "x"), "action")
        self.assertIsNone(kind_from_preimage(_id_for("action", "x"), "different text"))

    def test_rf_2002_unclassifiable_rows_are_marked_legacy_and_never_leak_into_a_universe(self):
        """RF-2002: an unclassifiable row is visible for audit and breaks no separation."""
        _legacy_vector(self.store, 424242, "orphan", with_body=False)
        self._reopen()
        self.assertEqual(self._kind(424242), "legacy")
        self.assertEqual(UNI.load_env_universe(self.root), [])
        self.assertEqual(UNI.load_action_universe(self.root), [])

    def test_rnf_2006_a_corrupt_body_degrades_to_legacy_instead_of_raising(self):
        """RNF-2006: a body that is not valid zstd must not break the Store open."""
        _legacy_vector(self.store, 777, "text")
        self.store.conn.execute("UPDATE bodies SET body_zstd = ? WHERE turn_id = 777", (b"not-zstd",))
        self.store.conn.commit()
        self._reopen()
        self.assertEqual(self._kind(777), "legacy")

    def test_rnf_2006_the_backfill_is_idempotent_and_never_touches_tagged_rows(self):
        """RNF-2006/RF-2001: already-tagged rows are preserved and a second pass is a no-op."""
        tagged = UNI.write(self.store, kind="environment", text="tagged", latent=[0.1] * 48)
        legacy = _id_for("action", "legacy action")
        _legacy_vector(self.store, legacy, "legacy action")
        self.store.conn.commit()
        self._reopen()
        first = {int(r[0]): r[1] for r in self.store.conn.execute("SELECT turn_id, kind FROM vectors")}
        self.assertEqual(first[tagged], "environment")
        self.assertEqual(first[legacy], "action")
        self._reopen()
        second = {int(r[0]): r[1] for r in self.store.conn.execute("SELECT turn_id, kind FROM vectors")}
        self.assertEqual(first, second)
        self.assertEqual(self.store._backfill_vector_kinds(), 0)


if __name__ == "__main__":
    unittest.main(verbosity=2)
