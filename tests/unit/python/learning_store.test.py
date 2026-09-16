import os, sys, json, tempfile, shutil, unittest
_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path: sys.path.insert(0, _PY)

from learning import store as ls  # RF-531/533, RNF-523


def _rec(i, code_hash=None, packs=("fs",)):
    return {"ts": f"2026-09-15T00:00:{i:02d}Z", "session": "s1", "turn_index": i,
            "code_hash": code_hash or f"h{i:02d}", "status": "ok", "duration_ms": 10 + i,
            "script_bytes": 100 + i, "packs": list(packs), "libs": ["json"], "verbs": ["read"]}


class TestStore(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="learn-store-")
        self.st = ls.Store(self.root)
    def tearDown(self):
        self.st.close(); shutil.rmtree(self.root, ignore_errors=True)

    def test_RF_531_identical_scripts_dedup_to_one_compressed_blob(self):
        self.st.ingest_records([_rec(1, "dup"), _rec(2, "dup"), _rec(3, "other")])
        self.assertEqual(self.st.count_turns(), 3)
        self.assertEqual(self.st.blob_count(), 2, "content-addressed dedup")
        blob = self.st.get_blob("dup")
        self.assertIsInstance(blob, bytes)
        import zlib
        self.assertIsInstance(zlib.decompress(blob), bytes)

    def test_RF_533_vector_roundtrip_is_exact_within_tolerance(self):
        self.st.ingest_records([_rec(1)])
        vec = [0.5, -0.25, 0.125] + [0.0] * 189
        self.st.put_vector(1, vec)
        got = self.st.get_vector(1)
        self.assertEqual(len(got), 192)
        for a, b in zip(vec, got):
            self.assertLessEqual(abs(a - b), 1e-6)

    def test_RF_534_bruteforce_knn_orders_by_cosine_similarity(self):
        self.st.ingest_records([_rec(1), _rec(2), _rec(3)])
        self.st.put_vector(1, [1.0] + [0.0] * 191)
        self.st.put_vector(2, [0.0, 1.0] + [0.0] * 190)
        self.st.put_vector(3, [0.9, 0.1] + [0.0] * 190)
        top = self.st.knn([1.0] + [0.0] * 191, k=2)
        self.assertEqual([t for t, _ in top][0], 1)
        self.assertEqual([t for t, _ in top][1], 3)

    def test_RF_533_rebuild_from_jsonl_reproduces_the_store(self):
        recs = [_rec(i) for i in range(5)]
        self.st.ingest_records(recs)
        self.st.export_jsonl(self.st.jsonl_path)
        self.st.purge()
        self.assertEqual(self.st.count_turns(), 0)
        self.st.ingest_jsonl(self.st.jsonl_path)
        self.assertEqual(self.st.count_turns(), 5)

    def test_RNF_523_purge_removes_all_traces(self):
        self.st.ingest_records([_rec(1)])
        self.st.purge()
        self.assertEqual(self.st.count_turns(), 0)
        self.assertEqual(self.st.blob_count(), 0)


if __name__ == "__main__":
    unittest.main(verbosity=2)
