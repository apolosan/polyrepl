import os, sys, math, json, random, tempfile, shutil, time, unittest
_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path: sys.path.insert(0, _PY)

from learning import embed as E  # user requirement: embedding dim >= 1024


class TestEmbeddingDimension(unittest.TestCase):
    def test_REQ_embedding_dimension_is_at_least_1024(self):
        self.assertGreaterEqual(E.EMBED_DIM, 1024, "the original embedding dimension must be >= 1024")

    def test_REQ_vector_is_normalized_deterministic_and_numeric_only(self):
        rec = {"packs": ["fs", "df"], "libs": ["polars", "json"], "verbs": ["read", "write"],
               "classes": ["file_write", "structured_parse"], "script_bytes": 512, "status": "ok"}
        v1, v2 = E.embed(rec), E.embed(rec)
        self.assertEqual(len(v1), E.EMBED_DIM)
        self.assertEqual(v1, v2, "embedding must be deterministic")
        self.assertAlmostEqual(sum(x * x for x in v1) ** 0.5, 1.0, places=5)
        self.assertNotIn("fs", repr(v1), "no raw text may leak into the vector")

    def test_REQ_distinct_fingerprints_are_distinguishable_at_1024_dims(self):
        a = {"packs": ["fs"], "libs": ["json"], "verbs": ["read", "write"], "classes": ["file_write"], "script_bytes": 100, "status": "ok"}
        b = {"packs": ["fs"], "libs": ["json"], "verbs": ["read", "write"], "classes": ["file_write"], "script_bytes": 130, "status": "ok"}
        c = {"packs": ["sh"], "libs": ["subprocess"], "verbs": ["run"], "classes": ["shell"], "script_bytes": 9000, "status": "err"}
        cos = E.cosine
        self.assertGreater(cos(E.embed(a), E.embed(b)), cos(E.embed(a), E.embed(c)))


if __name__ == "__main__":
    unittest.main(verbosity=2)
