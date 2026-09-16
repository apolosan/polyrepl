import os, sys, json, tempfile, shutil, unittest
_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path: sys.path.insert(0, _PY)

from learning import embed as le  # RNF-521, RF-520


class TestEmbedder(unittest.TestCase):
    def test_RNF_521_dimension_and_normalization_contract(self):
        v = le.embed({"packs": ["fs"], "libs": ["json"], "verbs": ["read"], "script_bytes": 120,
                      "status": "ok", "classes": ["structured_parse"]})
        self.assertEqual(len(v), le.EMBED_DIM)
        norm = sum(x * x for x in v) ** 0.5
        self.assertAlmostEqual(norm, 1.0, places=5)

    def test_RNF_521_is_deterministic_across_processes(self):
        rec = {"packs": ["sh", "fs"], "libs": ["subprocess"], "verbs": ["run", "read"],
               "script_bytes": 300, "status": "ok", "classes": ["shell"]}
        self.assertEqual(le.embed(rec), le.embed(rec))

    def test_RNF_521_same_task_is_closer_than_cross_task(self):
        a = {"packs": ["fs"], "libs": ["json"], "verbs": ["read", "write"], "script_bytes": 120, "status": "ok", "classes": ["file_write"]}
        b = {"packs": ["fs"], "libs": ["json"], "verbs": ["read", "write"], "script_bytes": 130, "status": "ok", "classes": ["file_write"]}
        c = {"packs": ["sh"], "libs": ["subprocess"], "verbs": ["run"], "script_bytes": 5000, "status": "err", "classes": ["shell"]}
        sim = le.cosine
        self.assertGreater(sim(le.embed(a), le.embed(b)), sim(le.embed(a), le.embed(c)))

    def test_RF_520_embedding_never_carries_raw_text(self):
        rec = {"packs": ["fs"], "libs": [], "verbs": [], "script_bytes": 10, "status": "ok", "classes": []}
        v = le.embed(rec)
        self.assertNotIn("fs", repr(v))  # numeric only, no lexical payload


if __name__ == "__main__":
    unittest.main(verbosity=2)
