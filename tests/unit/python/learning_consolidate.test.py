import os, sys, math, json, random, subprocess, tempfile, shutil, time, unittest
_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path: sys.path.insert(0, _PY)

from learning import consolidate as CO, telemetry as T, store as S, config as C  # RF-570..572, RNF-570

# Fixture note: the corpus is 6 sessions x 12 turns (72 samples, ~36 per recurring pattern) so the
# non-negotiable MIN_PATTERN_SAMPLES = 20 gate is satisfied per cluster; a 3x12 corpus would leave
# ~18 samples per pattern and correctly produce NO candidate.


def corpus(n_sessions=6, per_session=12, pattern_a=("df", "polars", "read"), pattern_b=("sh", "subprocess", "run")):
    rows = []
    for s in range(n_sessions):
        for i in range(per_session):
            pack, lib, verb = pattern_a if i % 2 == 0 else pattern_b
            rows.append({"ts": f"2026-09-{10+s:02d}T00:{i:02d}:00Z", "session": f"s{s}", "turn_index": i,
                         "code_hash": f"h{s}-{i}", "status": "ok", "duration_ms": 10 + i,
                         "script_bytes": 100 + i, "packs": [pack], "libs": [lib], "verbs": [verb],
                         "classes": ["structured_parse" if pack == "df" else "shell"]})
    return rows


class TestConsolidate(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="learn-cons-")
        C.ensure(self.root)
        self.jsonl = C.jsonl_path(self.root)
        for rec in corpus():
            T.append(self.jsonl, rec)
    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def test_RF_570_pipeline_ingests_embeds_clusters_and_persists_members(self):
        report = CO.consolidate(self.root)
        self.assertEqual(report["status"], "ok", report)
        self.assertEqual(report["turns"], 72)
        self.assertGreaterEqual(report["embedded_this_run"], 72)
        self.assertGreaterEqual(report["clusters"], 2)
        self.assertEqual(report["embed_dim"], 1024)
        self.assertGreater(report["latent_dim"], 0)
        st = S.Store(self.root)
        try:
            self.assertGreater(st.conn.execute("SELECT COUNT(*) FROM cluster_members").fetchone()[0], 0)
            self.assertEqual(st.get_meta("last_processed_turn") is not None, True)
        finally:
            st.close()

    def test_RF_570_second_run_is_incremental_and_idempotent(self):
        CO.consolidate(self.root)
        again = CO.consolidate(self.root)
        self.assertEqual(again["embedded_this_run"], 0, "no turn may be re-embedded")
        self.assertEqual(again["turns"], 72)

    def test_RF_572_stability_grows_across_runs_and_gates_candidates(self):
        first = CO.consolidate(self.root, force_synthesis=False)
        second = CO.consolidate(self.root, force_synthesis=False)
        self.assertEqual(first["candidates"], 0, "first run cannot claim stability")
        self.assertGreaterEqual(second["max_stability"], 0.6, "identical reruns must be stable")
        self.assertGreaterEqual(second["candidates"], 1, "stable multi-session clusters are candidates")

    def test_RF_571_cli_entrypoint_runs_without_any_agent(self):
        out = subprocess.run([sys.executable, "-m", "learning.consolidate", "--project-root", self.root],
                             capture_output=True, text=True, cwd=os.path.join(_PY), timeout=600)
        self.assertEqual(out.returncode, 0, out.stderr[-400:])
        self.assertIn('"status"', out.stdout)

    def test_RNF_570_lock_prevents_concurrent_runs(self):
        lock = CO.acquire_lock(self.root)
        self.assertTrue(lock)
        try:
            self.assertFalse(CO.acquire_lock(self.root))
            blocked = CO.consolidate(self.root)
            self.assertEqual(blocked["status"], "locked")
        finally:
            CO.release_lock(self.root)
        self.assertTrue(CO.acquire_lock(self.root))
        CO.release_lock(self.root)

    def test_RNF_570_empty_project_is_safe(self):
        self.jsonl_empty = tempfile.mkdtemp(prefix="learn-empty-")
        try:
            report = CO.consolidate(self.jsonl_empty)
            self.assertEqual(report["status"], "ok")
            self.assertEqual(report["turns"], 0)
            self.assertEqual(report["clusters"], 0)
        finally:
            shutil.rmtree(self.jsonl_empty, ignore_errors=True)


if __name__ == "__main__":
    unittest.main(verbosity=2)
