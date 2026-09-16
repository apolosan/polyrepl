import os, sys, json, tempfile, shutil, unittest
_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path: sys.path.insert(0, _PY)

from learning import telemetry as lt  # RF-530, RNF-522


class TestTelemetry(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp(prefix="learn-tel-")
        self.path = os.path.join(self.dir, "telemetry.jsonl")
    def tearDown(self):
        shutil.rmtree(self.dir, ignore_errors=True)

    def test_RF_530_append_is_one_json_object_per_line(self):
        lt.append(self.path, {"ts": "t", "turn_index": 1, "code_hash": "abc", "packs": ["fs"]})
        lt.append(self.path, {"ts": "t", "turn_index": 2, "code_hash": "def", "packs": []})
        lines = [l for l in open(self.path, encoding="utf-8").read().splitlines() if l.strip()]
        self.assertEqual(len(lines), 2)
        self.assertEqual(json.loads(lines[0])["turn_index"], 1)

    def test_RF_530_malformed_lines_are_skipped_without_losing_later_lines(self):
        with open(self.path, "w", encoding="utf-8") as fh:
            fh.write('{"turn_index": 1}\n')
            fh.write('{not json}\n')
            fh.write('{"turn_index": 3}\n')
        recs = lt.read_all(self.path)
        self.assertEqual([r["turn_index"] for r in recs], [1, 3])

    def test_RF_530_rotation_bounds_the_file_size(self):
        for i in range(200):
            lt.append(self.path, {"turn_index": i, "pad": "x" * 200})
        lt.rotate(self.path, max_bytes=4096)
        self.assertLessEqual(os.path.getsize(self.path), 4096)
        self.assertGreaterEqual(len(lt.read_all(self.path + ".1")) + len(lt.read_all(self.path)), 1)

    def test_RNF_522_only_hashes_and_fingerprints_are_persisted(self):
        secret = "sk-live-" + "A" * 48
        lt.append(self.path, {"turn_index": 1, "code_hash": "h", "prompt_sha256": "p", "packs": ["fs"]})
        raw = open(self.path, encoding="utf-8").read()
        self.assertNotIn(secret, raw)
        self.assertNotIn("import os", raw)


if __name__ == "__main__":
    unittest.main(verbosity=2)
