"""RF-555 + user requirement: the default reducer is a REAL auto-encoder (not PCA).

Ladder (best available first):
  1. `AutoEncoderReducer` — nonlinear MLP auto-encoder (default whenever numpy is available);
  2. `PcaReducer` — the optimal LINEAR auto-encoder (PCA); kept as an explicit option/baseline;
  3. `RandomProjectionReducer` — Gaussian Johnson–Lindenstrauss, the zero-dependency fallback;
  4. `NoneReducer` — identity kill switch.
"""
import array
import base64
import math
import random

from .autoencoder import HAS_NUMPY, AutoEncoder


class NoneReducer:
    """Identity reducer (kill switch)."""

    def fit_transform(self, vectors):
        return [list(v) for v in vectors]

    def transform(self, vectors):
        return [list(v) for v in vectors]


class RandomProjectionReducer:
    """Gaussian JL projection: out_dim x in_dim matrix scaled by 1/sqrt(out_dim)."""

    def __init__(self, in_dim, out_dim, seed=1):
        self.in_dim = int(in_dim)
        self.out_dim = int(out_dim)
        rnd = random.Random(seed)
        scale = 1.0 / math.sqrt(self.out_dim)
        self.matrix = [[rnd.gauss(0.0, 1.0) * scale for _ in range(self.in_dim)]
                       for _ in range(self.out_dim)]

    def transform(self, vectors):
        out = []
        for v in vectors:
            if len(v) != self.in_dim:
                raise ValueError(f"expected {self.in_dim} dims, got {len(v)}")
            out.append([sum(row[j] * v[j] for j in range(self.in_dim)) for row in self.matrix])
        return out

    def fit_transform(self, vectors):
        return self.transform(vectors)


#: Numeric blocks at least this long are stored as packed float64 instead of decimal text.
_PACK_THRESHOLD = 64


def _flatten(value):
    if isinstance(value, (list, tuple)):
        out = []
        for item in value:
            out.extend(_flatten(item))
        return out
    return [value]


def _shape_of(value):
    shape = []
    node = value
    while isinstance(node, (list, tuple)):
        shape.append(len(node))
        node = node[0] if node else None
    return shape


def _unflatten(flat, shape):
    if not shape:
        return flat[0]
    if len(shape) == 1:
        return list(flat[:shape[0]])
    step = 1
    for dim in shape[1:]:
        step *= dim
    return [_unflatten(flat[i * step:(i + 1) * step], shape[1:]) for i in range(shape[0])]


def _encode(value):
    """JSON-safe view of `value`.

    The auto-encoder keeps ~131k weights (1024x128) and, when numpy is importable, as ndarrays that
    `json.dumps` rejects outright. Formatting them as DECIMAL TEXT made the payload 12.3 MB and cost
    ~15 s per save and ~3 s per load -- more than the training it was meant to avoid. Long numeric
    blocks are therefore packed as little-endian float64 + base64. The gain comes from going BINARY
    rather than decimal text, so float64 is kept: the round-trip is bit-exact and costs no precision.
    """
    if hasattr(value, "tolist"):          # numpy ndarray / numpy scalar
        value = value.tolist()
    if isinstance(value, (list, tuple)):
        flat = _flatten(value)
        if len(flat) >= _PACK_THRESHOLD and all(isinstance(x, (int, float)) for x in flat):
            packed = array.array("d", [float(x) for x in flat]).tobytes()
            return {"__f64__": base64.b64encode(packed).decode("ascii"), "__shape__": _shape_of(value)}
        return [_encode(v) for v in value]
    return value


def _decode(value):
    """Inverse of `_encode`: packed float32 blocks come back as nested plain lists."""
    if isinstance(value, dict):
        if "__f64__" in value:
            arr = array.array("d")
            arr.frombytes(base64.b64decode(value["__f64__"]))
            return _unflatten(list(arr), list(value.get("__shape__") or [len(arr)]))
        return {k: _decode(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_decode(v) for v in value]
    return value


class AutoEncoderReducer:
    """Nonlinear auto-encoder reducer: fit on the sample, expose the latent code."""

    def __init__(self, in_dim, out_dim, seed=1, epochs=20, hidden_dim=None, max_fit_samples=1024):
        self.in_dim = int(in_dim)
        self.out_dim = int(out_dim)
        self.max_fit_samples = int(max_fit_samples)
        self.mean = None
        self.std = None
        self.ae = AutoEncoder(in_dim=self.in_dim, latent_dim=self.out_dim, hidden_dim=hidden_dim,
                              seed=seed, epochs=epochs)

    def fit(self, vectors):
        """Fits the AE on STANDARDISED inputs.

        Standardisation is what prevents posterior collapse: with raw inputs an AE can minimise
        the reconstruction error by emitting the per-dimension mean and ignoring the latent code
        entirely (measured: all latents became identical, intra_sim = 1.000). Removing the mean
        and the scale forces the latent to carry the variation.
        """
        sample = [list(v) for v in vectors][-self.max_fit_samples:]
        if sample:
            n, d = len(sample), len(sample[0])
            self.mean = [sum(row[j] for row in sample) / n for j in range(d)]
            self.std = []
            for j in range(d):
                var = sum((row[j] - self.mean[j]) ** 2 for row in sample) / n
                self.std.append(var ** 0.5 or 1.0)
        self.ae.fit(self._standardize(sample))
        return self

    def _standardize(self, vectors):
        if self.mean is None:
            raise RuntimeError("AutoEncoderReducer is not fitted yet (call fit() first)")
        return [[(row[j] - self.mean[j]) / self.std[j] for j in range(len(row))] for row in vectors]

    def fit_transform(self, vectors):
        self.fit(vectors)
        return self.transform(vectors)

    def transform(self, vectors):
        return self.ae.encode(self._standardize(vectors))

    def architecture_signature(self):
        """RF-AE-OFFLINE: the fields that decide whether a PRE-TRAINED artifact can serve this
        reducer for INFERENCE. Training-only knobs (seed, epochs, max_fit_samples) are excluded:
        they change how the weights were produced, not whether they can be applied."""
        return {"in_dim": self.in_dim, "out_dim": self.out_dim,
                "hidden_dim": int(self.ae.hidden_dim), "activation": str(self.ae.activation),
                "denoise": float(self.ae.denoise)}

    def signature(self):
        """Architecture fingerprint: reuse is valid only while every shape still matches (RF-573)."""
        return {"in_dim": self.in_dim, "out_dim": self.out_dim,
                "hidden_dim": int(self.ae.hidden_dim), "seed": int(self.ae.seed),
                "epochs": int(self.ae.epochs), "activation": str(self.ae.activation),
                "denoise": float(self.ae.denoise), "max_fit_samples": int(self.max_fit_samples)}

    def to_payload(self):
        """JSON-serialisable snapshot of the FITTED model (weights + standardisation).

        The auto-encoder stores its weights as numpy arrays whenever numpy is importable (HAS_NUMPY),
        and `json.dumps` rejects an ndarray. Every value is therefore coerced to a plain Python object
        with `_jsonable()` so the payload survives persistence.
        """
        if self.mean is None:
            raise RuntimeError("AutoEncoderReducer is not fitted yet (call fit() first)")
        return {"signature": self.signature(),
                "mean": _encode(self.mean), "std": _encode(self.std),
                "ae": {k: _encode(v) for k, v in self.ae.__dict__.items()}}

    @classmethod
    def from_payload(cls, payload):
        """Rebuild WITHOUT training, so inference stays in the SAME latent space (RF-573)."""
        if not payload:
            return None
        sig = payload.get("signature") or {}
        obj = cls(in_dim=sig.get("in_dim"), out_dim=sig.get("out_dim"), seed=sig.get("seed", 1),
                  epochs=sig.get("epochs", 20), hidden_dim=sig.get("hidden_dim"),
                  max_fit_samples=sig.get("max_fit_samples", 1024))
        obj.ae.__dict__.update(_decode(payload.get("ae") or {}))
        obj.mean = _decode(payload.get("mean"))
        obj.std = _decode(payload.get("std"))
        return obj

    @property
    def reconstruction_error(self):
        return self.ae.loss_history[-1] if self.ae.loss_history else None


class PcaReducer:
    """Exact linear autoencoder (PCA) — requires numpy; explicit option, no longer the default."""

    def __init__(self, in_dim, out_dim):
        self.in_dim, self.out_dim = int(in_dim), int(out_dim)
        self.means = None
        self.components = None

    def fit_transform(self, vectors):
        import numpy as np

        x = np.asarray(vectors, dtype=float)
        self.means = x.mean(axis=0)
        centered = x - self.means
        _, _, vt = np.linalg.svd(centered, full_matrices=False)
        self.components = vt[: self.out_dim]
        return (centered @ self.components.T).tolist()

    def transform(self, vectors):
        import numpy as np

        x = np.asarray(vectors, dtype=float) - self.means
        return (x @ self.components.T).tolist()


def auto_reducer(in_dim: int, out_dim: int, has_numpy: bool = None, seed: int = 1, kind: str = None):
    """Selects the reducer. Default = AUTO-ENCODER (user requirement); PCA is opt-in via `kind`."""
    if has_numpy is None:
        has_numpy = HAS_NUMPY
    if out_dim >= in_dim:
        return NoneReducer()
    if kind == "pca":
        return PcaReducer(in_dim, out_dim) if has_numpy else RandomProjectionReducer(in_dim, out_dim, seed)
    if kind == "jl" or not has_numpy:
        return RandomProjectionReducer(in_dim, out_dim, seed)
    return AutoEncoderReducer(in_dim, out_dim, seed=seed)
