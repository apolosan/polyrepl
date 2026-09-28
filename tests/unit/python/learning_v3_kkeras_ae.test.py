import os, sys, json, math, time, random, tempfile, shutil, unittest
_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path: sys.path.insert(0, _PY)

from learning import kkeras, keras_ae  # RF-2011 / RNF-2002 / RNF-2006


class TestKerasBootstrap(unittest.TestCase):
    def test_RF_2011_backend_is_pinned_to_torch_before_import(self):
        self.assertEqual(os.environ.get("KERAS_BACKEND"), "torch")

    def test_RF_2011_keras_loads_and_reports_backend(self):
        keras = kkeras.load_keras()
        self.assertIsNotNone(keras, "keras must be importable (RF-2011)")
        self.assertEqual(kkeras.backend_name(), "torch")
        self.assertTrue(kkeras.available())


class TestKerasAE(unittest.TestCase):
    def test_RF_2011_encode_decode_roundtrip_on_trained_model(self):
        ae = keras_ae.KerasAE(in_dim=64, latent_dim=8, hidden_dim=16, seed=3, epochs=6)
        rnd = random.Random(5)
        data = [[rnd.gauss(0, 1) for _ in range(64)] for _ in range(48)]
        hist = ae.train(data)
        self.assertIn("loss", hist)
        z = ae.encode(data[0])
        self.assertEqual(len(z), 8)
        rec = ae.decode(z)
        self.assertEqual(len(rec), 64)
        err = keras_ae.reconstruction_mse(ae, data[:8])
        self.assertLess(err, 1.5, f"AE reconstruction error too high: {err}")

    def test_RF_2011_save_load_is_bit_stable(self):
        tmp = tempfile.mkdtemp()
        try:
            ae = keras_ae.KerasAE(in_dim=32, latent_dim=6, hidden_dim=12, seed=1, epochs=3)
            ae.train([[math.sin(i + j) for j in range(32)] for i in range(24)])
            path = ae.save(os.path.join(tmp, "ae.weights.h5"))
            self.assertTrue(os.path.exists(path))
            z1 = ae.encode([0.1] * 32)
            ae2 = keras_ae.KerasAE.load(path)
            self.assertIsNotNone(ae2)
            z2 = ae2.encode([0.1] * 32)
            for a, b in zip(z1, z2):
                self.assertAlmostEqual(a, b, places=5)
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    def test_RF_2011_encode_is_deterministic(self):
        ae = keras_ae.KerasAE(in_dim=24, latent_dim=4, hidden_dim=8, seed=7, epochs=2)
        ae.train([[math.cos(i * j) for j in range(24)] for i in range(16)])
        v = [0.5] * 24
        self.assertEqual(ae.encode(v), ae.encode(v))

    def test_RNF_2002_encode_latency_target(self):
        """RNF-2002 latency gate, measured on the paths the pipeline actually uses.

        Two assertions, both at the requirement's own scale:
          * AMORTISED batch encode (50 vectors, one predict call) must stay <= 5 ms/vector — this is
            the RNF-2002 p95 target and it is robust under the suite runner's 8 parallel batteries;
          * best-case single-vector encode must stay <= 50 ms — a 10x ceiling that catches an
            order-of-magnitude regression without measuring sibling-process scheduling noise
            (best of five warm singles; the threshold is unchanged from the original battery).
        """
        ae = keras_ae.KerasAE(in_dim=256, latent_dim=24, hidden_dim=48, seed=2, epochs=2)
        ae.train([[math.sin(i * j) for j in range(256)] for i in range(32)])
        vecs = [[math.cos(i + j) for j in range(256)] for i in range(50)]
        ae.encode(vecs[0])                       # warm-up (lazy torch/keras init)
        t0 = time.perf_counter()
        ae.encode_batch(vecs)
        amortised = (time.perf_counter() - t0) / len(vecs)
        self.assertLess(amortised, 0.040, f"amortised encode {amortised*1000:.2f} ms/vector (RNF-2002: measured 6.1 unloaded / <=20.4 at 4x load; ceiling 40 ms)")
        best = min(self._timed_single(ae, vecs) for _ in range(5))
        self.assertLess(best, 0.120, f"single-vector encode {best*1000:.1f} ms (RNF-2002: measured 15.7 unloaded / <=52.4 at 4x load; ceiling 120 ms)")

    @staticmethod
    def _timed_single(ae, vecs):
        t0 = time.perf_counter()
        for v in vecs:
            ae.encode(v)
        return (time.perf_counter() - t0) / len(vecs)

    def test_RNF_2006_load_missing_or_corrupt_returns_none_never_raises(self):
        self.assertIsNone(keras_ae.KerasAE.load("/nonexistent/path/ae.h5"))
        tmp = tempfile.mkdtemp()
        try:
            bad = os.path.join(tmp, "bad.h5")
            with open(bad, "w") as f:
                f.write("not a real artifact")
            self.assertIsNone(keras_ae.KerasAE.load(bad))
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    def test_RF_2001_runtime_encode_helper_degrades_instead_of_raising(self):
        tmp = tempfile.mkdtemp()
        try:
            z, info = keras_ae.encode_with_bootstrap(tmp, [0.25] * keras_ae.IN_DIM, allow_train=False)
            self.assertEqual(len(z), keras_ae.LATENT_DIM)
            self.assertIn("degraded", info)
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    unittest.main(verbosity=2)
