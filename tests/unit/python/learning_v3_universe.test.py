import os, sys, json, math, time, random, tempfile, shutil, unittest
_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path: sys.path.insert(0, _PY)

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from learning import recommend as rc  # noqa: E402
from learning import universes as uni  # RF-2001 / RF-2002 / RNF-2004 / RNF-2003
from learning_fixtures import seed_action, seed_env  # noqa: E402  RF-3109: SQLite-backed fixtures


class TestUniverses(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp()

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def test_RF_2001_action_universe_appends_latent_records(self):
        r = seed_action(self.root, "edit src/repl/envelope.ts", latent=[0.1] * 48)
        self.assertTrue(r["ok"])
        r2 = seed_action(self.root, "run vitest on the learning battery", latent=[0.2] * 48)
        self.assertTrue(r2["ok"])
        rows = {row["id"]: row for row in uni.load_action_universe(self.root)}
        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[r["id"]]["text"], "edit src/repl/envelope.ts")
        self.assertEqual(len(rows[r["id"]]["latent"]), 48)
        self.assertNotEqual(r["id"], r2["id"])

    def test_RF_2002_env_universe_is_separate_from_action_universe(self):
        seed_action(self.root, "action text", latent=[0.1] * 48)
        seed_env(self.root, "env text", latent=[0.9] * 48)
        self.assertEqual(len(uni.load_action_universe(self.root)), 1)
        self.assertEqual(len(uni.load_env_universe(self.root)), 1)
        c = uni.counts(self.root)
        self.assertEqual((c["action"], c["environment"]), (1, 1))

    def test_RNF_2004_project_isolation_between_roots(self):
        other = tempfile.mkdtemp()
        try:
            seed_action(self.root, "root A action", latent=[0.1] * 48)
            seed_action(other, "root B action", latent=[0.2] * 48)
            self.assertEqual([r["text"] for r in uni.load_action_universe(self.root)], ["root A action"])
            self.assertEqual([r["text"] for r in uni.load_action_universe(other)], ["root B action"])
        finally:
            shutil.rmtree(other, ignore_errors=True)

    def test_RNF_2003_stored_text_is_capped_at_2000_chars(self):
        long_text = "x" * 5000
        seed_env(self.root, long_text, latent=[0.0] * 48)
        rows = uni.load_env_universe(self.root)
        self.assertEqual(len(rows[0]["text"]), 2000)

    def test_RF_2001_rejects_wrong_dimension_latents(self):
        r = rc.learn_turn(self.root, "env", "bad", 1, env_latent=[0.1] * 48, action_latent=[0.1] * 10)
        self.assertFalse(r["pair"]["ok"])
        self.assertIn("latent", r["pair"]["error"])
        self.assertEqual(uni.counts(self.root)["action"], 0)

    def test_RF_2001_missing_universe_reads_as_empty_never_raises(self):
        self.assertEqual(uni.load_action_universe(self.root), [])
        self.assertEqual(uni.load_env_universe("/nonexistent/root"), [])
        self.assertEqual(uni.counts("/nonexistent/root")["pairs"], 0)

    def test_RF_2001_auto_encodes_when_no_latent_is_supplied(self):
        r = rc.learn_turn(self.root, "auto encoded env text", "auto encoded action text", 2)
        self.assertTrue(r["pair"]["ok"], r)
        rows = uni.load_action_universe(self.root)
        self.assertEqual(len(rows[0]["latent"]), 48)
        self.assertIn("degraded", r)


if __name__ == "__main__":
    unittest.main(verbosity=2)
