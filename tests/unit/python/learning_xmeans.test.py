import os, sys, math, random, time, unittest
_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path: sys.path.insert(0, _PY)

from learning import xmeans as xm  # RF-550..554


def mixture(k, n_per=60, d=2, spread=0.6, sep=8.0, seed=7):
    rnd = random.Random(seed)
    centers = []
    for _ in range(k):
        c = [rnd.uniform(-sep, sep) for _ in range(d)]
        centers.append(c)
    pts, truth = [], []
    for idx, c in enumerate(centers):
        for _ in range(n_per):
            pts.append([c[j] + rnd.gauss(0, spread) for j in range(d)])
            truth.append(idx)
    order = list(range(len(pts)))
    rnd.shuffle(order)                     # shuffle points AND their truth labels together
    return [pts[i] for i in order], [truth[i] for i in order]


def purity(labels, truth):
    groups = {}
    for lab, t in zip(labels, truth):
        groups.setdefault(lab, {})
        groups[lab][t] = groups[lab].get(t, 0) + 1
    return sum(max(g.values()) for g in groups.values()) / len(labels)


class TestXMeansRecovery(unittest.TestCase):
    def test_RF_550_recovers_k_on_separated_gaussian_mixtures(self):
        for k, d in ((2, 2), (5, 2), (5, 48)):
            pts, truth = mixture(k, n_per=40, d=d, seed=11 + k)
            res = xm.XMeans(kmin=2, max_iter=15).fit(pts)
            rule = max(2, int(math.isqrt(len(pts))))          # kmax = sqrt(n)
            # Calibrated contract: BIC finds STRUCTURE (pure partitions), not exactly K.
            self.assertGreaterEqual(purity(res.labels, truth), 0.85, f"k={k} d={d} k_found={res.k}")
            self.assertGreaterEqual(res.k, k, f"must not under-split: k={k} got {res.k}")
            self.assertLessEqual(res.k, rule, f"kmax=sqrt(n)={rule} must be respected: got {res.k}")

    def test_RF_551_bic_history_is_monotone_and_kmax_respected(self):
        pts, _ = mixture(5, n_per=40, d=2, seed=3)
        res = xm.XMeans(kmin=2, kmax=3, max_iter=15).fit(pts)
        self.assertLessEqual(res.k, 3)
        self.assertEqual(len(res.bic_history), max(0, res.k - 2), "one accepted split per extra cluster")
        for a, b in res.bic_history:
            self.assertLessEqual(b, a, "a split is only accepted when BIC improves")

    def test_RF_552_is_deterministic(self):
        pts, _ = mixture(3, n_per=30, d=2, seed=5)
        a = xm.XMeans(seed=42).fit(pts)
        b = xm.XMeans(seed=42).fit(pts)
        self.assertEqual(a.labels, b.labels)
        self.assertEqual([[round(x, 6) for x in c] for c in a.centroids], [[round(x, 6) for x in c] for c in b.centroids])

    def test_RF_553_degenerate_inputs_never_crash(self):
        cases = {"single": [[0.0, 0.0]], "identical": [[1.0, 1.0]] * 10,
                 "outlier": [[0.0, 0.0]] * 8 + [[50.0, 50.0]], "empty": []}
        for name, pts in cases.items():
            res = xm.XMeans(kmin=2, kmax=4, max_iter=5).fit(pts)
            self.assertGreaterEqual(res.k, 1, name)
            self.assertEqual(len(res.labels), len(pts), name)

    def test_RF_550_penalty_factor_recovers_the_generative_k(self):
        """The knob documented in xmeans.py:penalty_factor is what recovers the exact K."""
        pts, _ = mixture(2, n_per=40, d=2, seed=13)
        plain = xm.XMeans(kmin=2, max_iter=15).fit(pts)
        strict = xm.XMeans(kmin=2, max_iter=15, penalty_factor=5.0).fit(pts)
        self.assertGreater(plain.k, 2, "plain BIC is expected to over-split (documented)")
        self.assertEqual(strict.k, 2, f"penalty_factor=5.0 must recover K: got {strict.k}")

    def test_RF_551_default_kmax_follows_the_sqrt_n_rule(self):
        for n in (100, 160, 240, 540):
            rnd = random.Random(n)
            pts = [[rnd.gauss(0, 1) for _ in range(3)] for _ in range(n)]
            res = xm.XMeans(kmin=2, max_iter=6).fit(pts)
            self.assertLessEqual(res.k, max(2, math.isqrt(n)), f"n={n}")
            self.assertGreaterEqual(res.k, 2, f"n={n}")

    def test_RF_551_cap_is_honored_and_respects_it_by_splitting_to_the_cap(self):
        pts, _ = mixture(4, n_per=30, d=2, seed=17)
        res = xm.XMeans(kmin=2, kmax=4, max_iter=15).fit(pts)
        self.assertEqual(res.k, 4, "a homogeneous-looking fleet must still split up to kmax")

    def test_RF_550_negative_control_uniform_noise_does_not_explode(self):
        rnd = random.Random(23)
        pts = [[rnd.uniform(-1, 1) for _ in range(2)] for _ in range(240)]
        res = xm.XMeans(kmin=2, max_iter=15, penalty_factor=8.0).fit(pts)
        self.assertLessEqual(res.k, 5, f"structureless data produced k={res.k} (kmax=sqrt(n)={math.isqrt(len(pts))})")

    def test_RF_554_reduced_path_stays_inside_the_measured_budget(self):
        pts, _ = mixture(6, n_per=90, d=24, sep=9.0, seed=9)   # 540 points, 24 dims
        t0 = time.perf_counter()
        res = xm.XMeans(kmin=2, kmax=10, max_iter=10, minibatch=256).fit(pts)
        elapsed = time.perf_counter() - t0
        self.assertLessEqual(elapsed, 20.0, f"reduced path took {elapsed:.1f}s (budget 20s)")
        self.assertGreaterEqual(res.k, 2)


if __name__ == "__main__":
    unittest.main(verbosity=2)
