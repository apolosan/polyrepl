"""tests/unit/python/learning_gate_verdict.test.py

RF-GATE-VERDICT (2026-09-20, plan docs/VALIDATION_PLAN_UNSUPERVISED_LEARNING.md Phase 1):
a zero-candidate run must be DIAGNOSABLE. `is_candidate()` collapsed six gates into a bare bool,
so "the corpus is wrong" and "one gate blocked" were indistinguishable, and the stored cluster row
kept no separation/stability evidence at all (audit findings F-02, F-03, F-07).

Battery (W1-W12):
  W1. the verdict names the blocking gate for EACH of the six gates, in isolation
  W2. the verdict carries value/threshold/gap, so the margin is arguable instead of silent
  W3. is_candidate() is EXACTLY verdict["ok"] over a sweep -- one rule, two views, no drift
  W4. a passing cluster reports ok=True, gate=None and does NOT fabricate a gap
  W5. `separation` ABSENT is not a veto (legacy callers never measured it); -1.0 PRESENT is one
  W6. the audit veto is reported as the blocking gate and outranks every numeric gate
  W7. the verdict is pure: it never mutates the cluster it judges
  W8. blocked_by_gate() aggregates the verdicts so a zero-candidate run has a named cause
  W9. near_misses() ranks blocked clusters by gap, nearest-to-passing first
  W10. the report exposes blocked_by_gate + near_misses on a real zero-candidate run
  W11. the verdict survives a store round-trip (save_clusters -> cluster_rows)
  W12. end-to-end: one broad family yields ZERO candidates AND a named gate explaining it
"""
import os
import shutil
import sys
import tempfile
import unittest

_HERE = os.path.dirname(os.path.abspath(__file__))
_PY = os.path.abspath(os.path.join(_HERE, "..", "..", "..", "src", "python"))
if _PY not in sys.path:
    sys.path.insert(0, _PY)

from learning import clusters as CL          # noqa: E402
from learning import consolidate as CO       # noqa: E402
from learning import store as ST             # noqa: E402

CFG = {"min_cluster": 20, "min_sessions": 3, "similarity_min": 0.72,
       "separation_min": 0.05, "stability_min": 0.6}


def _cluster(**over):
    """A cluster that passes every gate unless the caller overrides one."""
    base = {"id": 1, "label": "read -> write", "size": 40, "sessions": 4, "intra_sim": 0.90,
            "separation": 0.30, "stability": 0.90, "records": [], "packs": [], "members": []}
    base.update(over)
    return base


def _records(n, status="ok"):
    return [{"session": f"s{i % 3}", "turn_index": i, "status": status, "packs": ["fs"],
             "primitives": [], "helper_traceback": (status != "ok")} for i in range(n)]


class TestVerdictNamesTheGate(unittest.TestCase):
    """W1/W2/W6: the six gates are individually nameable and carry their margin."""

    def test_W1_each_gate_is_named_in_isolation(self):
        cases = {
            "size": _cluster(size=19),
            "sessions": _cluster(sessions=2),
            "intra_sim": _cluster(intra_sim=0.50),
            "separation": _cluster(separation=0.01),
            "stability": _cluster(stability=0.10),
        }
        for gate, cluster in cases.items():
            verdict = CL.candidate_verdict(cluster, CFG)
            self.assertFalse(verdict["ok"], f"{gate} must block")
            self.assertEqual(verdict["gate"], gate, f"verdict must NAME the {gate} gate: {verdict}")

    def test_W1_audit_is_a_named_gate_too(self):
        cluster = _cluster(size=100, records=_records(30, status="error"), packs=["fs"])
        verdict = CL.candidate_verdict(cluster, CFG)
        self.assertFalse(verdict["ok"])
        self.assertEqual(verdict["gate"], "audit", verdict)

    def test_W2_the_margin_is_reported_not_just_the_refusal(self):
        verdict = CL.candidate_verdict(_cluster(separation=0.01), CFG)
        self.assertAlmostEqual(verdict["value"], 0.01, places=4)
        self.assertAlmostEqual(verdict["threshold"], 0.05, places=4)
        self.assertAlmostEqual(verdict["gap"], 0.04, places=4,
                               msg="gap must be the distance to passing, so the fix is quantifiable")
        # a different gate reports ITS OWN numbers, not a copy of the first
        other = CL.candidate_verdict(_cluster(size=11), CFG)
        self.assertEqual(other["gate"], "size")
        self.assertEqual(other["value"], 11)
        self.assertEqual(other["threshold"], 20)
        self.assertEqual(other["gap"], 9)

    def test_W6_the_audit_veto_outranks_every_numeric_gate(self):
        # This cluster ALSO fails size; the verdict must still report the audit, because the audit
        # is the strongest evidence (its own turns demonstrate failure).
        cluster = _cluster(size=5, records=_records(30, status="error"), packs=["fs"])
        verdict = CL.candidate_verdict(cluster, CFG)
        self.assertEqual(verdict["gate"], "audit", "audit evidence outranks a numeric shortfall")


class TestVerdictAgreesWithTheRule(unittest.TestCase):
    """W3/W4/W5/W7: one rule, two views; pure; absence is not a veto."""

    def test_W3_is_candidate_is_exactly_the_verdict_over_a_sweep(self):
        grid = []
        for size in (10, 19, 20, 40, 100):
            for sessions in (1, 2, 3, 5):
                for sep in (-1.0, 0.0, 0.04, 0.05, 0.30):
                    grid.append(_cluster(size=size, sessions=sessions, separation=sep,
                                         intra_sim=0.80, stability=0.70))
        self.assertEqual(len(grid), 100)
        for cluster in grid:
            verdict = CL.candidate_verdict(cluster, CFG)
            self.assertEqual(CL.is_candidate(cluster, CFG), verdict["ok"],
                             f"two views of one rule disagree: {cluster} -> {verdict}")
        # the sweep must actually contain both outcomes, otherwise the equality is vacuous
        outcomes = {CL.candidate_verdict(c, CFG)["ok"] for c in grid}
        self.assertEqual(outcomes, {True, False}, "the sweep must exercise both sides")

    def test_W4_a_passing_cluster_has_no_gate_and_no_invented_gap(self):
        verdict = CL.candidate_verdict(_cluster(), CFG)
        self.assertTrue(verdict["ok"], verdict)
        self.assertIsNone(verdict["gate"], "a passing cluster blocks on nothing")
        self.assertIsNone(verdict["gap"], "a passing cluster has no margin to close")

    def test_W5_absence_of_separation_is_not_evidence_against(self):
        without = _cluster()
        without.pop("separation")
        self.assertTrue(CL.candidate_verdict(without, CFG)["ok"],
                        "a caller that never measured separation must not be vetoed by it")
        # ...but an explicitly MEASURED -1.0 is a real veto (a lone cluster has no siblings)
        measured = CL.candidate_verdict(_cluster(separation=-1.0), CFG)
        self.assertFalse(measured["ok"], "a measured -1.0 separation is a real veto")
        self.assertEqual(measured["gate"], "separation")

    def test_W7_the_verdict_never_mutates_the_cluster_it_judges(self):
        cluster = _cluster(separation=0.01)
        before = {k: (list(v) if isinstance(v, list) else v) for k, v in cluster.items()}
        CL.candidate_verdict(cluster, CFG)
        self.assertEqual(cluster, before, "judging a cluster must not rewrite it")


class TestBlockedAggregation(unittest.TestCase):
    """W8/W9: a zero-candidate run must have a named cause and a ranked shortlist."""

    def test_W8_blocked_by_gate_counts_each_cause(self):
        clusters = [_cluster(separation=0.01), _cluster(separation=0.02),
                    _cluster(size=5), _cluster()]
        counts = CL.blocked_by_gate(clusters, CFG)
        self.assertEqual(counts.get("separation"), 2, counts)
        self.assertEqual(counts.get("size"), 1, counts)
        self.assertNotIn(None, counts, "a passing cluster is not a blocked cause")
        self.assertEqual(sum(counts.values()), 3)

    def test_W9_near_misses_are_ranked_by_distance_to_passing(self):
        clusters = [_cluster(separation=0.001), _cluster(size=5), _cluster(separation=0.049)]
        ranked = CL.near_misses(clusters, CFG, limit=2)
        self.assertEqual(len(ranked), 2, "limit must be honoured")
        self.assertEqual(ranked[0]["gate"], "separation")
        self.assertAlmostEqual(ranked[0]["gap"], 0.001, places=4,
                               msg="the closest miss comes first (0.049 vs threshold 0.05)")
        self.assertAlmostEqual(ranked[1]["gap"], 0.049, places=4,
                               msg="the second miss is 0.001 vs threshold 0.05")
        self.assertLess(ranked[0]["gap"], ranked[1]["gap"], "ranking is ascending by gap")
        self.assertAlmostEqual(ranked[0]["value"], 0.049, places=4)

    def test_W9_near_misses_never_include_a_passing_cluster(self):
        ranked = CL.near_misses([_cluster(), _cluster(size=5)], CFG, limit=10)
        self.assertEqual([r["gate"] for r in ranked], ["size"])


class TestEvidenceSurvivesTheStore(unittest.TestCase):
    """W11: the evidence must outlive the run (audit F-03)."""

    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="gate-verdict-")

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def test_W11_separation_and_stability_survive_the_round_trip(self):
        store = ST.Store(self.root)
        try:
            run_id = store.record_run("consolidate", "t0", "t1", 1, 2, "ok", {})
            # The store PERSISTS the verdict; the pipeline (consolidate) is what computes it and
            # hands over the named gate -- so the fixture supplies both, exactly as the pipeline does.
            store.save_clusters(run_id, [_cluster(separation=0.123, stability=0.456,
                                                  is_candidate=False, gate="separation",
                                                  centroid=[1.0, 0.0])])
            rows = store.cluster_rows()
        finally:
            store.close()
        self.assertEqual(len(rows), 1, rows)
        row = rows[0]
        self.assertAlmostEqual(float(row["separation"]), 0.123, places=4,
                               msg="separation is the deciding evidence: it must be persisted")
        self.assertAlmostEqual(float(row["stability"]), 0.456, places=4)
        self.assertFalse(row["is_candidate"])
        self.assertEqual(row["gate"], "separation",
                         "the blocking gate must survive too, or the evidence is mute")


class TestEndToEndDiagnosability(unittest.TestCase):
    """W10/W12: one broad family -> zero candidates AND a named explanation."""

    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="gate-e2e-")

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def _one_broad_family(self, sessions=2, per_session=12):
        rows = []
        for s in range(sessions):
            for i in range(per_session):
                rows.append({"ts": f"2026-09-{10 + i % 9:02d}T00:{i % 60:02d}:00Z",
                             "session": f"s{s}", "turn_index": i, "code_hash": f"h{s}-{i}",
                             "status": "ok", "duration_ms": 10, "script_bytes": 100,
                             "packs": ["fs"], "libs": ["builtin"], "verbs": ["read", "write"],
                             "classes": ["file"]})
        return rows

    def test_W12_a_zero_candidate_run_is_explained_by_a_named_gate(self):
        from learning import config as C
        from learning import telemetry as T
        C.ensure(self.root)
        for record in self._one_broad_family():
            T.append(C.jsonl_path(self.root), record)
        report = CO.consolidate(self.root, now="2026-09-20T00:00:00")
        self.assertEqual(report["candidates"], 0,
                         f"one broad family must never promote: {report.get('reason')}")
        self.assertGreaterEqual(report["clusters"], 1, "the corpus must actually form clusters")
        blocked = report.get("blocked_by_gate") or {}
        self.assertTrue(blocked, "a zero-candidate run MUST name its cause (F-02)")
        self.assertTrue(all(k in ("audit", "size", "sessions", "intra_sim", "separation",
                                  "stability") for k in blocked), blocked)
        self.assertIsInstance(report.get("near_misses"), list,
                              "the shortlist of closest misses must be exposed (F-07)")


if __name__ == "__main__":
    unittest.main(verbosity=2)
