"""RF-532 / RNF-524: transparent, project-scoped configuration (plan Appendix E)."""
import glob
import json
import os
import secrets

# USER REQUIREMENT (NON-NEGOTIABLE): pattern detection, clustering and generalization only
# start at 20 samples. Everything below that produces NO pattern, NO cluster and NO skill.
MIN_PATTERN_SAMPLES = 20
# S9 (audit veto): promote nothing whose OWN evidence shows it failing. The threshold is a rate, the
# noise guard keeps a 3-turn cluster from being treated as proof, and the kill switch is a boolean.
AUDIT_MAX_ERROR_RATE = 0.30
AUDIT_MAX_REVERTS = 0
AUDIT_MIN_TURNS = 10

EMBED_DIM = 1024          # user requirement: the ORIGINAL embedding dimension is >= 1024
# RF-AE-LOAD-04..07: version of the latent space stored in `meta`. "2" = the corrected runtime encoder
# ([in, out] weights + tanh latent); a database opened without the stamp predates it and is re-encoded.
LATENT_SPACE_KEY = "latent_space_version"
LATENT_SPACE_VERSION = "2"
LATENT_SPACE_CURSOR_KEY = "latent_space_cursor"
CONFIG_VERSION = 2
DEFAULT_RETENTION_DAYS = 90
_DIRNAME = os.path.join(".agent", "learning")


def learning_dir(project_root: str) -> str:
    return os.path.join(os.path.abspath(project_root), _DIRNAME)


def _derived(n_turns: int) -> dict:
    n = max(0, int(n_turns or 0))
    return {
        "config_version"
        "audit_max_error_rate": AUDIT_MAX_ERROR_RATE,
        "audit_max_reverts": AUDIT_MAX_REVERTS,
        "audit_min_turns": AUDIT_MIN_TURNS,
        "config_version": CONFIG_VERSION,
        "embedder": "hybrid",
        "clusterer": "xmeans",
        "autoencoder": "mlp",          # real nonlinear auto-encoder (PCA is only a baseline/option)
        "embed_dim": EMBED_DIM,
        "latent_dim": 48,
        "ae_hidden_dim": 128,
        "ae_epochs": 20,
        "ae_max_fit_samples": 1024,
        "penalty_factor": 5.0,
        # MINIMUM SIMILARITY CRITERION (user requirement): never generalize the same behavior
        # twice. A candidate matching an existing skill by centroid cosine >= dedup_similarity_min
        # or by member-set Jaccard >= dedup_member_jaccard_min is REUSED, never duplicated.
        "dedup_similarity_min": 0.85,
        "dedup_member_jaccard_min": 0.5,
        "dedup_superset_ratio": 1.5,   # calibrated BIC margin (BIC alone over-splits; see xmeans docstring)
        "reduce_dim": 48,
        "kmax": max(4, min(64, int(max(2.0, (n or 1) ** 0.5)))),   # rule of thumb: kmax = sqrt(n)
        "window_days": 30,
        "min_cluster": max(MIN_PATTERN_SAMPLES, -(-int(n * 0.005) // 1)),  # floor is NON-NEGOTIABLE
        "min_sessions": 3,
        # RF-SEPARATION: this is a FLOOR against degenerate clusters, NOT the promotion threshold.
        # Measured: the same corpus scores 0.52-0.62 under the frozen artifact and 0.72+ under a
        # corpus-fitted one, so an absolute value cannot discriminate — the scale-free
        # `separation_min` below carries the decision.
        "similarity_min": 0.35,
        # RF-SEPARATION: the ABSOLUTE cohesion threshold is encoder-dependent (the same corpus scores
        # 0.72 under one reducer and 0.52 under another), so candidacy also requires a SCALE-FREE
        # margin: intra_sim must beat the similarity to the CLOSEST sibling cluster by this much.
        "separation_min": 0.05,
        "stability_min": 0.6,
        # P-01 measured floor: a pure-Python X-Means run costs 30-60 s on the real corpus.
        "consolidation_timeout_ms": 60000,   # detached job: safety ceiling, never a turn budget
        # RF-AUTO-PROMOTION (requirement R2): a behavior that PASSES every gate is promoted by the
        # pipeline itself. Leaving it inert until a human remembers to call promote() is what made
        # the learner produce artifacts nobody used. This is the kill switch, not a nudge.
        "auto_promote": True,
        # RF-AUTO-INVOCATION (requirement R3): RETIRED from production by v3 (RF-2013). The arm and
        # its module stay in the tree as the regression net (learning/invoke.py, still tested), but
        # the pipeline no longer drives it — the v3 learner recommends, it never executes.
        "auto_invoke": False,
        # v3 (RF-2013): the RECOMMENDATION pipeline is the mechanism now; the legacy v1/v2
        # auto-consolidation is no longer auto-invoked (it stays importable/tested as the
        # regression net and the rollback path). Re-enable explicitly to run both.
        "auto_consolidate": False,
        "auto_min_interval_s": 300,     # cooldown for the detached background run
        "lock_ttl_s": 900,
        "retention_days": DEFAULT_RETENTION_DAYS,
        "store_prompt_text": False,
        "store_code_text": False,
        "redaction": True,
    }


def _write_config_atomic(path: str, cfg: dict) -> None:
    """RF-2016: private temp file + os.replace.

    Concurrent `ensure()` calls (telemetry, recommend CLI, kernel) used to open the same path with
    "w" and interleave their buffers, which merged keys on disk (observed:
    `config_versionaudit_max_error_rate`). An atomic replace makes any interleaving harmless.
    """
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(cfg, fh, indent=2, sort_keys=True)
    os.replace(tmp, path)


def ensure(project_root: str, n_turns: int = None) -> dict:
    """Creates `.agent/learning/` on first use. Never asks, never rewrites an existing config."""
    d = learning_dir(project_root)
    os.makedirs(d, exist_ok=True)
    for target, mode in ((d, 0o700),):
        try:
            os.chmod(target, mode)
        except OSError:
            pass
    path = os.path.join(d, "config.json")
    if os.path.exists(path):
        with open(path, encoding="utf-8") as fh:
            cfg = json.load(fh)
        # a config written by an older version is upgraded additively (never destructive)
        for key, value in _derived(n_turns or 0).items():
            cfg.setdefault(key, value)
        if cfg.get("min_cluster", 0) < MIN_PATTERN_SAMPLES:
            cfg["min_cluster"] = MIN_PATTERN_SAMPLES
        # RF-2013 migration (2026-09-26): a config persisted by the v2 learner still carries
        # `auto_consolidate: true`, which would keep the legacy clustering running next to the v3
        # recommender. It is flipped ONCE (marker recorded) and can be re-enabled by hand.
        if (cfg.get("auto_consolidate") is True or cfg.get("auto_invoke") is True) and not cfg.get("v3_migrated"):
            cfg["auto_consolidate"] = False
            cfg["auto_invoke"] = False
            cfg["v3_migrated"] = True
            _write_config_atomic(path, cfg)
        _seed_ae_artifact(d)  # RF-AE-DEPLOY (G4-b): idempotent, never overwrites
        return cfg
    cfg = _derived(n_turns if n_turns is not None else 0)
    _write_config_atomic(path, cfg)
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass
    _seed_ae_artifact(d)  # RF-AE-DEPLOY (G4-b): materialise the AE seed on first boot
    key_path = os.path.join(d, "key")
    if not os.path.exists(key_path):
        with open(key_path, "w", encoding="utf-8") as fh:
            fh.write(secrets.token_hex(32))
        try:
            os.chmod(key_path, 0o600)
        except OSError:
            pass
    return cfg



def _seed_ae_artifact(d: str) -> None:
    """RF-AE-DEPLOY (G4-b): copy the shipped AE seed artifact into the runtime dir.

    Runs only when NEITHER ae_mlp.json NOR the legacy ae_weights.weights.h5 is present.
    Idempotent: never overwrites an existing artifact, so re-running ensure() is safe.
    Side-effects: writes ae_mlp.json (~5.9 MB) and ae_mlp.json.json (sidecar with dims).
    Never raises.
    """
    try:
        from . import keras_ae
        primary = os.path.join(d, "ae_mlp.json")
        legacy = os.path.join(d, "ae_weights.weights.h5")
        if os.path.exists(primary) or os.path.exists(legacy):
            return
        # Shipped seed location (canonical, version-controlled). Falls back to the legacy name
        # to keep `learning_ae_keras_once.test.py` green if the artifact was trained instead of seeded.
        here = os.path.dirname(os.path.abspath(__file__))
        candidates = [
            os.path.normpath(os.path.join(here, "artifacts", "ae_mlp.json")),
            os.path.normpath(os.path.join(here, "artifacts", "ae_weights.weights.h5")),
        ]
        seed = next((p for p in candidates if os.path.exists(p)), None)
        if seed is None:
            return
        with open(seed, "rb") as src, open(primary, "wb") as dst:
            dst.write(src.read())
        try:
            os.chmod(primary, 0o600)
        except OSError:
            pass
        sidecar = primary + ".json"
        sidecar_data = {
            "in_dim": int(keras_ae.IN_DIM),
            "latent_dim": int(keras_ae.LATENT_DIM),
            "hidden_dim": int(keras_ae.HIDDEN_DIM),
            "seed": 0,
        }
        with open(sidecar, "w", encoding="utf-8") as fh:
            json.dump(sidecar_data, fh)
        try:
            os.chmod(sidecar, 0o600)
        except OSError:
            pass
    except Exception:
        pass


def read(project_root: str) -> dict:
    """Read-only config view merged over the derived defaults. Creates NOTHING on disk.

    The offline trainer uses this so a training run never has the side effect of bootstrapping
    `.agent/learning/` (config.json/key) just to learn the model dimensions.
    """
    cfg = dict(_derived(0))
    try:
        with open(os.path.join(learning_dir(project_root), "config.json"), encoding="utf-8") as fh:
            stored = json.load(fh)
        if isinstance(stored, dict):
            cfg.update(stored)
    except (OSError, ValueError):
        pass
    if int(cfg.get("min_cluster", 0) or 0) < MIN_PATTERN_SAMPLES:
        cfg["min_cluster"] = MIN_PATTERN_SAMPLES
    return cfg


def harden(project_root: str) -> None:
    """Best-effort 0700/0600 on everything the subsystem owns (defence in depth)."""
    d = learning_dir(project_root)
    for target, mode in ((d, 0o700), (os.path.join(d, "skills"), 0o700)):
        try:
            os.makedirs(target, exist_ok=True)
            os.chmod(target, mode)
        except OSError:
            pass
    for name in ("config.json", "key", "learning.sqlite", "learning.sqlite-wal", "learning.sqlite-shm",
                 "telemetry.jsonl", "telemetry.jsonl.1"):
        path = os.path.join(d, name)
        try:
            if os.path.exists(path):
                os.chmod(path, 0o600)
        except OSError:
            pass
    for extra in glob.glob(os.path.join(d, "skills", "*")):
        try:
            os.chmod(extra, 0o600)
        except OSError:
            pass


def db_path(project_root: str) -> str:
    return os.path.join(learning_dir(project_root), "learning.sqlite")


def jsonl_path(project_root: str) -> str:
    return os.path.join(learning_dir(project_root), "telemetry.jsonl")


def audit_veto_enabled() -> bool:
    """S9 kill switch: `POLYREPL_AUDIT_VETO=off` disables the veto without touching a threshold."""
    return str(os.environ.get("POLYREPL_AUDIT_VETO", "on")).strip().lower() not in ("off", "0", "false", "no")
