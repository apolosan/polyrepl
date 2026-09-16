import os, sys, json, tempfile, shutil, unittest
_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path: sys.path.insert(0, _PY)

import learning.config as lc  # RF-532


class TestConfigBootstrap(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="learn-cfg-")
    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def test_RF_532_bootstrap_is_transparent_and_project_scoped(self):
        cfg = lc.ensure(self.root)
        d = os.path.join(self.root, ".agent", "learning")
        self.assertTrue(os.path.isdir(d), "store dir created without asking the user")
        self.assertTrue(os.path.isfile(os.path.join(d, "config.json")))
        self.assertEqual(os.path.dirname(os.path.dirname(d)), self.root)
        self.assertEqual(cfg["embedder"], "hybrid")
        self.assertEqual(cfg["clusterer"], "xmeans")
        self.assertEqual(cfg["embed_dim"], lc.EMBED_DIM)
        self.assertGreaterEqual(cfg["kmax"], 4)

    def test_RF_532_bootstrap_is_idempotent_and_config_versioned(self):
        a = lc.ensure(self.root); b = lc.ensure(self.root)
        self.assertEqual(a["config_version"], b["config_version"])
        path = os.path.join(self.root, ".agent", "learning", "config.json")
        first = open(path, encoding="utf-8").read()
        lc.ensure(self.root)
        self.assertEqual(first, open(path, encoding="utf-8").read(), "config must not be rewritten")

    def test_RF_532_derived_defaults_scale_with_history(self):
        cfg_small = lc.ensure(self.root, n_turns=10)
        cfg_big = lc.ensure(tempfile.mkdtemp(prefix="learn-cfg2-"), n_turns=10_000)
        self.assertLessEqual(cfg_small["min_cluster"], cfg_big["min_cluster"])  # max(4, 0.5% of N)

    def test_RNF_524_privacy_defaults_are_off_and_retained_bounded(self):
        cfg = lc.ensure(self.root)
        self.assertFalse(cfg["store_prompt_text"])
        self.assertFalse(cfg["store_code_text"])
        self.assertGreater(cfg["retention_days"], 0)
        self.assertTrue(cfg["redaction"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
