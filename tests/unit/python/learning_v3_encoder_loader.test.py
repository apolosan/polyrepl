"""RF-AE-LOAD-01..07: the runtime JSON encoder computes the function that was trained.

  RF-AE-LOAD-01  JSONLinearAE.encode == AutoEncoderReducer.transform on the SHIPPED artifact.
  RF-AE-LOAD-02  same equivalence on a controlled, asymmetric weight layout ([in, out] row-major),
                 so a transposed or reshaped read is caught even where the shipped weights hide it.
  RF-AE-LOAD-03  the latent is tanh-bounded: every component lies in [-1, 1].
  RF-AE-LOAD-04  encoder_identity carries the loader version (`ae:<fingerprint>:v2`) so latents written
                 by the pre-fix loader are distinguishable from the corrected space.
  RF-AE-LOAD-05  a database that predates the fix is re-encoded from its stored bodies: every
                 environment/action latent becomes encode(embed_text(body)); the space is stamped v2.
  RF-AE-LOAD-06  the re-encode is incremental (time budget, persisted cursor) and idempotent; while it is
                 unfinished recommend() stays inactive (`latent-space-migrating`), never mixing spaces.
  RF-AE-LOAD-07  a database created after the fix is stamped v2 at birth and is never rewritten, so
                 explicitly supplied latents stay untouched.
"""
import json
import math
import os
import shutil
import sqlite3
import sys
import tempfile
import unittest

_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path:
    sys.path.insert(0, _PY)

from learning import keras_ae as KA          # noqa: E402
from learning import recommend as rc         # noqa: E402
from learning import reduce as RD            # noqa: E402
from learning import textvec                 # noqa: E402
from learning import train as TR             # noqa: E402
from learning import universes as uni        # noqa: E402
from learning.store import Store             # noqa: E402

SHIPPED = os.path.join(_PY, "learning", "artifacts", "ae_mlp.json")
TEXTS = ["the agent ran the build and the tests failed in module foo",
         "write file config.json then restart the server",
         "search the repository for the deprecated helper and replace it"]


def _max_abs_diff(a, b):
    return max(abs(float(x) - float(y)) for x, y in zip(a, b))


def _controlled_artifact(path):
    """A fitted reducer whose weights make every (row, col) position distinguishable."""
    red = RD.AutoEncoderReducer(in_dim=KA.IN_DIM, out_dim=KA.LATENT_DIM, hidden_dim=KA.HIDDEN_DIM)
    ae = red.ae
    import numpy as np
    i, h, l = KA.IN_DIM, KA.HIDDEN_DIM, KA.LATENT_DIM
    ae.W1 = (np.arange(i * h, dtype=float).reshape(i, h) % 13 - 6) / 40.0
    ae.b1 = np.linspace(-0.2, 0.2, h)
    ae.W2 = (np.arange(h * l, dtype=float).reshape(h, l) % 11 - 5) / 30.0
    ae.b2 = np.linspace(0.1, -0.1, l)
    ae.W3 = (np.arange(l * h, dtype=float).reshape(l, h) % 7 - 3) / 20.0
    ae.b3 = np.zeros(h)
    ae.W4 = (np.arange(h * i, dtype=float).reshape(h, i) % 5 - 2) / 10.0
    ae.b4 = np.zeros(i)
    ae.fitted = True
    red.mean = [0.001 * (k % 17) for k in range(i)]
    red.std = [1.0 + 0.01 * (k % 9) for k in range(i)]
    TR.save_artifact(red.to_payload(), path=path)
    return red


class EncoderEquivalenceTest(unittest.TestCase):
    def test_RF_AE_LOAD_01_runtime_encoder_matches_trainer_on_shipped_artifact(self):
        runtime = KA.KerasAE.load(SHIPPED)
        trainer = TR.load_artifact(path=SHIPPED)
        self.assertIsNotNone(runtime)
        self.assertIsNotNone(trainer)
        for text in TEXTS:
            x = textvec.embed_text(text)
            self.assertLess(_max_abs_diff(runtime.encode(x), trainer.transform([x])[0]), 1e-6, text)

    def test_RF_AE_LOAD_02_controlled_asymmetric_layout_is_read_as_in_out(self):
        tmp = tempfile.mkdtemp(prefix="ae-ctl-")
        try:
            path = os.path.join(tmp, "ae_mlp.json")
            red = _controlled_artifact(path)
            runtime = KA.KerasAE.load(path)
            for text in TEXTS:
                x = textvec.embed_text(text)
                self.assertLess(_max_abs_diff(runtime.encode(x), red.transform([x])[0]), 1e-9, text)
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    def test_RF_AE_LOAD_03_latent_is_tanh_bounded(self):
        runtime = KA.KerasAE.load(SHIPPED)
        for text in TEXTS + ["", "x" * 3000]:
            z = runtime.encode(textvec.embed_text(text))
            self.assertEqual(len(z), KA.LATENT_DIM)
            self.assertTrue(all(-1.0 <= v <= 1.0 for v in z), text[:20])


class SpaceIdentityTest(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="ae-id-")

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def test_RF_AE_LOAD_04_identity_carries_loader_version(self):
        Store(self.root).close()                      # config.ensure seeds the shipped artifact
        ident = KA.encoder_identity(self.root)
        self.assertTrue(ident.startswith("ae:"), ident)
        self.assertTrue(ident.endswith(":v2"), ident)


def _legacy_db(root, rows):
    """A database exactly as the pre-fix code left it: rows + bodies, NO latent-space stamp."""
    store = Store(root)
    try:
        for kind, text in rows:
            uni.write(store, kind=kind, text=text, latent=[0.5] * KA.LATENT_DIM)
        store.conn.execute("DELETE FROM meta WHERE key = ?", (uni.SPACE_KEY,))
        store.conn.commit()
    finally:
        store.close()


def _latents(root):
    con = sqlite3.connect(os.path.join(root, ".agent", "learning", "learning.sqlite"))
    try:
        out = {}
        for turn_id, dim, vec in con.execute("SELECT turn_id, dim, vec FROM vectors"):
            import array
            out[int(turn_id)] = list(array.array("f", bytes(vec)))[: int(dim)]
        return out
    finally:
        con.close()


class ReencodeTest(unittest.TestCase):
    ROWS = [("environment", TEXTS[0]), ("action", TEXTS[1]), ("environment", TEXTS[2])]

    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="ae-mig-")

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def test_RF_AE_LOAD_05_predating_database_is_reencoded_from_bodies(self):
        _legacy_db(self.root, self.ROWS)
        result = uni.reencode_legacy_latents(self.root, budget_s=60.0)
        self.assertTrue(result["done"])
        self.assertEqual(result["reencoded"], len(self.ROWS))
        ae = KA.KerasAE.load(KA.artifact_path(self.root))
        stored = _latents(self.root)
        for kind, text in self.ROWS:
            expected = ae.encode(textvec.embed_text(text))
            turn_id = uni.turn_id_for(kind, text)
            self.assertLess(_max_abs_diff(stored[turn_id], expected), 1e-6, text)
        store = Store(self.root)
        try:
            self.assertEqual(store.get_meta(uni.SPACE_KEY), uni.SPACE_VERSION)
        finally:
            store.close()

    def test_RF_AE_LOAD_06_budget_exhaustion_resumes_and_blocks_recommend(self):
        _legacy_db(self.root, self.ROWS)
        first = uni.reencode_legacy_latents(self.root, budget_s=0.0)   # at most one row per call
        self.assertFalse(first["done"])
        saved = uni.REENCODE_BUDGET_S
        uni.REENCODE_BUDGET_S = 0.0                                    # recommend advances one row only
        try:
            out = rc.recommend(self.root, env_latent=[0.1] * KA.LATENT_DIM, min_samples=1)
        finally:
            uni.REENCODE_BUDGET_S = saved
        self.assertFalse(out["active"])
        self.assertEqual(out["reason"], "latent-space-migrating")
        for _ in range(len(self.ROWS) + 1):
            if uni.reencode_legacy_latents(self.root, budget_s=0.0)["done"]:
                break
        again = uni.reencode_legacy_latents(self.root, budget_s=60.0)
        self.assertTrue(again["done"])
        self.assertEqual(again["reencoded"], 0, "a finished migration must be a no-op")

    def test_RF_AE_LOAD_07_new_database_is_stamped_and_never_rewritten(self):
        store = Store(self.root)
        try:
            self.assertEqual(store.get_meta(uni.SPACE_KEY), uni.SPACE_VERSION)
            uni.write(store, kind="environment", text="explicit", latent=[0.25] * KA.LATENT_DIM)
        finally:
            store.close()
        result = uni.reencode_legacy_latents(self.root, budget_s=60.0)
        self.assertTrue(result["done"])
        self.assertEqual(result["reencoded"], 0)
        stored = _latents(self.root)[uni.turn_id_for("environment", "explicit")]
        self.assertLess(_max_abs_diff(stored, [0.25] * KA.LATENT_DIM), 1e-7)


class ThroughputMaxTest(unittest.TestCase):
    """RF-OS-27: recommendations.json publishes the MEMORY-WIDE maximum throughput (Min-Max bound)."""

    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="tp-max-")

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def _learn(self, action, score, throughput, head):
        vec = [0.0] * KA.LATENT_DIM
        vec[0] = head
        return rc.learn_turn(self.root, "env %s" % action, action, score, env_latent=vec,
                             action_latent=vec, throughput=throughput)

    def _payload(self):
        with open(rc.recommendations_path(self.root), encoding="utf-8") as fh:
            return json.load(fh)

    def test_RF_OS_27_max_covers_pairs_outside_the_published_top_k(self):
        for i in range(6):
            self._learn("near act %d" % i, 5, 100.0 + i, head=1.0)
        self._learn("far act", 1, 987654.0, head=-1.0)        # never recommended for head=+1
        rc.recommend(self.root, env_latent=[1.0] + [0.0] * (KA.LATENT_DIM - 1), top_k=1, min_samples=5)
        payload = self._payload()
        self.assertNotIn(987654.0, [l.get("throughput") for l in payload["lines"]])
        self.assertEqual(payload["throughput_max"], 987654.0)

    def test_RF_OS_27_absent_when_no_pair_has_a_throughput(self):
        for i in range(6):
            self._learn("legacy act %d" % i, 5, None, head=1.0)
        rc.recommend(self.root, env_latent=[1.0] + [0.0] * (KA.LATENT_DIM - 1), min_samples=5)
        self.assertNotIn("throughput_max", self._payload())

    def test_RF_OS_27_invalid_throughputs_never_become_the_bound(self):
        for i, tp in enumerate([None, float("nan"), -3.0, 0.0, 42.0, 7.0]):
            self._learn("mixed act %d" % i, 5, tp, head=1.0)
        rc.recommend(self.root, env_latent=[1.0] + [0.0] * (KA.LATENT_DIM - 1), min_samples=5)
        value = self._payload()["throughput_max"]
        self.assertTrue(math.isfinite(value))
        self.assertEqual(value, 42.0)


if __name__ == "__main__":
    unittest.main()
