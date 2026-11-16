import os, sys, json, re, tempfile, shutil, unittest
_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path: sys.path.insert(0, _PY)
_ROOT = os.path.abspath(os.path.join(_PY, "..", ".."))

from learning import config as lc, pairs as pv, universes as uni, recommend as rc  # RF-2001..RF-2013
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from learning_fixtures import seed_action, seed_env, seed_pair  # noqa: E402  RF-3109


class TestLegacyAutoExecutionIsUnreachable(unittest.TestCase):
    """RF-2013 / plan Passo 11: the v3 learner is RECOMMEND-ONLY. The v1/v2 modules stay in the tree
    as the regression net, but no production path may drive the R3 auto-execution arm."""

    def test_RF_2013_no_typescript_production_source_calls_the_r3_executor(self):
        pattern = re.compile(r"auto_invoke|learning\.invoke|invoke\.execute")
        offenders = []
        for base in ("src/repl", "src/tools"):
            d = os.path.join(_ROOT, base)
            for fn in sorted(os.listdir(d)):
                if not fn.endswith(".ts"):
                    continue
                src = open(os.path.join(d, fn), encoding="utf-8").read()
                if pattern.search(src):
                    offenders.append(f"{base}/{fn}")
        self.assertEqual(offenders, [], f"production TS still drives the R3 executor: {offenders}")

    def test_RF_2013_fresh_project_config_ships_the_legacy_consolidation_off(self):
        tmp = tempfile.mkdtemp()
        try:
            cfg = lc.ensure(tmp)
            self.assertIs(cfg["auto_consolidate"], False, "v2 clustering must not auto-run next to v3")
            self.assertIs(cfg["auto_invoke"], False, "v2 auto-invocation must be inert")
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    def test_RF_2013_v2_config_is_migrated_once_and_marked(self):
        tmp = tempfile.mkdtemp()
        try:
            d = os.path.join(tmp, ".agent", "learning")
            os.makedirs(d, exist_ok=True)
            with open(os.path.join(d, "config.json"), "w", encoding="utf-8") as fh:
                json.dump({"auto_consolidate": True, "auto_invoke": True}, fh)
            first = lc.ensure(tmp)
            self.assertIs(first["auto_consolidate"], False, "the persisted v2 flag must be flipped")
            self.assertIs(first.get("v3_migrated"), True, "the one-shot migration must be marked")
            with open(os.path.join(d, "config.json"), "w", encoding="utf-8") as fh:
                json.dump(dict(first, auto_consolidate=True), fh)
            second = lc.ensure(tmp)
            self.assertIs(second["auto_consolidate"], True,
                          "an explicit re-enable after the marker must be respected (no repeated flip)")
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    def test_RF_2013_learning_history_records_the_removal(self):
        hist = open(os.path.join(_ROOT, "docs", "LEARNING_HISTORY.md"), encoding="utf-8").read()
        self.assertIn("RF-2013", hist)
        self.assertIn("recommend-only", hist)


class TestUniverseInvariants(unittest.TestCase):
    """RF-2001/RF-2002/RNF-2003/RNF-2004: the universes are unicode-safe, monotonic and bounded."""

    def setUp(self):
        self.root = tempfile.mkdtemp()

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def test_RF_2001_unicode_narratives_round_trip_intact(self):
        samples = ["تعديل وحدة التعلم", "运行完整的测试套件", "café com acentuação", "emoji ok 🚀"]
        for i, text in enumerate(samples):
            self.assertTrue(seed_action(self.root, text, latent=[float(i)] * 48)["ok"])
        stored = [row["text"] for row in uni.load_action_universe(self.root)]
        self.assertEqual(sorted(stored), sorted(samples), "unicode narratives must survive the zstd round-trip")

    def test_RF_2001_universe_grows_monotonically_with_unique_ids(self):
        ids = set()
        for i in range(6):
            r = seed_action(self.root, f"action {i}", latent=[float(i)] * 48)
            self.assertTrue(r["ok"])
            ids.add(r["id"])
            self.assertEqual(len(uni.load_action_universe(self.root)), i + 1,
                             "appends must be visible to the very next read")
        self.assertEqual(len(ids), 6, "every record must carry a distinct id")

    def test_RNF_2006_corrupt_pairs_file_degrades_instead_of_raising(self):
        # RF-3109: the pair index lives in SQLite; a corrupt store must degrade, never raise.
        d = uni.learning_dir(self.root)
        os.makedirs(d, exist_ok=True)
        with open(os.path.join(d, "learning.sqlite"), "wb") as fh:
            fh.write(b"this is not a sqlite database" * 64)
        self.assertEqual(pv.pair_count(self.root), 0)
        self.assertEqual(uni.counts(self.root), {"action": 0, "environment": 0, "pairs": 0})
        out = rc.recommend(self.root, env_latent=[0.0] * 48)
        self.assertIn("active", out, "a corrupt store must degrade, never raise")


class TestFloorDynamics(unittest.TestCase):
    """RF-2005: the floor is a CONFIGURABLE gate, and lowering it activates the section immediately."""

    def setUp(self):
        self.root = tempfile.mkdtemp()

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def _seed(self, n):
        for i in range(n):
            e = seed_env(self.root, f"env {i}", latent=[0.0 if i % 2 == 0 else 10.0] * 48)
            a = seed_action(self.root, f"action {i}", latent=[float(i)] * 48)
            seed_pair(self.root, env_id=e["id"], action_id=a["id"], score=8.0 - i * 0.1)

    def test_RF_2005_lowering_the_floor_activates_without_dropping_pairs(self):
        self._seed(6)
        self.assertFalse(rc.recommend(self.root, env_latent=[0.0] * 48)["active"], "6 < 20")
        self.assertEqual(pv.pair_count(self.root), 6, "the below-floor pass must not delete pairs")
        out = rc.recommend(self.root, env_latent=[0.0] * 48, min_samples=5)
        self.assertTrue(out["active"], out.get("reason"))
        self.assertEqual(pv.pair_count(self.root), 6, "the pairs are preserved across the floor change")

    def test_RF_2005_floor_change_is_visible_in_the_published_status(self):
        self._seed(6)
        rc.recommend(self.root, env_latent=[0.0] * 48, min_samples=5)
        snap = rc.read_v3_status(self.root)
        self.assertEqual(snap["min_samples"], 5)
        self.assertEqual(snap["pair_count"], 6)
        self.assertTrue(snap["active"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
