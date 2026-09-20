"""RF-AE-OFFLINE (user requirement, 2026-09-19): OFFLINE trainer for the learner auto-encoder.

The auto-encoder is trained exactly ONCE, OUTSIDE the polyrepl execution scope, and its weights
SHIP WITH THE PROJECT as `learning/artifacts/ae_mlp.json`. Consequences, all load-bearing:

  * the runtime (`consolidate()`) only ever runs INFERENCE — there is no `fit()` call in the
    extension path, so no turn ever pays for training and no host can hang on it;
  * the test suite only ever runs INFERENCE too: it consumes the shipped artifact;
  * training uses FULLY RANDOM samples (seeded), so the artifact never depends on user data,
    stays privacy-safe and can be regenerated bit-for-bit;
  * the artifact is written atomically (tmp + rename), like the other durable state writers.

Regenerate (offline, from the repository root):
    python3 scripts/train_autoencoder.py --samples 8192
"""
import json
import os
import random
import time

from . import config as config
from . import reduce as RD

ARTIFACT_ENV = "POLYREPL_AE_ARTIFACT"
ARTIFACT_REL = os.path.join("artifacts", "ae_mlp.json")
DEFAULT_SAMPLES = 8192          # 8192 x 1024-dim random rows ~= 80 s once (measured, numpy path)
DEFAULT_SEED = 20260919         # fixed: the artifact is reproducible
_PKG_DIR = os.path.dirname(os.path.abspath(__file__))


def artifact_path(override: str = None) -> str:
    """Shipped artifact location (env override wins; useful for degradation tests)."""
    if override:
        return os.path.abspath(override)
    env = os.environ.get(ARTIFACT_ENV)
    if env:
        return os.path.abspath(os.path.expanduser(env))
    return os.path.join(_PKG_DIR, ARTIFACT_REL)


def build_reducer(cfg: dict, in_dim: int = None, out_dim: int = None, hidden_dim: int = None,
                  epochs: int = None, seed: int = 1):
    """The reducer shape the CONFIG expects — the reference for artifact compatibility."""
    return RD.AutoEncoderReducer(
        in_dim=int(in_dim if in_dim is not None else cfg.get("embed_dim", 1024)),
        out_dim=int(out_dim if out_dim is not None else cfg.get("latent_dim", 48)),
        seed=int(seed),
        epochs=int(epochs if epochs is not None else cfg.get("ae_epochs", 20)),
        hidden_dim=int(hidden_dim if hidden_dim is not None else cfg.get("ae_hidden_dim", 128)),
        max_fit_samples=int(cfg.get("ae_max_fit_samples", 1024)))


def architecture_signature(reducer) -> dict:
    """Inference-relevant fingerprint (dims/activation). Training-only knobs are excluded."""
    if reducer is None:
        return None
    return reducer.architecture_signature()


# Shape of the REAL capability fingerprints (measured on learning.embed): 1024 dims with ~13
# non-zero L2-normalised weights. Sampling the random corpus from the SAME family is what makes
# the frozen artifact usable: a model trained on uniform noise compresses a dense cube and the
# sparse fingerprints then land in a degenerate latent region.
DEFAULT_CORPUS = "prototypes"
SPARSE_NNZ = 13
PROTOTYPES = 32          # capability families: the fingerprints are sparse AND clustered in families


def random_corpus(samples: int, in_dim: int, seed: int = DEFAULT_SEED, kind: str = DEFAULT_CORPUS,
                  nnz: int = SPARSE_NNZ):
    """Deterministic fully-random corpus — synthetic only, the model never sees user data.

    `kind="sparse"` (default) draws ~nnz active coordinates with exponential weights and L2
    normalises them, mirroring the fingerprint distribution; `kind="uniform"` draws a dense cube
    and exists only as a baseline for experiments.
    """
    rng = random.Random(int(seed))
    n = int(in_dim)
    rows = []
    for _ in range(int(samples)):
        if kind == "uniform":
            rows.append([rng.random() for _ in range(n)])
            continue
        if kind == "prototypes":
            return _prototype_corpus(samples, n, rng, nnz=nnz)
        k = max(1, min(n, int(abs(rng.gauss(nnz, 3))) + 1))
        idx = rng.sample(range(n), k)
        weights = [rng.expovariate(1.0 / 0.6) for _ in range(k)]
        norm = sum(w * w for w in weights) ** 0.5 or 1.0
        row = [0.0] * n
        for i, w in zip(idx, weights):
            row[i] = w / norm
        rows.append(row)
    return rows


def _prototype_corpus(samples: int, in_dim: int, rng, families: int = PROTOTYPES, nnz: int = SPARSE_NNZ,
                      jitter: float = 0.05):
    """Sparse families + jitter: the fingerprints are not a uniform sparse cloud, they cluster in
    capability families (pack x verb x lib). Training the frozen AE on that shape is what gives the
    latent space enough structure for X-Means to separate families — measured: uniform noise AND a
    plain sparse cloud both produced inter-centroid cosines ABOVE the intra-cluster cohesion."""
    n = int(in_dim)
    protos = []
    for _ in range(max(2, int(families))):
        k = max(1, min(n, int(abs(rng.gauss(nnz, 3))) + 1))
        idx = rng.sample(range(n), k)
        weights = [rng.expovariate(1.0 / 0.6) for _ in range(k)]
        norm = sum(w * w for w in weights) ** 0.5 or 1.0
        v = [0.0] * n
        for i, w in zip(idx, weights):
            v[i] = w / norm
        protos.append(v)
    rows = []
    for i in range(int(samples)):
        base = protos[i % len(protos)]
        row = [max(0.0, base[j] + rng.gauss(0.0, jitter)) for j in range(n)]
        norm = sum(x * x for x in row) ** 0.5 or 1.0
        rows.append([x / norm for x in row])
    return rows


def save_artifact(payload: dict, path: str = None) -> str:
    """Atomic write (tmp + rename): an interrupted trainer never leaves a half artifact."""
    target = artifact_path(path)
    os.makedirs(os.path.dirname(target), exist_ok=True)
    tmp = "%s.%d.tmp" % (target, os.getpid())
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(payload, fh)
    os.replace(tmp, target)
    return target


def train_offline(project_root: str = None, *, samples: int = DEFAULT_SAMPLES, seed: int = DEFAULT_SEED,
                  epochs: int = None, in_dim: int = None, out_dim: int = None, hidden_dim: int = None,
                  path: str = None, cfg: dict = None,
                  corpus: str = DEFAULT_CORPUS) -> dict:
    """Train the auto-encoder ONCE and persist the weights. Returns the payload.

    Only call this from the offline entry point (`scripts/train_autoencoder.py`) or from the
    trainer's own tests with a tiny budget — never from the extension runtime.
    """
    root = project_root or os.getcwd()
    cfg = cfg or config.ensure(root)
    reducer = build_reducer(cfg, in_dim=in_dim, out_dim=out_dim, hidden_dim=hidden_dim,
                            epochs=epochs, seed=seed)
    rows = random_corpus(samples, reducer.in_dim, seed=seed, kind=corpus)
    reducer.fit(rows)
    payload = reducer.to_payload()
    payload["meta"] = {
        "source": "random",
        "corpus": str(corpus),
        "samples": int(samples),
        "seed": int(seed),
        "in_dim": int(reducer.in_dim),
        "out_dim": int(reducer.out_dim),
        "hidden_dim": int(reducer.ae.hidden_dim),
        "epochs": int(reducer.ae.epochs),
        "activation": str(reducer.ae.activation),
        "reconstruction_error": reducer.reconstruction_error,
        "trained_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
    }
    save_artifact(payload, path=path)
    return payload


def load_artifact(cfg: dict = None, path: str = None):
    """Load the pre-trained model for INFERENCE. Returns None when absent or incompatible.

    Never trains: an incompatible artifact is a configuration problem to be fixed offline, not a
    reason to train inside the extension.
    """
    target = artifact_path(path)
    if not os.path.exists(target):
        return None
    try:
        with open(target, encoding="utf-8") as fh:
            payload = json.load(fh)
    except Exception:  # noqa: BLE001 - a corrupt artifact degrades, it must never abort the turn
        return None
    try:
        reducer = RD.AutoEncoderReducer.from_payload(payload)
    except Exception:  # noqa: BLE001 - same contract: degrade, never raise
        return None
    if reducer is None or reducer.mean is None or reducer.std is None:
        return None
    # Inference needs the FULL encoder path and a standardisation that matches in_dim: a payload
    # missing the weights (or carrying a foreign shape) is unusable and must never be accepted —
    # otherwise the first transform() would explode at polyrepl time instead of degrading here.
    if not isinstance(reducer.mean, list) or not isinstance(reducer.std, list):
        return None
    if len(reducer.mean) != reducer.in_dim or len(reducer.std) != reducer.in_dim:
        return None
    ae = getattr(reducer, "ae", None)
    if ae is None or getattr(ae, "W1", None) is None or getattr(ae, "W2", None) is None:
        return None
    if cfg is not None and architecture_signature(reducer) != architecture_signature(build_reducer(cfg)):
        return None
    return reducer
