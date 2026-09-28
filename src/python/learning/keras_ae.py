"""RF-2011 / RNF-2002 / RNF-2006 / RF-AE-KERAS-*: Keras auto-encoder (1024 -> 48 latent).

TRAINING POLICY (RF-AE-KERAS-ONCE, user instruction 2026-09-26): this module is INFERENCE-ONLY at
runtime. The weights are produced exactly ONCE per project by the explicit OFFLINE entry point
(`learning.ae_train`, `helpers.learn.train_ae`), which is the only place that calls `fit()`.
A missing, corrupt or architecture-incompatible artifact DEGRADES to a deterministic seeded
projection — it never triggers a retrain inside a turn (RF-AE-KERAS-DEGRADE / RNF-2006).
"""
import hashlib
import json
import math
import os
import random
import time

from . import kkeras

IN_DIM = 1024
LATENT_DIM = 48
HIDDEN_DIM = 128
ARTIFACT_STEM = "ae_weights"
SCHEMA_VERSION = 2
_FALLBACK_SEED = 1337


def learning_dir(project_root: str) -> str:
    return os.path.join(os.path.abspath(project_root), ".agent", "learning")


def artifact_path(project_root: str) -> str:
    return os.path.join(learning_dir(project_root), ARTIFACT_STEM + ".weights.h5")


def sidecar_path(project_root: str) -> str:
    """Provenance sidecar of the artifact (RF-AE-KERAS-PROVENANCE)."""
    return artifact_path(project_root) + ".json"


# Backwards-compatible alias (the pre-existing battery names it `shape_path`).
shape_path = sidecar_path


class KerasAE:
    """Symmetric Keras MLP: in -> hidden(tanh) -> latent -> hidden(tanh) -> in(linear)."""

    def __init__(self, in_dim: int = IN_DIM, latent_dim: int = LATENT_DIM, hidden_dim: int = HIDDEN_DIM,
                 seed: int = 0, epochs: int = 40, lr: float = 1e-3, batch: int = 32):
        self.encoder = None
        self.decoder = None
        self.in_dim = int(in_dim)
        self.latent_dim = int(latent_dim)
        self.hidden_dim = int(hidden_dim or max(8, self.in_dim // 8))
        self.seed = int(seed)
        self.epochs = max(1, int(epochs))
        self.lr = float(lr)
        self.batch = max(1, int(batch))
        self.model = None

    # ---- build / train (TRAINING IS OFFLINE-ONLY: reachable from learning.ae_train) ---------
    def _build(self):
        """Functional AE with EXPOSED encoder/decoder submodels sharing the decoder weights."""
        keras = kkeras.load_keras()
        if keras is None:
            return None
        keras.utils.set_random_seed(self.seed)
        layers = keras.layers
        inp = keras.Input(shape=(self.in_dim,))
        h1 = layers.Dense(self.hidden_dim, activation="tanh", name="enc_h")(inp)
        z = layers.Dense(self.latent_dim, activation="tanh", name="latent")(h1)
        h2 = layers.Dense(self.hidden_dim, activation="tanh", name="dec_h")(z)
        out = layers.Dense(self.in_dim, activation="linear", name="dec_out")(h2)
        model = keras.Model(inp, out, name="autoencoder")
        model.compile(optimizer=keras.optimizers.Adam(learning_rate=self.lr), loss="mse")
        encoder = keras.Model(inp, z, name="encoder")
        dec_in = keras.Input(shape=(self.latent_dim,))
        decoder = keras.Model(dec_in, model.get_layer("dec_out")(model.get_layer("dec_h")(dec_in)), name="decoder")
        self.model, self.encoder, self.decoder = model, encoder, decoder
        return model

    def train(self, vectors) -> dict:
        """OFFLINE ONLY (RF-AE-KERAS-ONCE). Called by learning.ae_train, never by the runtime."""
        model = self._build()
        if model is None:
            return {"loss": None, "degraded": "keras_unavailable", "n": 0}
        rows = [list(map(float, v)) for v in vectors]
        if not rows:
            return {"loss": None, "degraded": "no_data", "n": 0}
        keras = kkeras.load_keras()
        X = keras.ops.convert_to_tensor(rows, dtype="float32")
        hist = model.fit(X, X, epochs=self.epochs, batch_size=min(self.batch, len(rows)), verbose=0)
        loss = hist.history.get("loss") or [None]
        return {"loss": float(loss[-1]) if loss[-1] is not None else None, "epochs": self.epochs, "n": len(rows)}

    # ---- inference -----------------------------------------------------
    def encode(self, vec) -> list:
        """latent_dim vector (the encoder output — the vector stored in the universes)."""
        if self.model is None:
            self._build()
        keras = kkeras.load_keras()
        X = keras.ops.convert_to_tensor([list(map(float, vec))], dtype="float32")
        out = self.encoder.predict(X, verbose=0)
        return [float(x) for x in keras.ops.convert_to_numpy(out)[0]]

    def encode_batch(self, vecs) -> list:
        """Encode many vectors in ONE predict call (amortises the per-call Keras overhead)."""
        if self.model is None:
            self._build()
        keras = kkeras.load_keras()
        rows = [list(map(float, v)) for v in vecs]
        if not rows:
            return []
        X = keras.ops.convert_to_tensor(rows, dtype="float32")
        out = self.encoder.predict(X, verbose=0)
        return [[float(x) for x in row] for row in keras.ops.convert_to_numpy(out)]

    def decode(self, latent) -> list:
        """Reconstruct an in_dim vector from a latent_dim code."""
        if self.model is None:
            self._build()
        keras = kkeras.load_keras()
        X = keras.ops.convert_to_tensor([list(map(float, latent))], dtype="float32")
        out = self.decoder.predict(X, verbose=0)
        return [float(x) for x in keras.ops.convert_to_numpy(out)[0]]

    # ---- persistence ---------------------------------------------------
    def save(self, path: str = None) -> str:
        path = path or artifact_path(os.getcwd())
        os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
        if self.model is None:
            self._build()
        self.model.save_weights(path)
        with open(path + ".json", "w", encoding="utf-8") as fh:
            json.dump({"in_dim": self.in_dim, "latent_dim": self.latent_dim,
                       "hidden_dim": self.hidden_dim, "seed": self.seed}, fh)
        return path

    def save_atomic(self, path: str = None) -> str:
        """RF-AE-KERAS-ATOMIC: temp file + os.replace, 0600, no half-written artifact ever."""
        path = path or artifact_path(os.getcwd())
        os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
        if self.model is None:
            self._build()
        if self.model is None:
            raise RuntimeError("keras_unavailable")
        tmp = path + ".tmp.weights.h5"
        try:
            self.model.save_weights(tmp)
            os.replace(tmp, path)
        finally:
            if os.path.exists(tmp):
                try:
                    os.remove(tmp)
                except OSError:
                    pass
        try:
            os.chmod(path, 0o600)
        except OSError:
            pass
        return path

    @classmethod
    def load(cls, path: str):
        """Return a loaded KerasAE, or None when missing/corrupt/unavailable. Never raises."""
        try:
            if not path or not os.path.exists(path):
                return None
            # The artifact is a PAIR: weights + sidecar. Without the sidecar the architecture is
            # unknown, and loading with guessed dimensions would silently skip every layer whose
            # shape does not match — a wrong latent space that still "works". Refuse instead.
            sidecar = path + ".json"
            if not os.path.exists(sidecar):
                return None
            with open(sidecar, encoding="utf-8") as fh:
                meta = json.load(fh)
            if not isinstance(meta, dict):
                return None
            if not all(k in meta for k in ("in_dim", "latent_dim", "hidden_dim")):
                return None
            ae = cls(in_dim=int(meta.get("in_dim", IN_DIM)),
                     latent_dim=int(meta.get("latent_dim", LATENT_DIM)),
                     hidden_dim=int(meta.get("hidden_dim", HIDDEN_DIM)),
                     seed=int(meta.get("seed", 0)))
            model = ae._build()
            if model is None:
                return None
            model.load_weights(path)
            return ae
        except Exception:
            return None


def reconstruction_mse(ae: KerasAE, vectors) -> float:
    total, n = 0.0, 0
    for v in vectors:
        rec = ae.decode(ae.encode(v))
        total += sum((a - b) ** 2 for a, b in zip(v, rec)) / max(1, len(v))
        n += 1
    return total / max(1, n)


def _fallback_latent(vec, latent_dim: int = LATENT_DIM) -> list:
    """Deterministic seeded projection used ONLY when the offline artifact is unavailable."""
    rnd = random.Random(_FALLBACK_SEED)
    out = [0.0] * latent_dim
    for i, x in enumerate(vec or []):
        out[i % latent_dim] += float(x) * (0.5 + rnd.random() * 0.5)
    norm = math.sqrt(sum(v * v for v in out)) or 1.0
    return [v / norm for v in out]


def bootstrap_vectors(n: int = 96, in_dim: int = IN_DIM, seed: int = 7) -> list:
    """Deterministic sparse pseudo-fingerprints used to PAD the offline training corpus."""
    rnd = random.Random(seed)
    rows = []
    for _ in range(n):
        v = [0.0] * in_dim
        for _ in range(rnd.randint(6, 18)):
            v[rnd.randrange(in_dim)] = rnd.uniform(0.2, 1.0)
        norm = math.sqrt(sum(x * x for x in v)) or 1.0
        rows.append([x / norm for x in v])
    return rows


# ============================================================================
# Runtime surface — INFERENCE-ONLY (RF-AE-KERAS-INFERENCE-ONLY)
# ============================================================================

def read_sidecar(sidecar_file: str) -> dict:
    """Sidecar payload read from the SIDECAR FILE path itself. {} when absent/corrupt."""
    try:
        with open(sidecar_file, encoding="utf-8") as fh:
            data = json.load(fh)
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError, TypeError):
        return {}


def read_provenance(project_root: str) -> dict:
    """Sidecar payload of a project's artifact. {} when absent/corrupt (never raises)."""
    return read_sidecar(sidecar_path(project_root))


def fingerprint(path: str) -> str:
    """Short content identity of the weights file ('' when unreadable)."""
    try:
        with open(path, "rb") as fh:
            return hashlib.sha256(fh.read()).hexdigest()[:16]
    except OSError:
        return ""


def load_for_inference(project_root: str):
    """(ae|None, info). Loads the OFFLINE artifact only; NEVER trains and never writes."""
    path = artifact_path(project_root)
    ae = KerasAE.load(path)
    if ae is None:
        return None, {"loaded": False, "path": path, "degraded": "ae_artifact_unavailable",
                      "fingerprint": None, "sidecar": read_sidecar(path + ".json")}
    return ae, {"loaded": True, "path": path, "degraded": None, "fingerprint": fingerprint(path),
                "sidecar": read_sidecar(path + ".json")}


def encoder_identity(project_root: str) -> str:
    """RF-AE-KERAS-SPACE: identity of the encoder currently in force for this project."""
    ae, info = load_for_inference(project_root)
    if ae is not None:
        return "ae:%s" % (info.get("fingerprint") or "unknown")
    return "fallback:%d" % _FALLBACK_SEED


def encode_for_runtime(project_root: str, vec):
    """(latent, info) — the ONLY runtime entry point. Inference or deterministic degradation."""
    ae, info = load_for_inference(project_root)
    if ae is not None:
        try:
            return ae.encode(vec), {"degraded": None, "latent_src": "ae:%s" % info["fingerprint"],
                                    "path": info["path"]}
        except Exception as exc:
            info = dict(info, degraded="encode_failed: %s" % type(exc).__name__)
    return _fallback_latent(vec), {"degraded": info.get("degraded") or "ae_artifact_unavailable",
                                   "latent_src": "fallback:%d" % _FALLBACK_SEED,
                                   "path": info.get("path")}


def _reload_for_verification(path: str):
    """Seam used by the offline trainer to re-read what was just written (RF-AE-KERAS-VERIFY)."""
    return KerasAE.load(path)


def ensure(project_root: str, allow_train: bool = False, epochs: int = 25):
    """Deprecated alias of load_for_inference(). `allow_train` is retained for signature
    compatibility and NO LONGER enables training (RF-AE-KERAS-INFERENCE-ONLY)."""
    return load_for_inference(project_root)


def encode_with_bootstrap(project_root: str, vec, allow_train: bool = False, epochs: int = 25):
    """Deprecated alias of encode_for_runtime(). `allow_train` no longer enables training."""
    return encode_for_runtime(project_root, vec)
