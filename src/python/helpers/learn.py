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
