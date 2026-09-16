"""RF-555 + user requirement: the default reducer is a REAL auto-encoder (not PCA).

Ladder (best available first):
  1. `AutoEncoderReducer` — nonlinear MLP auto-encoder (default whenever numpy is available);
  2. `PcaReducer` — the optimal LINEAR auto-encoder (PCA); kept as an explicit option/baseline;
  3. `RandomProjectionReducer` — Gaussian Johnson–Lindenstrauss, the zero-dependency fallback;
  4. `NoneReducer` — identity kill switch.
"""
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
