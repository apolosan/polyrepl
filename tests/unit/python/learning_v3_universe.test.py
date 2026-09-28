import os, sys, json, math, time, random, tempfile, shutil, unittest
_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path: sys.path.insert(0, _PY)

from learning import universes as uni  # RF-2001 / RF-2002 / RNF-2004 / RNF-2003


class TestUniverses(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp()

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def test_RF_2001_action_universe_appends_latent_records(self):
        r = uni.record_action(self.root, "edit src/repl/envelope.ts", latent=[0.1] * 48)
        self.assertTrue(r["ok"])
        r2 = uni.record_action(self.root, "run vitest on the learning battery", latent=[0.2] * 48)
        self.assertTrue(r2["ok"])
        rows = uni.load_action_universe(self.root)
        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[0]["text"], "edit src/repl/envelope.ts")
        self.assertEqual(len(rows[0]["latent"]), 48)
        self.assertNotEqual(rows[0]["id"], r2["id"])

    def test_RF_2002_env_universe_is_separate_from_action_universe(self):
        uni.record_action(self.root, "action text", latent=[0.1] * 48)
        uni.record_env(self.root, "env text", latent=[0.9] * 48, meta={"locale": "en-us"})
        self.assertEqual(len(uni.load_action_universe(self.root)), 1)
        self.assertEqual(len(uni.load_env_universe(self.root)), 1)
        c = uni.counts(self.root)
        self.assertEqual((c["action"], c["environment"]), (1, 1))

    def test_RNF_2004_project_isolation_between_roots(self):
        other = tempfile.mkdtemp()
        try:
            uni.record_action(self.root, "root A action", latent=[0.1] * 48)
            uni.record_action(other, "root B action", latent=[0.2] * 48)
            self.assertEqual([r["text"] for r in uni.load_action_universe(self.root)], ["root A action"])
            self.assertEqual([r["text"] for r in uni.load_action_universe(other)], ["root B action"])
        finally:
            shutil.rmtree(other, ignore_errors=True)

    def test_RNF_2003_stored_text_is_capped_at_2000_chars(self):
        long_text = "x" * 5000
        uni.record_env(self.root, long_text, latent=[0.0] * 48)
        rows = uni.load_env_universe(self.root)
        self.assertEqual(len(rows[0]["text"]), 2000)

    def test_RF_2001_rejects_wrong_dimension_latents(self):
        r = uni.record_action(self.root, "bad", latent=[0.1] * 10)
        self.assertFalse(r["ok"])
        self.assertIn("latent", r["error"])

    def test_RF_2001_missing_universe_reads_as_empty_never_raises(self):
        self.assertEqual(uni.load_action_universe(self.root), [])
        self.assertEqual(uni.load_env_universe("/nonexistent/root"), [])
        self.assertEqual(uni.counts("/nonexistent/root")["pairs"], 0)

    def test_RF_2001_auto_encodes_when_no_latent_is_supplied(self):
        r = uni.record_action(self.root, "auto encoded action text")
        self.assertTrue(r["ok"])
        rows = uni.load_action_universe(self.root)
        self.assertEqual(len(rows[0]["latent"]), 48)
        self.assertIn("degraded", rows[0]["meta"] if isinstance(rows[0].get("meta"), dict) else {})

    def test_RF_2001_universe_is_bounded_by_max_entries(self):
        for i in range(12):
            uni.record_action(self.root, f"action {i}", latent=[float(i)] * 48, max_entries=10)
        self.assertEqual(len(uni.load_action_universe(self.root)), 10)


if __name__ == "__main__":
    unittest.main(verbosity=2)
