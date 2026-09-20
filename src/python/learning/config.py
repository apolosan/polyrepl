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
        # RF-AUTO-INVOCATION (requirement R3): a promoted behavior is USED when the context matches.
        # The arm is `surface` unless the artifact declares itself executable AND proves equivalence
        # (see learning/invoke.py) — executing today's echo-template would be a confident no-op.
        "auto_invoke": True,
        "auto_consolidate": True,       # clustering runs on every turn, regardless of the agent
        "auto_min_interval_s": 300,     # cooldown for the detached background run
        "lock_ttl_s": 900,
        "retention_days": DEFAULT_RETENTION_DAYS,
        "store_prompt_text": False,
        "store_code_text": False,
        "redaction": True,
    }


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
        return cfg
    cfg = _derived(n_turns if n_turns is not None else 0)
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(cfg, fh, indent=2, sort_keys=True)
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass
    key_path = os.path.join(d, "key")
    if not os.path.exists(key_path):
        with open(key_path, "w", encoding="utf-8") as fh:
            fh.write(secrets.token_hex(32))
        try:
            os.chmod(key_path, 0o600)
        except OSError:
            pass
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
