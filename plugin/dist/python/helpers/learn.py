"""RF-530/RF-532: `helpers.learn` pack facade over src/python/learning (R3)."""
import os

import os as _os
import sys as _sys

_SRC = _os.path.dirname(_os.path.dirname(_os.path.abspath(__file__)))
if _SRC not in _sys.path:
    _sys.path.insert(0, _SRC)

from learning import config as _config, embed as _embed, telemetry as _telemetry
from learning.consolidate import consolidate as _consolidate
from learning.config import MIN_PATTERN_SAMPLES as _MIN_PATTERN_SAMPLES
from learning.store import Store as _Store


def _root(project_root: str = None) -> str:
    return os.path.abspath(project_root or os.environ.get("PYREPL_PROJECT_ROOT") or os.getcwd())


def ensure(project_root: str = None) -> dict:
    """helpers.learn.ensure() -> dict

    Bootstraps `.agent/learning/` for the current project (transparent, idempotent)."""
    return _config.ensure(_root(project_root))


def telemetry_path(project_root: str = None) -> str:
    """helpers.learn.telemetry_path() -> str

    Absolute path of the append-only telemetry JSONL for this project."""
    return _config.jsonl_path(_root(project_root))


def embed(record: dict) -> list:
    """helpers.learn.embed(record) -> list[float]

    Deterministic 192-dim fingerprint of a capability record (no raw text)."""
    return _embed.embed(record)


def status(project_root: str = None) -> dict:
    """helpers.learn.status() -> dict

    Read-only report: store path, whether it exists, turn count and config summary."""
    root = _root(project_root)
    cfg = _config.ensure(root)
    db = _config.db_path(root)
    turns = 0
    if os.path.exists(db):
        st = _Store(root)
        try:
            turns = st.count_turns()
        finally:
            st.close()
    out = {"project": root, "db": db, "exists": os.path.exists(db), "turns": turns,
           "embedder": cfg["embedder"], "clusterer": cfg["clusterer"],
           "store_code_text": cfg["store_code_text"], "retention_days": cfg["retention_days"]}
    # RF-GATE-DIAGNOSIS (audit F-07): the model asks "why is nothing promoting?" through this
    # facade, so the named cause travels with the status instead of dying with the run.
    try:
        from learning import status as _status

        card = _status.read_card(root) or {}
        out["blocked_by_gate"] = dict(card.get("blocked_by_gate") or {})
        out["near_misses"] = list(card.get("near_misses") or [])
        out["candidates"] = int(card.get("candidates") or 0)
    except Exception:                      # a status call must never explode on a missing card
        out.setdefault("blocked_by_gate", {})
        out.setdefault("near_misses", [])
    return out


def report(project_root: str = None) -> str:
    """helpers.learn.report() -> str

    One-call human-readable summary (adoption + store state)."""
    s = status(project_root)
    return (f"learn: store={s['db']} exists={s['exists']} turns={s['turns']} "
            f"embedder={s['embedder']} clusterer={s['clusterer']} retention={s['retention_days']}d")


def purge(project_root: str = None) -> bool:
    """helpers.learn.purge() -> bool

    Deletes every stored turn/vector/blob for this project (retention/P-02)."""
    root = _root(project_root)
    _config.ensure(root)
    st = _Store(root)
    try:
        return st.purge()
    finally:
        st.close()


def consolidate(project_root: str = None) -> dict:
    """helpers.learn.consolidate() -> dict

    Runs the whole pipeline now (ingest -> auto-encoder -> X-Means). It also runs automatically
    after every turn; this is the explicit trigger. Below 20 samples nothing is detected."""
    return _consolidate(_root(project_root))


def min_pattern_samples() -> int:
    """helpers.learn.min_pattern_samples() -> int

    The non-negotiable minimum number of samples required to start pattern detection."""
    return int(_MIN_PATTERN_SAMPLES)


def verdict(cluster: dict, cfg: dict = None) -> dict:
    """helpers.learn.verdict(cluster) -> dict

    WHY one observed pattern is (or is not) promotion-capable: the blocking gate, its measured
    value, the threshold and the gap. Pure — it judges a cluster without mutating it."""
    import os as _os
    import sys as _sys

    _src = _os.path.dirname(_os.path.dirname(_os.path.abspath(__file__)))
    if _src not in _sys.path:
        _sys.path.insert(0, _src)
    from learning import clusters as _cl
    from learning import config as _cfg

    if cfg is not None:
        return _cl.candidate_verdict(cluster or {}, cfg)
    root = _os.path.abspath(_os.environ.get("PYREPL_PROJECT_ROOT") or _os.getcwd())
    return _cl.candidate_verdict(cluster or {}, _cfg.ensure(root))


def invoke(record: dict, project_root: str = None, cfg: dict = None) -> dict:
    """helpers.learn.invoke(record) -> dict

    R3: does an ALREADY-PROMOTED behavior cover this turn? Returns the two-arm decision
    (`surface`/`execute`/`none`) with its slug and parameters. Pure: nothing is executed here."""
    import os as _os
    import sys as _sys

    _src = _os.path.dirname(_os.path.dirname(_os.path.abspath(__file__)))
    if _src not in _sys.path:
        _sys.path.insert(0, _src)
    from learning import config as _cfg
    from learning import invoke as _invoke

    root = _os.path.abspath(project_root or _os.environ.get("PYREPL_PROJECT_ROOT") or _os.getcwd())
    return _invoke.plan_from_store(root, record or {}, cfg if cfg is not None else _cfg.ensure(root))


def reuse_line(record: dict, project_root: str = None, cfg: dict = None) -> str:
    """helpers.learn.reuse_line(record) -> str

    The envelope line for a matching promoted behavior, or "" when there is nothing to reuse."""
    import os as _os
    import sys as _sys

    _src = _os.path.dirname(_os.path.dirname(_os.path.abspath(__file__)))
    if _src not in _sys.path:
        _sys.path.insert(0, _src)
    from learning import config as _cfg
    from learning import invoke as _invoke

    root = _os.path.abspath(project_root or _os.environ.get("PYREPL_PROJECT_ROOT") or _os.getcwd())
    decision = _invoke.plan_from_store(root, record or {}, cfg if cfg is not None else _cfg.ensure(root))
    _invoke.record(root, decision, record or {})
    return _invoke.report_line(decision)


def status_card(project_root: str = None):
    """RF-613: the learning status card (what the [LEARNING] envelope section renders), or None.

    Read-only and non-raising by contract: the agent-facing section must be skippable, never fatal.
    """
    try:
        from learning import status as _status

        return _status.read_card(_root(project_root))
    except Exception:
        return None


# ============================================================================
# RF-2001..RF-2009 (v3): ACTION_UNIVERSE x ENVIRONMENT_UNIVERSE recommendation API
# ============================================================================

def embed_env(record: dict, project_root: str = None) -> list:
    """helpers.learn.embed_env(record) -> list[float]

    1024-dim deterministic fingerprint of a [SITUATION] environment record (RF-2002)."""
    from learning import textvec as _tv
    return _tv.embed_env(record or {}, project_root=_root(project_root))


def learn_turn(project_root: str = None, env_text: str = "", action_text: str = "",
               score=None, meta: dict = None, env_latent=None, action_latent=None) -> dict:
    """Register one turn: environment + action latents and the (env, action, SCORE) pair (RF-2004).

    The SCORE is mandatory and must lie in [-10, +10]; when it is missing the pair is REJECTED and
    the reason travels back to the caller (the universes still receive their vectors)."""
    from learning import recommend as _rc
    return _rc.learn_turn(_root(project_root), env_text, action_text, score,
                          meta=meta, env_latent=env_latent, action_latent=action_latent)


def recommend(project_root: str = None, env_text: str = None, env_latent=None, top_k: int = None) -> dict:
    """Top-K recommendations for the current environment (RF-2005..RF-2008).

    Below the sample floor the result is explicitly inactive and carries the progress."""
    from learning import recommend as _rc
    return _rc.recommend(_root(project_root), env_latent=env_latent, env_text=env_text, top_k=top_k)


def top_k(project_root: str = None) -> int:
    """Resolved top-K for this project (state file > default 3), clamped to [1, 7]."""
    from learning import recommend as _rc
    return _rc.resolve_top_k(None, _root(project_root))


def set_top_k(value, project_root: str = None) -> int:
    """Persist the top-K knob in `.agent/polyrepl-state.json` (merge, never clobbering siblings)."""
    from learning import recommend as _rc
    root = _root(project_root)
    resolved = _rc.resolve_top_k(value, root)
    _merge_state(root, _rc.STATE_TOP_K, resolved)
    return resolved


def min_samples(project_root: str = None) -> int:
    """Resolved minimum-sample floor for this project (state file > default 20), clamped to [5, 500]."""
    from learning import recommend as _rc
    return _rc.resolve_min_samples(None, _root(project_root))


def set_min_samples(value, project_root: str = None) -> int:
    """Persist the min-samples floor in `.agent/polyrepl-state.json` (merge, atomic replace)."""
    from learning import recommend as _rc
    root = _root(project_root)
    resolved = _rc.resolve_min_samples(value, root)
    _merge_state(root, _rc.STATE_MIN_SAMPLES, resolved)
    return resolved


def universes_status(project_root: str = None) -> dict:
    """helpers.learn.universes_status() -> dict — v3 counters for the [LEARNING] card (RF-2001/2002)."""
    from learning import universes as _uni, recommend as _rc, pairs as _pv
    root = _root(project_root)
    return {"action_universe_size": len(_uni.load_action_universe(root)),
            "env_universe_size": len(_uni.load_env_universe(root)),
            "pair_count": _pv.pair_count(root),
            "top_k": _rc.resolve_top_k(None, root),
            "min_samples": _rc.resolve_min_samples(None, root),
            "v3_status": _rc.read_v3_status(root)}


def _merge_state(project_root: str, key: str, value) -> None:
    """Merge one key into `.agent/polyrepl-state.json` (RF-634 discipline: never rewrite siblings)."""
    import fcntl as _fcntl
    import json as _json
    path = os.path.join(project_root, ".agent", "polyrepl-state.json")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    # RF-3105: serialise Python writers on the directory (no extra lock file); the read happens
    # under the lock, the temp name is per process, the result is owner-only like the TS seam.
    lock_fd = os.open(os.path.dirname(path), os.O_RDONLY)
    try:
        _fcntl.flock(lock_fd, _fcntl.LOCK_EX)
        data = {}
        try:
            with open(path, encoding="utf-8") as fh:
                loaded = _json.load(fh)
            if isinstance(loaded, dict):
                data = loaded
        except Exception:
            data = {}
        data[key] = value
        tmp = f"{path}.{os.getpid()}.tmp"
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            _json.dump(data, fh)
        os.replace(tmp, path)
    finally:
        os.close(lock_fd)


# ============================================================================
# RF-AE-KERAS-CLI: the ONE offline training execution of the v3 Keras auto-encoder.
# ============================================================================

def train_ae(project_root: str = None, *, epochs=None, samples=None, seed=None, force: bool = False,
             in_dim=None, hidden_dim=None, latent_dim=None) -> dict:
    """helpers.learn.train_ae() -> dict

    Train the v3 Keras auto-encoder ONCE (offline) and report the provenance. Idempotent: a healthy
    artifact of the requested architecture is reused unless ``force=True``. Never raises; every
    outcome carries ``status`` (ok / already_trained / failed) and ``verified`` (RF-AE-KERAS-ONCE).
    """
    from learning import ae_train as _at
    return _at.train_once(_root(project_root), epochs=epochs, samples=samples, seed=seed,
                          force=force, in_dim=in_dim, hidden_dim=hidden_dim, latent_dim=latent_dim)
