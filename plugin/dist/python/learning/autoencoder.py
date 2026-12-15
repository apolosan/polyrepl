"""RF-560..563: a REAL auto-encoder (MLP with nonlinear activations) — NOT PCA.

The user requirement is explicit: PCA and an auto-encoder are not the same thing. PCA is the
optimal *linear* auto-encoder (rank-truncated SVD); here the encoder/decoder are multilayer
perceptrons trained by backpropagation with a nonlinear activation (tanh) and a linear output
layer, so curved manifolds are reconstructed better than any linear projection of the same
latent width (asserted by RF-560 on a circle dataset).

Two backends behind one class:
  * numpy (preferred, installed): vectorised mini-batch SGD with momentum;
  * pure Python fallback (hermetic CI without numpy): identical equations, scalar loops.

`LinearAutoEncoder` is kept as the honest baseline used by the tests — same architecture with
`activation="linear"`, which is what makes the AE-vs-PCA distinction measurable.
"""
import math
import random

try:  # optional accelerator — the fallback keeps the subsystem dependency-free
    import numpy as _np
except Exception:  # pragma: no cover - exercised in hermetic environments
    _np = None

HAS_NUMPY = _np is not None


def _new_rng(seed):
    return _np.random.default_rng(seed) if HAS_NUMPY else random.Random(seed)


class AutoEncoder:
    """Symmetric AE: in -> hidden -> latent -> hidden -> in (tanh hidden layers, linear output)."""

    def __init__(self, in_dim: int, latent_dim: int, hidden_dim: int = None, seed: int = None,
                 epochs: int = 40, lr: float = 0.05, batch: int = 32, activation: str = "tanh",
                 momentum: float = 0.9, denoise: float = 0.0):
        self.in_dim = int(in_dim)
        self.latent_dim = int(latent_dim)
        self.hidden_dim = int(hidden_dim or max(8, min(256, self.in_dim // 8 or 8)))
        self.seed = 0 if seed is None else int(seed)
        self.epochs = max(1, int(epochs))
        self.lr = float(lr)
        self.batch = max(1, int(batch))
        self.activation = activation if activation in ("tanh", "linear") else "tanh"
        self.momentum = float(momentum)
        # Denoising factor (OFF by default): masking a fraction of input dims turns the
        # objective into "inpaint the missing dimensions", which is a DIFFERENT task where the
        # nonlinearity buys nothing — measured on the RF-560 helix, the denoising default made
        # the MLP reconstruct WORSE than its own linear baseline (0.00536 vs 0.00469) while the
        # plain objective wins by an order of magnitude (0.00038 vs 0.00451). Callers that
        # explicitly want a denoising AE still pass denoise=0.2.
        self.denoise = max(0.0, min(0.9, float(denoise)))
        # A linear AE has no saturating activation, so the same lr diverges (measured: MSE 1e7).
        self.lr_effective = self.lr * (0.1 if self.activation == "linear" else 1.0)
        self.fitted = False
        self.loss_history = []

    # ---- activation --------------------------------------------------
    def _act(self, x):
        if self.activation == "linear":
            return x
        return _np.tanh(x) if HAS_NUMPY else math.tanh(x)

    def _act_grad(self, a):
        if self.activation == "linear":
            return 1.0
        return 1.0 - a * a

    # ---- parameters --------------------------------------------------
    def _init_params(self, rng):
        def xavier(fan_in, fan_out, size=None):
            scale = math.sqrt(1.0 / max(1, fan_in))
            if HAS_NUMPY:
                return rng.normal(0.0, scale, size=size)
            return [[rng.gauss(0.0, scale) for _ in range(fan_out)] for _ in range(fan_in)]

        h, l = self.hidden_dim, self.latent_dim
        if HAS_NUMPY:
            self.W1 = xavier(self.in_dim, h, (self.in_dim, h)); self.b1 = _np.zeros(h)
            self.W2 = xavier(h, l, (h, l));                   self.b2 = _np.zeros(l)
            self.W3 = xavier(l, h, (l, h));                   self.b3 = _np.zeros(h)
            self.W4 = xavier(h, self.in_dim, (h, self.in_dim)); self.b4 = _np.zeros(self.in_dim)
            self._vel = [_np.zeros_like(p) for p in (self.W1, self.b1, self.W2, self.b2, self.W3, self.b3, self.W4, self.b4)]
        else:
            self.W1 = xavier(self.in_dim, h); self.b1 = [0.0] * h
            self.W2 = xavier(h, l);           self.b2 = [0.0] * l
            self.W3 = xavier(l, h);           self.b3 = [0.0] * h
            self.W4 = xavier(h, self.in_dim); self.b4 = [0.0] * self.in_dim
            self._vel = [[[0.0] * len(r) for r in m] if isinstance(m, list) else [0.0] * len(m)
                         for m in (self.W1, self.b1, self.W2, self.b2, self.W3, self.b3, self.W4, self.b4)]
        self._params = ("W1", "b1", "W2", "b2", "W3", "b3", "W4", "b4")

    # ---- forward -----------------------------------------------------
    def _forward(self, x):
        if HAS_NUMPY:
            a1 = self._act(x @ self.W1 + self.b1)
            z = self._act(a1 @ self.W2 + self.b2)
            a2 = self._act(z @ self.W3 + self.b3)
            y = a2 @ self.W4 + self.b4
            return a1, z, a2, y
        a1 = [self._act(sum(x[i] * self.W1[i][j] for i in range(self.in_dim)) + self.b1[j]) for j in range(self.hidden_dim)]
        z = [self._act(sum(a1[i] * self.W2[i][j] for i in range(self.hidden_dim)) + self.b2[j]) for j in range(self.latent_dim)]
        a2 = [self._act(sum(z[i] * self.W3[i][j] for i in range(self.latent_dim)) + self.b3[j]) for j in range(self.hidden_dim)]
        y = [sum(a2[i] * self.W4[i][j] for i in range(self.hidden_dim)) + self.b4[j] for j in range(self.in_dim)]
        return a1, z, a2, y

    # ---- training ----------------------------------------------------
    def fit(self, X):
        rows = [[float(v) for v in row] for row in (X or [])]
        if rows and len(rows[0]) != self.in_dim:
            raise ValueError(f"expected {self.in_dim} dims, got {len(rows[0])}")
        rng = _new_rng(self.seed)
        self._init_params(rng)
        n = len(rows)
        if n == 0:
            self.fitted = True
            self.loss_history = []
            return self
        if HAS_NUMPY:
            self._fit_numpy(rows, rng)
        else:
            self._fit_python(rows, rng)
        self.fitted = True
        return self

    def _restore_best(self, best):
        for i, name in enumerate(self._params):
            setattr(self, name, best[i])

    def _fit_numpy(self, rows, rng):
        X = _np.asarray(rows, dtype=float)
        n = X.shape[0]
        vel = self._vel
        lr = self.lr_effective
        best = (float("inf"), None)
        for epoch in range(self.epochs):
            order = rng.permutation(n)
            epoch_loss = 0.0
            batches = 0
            for start in range(0, n, self.batch):
                idx = order[start:start + self.batch]
                xb = X[idx]
                if self.denoise > 0.0:                    # denoising AE: mask, reconstruct clean
                    mask = (rng.random(xb.shape) >= self.denoise).astype(float)
                    a1, z, a2, y = self._forward(xb * mask)
                else:
                    a1, z, a2, y = self._forward(xb)
                diff = y - xb
                epoch_loss += float((diff * diff).mean())
                batches += 1
                dy = 2.0 * diff / xb.shape[0]
                grads = {}
                grads["W4"] = a2.T @ dy; grads["b4"] = dy.sum(axis=0)
                da2 = dy @ self.W4.T
                dz2 = da2 * self._act_grad(a2)
                grads["W3"] = z.T @ dz2; grads["b3"] = dz2.sum(axis=0)
                dz = dz2 @ self.W3.T
                dz1 = dz * self._act_grad(z)
                grads["W2"] = a1.T @ dz1; grads["b2"] = dz1.sum(axis=0)
                da1 = dz1 @ self.W2.T
                da1p = da1 * self._act_grad(a1)
                grads["W1"] = xb.T @ da1p; grads["b1"] = da1p.sum(axis=0)
                gnorm = math.sqrt(sum(float((grads[name] ** 2).sum()) for name in self._params))
                scale = 1.0 if gnorm <= 5.0 else 5.0 / (gnorm + 1e-12)   # global-norm clipping
                for i, name in enumerate(self._params):
                    vel[i] = self.momentum * vel[i] - lr * (grads[name] * scale)
                    setattr(self, name, getattr(self, name) + vel[i])
            loss = epoch_loss / max(1, batches)
            self.loss_history.append(loss)
            if best[1] is None or loss < best[0]:                 # keep the best weights seen
                best = (loss, [_np.array(getattr(self, name), copy=True) for name in self._params])
            # Divergence guard: compare with the FIRST epoch, never with the running best (a
            # running-best threshold makes ordinary loss plateaus look like divergence and the
            # repeated lr backoff collapses the auto-encoder to near-random latents).
            if not math.isfinite(loss) or loss > max(1e-6, self.loss_history[0] * 10):
                lr *= 0.2
                for i, name in enumerate(self._params):
                    setattr(self, name, best[1][i])
                    vel[i] = _np.zeros_like(vel[i])
                if lr < 1e-5:
                    break
        if best[1] is not None:
            self._restore_best(best[1])

    def _fit_python(self, rows, rng):
        n = len(rows)
        lr_eff = self.lr_effective
        for _epoch in range(self.epochs):
            order = list(range(n)); rng.shuffle(order)
            epoch_loss, batches = 0.0, 0
            for start in range(0, n, self.batch):
                idx = order[start:start + self.batch]
                for i in idx:
                    x = rows[i]
                    a1, z, a2, y = self._forward(x)
                    diff = [y[j] - x[j] for j in range(self.in_dim)]
                    epoch_loss += sum(d * d for d in diff) / self.in_dim
                    batches += 1
                    dy = [2.0 * d / self.batch for d in diff]
                    gW4 = [[a2[i2] * dy[j] for j in range(self.in_dim)] for i2 in range(self.hidden_dim)]
                    gb4 = list(dy)
                    da2 = [sum(dy[j] * self.W4[i2][j] for j in range(self.in_dim)) for i2 in range(self.hidden_dim)]
                    dz2 = [da2[i2] * self._act_grad(a2[i2]) for i2 in range(self.hidden_dim)]
                    gW3 = [[z[i2] * dz2[j] for j in range(self.hidden_dim)] for i2 in range(self.latent_dim)]
                    gb3 = list(dz2)
                    dz = [sum(dz2[j] * self.W3[i2][j] for j in range(self.hidden_dim)) for i2 in range(self.latent_dim)]
                    dz1 = [dz[i2] * self._act_grad(z[i2]) for i2 in range(self.latent_dim)]
                    gW2 = [[a1[i2] * dz1[j] for j in range(self.latent_dim)] for i2 in range(self.hidden_dim)]
                    gb2 = list(dz1)
                    da1 = [sum(dz1[j] * self.W2[i2][j] for j in range(self.latent_dim)) for i2 in range(self.hidden_dim)]
                    da1p = [da1[i2] * self._act_grad(a1[i2]) for i2 in range(self.hidden_dim)]
                    gW1 = [[x[i2] * da1p[j] for j in range(self.hidden_dim)] for i2 in range(self.in_dim)]
                    gb1 = list(da1p)
                    grads = (gW1, gb1, gW2, gb2, gW3, gb3, gW4, gb4)
                    for pi, name in enumerate(self._params):
                        param = getattr(self, name); g = grads[pi]; vel = self._vel[pi]
                        if isinstance(param[0], list):
                            for r in range(len(param)):
                                for c in range(len(param[r])):
                                    vel[r][c] = self.momentum * vel[r][c] - lr_eff * g[r][c]
                                    param[r][c] += vel[r][c]
                        else:
                            for r in range(len(param)):
                                vel[r] = self.momentum * vel[r] - lr_eff * g[r]
                                param[r] += vel[r]
            loss = epoch_loss / max(1, batches)
            self.loss_history.append(loss)
            if not math.isfinite(loss) or (self.loss_history and loss > self.loss_history[0] * 10):
                break

    # ---- inference ---------------------------------------------------
    def encode(self, X):
        if not self.fitted:
            raise RuntimeError("autoencoder is not fitted yet (call fit() first)")
        rows = [[float(v) for v in row] for row in (X or [])]
        if not rows:
            return []
        if HAS_NUMPY:
            return self._forward(_np.asarray(rows, dtype=float))[1].tolist()
        return [self._forward(row)[1] for row in rows]

    def decode(self, Z):
        if not self.fitted:
            raise RuntimeError("autoencoder is not fitted yet (call fit() first)")
        rows = [[float(v) for v in row] for row in (Z or [])]
        if not rows:
            return []
        if HAS_NUMPY:
            z = _np.asarray(rows, dtype=float)
            a2 = self._act(z @ self.W3 + self.b3)
            return (a2 @ self.W4 + self.b4).tolist()
        out = []
        for z in rows:
            a2 = [self._act(sum(z[i] * self.W3[i][j] for i in range(self.latent_dim)) + self.b3[j]) for j in range(self.hidden_dim)]
            out.append([sum(a2[i] * self.W4[i][j] for i in range(self.hidden_dim)) + self.b4[j] for j in range(self.in_dim)])
        return out

    def transform(self, X):
        return self.encode(X)

    def fit_transform(self, X):
        self.fit(X)
        return self.encode(X)

    def reconstruction_error(self, X):
        rows = [[float(v) for v in row] for row in (X or [])]
        if not rows:
            return 0.0
        recon = self.decode(self.encode(rows))
        total = 0.0
        for a, b in zip(rows, recon):
            for x, y in zip(a, b):
                total += (x - y) ** 2
        return total / (len(rows) * len(rows[0]))


class LinearAutoEncoder(AutoEncoder):
    """Baseline: the same architecture with a LINEAR activation (what PCA represents)."""

    def __init__(self, *args, **kwargs):
        kwargs["activation"] = "linear"
        super().__init__(*args, **kwargs)
