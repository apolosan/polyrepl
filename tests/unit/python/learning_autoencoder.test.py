import os, sys, math, json, random, tempfile, shutil, time, unittest
_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path: sys.path.insert(0, _PY)

from learning import autoencoder as AE  # RF-560..563: a REAL auto-encoder, not PCA


def helix_dataset(n=300, ambient=16, noise=0.02, seed=3):
    """Nonlinear manifold (helix in 16-D): no linear projection to 2-D can reconstruct it.

    Fixture rationale: an axis-aligned circle is *linearly* solvable (a 2-D linear projection
    captures it exactly), so it cannot falsify nonlinearity — measured AE==linear there. The
    helix requires unfolding, which is what an MLP auto-encoder is for.
    """
    rnd = random.Random(seed)
    rows = []
    for _ in range(n):
        t = rnd.uniform(0, 1) * 4 * math.pi
        rows.append([math.cos(t), math.sin(t), t / (4 * math.pi)] + [rnd.gauss(0, noise) for _ in range(ambient - 3)])
    return rows


def mse(a, b):
    total = 0.0
    for ra, rb in zip(a, b):
        for x, y in zip(ra, rb):
            total += (x - y) ** 2
    return total / (len(a) * len(a[0]))


class TestAutoencoderIsNotPca(unittest.TestCase):
    def setUp(self):
        self.x = helix_dataset()
        self.ae = AE.AutoEncoder(in_dim=16, latent_dim=2, hidden_dim=48, seed=7, epochs=900, lr=0.03)

    def test_RF_560_nonlinear_ae_beats_the_linear_baseline_on_a_curved_manifold(self):
        self.ae.fit(self.x)
        ae_err = mse(self.x, self.ae.decode(self.ae.encode(self.x)))
        lin = AE.LinearAutoEncoder(in_dim=16, latent_dim=2, hidden_dim=48, seed=7, epochs=900, lr=0.03)
        lin.fit(self.x)
        lin_err = mse(self.x, lin.decode(lin.encode(self.x)))
        self.assertLess(ae_err, lin_err * 0.8,
                        f"AE ({ae_err:.4f}) must clearly beat the linear AE ({lin_err:.4f}) on a curved manifold")

    def test_RF_561_activation_is_what_makes_the_difference(self):
        nonlinear = AE.AutoEncoder(in_dim=16, latent_dim=2, hidden_dim=48, seed=11, epochs=900, lr=0.03, activation="tanh")
        linear = AE.AutoEncoder(in_dim=16, latent_dim=2, hidden_dim=48, seed=11, epochs=900, lr=0.03, activation="linear")
        nonlinear.fit(self.x); linear.fit(self.x)
        e_nl = mse(self.x, nonlinear.decode(nonlinear.encode(self.x)))
        e_lin = mse(self.x, linear.decode(linear.encode(self.x)))
        self.assertLess(e_nl, e_lin, "tanh must beat the linear activation on nonlinear data")

    def test_RF_562_contract_shapes_determinism_and_guards(self):
        self.ae.fit(self.x)
        z = self.ae.encode(self.x)
        self.assertEqual(len(z), len(self.x))
        self.assertEqual(len(z[0]), 2)
        self.assertEqual(len(self.ae.decode(z)[0]), 16)
        same = AE.AutoEncoder(in_dim=16, latent_dim=2, hidden_dim=48, seed=7, epochs=900, lr=0.03)
        same.fit(self.x)
        self.assertEqual([round(v, 6) for v in z[0]], [round(v, 6) for v in same.encode(self.x)[0]])
        for row in z:
            for value in row:
                self.assertFalse(math.isnan(value) or math.isinf(value))
        with self.assertRaises(RuntimeError):
            AE.AutoEncoder(in_dim=16, latent_dim=2).encode(self.x)   # encode before fit

    def test_RF_563_tiny_or_degenerate_data_never_crashes(self):
        for data in ([], [[0.0] * 16], [[1.0] * 16] * 5):
            model = AE.AutoEncoder(in_dim=16, latent_dim=2, hidden_dim=8, epochs=5)
            model.fit(data)
            self.assertEqual(len(model.encode(data)), len(data))


class TestReducerIntegration(unittest.TestCase):
    def test_RF_563_auto_reducer_prefers_the_autoencoder(self):
        from learning import reduce as R
        red = R.auto_reducer(in_dim=1024, out_dim=48)
        self.assertIsInstance(red, R.AutoEncoderReducer, "the default reducer must be the auto-encoder")

    def test_RF_563_shipped_artifact_drives_inference_without_training(self):
        """RF-AE-OFFLINE (user requirement): the production reducer is the PRE-TRAINED, shipped
        artifact. Tests never train it — training happens once, offline, in the trainer."""
        from unittest import mock
        from learning import train as TR
        with mock.patch.object(AE.AutoEncoder, "fit", side_effect=AssertionError("tests must not train")):
            red = TR.load_artifact()
            self.assertIsNotNone(red, "the shipped artifact must load without training")
            out = red.transform([[0.5] * 1024 for _ in range(24)])
        self.assertEqual(len(out[0]), 48)
        self.assertEqual(len(red.transform([[0.25] * 1024])[0]), 48)

    def test_RNF_560_inference_budget_on_realistic_dimensions(self):
        """RF-AE-OFFLINE: at polyrepl time only INFERENCE runs, so the budget is an inference one.
        The former 60 s TRAINING budget no longer applies — nobody trains in this path."""
        from learning import train as TR
        rnd = random.Random(5)
        x = [[rnd.gauss(0, 1) for _ in range(1024)] for _ in range(256)]
        red = TR.load_artifact()
        self.assertIsNotNone(red, "the shipped artifact is required for inference")
        t0 = time.perf_counter()
        latents = red.transform(x)
        elapsed = time.perf_counter() - t0
        self.assertLessEqual(elapsed, 5.0, f"AE inference took {elapsed:.1f}s (budget 5s)")
        self.assertEqual(len(latents[0]), 48)
        self.assertEqual(len(latents), 256)


if __name__ == "__main__":
    unittest.main(verbosity=2)
