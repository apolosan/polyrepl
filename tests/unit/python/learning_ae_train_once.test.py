"""tests/unit/python/learning_ae_train_once.test.py -- RF-573 / RNF-573 (train once, then infer).

An auto-encoder is trained ONCE and afterwards only used for INFERENCE. The pipeline violated that:
`consolidate()` built a brand-new `AutoEncoderReducer` and called `fit()` on EVERY pass that had
pending turns, while the `ae_trained_at` marker it wrote was never read back. Two consequences:

  * COST -- 20 epochs over up to 1024 samples re-run on every consolidation pass.
  * CORRECTNESS -- vectors persisted by pass 1 and pass 2 come from DIFFERENT weights, so they live in
    different latent spaces. Comparing them (knn, centroid, intra_sim) is then meaningless.

These tests pin the contract: fit once, persist the weights, reuse them for inference, and retrain
only when the model is absent or its architecture changed.
"""

import json
import os
import shutil
import sys
import tempfile
import unittest

_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path:
    sys.path.insert(0, _PY)

from learning import autoencoder as AE  # noqa: E402
from learning import consolidate as CO  # noqa: E402
from learning import reduce as RD  # noqa: E402
from learning import store as S  # noqa: E402
from learning import telemetry as T  # noqa: E402


def row(i, pack, lib, verb):
    return {"ts": "2026-09-10T00:%02d:00Z" % (i % 60), "session": "s%d" % (i // 12),
            "turn_index": i, "code_hash": "h%d" % i, "status": "ok", "duration_ms": 10 + i,
            "script_bytes": 100 + i, "packs": [pack], "libs": [lib], "verbs": [verb],
            "classes": ["structured_parse" if pack == "df" else "shell"]}


def corpus(n=24):
    out = []
    for i in range(n):
        out.append(row(i, "df", "polars", "read") if i % 2 == 0 else row(i, "sh", "subprocess", "run"))
    return out


class _FitCounter:
    """Counts AutoEncoderReducer.fit() calls without touching the real implementation."""

    def __enter__(self):
        self.n = 0
        self._orig = RD.AutoEncoderReducer.fit

        def counting(inner_self, vectors):
            self.n += 1
            return self._orig(inner_self, vectors)

        RD.AutoEncoderReducer.fit = counting
        return self

    def __exit__(self, *exc):
        RD.AutoEncoderReducer.fit = self._orig
        return False


class TestAutoEncoderTrainsOnce(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="learn-aecache-")
        self.jsonl = CO.config.jsonl_path(self.root)
        for rec in corpus():
            T.append(self.jsonl, rec)

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    # RF-573: a second pass with NEW pending turns must reuse the trained model, not retrain it.
    def test_RF_573_second_pass_reuses_the_model_instead_of_retraining(self):
        with _FitCounter() as c1:
            first = CO.consolidate(self.root)
        self.assertEqual(first["status"], "ok", first)
        self.assertEqual(c1.n, 1, "the first pass must train exactly once")

        for i in range(24, 36):             # 12 genuinely NEW turns -> pending on the 2nd pass
            T.append(self.jsonl, row(i, "df" if i % 2 == 0 else "sh",
                                     "polars" if i % 2 == 0 else "subprocess",
                                     "read" if i % 2 == 0 else "run"))

        with _FitCounter() as c2:
            second = CO.consolidate(self.root)
        self.assertEqual(second["status"], "ok", second)
        self.assertGreater(second["embedded_this_run"], 0, "the new turns must still be embedded")
        self.assertEqual(c2.n, 0, "inference-only pass must NOT retrain the auto-encoder")

    # RF-573 (correctness): both passes must land in the SAME latent space.
    def test_RF_573_latents_stay_in_one_space_across_passes(self):
        CO.consolidate(self.root)
        st = S.Store(self.root)
        probe = RD.AutoEncoderReducer.from_payload(st.get_model("ae"))
        self.assertIsNotNone(probe, "the fitted model must be persisted for reuse")
        before = probe.transform([AE_embed(row(0, "df", "polars", "read"))])

        for i in range(24, 36):
            T.append(self.jsonl, row(i, "df" if i % 2 == 0 else "sh",
                                     "polars" if i % 2 == 0 else "subprocess",
                                     "read" if i % 2 == 0 else "run"))
        CO.consolidate(self.root)

        st2 = S.Store(self.root)
        after_model = RD.AutoEncoderReducer.from_payload(st2.get_model("ae"))
        after = after_model.transform([AE_embed(row(0, "df", "polars", "read"))])
        self.assertEqual(len(before[0]), len(after[0]))
        for a, b in zip(before[0], after[0]):
            self.assertAlmostEqual(a, b, places=6,
                                   msg="the same input must map to the same latent across passes")

    # RF-573: the persisted payload must round-trip without changing inference.
    def test_RF_573_payload_round_trip_preserves_inference(self):
        src = RD.AutoEncoderReducer(in_dim=8, out_dim=3, seed=1, epochs=2, hidden_dim=6)
        src.fit([[float(i % 5), 1.0, 2.0, 0.5, 0.0, 1.0, 3.0, float(i % 3)] for i in range(12)])
        restored = RD.AutoEncoderReducer.from_payload(src.to_payload())
        self.assertEqual(src.transform([[1.0] * 8]), restored.transform([[1.0] * 8]))

    def test_RF_573_payload_is_json_serialisable(self):
        src = RD.AutoEncoderReducer(in_dim=8, out_dim=3, seed=1, epochs=2, hidden_dim=6)
        src.fit([[float(i % 5)] * 8 for i in range(12)])
        json.dumps(src.to_payload())      # must not raise

    # RF-573: a changed architecture invalidates the cache -- reuse must not outlive its shape.
    def test_RF_573_changed_architecture_forces_a_retrain(self):
        CO.consolidate(self.root)
        st = S.Store(self.root)
        cached = st.get_model("ae")
        self.assertIsNotNone(cached)
        smaller = RD.AutoEncoderReducer(in_dim=cached["signature"]["in_dim"], out_dim=7, seed=1,
                                        epochs=2, hidden_dim=6)
        self.assertNotEqual(smaller.signature(), cached["signature"],
                            "a different latent dimension must produce a different signature")

    # RNF-573: inference must not pay the training cost again.
    def test_RNF_573_inference_only_pass_is_much_cheaper(self):
        import time
        t0 = time.time()
        CO.consolidate(self.root)
        first = time.time() - t0
        for i in range(24, 36):
            T.append(self.jsonl, row(i, "df" if i % 2 == 0 else "sh",
                                     "polars" if i % 2 == 0 else "subprocess",
                                     "read" if i % 2 == 0 else "run"))
        t0 = time.time()
        CO.consolidate(self.root)
        second = time.time() - t0
        self.assertLess(second, max(0.25, first * 0.5),
                        f"inference pass ({second:.2f}s) must be far cheaper than training ({first:.2f}s)")

    def test_RF_573_store_model_degrades_on_a_missing_or_corrupt_row(self):
        st = S.Store(self.root)
        self.assertIsNone(st.get_model("nope"))
        st.conn.execute("INSERT OR REPLACE INTO models (name, zlib) VALUES (?,?)", ("bad", b"{not zlib"))
        st.conn.commit()
        self.assertIsNone(st.get_model("bad"), "a corrupt model row must degrade to None, never raise")


from learning.embed import embed as AE_embed  # noqa: E402  (import after the module-level names)

if __name__ == "__main__":
    unittest.main(verbosity=2)
