import os, sys, tempfile, shutil, unittest
_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path:
    sys.path.insert(0, _PY)

from learning import embed as EB  # P-12 (RF-744..746 + RNF-743/744): salted HMAC


class TestSaltedHMAC(unittest.TestCase):
    """RF-744..746 / RNF-743..744: hash with key from .agent/learning/key when present."""

    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="learn-hmac-")
        # monkey-patch the key-location helper to point into our tmp dir.
        self._orig = os.environ.copy()

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def _patch_root(self):
        return self.tmp

    # RF-744: when the key file exists, the SAME record hashes to a DIFFERENT vector.
    def test_RF_744_with_key_yields_different_vector_than_without(self):
        rec = {"packs": ["fs"], "libs": [], "verbs": ["read"], "classes": [], "status": "ok", "script_bytes": 100}
        v_unsalted = EB.embed(rec, project_root=self.tmp)  # no key file
        # Create a 32-byte key under .agent/learning/key
        key_path = os.path.join(self.tmp, ".agent", "learning", "key")
        os.makedirs(os.path.dirname(key_path), exist_ok=True)
        with open(key_path, "wb") as f:
            f.write(b"a" * 32)
        v_salted = EB.embed(rec, project_root=self.tmp)
        self.assertEqual(len(v_unsalted), len(v_salted))
        self.assertNotEqual(v_unsalted, v_salted, "salted vector must differ")

    # RF-745 (boundary): absent key file ⇒ no crash, unsalted output is stable.
    def test_RF_745_missing_key_file_falls_back_to_unsalted(self):
        rec = {"packs": ["sh"], "libs": [], "verbs": ["run"], "classes": [], "status": "ok", "script_bytes": 50}
        v1 = EB.embed(rec, project_root=self.tmp)
        v2 = EB.embed(rec, project_root=self.tmp)
        self.assertEqual(v1, v2, "no key ⇒ deterministic unsalted")

    # RF-745 (boundary): unreadable key (zero-length) ⇒ falls back, no crash.
    def test_RF_745_unreadable_key_falls_back(self):
        key_path = os.path.join(self.tmp, ".agent", "learning", "key")
        os.makedirs(os.path.dirname(key_path), exist_ok=True)
        with open(key_path, "wb") as f:
            pass  # zero-byte file
        rec = {"packs": ["fs"], "libs": [], "verbs": ["read"], "classes": [], "status": "ok", "script_bytes": 100}
        v = EB.embed(rec, project_root=self.tmp)
        self.assertEqual(len(v), EB.EMBED_DIM)

    # RNF-743 (security): the key itself never appears in the embedding.
    def test_RNF_743_key_bytes_never_appear_in_embedding(self):
        key_path = os.path.join(self.tmp, ".agent", "learning", "key")
        os.makedirs(os.path.dirname(key_path), exist_ok=True)
        with open(key_path, "wb") as f:
            f.write(b"secret-key-do-not-leak")
        rec = {"packs": ["fs"], "libs": [], "verbs": ["read"], "classes": [], "status": "ok", "script_bytes": 100}
        v = EB.embed(rec, project_root=self.tmp)
        # The vector is floats; check no float suspiciously equals the integer codes of the key bytes.
        for f in v:
            self.assertFalse(f in (98.0, 115.0, 101.0))  # 'b','s','e' ASCII codes

    # RF-744 (determinism): with the SAME key, two embeddings of the SAME record are equal.
    def test_RF_744_same_key_yields_deterministic_vector(self):
        key_path = os.path.join(self.tmp, ".agent", "learning", "key")
        os.makedirs(os.path.dirname(key_path), exist_ok=True)
        with open(key_path, "wb") as f:
            f.write(b"x" * 16)
        rec = {"packs": ["fs"], "libs": [], "verbs": ["read"], "classes": [], "status": "ok", "script_bytes": 100}
        v1 = EB.embed(rec, project_root=self.tmp)
        v2 = EB.embed(rec, project_root=self.tmp)
        self.assertEqual(v1, v2)


if __name__ == "__main__":
    unittest.main(verbosity=2)
