"""tests/unit/python/learning_ae_offline.test.py

RF-AE-OFFLINE (user requirement, 2026-09-19): the auto-encoder used by the learner is trained
exactly ONCE, OUTSIDE the polyrepl execution scope, and its weights SHIP WITH THE PROJECT
(`src/python/learning/artifacts/ae_mlp.json`). Runtime and the test suite only ever run INFERENCE:
`AutoEncoderReducer.fit()` MUST NOT be reachable from `consolidate()` and no test may train the
production model. Training data is fully random (seeded), so the artifact never depends on user
data and can be regenerated deterministically.

Battery (A1-A10):
  A1.  the shipped artifact exists and matches the configured architecture
  A2.  loading rebuilds a usable model WITHOUT training (fit() poisoned)
  A3.  inference is deterministic across loads
  A4.  consolidate() runs the whole pipeline without ever calling fit()
  A5.  a missing artifact degrades explicitly and never trains
  A6.  an architecture-incompatible artifact is rejected (no training, no crash)
  A7.  runtime inference stays cheap (RNF: no heavy work at polyrepl time)
  A8.  the offline trainer produces a valid, loadable artifact (tiny budget - the only training here)
  A9.  saving the artifact is atomic (no .tmp leftovers)
  A10. training on random samples is reproducible for a fixed seed
"""
import json
import os
import shutil
import sys
import tempfile
import time
import unittest
from unittest import mock

_HERE = os.path.dirname(os.path.abspath(__file__))
_PY = os.path.abspath(os.path.join(_HERE, "..", "..", "..", "src", "python"))
if _PY not in sys.path:
    sys.path.insert(0, _PY)

from learning import config as C          # noqa: E402
from learning import consolidate as CO    # noqa: E402
from learning import reduce as RD         # noqa: E402
from learning import store as S           # noqa: E402
from learning import telemetry as T       # noqa: E402
from learning import train as TR          # noqa: E402
from learning import autoencoder as AE    # noqa: E402


def corpus(n_sessions=3, per_session=10):
    """30 turns over two recurring patterns: enough to clear MIN_PATTERN_SAMPLES = 20."""
    rows = []
    for s in range(n_sessions):
        for i in range(per_session):
            pack, lib, verb = ("df", "polars", "read") if i % 2 == 0 else ("sh", "subprocess", "run")
            rows.append({"ts": f"2026-09-{10+s:02d}T00:{i:02d}:00Z", "session": f"s{s}", "turn_index": i,
                         "code_hash": f"h{s}-{i}", "status": "ok", "duration_ms": 10 + i,
                         "script_bytes": 100 + i, "packs": [pack], "libs": [lib], "verbs": [verb],
                         "classes": ["structured_parse" if pack == "df" else "shell"]})
    return rows


class OfflineAutoencoderContract(unittest.TestCase):
    """A1-A3, A7: the SHIPPED artifact is the only source of the runtime model."""

    def test_A1_shipped_artifact_exists_and_matches_the_configured_architecture(self):
        path = TR.artifact_path()
        self.assertTrue(os.path.exists(path), f"missing shipped artifact: {path}")
        with open(path, encoding="utf-8") as fh:
            payload = json.load(fh)
        cfg = C.ensure(tempfile.mkdtemp(prefix="ae-cfg-"))
        want = TR.build_reducer(cfg)
        got = RD.AutoEncoderReducer.from_payload(payload)
        self.assertIsNotNone(got, "artifact payload is not loadable")
        self.assertEqual(TR.architecture_signature(got), TR.architecture_signature(want))
        self.assertEqual(len(got.mean), int(cfg.get("embed_dim", 1024)))
        self.assertEqual(len(got.std), int(cfg.get("embed_dim", 1024)))
        self.assertTrue(payload.get("ae"), "artifact carries no weights")

    def test_A2_loading_never_trains(self):
        with mock.patch.object(AE.AutoEncoder, "fit", side_effect=AssertionError("runtime must not train")):
            red = TR.load_artifact()
            self.assertIsNotNone(red, "the shipped artifact must load without training")
            latent = red.transform([[0.5] * red.in_dim])
        self.assertEqual(len(latent[0]), red.out_dim)

    def test_A3_inference_is_deterministic_across_loads(self):
        first = TR.load_artifact().transform([[0.25] * 1024])
        second = TR.load_artifact().transform([[0.25] * 1024])
        self.assertEqual(first, second)

    def test_A7_runtime_inference_stays_cheap(self):
        t0 = time.time()
        red = TR.load_artifact()
        red.transform([[0.1] * red.in_dim for _ in range(25)])
        elapsed = time.time() - t0
        self.assertLess(elapsed, 2.0, f"runtime inference took {elapsed:.2f}s (budget 2s)")


class ConsolidateNeverTrains(unittest.TestCase):
    """A4-A6: the runtime pipeline is inference-only and degrades explicitly."""

    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="ae-offline-")
        C.ensure(self.root)
        jsonl = C.jsonl_path(self.root)
        for rec in corpus():
            T.append(jsonl, rec)
        self._saved_env = os.environ.pop(TR.ARTIFACT_ENV, None)

    def tearDown(self):
        if self._saved_env is not None:
            os.environ[TR.ARTIFACT_ENV] = self._saved_env
        else:
            os.environ.pop(TR.ARTIFACT_ENV, None)
        shutil.rmtree(self.root, ignore_errors=True)

    def test_A4_consolidate_runs_without_calling_fit(self):
        with mock.patch.object(RD.AutoEncoderReducer, "fit", side_effect=AssertionError("runtime must not train")):
            report = CO.consolidate(self.root, synthesis=False)
        self.assertEqual(report["status"], "ok", report)
        self.assertEqual(report["ae"], "artifact")
        self.assertGreater(report["latent_dim"], 0)
        store = S.Store(self.root)
        try:
            self.assertIsNotNone(store.get_meta("last_processed_turn"))
            row = store.conn.execute("SELECT COUNT(*) FROM vectors").fetchone()
            self.assertGreater(row[0], 0, "latent vectors must be persisted by inference alone")
        finally:
            store.close()

    def test_A5_missing_artifact_degrades_without_training(self):
        os.environ[TR.ARTIFACT_ENV] = os.path.join(self.root, "does-not-exist.json")
        self.assertIsNone(TR.load_artifact())
        with mock.patch.object(RD.AutoEncoderReducer, "fit", side_effect=AssertionError("runtime must not train")):
            report = CO.consolidate(self.root, synthesis=False)
        self.assertEqual(report["reason"], "ae_artifact_unavailable")
        self.assertNotEqual(report["status"], "ok")
        self.assertGreater(report["turns"], 0)

    def test_A6_incompatible_artifact_is_rejected_without_training(self):
        bad = os.path.join(self.root, "bad.json")
        with open(bad, "w") as fh:
            json.dump({"signature": {"in_dim": 8, "out_dim": 2, "hidden_dim": 4, "seed": 1,
                                     "epochs": 1, "activation": "tanh", "denoise": 0.0,
                                     "max_fit_samples": 8},
                       "mean": [0.0] * 8, "std": [1.0] * 8, "ae": {"layers": []}}, fh)
        os.environ[TR.ARTIFACT_ENV] = bad
        self.assertIsNone(TR.load_artifact(), "an architecture mismatch must not be accepted")
        with mock.patch.object(RD.AutoEncoderReducer, "fit", side_effect=AssertionError("runtime must not train")):
            report = CO.consolidate(self.root, synthesis=False)
        self.assertNotEqual(report["status"], "ok")


class OfflineTrainer(unittest.TestCase):
    """A8-A10: the trainer is the ONLY place that trains, and it runs outside the extension."""

    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="ae-train-")
        C.ensure(self.root)

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def test_A8_trainer_produces_a_loadable_artifact(self):
        out = os.path.join(self.root, "tiny.json")
        payload = TR.train_offline(project_root=self.root, samples=8, seed=5, epochs=2,
                                   in_dim=16, out_dim=2, hidden_dim=4, path=out)
        self.assertTrue(os.path.exists(out))
        self.assertEqual(payload["meta"]["samples"], 8)
        self.assertEqual(payload["meta"]["source"], "random")
        loaded = TR.load_artifact(path=out, cfg=None)
        self.assertIsNotNone(loaded)
        self.assertEqual(len(loaded.transform([[0.5] * 16])[0]), 2)

    def test_A9_saving_is_atomic(self):
        out_dir = os.path.join(self.root, "atomic")
        out = os.path.join(out_dir, "ae.json")
        TR.train_offline(project_root=self.root, samples=4, seed=5, epochs=1,
                         in_dim=8, out_dim=2, hidden_dim=4, path=out)
        self.assertEqual(sorted(os.listdir(out_dir)), ["ae.json"],
                         "a temp file was left behind next to the artifact")

    def test_A10_random_training_is_reproducible(self):
        kw = dict(project_root=self.root, samples=6, seed=99, epochs=2, in_dim=12, out_dim=2, hidden_dim=4)
        a = TR.train_offline(path=os.path.join(self.root, "a.json"), **kw)
        b = TR.train_offline(path=os.path.join(self.root, "b.json"), **kw)
        self.assertEqual(a["mean"], b["mean"])
        self.assertEqual(a["std"], b["std"])


if __name__ == "__main__":
    unittest.main()
