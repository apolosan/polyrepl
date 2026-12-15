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
    """Resolve the inference artifact path.

    RF-AE-DEPLOY (G4): prefer `.agent/learning/ae_mlp.json` (the canonical shipped
    artefact) when present. Fall back to the legacy `.agent/learning/ae_weights.weights.h5`
    so existing training tests (`learning_ae_keras_once.test.py:153`) keep working.

    Returns the path even if it doesn't exist on disk; loading semantics are
    handled in `KerasAE.load`. Never raises.
    """
    base = learning_dir(project_root)
    primary = os.path.join(base, "ae_mlp.json")
    legacy = os.path.join(base, ARTIFACT_STEM + ".weights.h5")
    if os.path.exists(primary):
        return primary
    return legacy


def sidecar_path(project_root: str) -> str:
    """Provenance sidecar of the artifact (RF-AE-KERAS-PROVENANCE).

    Always pairs with `artifact_path` so the sidecar resolves next to the loaded
    artefact, regardless of which name `artifact_path` chose.
    """
    return artifact_path(project_root) + ".json"


# Backwards-compatible alias (the pre-existing battery names it `shape_path`).
shape_path = sidecar_path



def _decode_f64_array(value) -> list:
    """Decode a payload into a Python list of floats.

    Accepts three shapes for back-compat with artifacts that pre-date the {"__f64__", "__shape__"}
    schema:

      - a {"__f64__": base64-blob} dict (current schema);
      - a base64 string (legacy single-tensor field);
      - a plain Python list of numbers (debug or pre-migration dumps).

    Never raises; returns [] when the payload cannot be decoded.
    """
    import base64 as _b64
    import struct as _struct
    try:
        if isinstance(value, dict):
            payload = value.get("__f64__", "")
        else:
            payload = value
        if isinstance(payload, list):
            return [float(x) for x in payload]
        if isinstance(payload, (bytes, bytearray)):
            raw = bytes(payload)
        elif isinstance(payload, str):
            raw = _b64.b64decode(payload)
        else:
            return []
        n = len(raw) // 8
        return list(_struct.unpack(f"<{n}d", raw))
    except Exception:
        return []


def _load_json_artifact(path: str):
    """Load a JSON-format AE artifact (`signature`/`mean`/`std`/`ae` schema).

    Returns a `JSONLinearAE` instance, or None when the schema is missing/invalid.
    Used by `KerasAE.load` when the path ends in `.json`.
    """
    try:
        with open(path, encoding="utf-8") as fh:
            obj = json.load(fh)
        if not isinstance(obj, dict):
            return None
        sig = obj.get("signature")
        ae = obj.get("ae")
        if not isinstance(sig, dict) or not isinstance(ae, dict):
            return None
        in_dim = int(sig.get("in_dim"))
        latent_dim = int(sig.get("out_dim"))
        hidden_dim = int(sig.get("hidden_dim"))
        if latent_dim != LATENT_DIM or hidden_dim != HIDDEN_DIM:
            return None
        mean = _decode_f64_array(obj["mean"]["__f64__"])
        std = _decode_f64_array(obj["std"]["__f64__"])
        if len(mean) != in_dim or len(std) != in_dim:
            return None
        W1 = _decode_f64_array(ae["W1"])
        b1 = _decode_f64_array(ae["b1"])
        W2 = _decode_f64_array(ae["W2"])
        b2 = _decode_f64_array(ae["b2"])
        W3 = _decode_f64_array(ae["W3"])
        b3 = _decode_f64_array(ae["b3"])
        W4 = _decode_f64_array(ae["W4"])
        b4 = _decode_f64_array(ae["b4"])
        return JSONLinearAE(in_dim=in_dim, latent_dim=latent_dim, hidden_dim=hidden_dim,
                             mean=mean, std=std,
                             W1=W1, b1=b1, W2=W2, b2=b2, W3=W3, b3=b3, W4=W4, b4=b4)
    except Exception:
        return None


class JSONLinearAE:
    """AE backed by a JSON artifact with explicit mean/std normalisation and four weight matrices.

    Schema (one entry per attribute):

      - mean, std:                1-D arrays of length in_dim
      - W1, b1:                   input -> hidden (tanh)
      - W2, b2:                   hidden -> latent
      - W3, b3:                   latent -> hidden (tanh)
      - W4, b4:                   hidden -> input (linear)

    `encode(x)` normalises, then runs W1/W2. `decode(z)` runs W3/W4 then un-normalises.
    Reconstructed vectors therefore stay in the original feature space.
    """

    def __init__(self, *, in_dim: int, latent_dim: int, hidden_dim: int,
                 mean, std, W1, b1, W2, b2, W3, b3, W4, b4):
        self.in_dim = int(in_dim)
        self.latent_dim = int(latent_dim)
        self.hidden_dim = int(hidden_dim)
        self.mean = list(mean)
        self.std = list(std)
        self.W1, self.b1 = list(W1), list(b1)
        self.W2, self.b2 = list(W2), list(b2)
        self.W3, self.b3 = list(W3), list(b3)
        self.W4, self.b4 = list(W4), list(b4)
        self.seed = 0
        self.epochs = 0
        self.lr = 0.0
        self.batch = 0
        self.encoder = None
        self.decoder = None
        self.model = None  # JSONLinearAE has no Keras model; flag for consumers that probe it.

    @staticmethod
    def _tanh(xs):
        return [math.tanh(float(x)) for x in xs]

    @staticmethod
    def _matvec(W, x, b):
        # RF-AE-LOAD-02: W is the trainer's [in, out] matrix flattened row-major (numpy `x @ W` and the Keras
        # Dense kernel share this layout); x is [in]; returns x @ W + b, length [out].
        n_out = len(b)
        out = [float(v) for v in b]
        for i, xi in enumerate(x):
            xi = float(xi)
            if xi == 0.0:
                continue
            row = W[i * n_out:(i + 1) * n_out]
            for o in range(n_out):
                out[o] += float(row[o]) * xi
        return out

    def _normalise(self, x):
        return [(float(xi) - float(m)) / max(float(s), 1e-12) for xi, m, s in zip(x, self.mean, self.std)]

    def _unnormalise(self, x):
        return [float(xi) * float(s) + float(m) for xi, s, m in zip(x, self.std, self.mean)]

    def encode(self, vec) -> list:
        # RF-AE-LOAD-03: both trainers apply tanh to the latent layer.
        h = self._tanh(self._matvec(self.W1, self._normalise(vec), self.b1))
        return self._tanh(self._matvec(self.W2, h, self.b2))

    def encode_batch(self, vecs) -> list:
        return [self.encode(v) for v in vecs]

    def decode(self, latent) -> list:
        h = self._tanh(self._matvec(self.W3, latent, self.b3))
        return self._unnormalise(self._matvec(self.W4, h, self.b4))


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
            # RF-AE-DEPLOY (G4-c): the JSON artifact (`ae_mlp.json`) carries its own signature,
            # dimensions, mean/std normalisation and four weight matrices. Loading it returns a
            # JSONLinearAE, NOT a Keras-backed KerasAE; downstream code treats both uniformly via
            # the duck-typed `encode(vec)` interface.
            if path.endswith(".json"):
                return _load_json_artifact(path)
            # Legacy Keras weights + sidecar. The artifact is a PAIR: weights + sidecar. Without
            # the sidecar the architecture is unknown, and loading with guessed dimensions would
            # silently skip every layer whose shape does not match — a wrong latent space that
            # still "works". Refuse instead.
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


LOADER_VERSION = "v2"


def encoder_identity(project_root: str) -> str:
    """RF-AE-KERAS-SPACE: identity of the encoder currently in force for this project."""
    ae, info = load_for_inference(project_root)
    if ae is not None:
        # RF-AE-LOAD-04: the loader version is part of the space identity (v2 = corrected [in, out] + tanh).
        return "ae:%s:%s" % (info.get("fingerprint") or "unknown", LOADER_VERSION)
    return "fallback:%d" % _FALLBACK_SEED


def encode_for_runtime(project_root: str, vec):
    """(latent, info) — the ONLY runtime entry point. Inference or deterministic degradation."""
    ae, info = load_for_inference(project_root)
    if ae is not None:
        try:
            return ae.encode(vec), {"degraded": None,
                                    "latent_src": "ae:%s:%s" % (info["fingerprint"], LOADER_VERSION),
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
