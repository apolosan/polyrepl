import os, sys, math, random, time, unittest
_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path: sys.path.insert(0, _PY)

from learning import reduce as rd  # RF-555


class TestReduction(unittest.TestCase):
    def test_RF_555_reduction_preserves_distances_within_12_percent(self):
        rnd = random.Random(3)
        vecs = [[rnd.gauss(0, 1) for _ in range(64)] for _ in range(120)]
        red = rd.RandomProjectionReducer(in_dim=64, out_dim=16, seed=1)
        small = red.fit_transform(vecs)
        self.assertEqual(len(small[0]), 16)

        def mean_dist(docs):
            tot, cnt = 0.0, 0
            for i in range(0, len(docs), 3):
                for j in range(i + 1, min(i + 3, len(docs))):
                    tot += sum((a - b) ** 2 for a, b in zip(docs[i], docs[j])) ** 0.5
                    cnt += 1
            return tot / max(1, cnt)

        ratio = mean_dist(small) / mean_dist(vecs)
        self.assertGreater(ratio, 0.88)
        self.assertLess(ratio, 1.12)

    def test_RF_555_none_reducer_is_identity_and_auto_selects(self):
        r = rd.NoneReducer()
        v = [[1.0, 2.0]]
        self.assertEqual(r.fit_transform(v), v)
        auto = rd.auto_reducer(in_dim=192, out_dim=48, has_numpy=False)
        self.assertIsInstance(auto, rd.RandomProjectionReducer)
        self.assertEqual(len(auto.fit_transform([[0.5] * 192])[0]), 48)


if __name__ == "__main__":
    unittest.main(verbosity=2)
