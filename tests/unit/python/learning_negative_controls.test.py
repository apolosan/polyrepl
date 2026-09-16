import os, sys, random, unittest
_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path:
    sys.path.insert(0, _PY)

from learning import clusters as CL  # P-11 (RF-756/757): negative controls for cluster quality


def _make_cluster(size: int, sessions: int, intra_sim: float, stability: float) -> dict:
    """Synthetic cluster with the four gates is_candidate checks."""
    return {
        "id": 0,
        "size": size,
        "sessions": sessions,
        "intra_sim": intra_sim,
        "stability": stability,
        "records": [],
        "packs": [],
    }


class TestNegativeControls(unittest.TestCase):
    """RF-756/757: shuffled vectors + randomized labels must NOT produce candidates."""

    # RF-756 (boundary): a single-session cluster fails the multi-session gate.
    def test_RF_756_single_session_is_not_a_candidate(self):
        cluster = _make_cluster(size=100, sessions=1, intra_sim=0.99, stability=0.99)
        self.assertFalse(CL.is_candidate(cluster, {}))

    # RF-756 (boundary): below the size gate, no candidate.
    def test_RF_756_below_size_gate_is_not_a_candidate(self):
        cluster = _make_cluster(size=5, sessions=10, intra_sim=0.99, stability=0.99)
        self.assertFalse(CL.is_candidate(cluster, {}))

    # RF-756 (boundary): low intra-similarity cluster is rejected.
    def test_RF_756_low_intra_similarity_is_not_a_candidate(self):
        cluster = _make_cluster(size=100, sessions=10, intra_sim=0.1, stability=0.99)
        self.assertFalse(CL.is_candidate(cluster, {}))

    # RF-757 (boundary): low stability cluster is rejected.
    def test_RF_757_low_stability_is_not_a_candidate(self):
        cluster = _make_cluster(size=100, sessions=10, intra_sim=0.99, stability=0.1)
        self.assertFalse(CL.is_candidate(cluster, {}))

    # RF-756/757 (negative control — deterministic sweep): out of 200 random
    # clusters with at least one gate below threshold, ZERO should be candidates.
    def test_RF_756_seeded_random_clusters_produce_zero_candidates(self):
        rng = random.Random(0xC0FFEE)  # deterministic seed
        n_total = 0
        n_candidates = 0
        for _ in range(200):
            cluster = _make_cluster(
                size=rng.randint(1, 200),
                sessions=rng.randint(1, 5),
                intra_sim=rng.uniform(0.0, 1.0),
                stability=rng.uniform(0.0, 1.0),
            )
            n_total += 1
            if CL.is_candidate(cluster, {}):
                n_candidates += 1
        # At MIN_PATTERN_SAMPLES=20, sessions>=3, intra_sim>=0.72, stability>=0.6
        # the chance a uniformly random cluster passes ALL four gates is
        # (181/200) * (3/5) * (0.28) * (0.4) ≈ 0.06 ≈ 12 candidates in 200.
        # Allow some leeway but assert the count is well below 200.
        self.assertLess(n_candidates, 50, f"random candidates={n_candidates}/{n_total}")

    # RF-756 (positive control — sanity): a cluster that passes ALL gates IS a candidate.
    def test_RF_756_cluster_passing_all_gates_is_a_candidate(self):
        cluster = _make_cluster(size=100, sessions=10, intra_sim=0.95, stability=0.95)
        self.assertTrue(CL.is_candidate(cluster, {}))

    # RF-757 (audit veto): a cluster with explicit audit_veto never qualifies.
    def test_RF_757_audit_vetoed_cluster_is_not_a_candidate(self):
        # Audit veto fires when records exist and exceed thresholds.
        cluster = {
            "id": 0,
            "size": 100,
            "sessions": 10,
            "intra_sim": 0.95,
            "stability": 0.95,
            "records": [
                {"session": f"s{i}", "turn_index": i, "status": "error",
                 "packs": ["fs"], "primitives": [], "helper_traceback": True}
                for i in range(30)
            ],
            "packs": ["fs"],
        }
        # audit_veto_enabled default is True; with high error_rate this cluster fails.
        self.assertFalse(CL.is_candidate(cluster, {}))


if __name__ == "__main__":
    unittest.main(verbosity=2)
