import os, sys, math, random, time, unittest
_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path: sys.path.insert(0, _PY)

from learning import clusters as cl  # RF-556, RF-557


def _rec(i, session="s1", ok=True, helper=False, packs=("fs",)):
    return {"session": session, "turn_index": i, "status": "ok" if ok else "err",
            "script_bytes": 100, "packs": list(packs),
            "traceback": (not ok), "helper_traceback": helper}


class TestCandidates(unittest.TestCase):
    def test_RF_556_thresholds_separate_candidates_from_noise(self):
        # RF-SEPARATION: `separation` (intra_sim - closest sibling) is part of the contract now; it is
        # held constant here so this test keeps isolating the size/session/cohesion/stability gates.
        good = {"size": 12, "sessions": 4, "intra_sim": 0.9, "stability": 0.8, "separation": 0.5}
        few = {"size": 3, "sessions": 4, "intra_sim": 0.9, "stability": 0.8, "separation": 0.5}
        one_session = {"size": 12, "sessions": 1, "intra_sim": 0.9, "stability": 0.8, "separation": 0.5}
        loose = {"size": 12, "sessions": 4, "intra_sim": 0.5, "stability": 0.8, "separation": 0.5}
        cfg = {"min_cluster": 4, "min_sessions": 3, "similarity_min": 0.72, "stability_min": 0.6}
        self.assertTrue(cl.is_candidate(good, cfg))
        self.assertFalse(cl.is_candidate(few, cfg))
        self.assertFalse(cl.is_candidate(one_session, cfg))
        self.assertFalse(cl.is_candidate(loose, cfg))

    def test_RF_556_candidate_ranking_is_deterministic(self):
        ranked = cl.rank([
            {"id": 1, "size": 10, "sessions": 3, "intra_sim": 0.8, "stability": 0.7},
            {"id": 2, "size": 20, "sessions": 6, "intra_sim": 0.95, "stability": 0.9},
        ])
        self.assertEqual([c["id"] for c in ranked], [2, 1])

    def test_RF_557_audit_counts_planted_reverts_and_helper_tracebacks(self):
        recs = [_rec(1), _rec(2, helper=True), _rec(3, ok=False), _rec(4, helper=True), _rec(5)]
        audit = cl.pack_audit(recs)
        self.assertEqual(audit["fs"]["errs"], 1, "status!=ok")
        self.assertEqual(audit["fs"]["helper_errs"], 2, "helper-attributable tracebacks")
        self.assertEqual(audit["fs"]["turns"], 5)
        self.assertAlmostEqual(audit["fs"]["error_rate"], 3 / 5, places=6)

    def test_RF_557_revert_detection_flags_helper_then_primitive(self):
        recs = [
            {"session": "s", "turn_index": 1, "packs": ["fs"], "primitives": []},
            {"session": "s", "turn_index": 2, "packs": [], "primitives": ["open"]},
            {"session": "s", "turn_index": 3, "packs": ["fs"], "primitives": []},
        ]
        self.assertEqual(cl.detect_reverts(recs), 1)


if __name__ == "__main__":
    unittest.main(verbosity=2)
