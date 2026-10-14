"""tests/unit/python/learning_ae_keras_once.test.py -- RF-AE-KERAS-* (one-shot offline training).

CONTRACT UNDER TEST (user instruction 2026-09-26): the v3 Keras auto-encoder is trained EXACTLY ONCE
by an explicit OFFLINE entry point; every runtime path is inference-only and DEGRADES instead of
training. This battery extends the pre-existing offline contract (RF-AE-OFFLINE / RF-573, which pinned
the same rule for the legacy numpy reducer) to the Keras auto-encoder.

Battery K1-K30 -- each test names the requirement it pins and the defect it would catch:

  Offline training (RF-AE-KERAS-ONCE/CORPUS/PROVENANCE/ATOMIC/VERIFY/IDEMPOTENT)
  K1  trainer produces weights + self-describing sidecar (provenance complete)
  K2  saving is atomic: no temp file survives, exactly two files in the directory
  K3  idempotent: a second run refuses (already_trained) and touches nothing
  K4  --force retrains and replaces the artifact, still loadable
  K5  success is gated on POST-SAVE verification (a mismatching reload fails the run)
  K6  a fixed seed reproduces identical latents on the same corpus
  K7  a corrupt pre-existing artifact is replaced by a retrain, not a crash
  K8  keras unavailable degrades explicitly and writes nothing
  K9  with no telemetry the trainer succeeds on synthetic padding only
  K10 the real turn corpus is used when present (n_corpus > 0)

  Runtime is inference-only (RF-AE-KERAS-INFERENCE-ONLY/DEGRADE, RNF-AE-KERAS-PERF/COUPLING)
  K11 with a healthy artifact, encoding trains nothing (fit poisoned)
  K12 with NO artifact, encoding degrades to the seeded projection and creates NO artifact
  K13 universes.record_action/record_env never train and tag the encoder identity
  K14 recommend.recommend never trains and never raises
  K15 the deprecated allow_train=True kwarg no longer enables training
  K16 a full runtime cycle leaves the learning directory byte-identical
  K17 fallback-tagged rows never mix with AE latents in the recommender
  K18 untagged (explicit-latent) rows stay eligible: backwards compatibility
  K19 runtime encode is far cheaper than a training run (runaway sentinel)
  K20 the offline trainer is absent from the runtime module graph (one-way coupling)

  Space identity, resilience, CLI (RF-AE-KERAS-SPACE/CLI, RNF-AE-KERAS-RESILIENCE)
  K21 helpers.learn.train_ae exposes the same one-shot contract and never raises
  K22 journal carries ae_trained on success and nothing on refusal
  K23 CLI prints exactly one JSON line: exit 0 ok/already_trained, exit 1 on failure
  K24 artifact and sidecar are 0600 inside a 0700 directory
  K25 an architecture-incompatible artifact degrades WITHOUT retraining (bytes untouched)
  K26 a legacy sidecar without the new schema still loads for inference
  K27 a degenerate corpus (samples=1) never raises
  K28 two consecutive encodes of the same vector are identical (no re-init, no training)
  K29 label alignment survives an unusable env row (zip shift would lose the cluster)
  K30 reason is machine-readable in every degraded path
"""
import importlib
import json
import os
import shutil
import stat
import subprocess
import sys
import tempfile
import time
import unittest
from unittest import mock

_HERE = os.path.dirname(os.path.abspath(__file__))
_PY = os.path.abspath(os.path.join(_HERE, "..", "..", "..", "src", "python"))
if _PY not in sys.path:
    sys.path.insert(0, _PY)

from learning import ae_train as AT          # noqa: E402
from learning import embed as EM             # noqa: E402
from learning import journal as JN           # noqa: E402
from learning import keras_ae as KA          # noqa: E402  (imports kkeras -> pins KERAS_BACKEND)
from learning import pairs as PV             # noqa: E402
from learning import recommend as RC         # noqa: E402
from learning import universes as UNI        # noqa: E402

TINY = {"in_dim": 64, "hidden_dim": 16, "latent_dim": 8}
TRAIN_KW = dict(epochs=2, samples=16, seed=3, **TINY)


def turn(i, pack="df", lib="polars", verb="read", status="ok"):
    return {"ts": "2026-09-26T00:%02d:00Z" % (i % 60), "session": "s%d" % (i // 10),
            "turn_index": i, "code_hash": "h%d" % i, "status": status, "duration_ms": 10 + i,
            "script_bytes": 100 + i, "packs": [pack], "libs": [lib], "verbs": [verb],
            "classes": ["structured_parse"]}


def with_telemetry(root, n=24):
    jsonl = os.path.join(root, ".agent", "learning", "telemetry.jsonl")
    os.makedirs(os.path.dirname(jsonl), exist_ok=True)
    with open(jsonl, "w", encoding="utf-8") as fh:
        for i in range(n):
            fh.write(json.dumps(turn(i)) + "\n")
    return jsonl


class _PoisonedFit:
    """Any call to the training entry point FAILS the test: the runtime must never train.

    `KerasAE.train()` is the seam (it is what calls `model.fit`), so poisoning it catches a runtime
    that decides to (re)train, whatever Keras plumbing it would have used underneath.
    """

    def __enter__(self):
        self._orig = KA.KerasAE.train
        KA.KerasAE.train = lambda *a, **k: (_ for _ in ()).throw(AssertionError("runtime trained the AE"))
        return self

    def __exit__(self, *exc):
        KA.KerasAE.train = self._orig
        return False


class _Tree:
    """Byte-level snapshot of a directory tree (names, sizes, mtimes)."""

    def __init__(self, root):
        self.entries = {}
        for dirpath, _dirnames, filenames in os.walk(root):
            for name in filenames:
                p = os.path.join(dirpath, name)
                st = os.stat(p)
                self.entries[os.path.relpath(p, root)] = (st.st_size, st.st_mtime_ns)


class TrainerBase(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="ae-once-")
        self.addCleanup(shutil.rmtree, self.root, True)

    def train(self, **kw):
        args = dict(TRAIN_KW)
        args.update(kw)
        return AT.train_once(self.root, **args)


class OfflineTraining(TrainerBase):
    """K1-K10: the trainer is the ONLY training site and it is complete and verifiable."""

    def test_K1_trainer_writes_weights_and_a_self_describing_sidecar(self):
        res = self.train()
        self.assertTrue(res["ok"], res)
        self.assertEqual(res["status"], "ok")
        self.assertTrue(os.path.exists(KA.artifact_path(self.root)))
        sc = res["provenance"]
        for key in ("schema", "in_dim", "latent_dim", "hidden_dim", "seed", "epochs",
                    "n_train", "n_val", "val_mse", "recon_mse", "corpus", "n_corpus",
                    "trained_at", "keras", "backend", "fingerprint"):
            self.assertIn(key, sc, "sidecar must be self-describing (RF-AE-KERAS-PROVENANCE)")
        self.assertEqual((sc["in_dim"], sc["latent_dim"], sc["hidden_dim"]), (64, 8, 16))
        self.assertGreater(sc["n_train"] + sc["n_val"], 0, "the sidecar must report the split sizes")
        self.assertTrue(str(sc["trained_at"]).endswith("Z"), sc["trained_at"])
        self.assertEqual(sc["backend"], "torch")

    def test_K2_saving_is_atomic_and_leaves_exactly_two_files(self):
        self.train()
        d = os.path.dirname(KA.artifact_path(self.root))
        names = sorted(os.listdir(d))
        self.assertEqual(names, ["ae_weights.weights.h5", "ae_weights.weights.h5.json"], names)
        self.assertFalse([n for n in names if n.endswith(".tmp")], "a temp file survived")

    def test_K3_second_run_refuses_to_retrain_and_touches_nothing(self):
        self.train()
        before = _Tree(self.root)
        res = self.train()
        self.assertTrue(res["ok"], res)
        self.assertEqual(res["status"], "already_trained", res)
        self.assertEqual(_Tree(self.root).entries, before.entries, "a refusal must not write")

    def test_K4_force_retrains_and_replaces_the_artifact(self):
        first = self.train()
        before = _Tree(self.root)
        second = self.train(force=True, seed=11)
        self.assertEqual(second["status"], "ok", second)
        self.assertNotEqual(second["provenance"]["fingerprint"], first["provenance"]["fingerprint"])
        self.assertNotEqual(_Tree(self.root).entries, before.entries)
        self.assertIsNotNone(KA.load_for_inference(self.root)[0])

    def test_K5_success_is_gated_on_post_save_verification(self):
        class Wrong:
            def encode(self, _vec):
                return [0.0] * 8
        with mock.patch.object(KA, "_reload_for_verification", return_value=Wrong()):
            res = self.train()
        self.assertFalse(res["verified"], res)
        self.assertNotEqual(res["status"], "ok", "an unverified artifact must never be reported ok")
        self.assertFalse(res["ok"], res)

    def test_K6_fixed_seed_reproduces_equivalent_latents(self):
        """AMENDED in the same turn the test was authored (no pre-existing test touched).

        A fixed seed must reproduce the same MODEL BEHAVIOUR. Byte-identical weights are deliberately
        NOT asserted: on a threaded CPU backend the reduction order of the dense kernels differs
        between runs, so the last bits of the weights move. The regression this test must catch is a
        non-reproducible corpus/seed, which moves the latent ORDERS beyond 1e-3, not in the last bits.
        """
        first = self.train(force=True)
        probe = KA.load_for_inference(self.root)[0].encode([0.1] * 64)
        second = AT.train_once(self.root, force=True, **TRAIN_KW)
        probe2 = KA.load_for_inference(self.root)[0].encode([0.1] * 64)
        self.assertEqual(first["status"], "ok", first)
        self.assertEqual(second["status"], "ok", second)
        self.assertEqual(len(probe), len(probe2))
        self.assertLess(max(abs(a - b) for a, b in zip(probe, probe2)), 1e-3,
                        "the seeded training must reproduce the same latent space")
        self.assertEqual(first["provenance"]["corpus"], second["provenance"]["corpus"])
        self.assertEqual(first["provenance"]["n_corpus"], second["provenance"]["n_corpus"])

    def test_K7_corrupt_artifact_is_replaced_by_a_retrain(self):
        path = KA.artifact_path(self.root)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "wb") as fh:
            fh.write(b"not a real weights file")
        res = self.train()
        self.assertEqual(res["status"], "ok", res)
        self.assertIsNotNone(KA.load_for_inference(self.root)[0], "the retrain must end loadable")

    def test_K8_keras_unavailable_degrades_and_writes_nothing(self):
        with mock.patch.object(KA.kkeras, "load_keras", return_value=None):
            res = self.train()
        self.assertFalse(res["ok"], res)
        self.assertIn("keras", str(res.get("reason", "")).lower())
        self.assertFalse(os.path.exists(KA.artifact_path(self.root)))
        self.assertEqual(res["verified"], False)

    def test_K9_no_telemetry_trains_on_synthetic_padding_only(self):
        res = self.train()
        self.assertEqual(res["provenance"]["n_corpus"], 0)
        self.assertEqual(res["provenance"]["corpus"], "synthetic")

    def test_K10_the_real_turn_corpus_is_used_when_present(self):
        with_telemetry(self.root, n=24)
        res = self.train(samples=32)
        self.assertEqual(res["provenance"]["n_corpus"], 24)
        self.assertTrue(str(res["provenance"]["corpus"]).startswith("corpus"), res["provenance"]["corpus"])


class RuntimeIsInferenceOnly(TrainerBase):
    """K11-K20: no runtime path may train, write the artifact or pay a training cost."""

    def test_K11_healthy_artifact_inference_never_trains(self):
        self.train()
        with _PoisonedFit():
            latent, info = KA.encode_for_runtime(self.root, [0.25] * 64)
        self.assertEqual(len(latent), 8)
        self.assertIsNone(info["degraded"])
        self.assertTrue(str(info["latent_src"]).startswith("ae:"))

    def test_K12_missing_artifact_degrades_and_creates_nothing(self):
        with _PoisonedFit():
            latent, info = KA.encode_for_runtime(self.root, [0.25] * KA.IN_DIM)
        self.assertEqual(len(latent), KA.LATENT_DIM)
        self.assertEqual(info["degraded"], "ae_artifact_unavailable")
        self.assertTrue(str(info["latent_src"]).startswith("fallback:"))
        self.assertFalse(os.path.exists(KA.artifact_path(self.root)), "runtime must not create the artifact")

    def test_K13_universe_records_never_train_and_tag_the_encoder(self):
        with _PoisonedFit():
            r1 = UNI.record_action(self.root, "an action narrative")
            r2 = UNI.record_env(self.root, "an environment narrative")
        self.assertTrue(r1["ok"] and r2["ok"])
        self.assertFalse(os.path.exists(KA.artifact_path(self.root)))
        rows = UNI.load_action_universe(self.root) + UNI.load_env_universe(self.root)
        for row in rows:
            self.assertTrue(str(row["meta"]["encoder"]).startswith("fallback:"), row["meta"])

    def test_K14_recommend_never_trains_and_never_raises(self):
        with _PoisonedFit():
            out = RC.recommend(self.root, env_text="some environment narrative")
        self.assertIn("reason", out)
        # config.ensure may copy the immutable shipped JSON seed into this fresh project.
        # That is deployment, not training: runtime must not create a trained Keras weights file
        # or mutate the shipped seed. `_PoisonedFit` above makes any training attempt fail loudly.
        artifact = KA.artifact_path(self.root)
        if os.path.exists(artifact):
            seed = os.path.join(os.path.dirname(os.path.abspath(KA.__file__)), "artifacts", "ae_mlp.json")
            self.assertTrue(artifact.endswith("ae_mlp.json"),
                            f"runtime must not generate a legacy Keras weights artifact: {artifact}")
            self.assertTrue(os.path.exists(seed), f"runtime artifact has no shipped seed to copy: {seed}")
            with open(seed, "rb") as src, open(artifact, "rb") as dst:
                self.assertEqual(dst.read(), src.read(), "runtime modified/trained the shipped seed artifact")

    def test_K15_deprecated_allow_train_kwarg_no_longer_trains(self):
        with _PoisonedFit():
            latent, info = KA.encode_with_bootstrap(self.root, [0.5] * KA.IN_DIM, allow_train=True)
        self.assertEqual(len(latent), KA.LATENT_DIM)
        self.assertFalse(os.path.exists(KA.artifact_path(self.root)))

    def test_K16_a_full_runtime_cycle_leaves_the_learning_dir_identical(self):
        self.train()
        before = _Tree(self.root)
        with _PoisonedFit():
            UNI.record_env(self.root, "env text")
            UNI.record_action(self.root, "action text")
            RC.recommend(self.root, env_text="env text", min_samples=5)
        after = _Tree(self.root)
        touched = {k for k in after.entries if k not in before.entries or after.entries[k] != before.entries[k]}
        self.assertFalse([k for k in touched if k.startswith("ae_weights")],
                         "runtime must not touch the artifact: %s" % sorted(touched))

    def test_K17_fallback_rows_never_mix_with_ae_latents(self):
        self.train()
        ident = KA.encoder_identity(self.root)
        self.assertTrue(ident.startswith("ae:"), ident)
        dim = KA.LATENT_DIM
        other = UNI.record_env(self.root, "foreign fallback env", latent=[0.5] * dim,
                               meta={"encoder": "fallback:1337"})
        good = UNI.record_env(self.root, "current space env", latent=[0.25] * dim, meta={"encoder": ident})
        a_other = UNI.record_action(self.root, "FOREIGN action", latent=[0.1] * dim,
                                    meta={"encoder": "fallback:1337"})
        a_good = UNI.record_action(self.root, "CURRENT action", latent=[0.1] * dim, meta={"encoder": ident})
        good2 = UNI.record_env(self.root, "current space env 2", latent=[0.26] * dim, meta={"encoder": ident})
        a_good2 = UNI.record_action(self.root, "CURRENT action 2", latent=[0.1] * dim, meta={"encoder": ident})
        for _ in range(6):
            PV.record_pair(self.root, env_id=other["id"], action_id=a_other["id"], score=9)
            PV.record_pair(self.root, env_id=good["id"], action_id=a_good["id"], score=1)
            PV.record_pair(self.root, env_id=good2["id"], action_id=a_good2["id"], score=2)
        out = RC.recommend(self.root, env_latent=[0.25] * dim, min_samples=5)
        self.assertTrue(out["active"], out)
        texts = [r["text"] for r in out["recommendations"]]
        self.assertIn("CURRENT action", texts)
        self.assertNotIn("FOREIGN action", texts, "a foreign latent space leaked into the clustering")

    def test_K18_untagged_rows_stay_eligible(self):
        for i in range(4):
            env = UNI.record_env(self.root, "legacy env %d" % i, latent=[0.2] * KA.LATENT_DIM)
            act = UNI.record_action(self.root, "legacy action %d" % i, latent=[0.2] * KA.LATENT_DIM)
            for _ in range(2):
                PV.record_pair(self.root, env_id=env["id"], action_id=act["id"], score=4 + i)
        out = RC.recommend(self.root, env_latent=[0.2] * KA.LATENT_DIM, min_samples=5)
        self.assertTrue(out["active"], out)
        self.assertTrue(all(r["text"].startswith("legacy action") for r in out["recommendations"]))

    def test_K19_runtime_encode_is_far_cheaper_than_training(self):
        self.train()
        ae = KA.load_for_inference(self.root)[0]
        ae.encode([0.1] * 64)                       # warm-up (lazy torch init)
        t0 = time.perf_counter()
        ae.encode([0.1] * 64)
        elapsed = time.perf_counter() - t0
        self.assertLess(elapsed, 1.0, "runtime encode took %.2fs (runaway: training leaked into the turn)" % elapsed)

    def test_K20_the_trainer_is_absent_from_the_runtime_module_graph(self):
        code = ("import sys; sys.path.insert(0, %r); import learning.recommend, learning.universes;"
                " print('learning.ae_train' in sys.modules)" % _PY)
        out = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, timeout=300)
        self.assertEqual(out.returncode, 0, out.stderr[-400:])
        self.assertEqual(out.stdout.strip(), "False",
                         "the runtime must not import the offline trainer (RNF-AE-KERAS-COUPLING)")


class SpaceResilienceAndCli(TrainerBase):
    """K21-K30: helper surface, observability, CLI contract and resilience."""

    def test_K21_helper_exposes_the_same_one_shot_contract(self):
        from helpers import learn as HL
        first = HL.train_ae(self.root, **TRAIN_KW)
        self.assertEqual(first["status"], "ok", first)
        second = HL.train_ae(self.root, **TRAIN_KW)
        self.assertEqual(second["status"], "already_trained", second)

    def test_K22_journal_records_ae_trained_on_success_only(self):
        self.train()
        self.train()                                   # refusal
        lines = [json.loads(l) for l in
                 open(os.path.join(self.root, ".agent", "events.log"), encoding="utf-8") if l.strip()]
        events = [e for e in lines if e.get("event") == "ae_trained"]
        self.assertEqual(len(events), 1, events)
        self.assertEqual(events[0].get("outcome"), "ok")

    def test_K23_cli_prints_one_json_line_and_uses_exit_codes(self):
        env = dict(os.environ, PYTHONPATH=_PY, KERAS_BACKEND="torch")
        cmd = [sys.executable, "-m", "learning.ae_train", "--project-root", self.root,
               "--epochs", "1", "--samples", "8", "--json"]
        ok = subprocess.run(cmd, capture_output=True, text=True, env=env, timeout=600)
        self.assertEqual(ok.returncode, 0, ok.stderr[-400:])
        payload = [l for l in ok.stdout.strip().splitlines() if l.strip()]
        self.assertEqual(len(payload), 1, payload)
        self.assertEqual(json.loads(payload[0])["status"], "ok")
        again = subprocess.run(cmd, capture_output=True, text=True, env=env, timeout=600)
        self.assertEqual(again.returncode, 0, again.stderr[-400:])
        self.assertEqual(json.loads(again.stdout.strip())["status"], "already_trained")
        bad = subprocess.run([sys.executable, "-m", "learning.ae_train", "--project-root", "/proc/ae-fail-probe",
                              "--epochs", "1", "--samples", "8", "--json"],
                             capture_output=True, text=True, env=env, timeout=600)
        self.assertEqual(bad.returncode, 1, bad.stdout[-200:])
        self.assertEqual(len([l for l in bad.stdout.strip().splitlines() if l.strip()]), 1, bad.stdout[-200:])
        self.assertFalse(json.loads(bad.stdout.strip().splitlines()[-1])["ok"])

    def test_K24_artifact_permissions_are_0600_inside_0700(self):
        self.train()
        d = os.path.dirname(KA.artifact_path(self.root))
        if os.geteuid() != 0:                          # root ignores mode bits
            self.assertEqual(stat.S_IMODE(os.stat(d).st_mode), 0o700)
        for p in (KA.artifact_path(self.root), KA.sidecar_path(self.root)):
            self.assertEqual(stat.S_IMODE(os.stat(p).st_mode), 0o600, p)

    def test_K25_incompatible_artifact_degrades_without_retraining(self):
        self.train()
        sc_path = KA.sidecar_path(self.root)
        with open(sc_path, encoding="utf-8") as fh:
            payload = json.load(fh)
        payload["latent_dim"] = int(payload["latent_dim"]) + 3
        with open(sc_path, "w", encoding="utf-8") as fh:
            json.dump(payload, fh)
        before = _Tree(self.root)
        with _PoisonedFit():
            latent, info = KA.encode_for_runtime(self.root, [0.3] * 64)
        self.assertEqual(len(latent), KA.LATENT_DIM)
        self.assertEqual(info["degraded"], "ae_artifact_unavailable")
        self.assertEqual(_Tree(self.root).entries, before.entries, "a mismatch must not retrain")

    def test_K26_legacy_sidecar_without_the_new_schema_still_loads(self):
        self.train()
        sc_path = KA.sidecar_path(self.root)
        with open(sc_path, encoding="utf-8") as fh:
            payload = json.load(fh)
        for key in ("schema", "trained_at", "fingerprint", "val_mse", "recon_mse"):
            payload.pop(key, None)
        legacy = os.path.join(self.root, "legacy.weights.h5")
        shutil.copy(KA.artifact_path(self.root), legacy)
        with open(legacy + ".json", "w", encoding="utf-8") as fh:
            json.dump(payload, fh)
        ae = KA.KerasAE.load(legacy)
        self.assertIsNotNone(ae, "a pre-schema artifact must stay loadable")
        self.assertEqual(len(ae.encode([0.2] * 64)), int(payload["latent_dim"]))

    def test_K27_degenerate_corpus_never_raises(self):
        res = AT.train_once(self.root, epochs=1, samples=1, seed=1, **TINY)
        self.assertIn(res["status"], ("ok", "failed"), res)
        if res["status"] == "ok":
            self.assertIsNotNone(KA.load_for_inference(self.root)[0])

    def test_K28_repeated_encodes_are_identical(self):
        self.train()
        ae = KA.load_for_inference(self.root)[0]
        self.assertEqual(ae.encode([0.7] * 64), ae.encode([0.7] * 64))

    def test_K29_label_alignment_survives_an_unusable_env_row(self):
        dim = KA.LATENT_DIM
        rows = [UNI.record_env(self.root, "env %d" % i, latent=[0.4] * dim) for i in range(8)]
        acts = [UNI.record_action(self.root, "action %d" % i, latent=[0.4] * dim) for i in range(8)]
        bad = UNI.record_env(self.root, "unusable env", latent=[0.1] * 99)     # rejected by the writer
        with open(UNI.env_path(self.root), "a", encoding="utf-8") as fh:       # ... but present in the file
            fh.write(json.dumps({"id": "badrow000000", "kind": "environment", "ts": 1.0,
                                 "text": "bad row", "latent": [0.1] * 99, "meta": {}}) + "\n")
        for i, row in enumerate(rows):
            PV.record_pair(self.root, env_id=row["id"], action_id=acts[i]["id"], score=5 + i)
        self.assertFalse(bad["ok"], "the wrong-dimension row must have been rejected")
        out = RC.recommend(self.root, env_latent=[0.4] * KA.LATENT_DIM, min_samples=5)
        self.assertTrue(out["active"], "an unusable row must not shift the cluster mapping: %s" % out)
        self.assertTrue(all(r["text"].startswith("action ") for r in out["recommendations"]))

    def test_K30_every_degraded_path_carries_a_machine_readable_reason(self):
        latent, info = KA.encode_for_runtime(self.root, [0.1] * KA.IN_DIM)
        self.assertIn(info["degraded"], ("ae_artifact_unavailable",))
        res = self.train(epochs=0)
        self.assertIn("reason", res)
        out = RC.recommend(self.root, env_text="env")
        self.assertIn(out["reason"], ("below-floor", "no-vectors-in-current-space", "empty-environment-universe"))


if __name__ == "__main__":
    unittest.main(verbosity=2)
