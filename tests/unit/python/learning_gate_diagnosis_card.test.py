"""tests/unit/python/learning_gate_diagnosis_card.test.py

RF-GATE-DIAGNOSIS (2026-09-20, plan Phase 1.3/1.4): the operator must be able to READ why nothing
promoted. The card rendered `candidates=0` for four distinct causes (audit finding F-07), and the
report's named gate (F-02) had no surface outside the process that produced it.

Battery (X1-X10):
  X1. the card carries blocked_by_gate so the cause survives the process
  X2. the card carries the near-miss shortlist, ranked, with its margin
  X3. the card preserves the PREVIOUS diagnosis when a report says nothing about gates
  X4. an explicit empty report CLEARS the diagnosis (no stale evidence)
  X5. the values are ASCII and length-bounded: the card must never inflate the envelope
  X6. helpers.learn.status() exposes the diagnosis to the model
  X7. helpers.learn.verdict() explains ONE cluster on demand
  X8. the card is written and re-read intact (round trip through disk)
  X9. a zero-candidate report is diagnosable end to end: consolidate -> card -> read
  X10. a passing run reports an EMPTY blocked_by_gate (no invented cause)
"""
import json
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
from learning import config as C             # noqa: E402
from learning import consolidate as CO       # noqa: E402
from learning import status as ST            # noqa: E402
from learning import telemetry as T          # noqa: E402


def _cluster(**over):
    base = {"id": 1, "label": "read -> write", "size": 40, "sessions": 4, "intra_sim": 0.90,
            "separation": 0.30, "stability": 0.90, "records": [], "packs": [], "members": []}
    base.update(over)
    return base


class TestCardCarriesTheDiagnosis(unittest.TestCase):
    """X1-X5: the named cause must reach the operator, bounded and honest."""

    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="gate-card-")
        C.ensure(self.root)

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def test_X1_blocked_by_gate_reaches_the_card(self):
        report = {"status": "ok", "turns": 48, "clusters": 2, "candidates": 0,
                  "blocked_by_gate": {"separation": 2}}
        card = ST.build_card(self.root, report, duration_ms=10)
        self.assertEqual(card.get("blocked_by_gate"), {"separation": 2},
                         "the named cause must survive into the card (F-07)")

    def test_X2_near_misses_reach_the_card_ranked_and_bounded(self):
        report = {"status": "ok", "turns": 48, "clusters": 3, "candidates": 0,
                  "near_misses": [{"gate": "separation", "gap": 0.001, "value": 0.049,
                                   "threshold": 0.05, "size": 40, "label": "read -> write"}]}
        card = ST.build_card(self.root, report)
        misses = card.get("near_misses") or []
        self.assertEqual(len(misses), 1, misses)
        self.assertEqual(misses[0]["gate"], "separation")
        self.assertAlmostEqual(float(misses[0]["gap"]), 0.001, places=4)

    def test_X3_a_report_silent_about_gates_preserves_the_previous_diagnosis(self):
        ST.write_card(self.root, {"status": "ok", "turns": 48, "clusters": 2, "candidates": 0,
                                  "blocked_by_gate": {"separation": 2},
                                  "near_misses": [{"gate": "separation", "gap": 0.001}]})
        # A bundle import says nothing about candidacy: it must NOT erase the diagnosis.
        card = ST.build_card(self.root, {"status": "ok", "turns": 48})
        self.assertEqual(card.get("blocked_by_gate"), {"separation": 2},
                         "silence is not evidence (S4): the previous cause must persist")

    def test_X4_an_explicit_empty_diagnosis_clears_it(self):
        ST.write_card(self.root, {"status": "ok", "turns": 48, "clusters": 2, "candidates": 0,
                                  "blocked_by_gate": {"separation": 2}})
        card = ST.build_card(self.root, {"status": "ok", "turns": 48, "candidates": 1,
                                         "blocked_by_gate": {}, "near_misses": []})
        self.assertEqual(card.get("blocked_by_gate"), {},
                         "an explicit empty diagnosis means 'nothing is blocked'")
        self.assertEqual(card.get("near_misses"), [])

    def test_X5_the_diagnosis_is_ascii_and_length_bounded(self):
        long_label = "x" * 500
        report = {"status": "ok", "turns": 48, "clusters": 1, "candidates": 0,
                  "blocked_by_gate": {"separation": 1},
                  "near_misses": [{"gate": "separation", "gap": 0.001, "value": 0.049,
                                   "threshold": 0.05, "size": 40, "label": long_label}]}
        card = ST.build_card(self.root, report)
        blob = json.dumps(card, ensure_ascii=False)
        self.assertNotIn("\u2028", blob)
        self.assertNotIn("\u2029", blob)
        self.assertTrue(blob.isascii(), "the card is written to disk and read by the host: ASCII only")
        self.assertLessEqual(len(card["near_misses"][0]["label"]), 64,
                             "a label must not inflate the envelope")
        self.assertLessEqual(len(card["near_misses"]), 5, "the shortlist is bounded")

    def test_X10_a_passing_run_invents_no_cause(self):
        card = ST.build_card(self.root, {"status": "ok", "turns": 48, "clusters": 2, "candidates": 2,
                                         "blocked_by_gate": {}, "near_misses": []})
        self.assertEqual(card.get("blocked_by_gate"), {},
                         "a run that promoted must not report a blocker")


class TestHelpersSurface(unittest.TestCase):
    """X6/X7: the model reaches the diagnosis through the documented helper facade."""

    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="gate-helper-")
        C.ensure(self.root)

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def test_X6_status_exposes_the_diagnosis(self):
        from helpers import learn as HL
        ST.write_card(self.root, {"status": "ok", "turns": 48, "clusters": 2, "candidates": 0,
                                  "blocked_by_gate": {"separation": 2},
                                  "near_misses": [{"gate": "separation", "gap": 0.001}]})
        got = HL.status(self.root)
        self.assertIn("blocked_by_gate", got, got.keys())
        self.assertEqual(got["blocked_by_gate"], {"separation": 2})

    def test_X7_verdict_explains_one_cluster_on_demand(self):
        from helpers import learn as HL
        out = HL.verdict(_cluster(separation=0.01), {"separation_min": 0.05})
        self.assertFalse(out["ok"])
        self.assertEqual(out["gate"], "separation")
        self.assertAlmostEqual(out["gap"], 0.04, places=4)


class TestRoundTripAndEndToEnd(unittest.TestCase):
    """X8/X9: the diagnosis survives disk, and a real zero-candidate run is explainable."""

    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="gate-rt-")
        C.ensure(self.root)

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def test_X8_the_card_round_trips_through_disk(self):
        ST.write_card(self.root, {"status": "ok", "turns": 48, "clusters": 2, "candidates": 0,
                                  "blocked_by_gate": {"stability": 1},
                                  "near_misses": [{"gate": "stability", "gap": 0.05}]})
        back = ST.read_card(self.root)
        self.assertEqual(back.get("blocked_by_gate"), {"stability": 1})
        self.assertEqual(back["near_misses"][0]["gate"], "stability")

    def test_X9_a_real_zero_candidate_run_is_diagnosable_from_the_card(self):
        for s in range(2):
            for i in range(12):
                T.append(C.jsonl_path(self.root),
                         {"ts": f"2026-09-{10 + i % 9:02d}T00:{i % 60:02d}:00Z", "session": f"s{s}",
                          "turn_index": i, "code_hash": f"h{s}-{i}", "status": "ok",
                          "duration_ms": 10, "script_bytes": 100, "packs": ["fs"],
                          "libs": ["builtin"], "verbs": ["read", "write"], "classes": ["file"]})
        report = CO.consolidate(self.root, now="2026-09-20T00:00:00")
        card = ST.read_card(self.root)
        self.assertEqual(report["candidates"], 0)
        self.assertTrue(card.get("blocked_by_gate"),
                        f"the card must name the cause: report={report.get('blocked_by_gate')}")
        for gate in card["blocked_by_gate"]:
            self.assertIn(gate, ("audit", "size", "sessions", "intra_sim", "separation", "stability"))


if __name__ == "__main__":
    unittest.main(verbosity=2)
