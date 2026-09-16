"""tests/unit/python/learning_pattern_gate.test.py -- user requirement: >= 20 samples (NON-NEGOTIABLE).

Pattern detection, clustering AND generalization must not start below MIN_PATTERN_SAMPLES = 20.
This is a hard gate: 19 samples produce zero patterns/skills; 20 samples allow detection.
"""
import os, sys, tempfile, shutil, unittest

_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path:
    sys.path.insert(0, _PY)

from learning import config as C, consolidate as CO, clusters as CL, telemetry as T, store as S


def synth(root, n):
    C.ensure(root)
    path = C.jsonl_path(root)
    for i in range(n):
        T.append(path, {"ts": f"2026-09-10T00:{i % 60:02d}:00Z", "session": f"s{i % 3}", "turn_index": i,
                        "code_hash": f"h{i}", "status": "ok", "duration_ms": 5, "script_bytes": 80 + i,
                        "packs": ["df" if i % 2 == 0 else "sh"], "libs": ["polars" if i % 2 == 0 else "subprocess"],
                        "verbs": ["read" if i % 2 == 0 else "run"], "classes": ["structured_parse" if i % 2 == 0 else "shell"]})
    return path


class TestMinimumSampleGate(unittest.TestCase):
    def test_REQ_min_pattern_samples_is_twenty_and_config_never_goes_below(self):
        self.assertEqual(C.MIN_PATTERN_SAMPLES, 20, "the floor is a user requirement")
        for n in (0, 5, 19, 20, 100, 10_000, 1_000_000):
            cfg = C._derived(n)
            self.assertGreaterEqual(cfg["min_cluster"], 20, f"n={n}")

    def test_REQ_candidate_rule_rejects_19_and_accepts_20(self):
        cfg = {"min_cluster": 20, "min_sessions": 3, "similarity_min": 0.72, "stability_min": 0.6}
        base = {"sessions": 3, "intra_sim": 0.9, "stability": 0.8}
        self.assertFalse(CL.is_candidate({**base, "size": 19}, cfg), "19 samples must NOT be a pattern")
        self.assertTrue(CL.is_candidate({**base, "size": 20}, cfg), "20 samples is the floor")

    def test_REQ_default_candidate_rule_uses_the_floor(self):
        base = {"sessions": 3, "intra_sim": 0.9, "stability": 0.8}
        self.assertFalse(CL.is_candidate({**base, "size": 19}, {}))
        self.assertTrue(CL.is_candidate({**base, "size": 20}, {}))

    def test_REQ_consolidate_skips_detection_below_twenty(self):
        root = tempfile.mkdtemp(prefix="gate19-")
        try:
            synth(root, 19)
            report = CO.consolidate(root)
            self.assertEqual(report["status"], "ok")
            self.assertEqual(report["turns"], 19)
            self.assertEqual(report["clusters"], 0, "no clustering below the gate")
            self.assertEqual(report["candidates"], 0)
            self.assertEqual(report["skills_created"], 0, "no generalization below the gate")
            self.assertEqual(report["reason"], "insufficient_samples")
            st = S.Store(root)
            try:
                self.assertEqual(st.conn.execute("SELECT COUNT(*) FROM clusters").fetchone()[0], 0)
                self.assertEqual(st.conn.execute("SELECT COUNT(*) FROM cluster_members").fetchone()[0], 0)
            finally:
                st.close()
        finally:
            shutil.rmtree(root, ignore_errors=True)

    def test_REQ_consolidate_detects_at_exactly_twenty(self):
        root = tempfile.mkdtemp(prefix="gate20-")
        try:
            synth(root, 20)
            report = CO.consolidate(root)
            self.assertEqual(report["status"], "ok")
            self.assertEqual(report["turns"], 20)
            self.assertNotEqual(report["reason"], "insufficient_samples")
            self.assertGreaterEqual(report["clusters"], 1, "20 samples must allow detection")
        finally:
            shutil.rmtree(root, ignore_errors=True)

    def test_REQ_skills_are_only_synthesized_above_the_gate(self):
        root = tempfile.mkdtemp(prefix="gate-skill-")
        try:
            synth(root, 19)
            self.assertEqual(CO.consolidate(root)["skills_created"], 0)
        finally:
            shutil.rmtree(root, ignore_errors=True)


if __name__ == "__main__":
    unittest.main(verbosity=2)
