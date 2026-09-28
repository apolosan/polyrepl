import os, sys, json, math, time, random, tempfile, shutil, unittest
_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path: sys.path.insert(0, _PY)

from learning import keras_xmeans as kx  # RF-2006 / RNF-2001


def mixture(k, n_per=40, d=2, spread=0.7, sep=9.0, seed=7):
    """Separated Gaussian mixtures with a GUARANTEED minimum center separation.

    Exception (c) test-infrastructure fix (2026-09-26): the previous fixture sampled centers
    uniformly in a box, so for k=5/seed=16 two centers landed 1.17 apart while the cluster spread
    is 0.7 — the two "true groups" were the same blob (measured min_center_distance=1.17), making
    the purity assertion unsatisfiable by ANY clusterer. Centers now sit on a ring of radius `sep`
    (min separation 2*sep*sin(pi/k)); the ASSERTION is unchanged.
    """
    rnd = random.Random(seed)
    # EVEN spacing + a seeded phase: min separation is exactly 2*sep*sin(pi/k). Random angles left
    # two centers of the k=5/seed=16 sample only ~0.2 rad apart (measured), i.e. the same blob again.
    phase = rnd.uniform(0.0, 6.283185307179586 / k)
    angles = [phase + 2.0 * 3.141592653589793 * i / k for i in range(k)]
    centers = [[sep * math.cos(a), sep * math.sin(a)] + [0.0] * (d - 2) for a in angles]
    pts, truth = [], []
    for idx, c in enumerate(centers):
        for _ in range(n_per):
            pts.append([c[j] + rnd.gauss(0, spread) for j in range(d)])
            truth.append(idx)
    order = list(range(len(pts)))
    rnd.shuffle(order)
    return [pts[i] for i in order], [truth[i] for i in order]


def purity(labels, truth):
    groups = {}
    for lab, t in zip(labels, truth):
        groups.setdefault(lab, {})
        groups[lab][t] = groups[lab].get(t, 0) + 1
    return sum(max(g.values()) for g in groups.values()) / len(labels)


class TestKMaxRule(unittest.TestCase):
    def test_RF_2006_k_max_equals_ceil_sqrt_n_with_floor_two(self):
        for n, expect in ((2, 2), (3, 2), (4, 2), (9, 3), (20, 5), (100, 10), (500, 23)):
            self.assertEqual(kx.k_max_for(n), expect, f"n={n}")

    def test_RF_2006_k_max_never_below_two_and_capped(self):
        self.assertEqual(kx.k_max_for(0), 2)
        self.assertEqual(kx.k_max_for(1), 2)
        self.assertLessEqual(kx.k_max_for(10 ** 6), kx.KMAX_CAP)


class TestKerasXMeans(unittest.TestCase):
    def test_RF_2006_recovers_structure_on_separated_mixtures(self):
        for k in (2, 3, 5):
            pts, truth = mixture(k, n_per=30, d=2, seed=11 + k)
            res = kx.xmeans(pts, seed=5)
            self.assertEqual(len(res["labels"]), len(pts))
            self.assertGreaterEqual(purity(res["labels"], truth), 0.85, f"k={k} got k={res['k']}")
            self.assertLessEqual(res["k"], kx.k_max_for(len(pts)))

    def test_RF_2006_labels_are_ints_in_range_and_centroids_well_formed(self):
        pts, _ = mixture(4, n_per=20, d=6, seed=3)
        res = kx.xmeans(pts, seed=9)
        self.assertEqual(len(res["centroids"]), res["k"])
        for lab in res["labels"]:
            self.assertIsInstance(lab, int)
            self.assertGreaterEqual(lab, 0)
            self.assertLess(lab, res["k"])
        for c in res["centroids"]:
            self.assertEqual(len(c), 6)

    def test_RF_2006_deterministic_for_same_seed(self):
        pts, _ = mixture(3, n_per=25, d=4, seed=17)
        a = kx.xmeans(pts, seed=4)
        b = kx.xmeans(pts, seed=4)
        self.assertEqual(a["labels"], b["labels"])
        self.assertEqual(a["k"], b["k"])

    def test_RF_2006_degenerate_inputs_never_crash(self):
        self.assertEqual(kx.xmeans([])["k"], 0)
        self.assertEqual(kx.xmeans([[1.0, 2.0]])["k"], 1)
        same = [[0.5] * 4 for _ in range(12)]
        res = kx.xmeans(same, seed=1)
        self.assertGreaterEqual(res["k"], 1)
        self.assertEqual(len(res["labels"]), 12)

    def test_RNF_2001_runtime_budget_for_n_400_d_48(self):
        pts = [[math.sin(i * j * 0.01) for j in range(48)] for i in range(400)]
        kx.xmeans(pts[:20], seed=1)              # warm-up (torch/keras lazy init)
        t0 = time.perf_counter()
        res = kx.xmeans(pts, seed=1)
        elapsed = time.perf_counter() - t0
        self.assertLessEqual(elapsed, 2.0, f"n=400 d=48 took {elapsed:.3f}s (target << 2s, design 50ms)")
        self.assertLessEqual(res["k"], kx.k_max_for(400))

    def test_RF_2006_runtime_ms_reported(self):
        pts, _ = mixture(2, n_per=15, d=3, seed=2)
        res = kx.xmeans(pts, seed=2)
        self.assertIn("runtime_ms", res)
        self.assertGreaterEqual(res["runtime_ms"], 0.0)


if __name__ == "__main__":
    unittest.main(verbosity=2)
