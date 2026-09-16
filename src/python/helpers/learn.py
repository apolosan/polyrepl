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
    return {"project": root, "db": db, "exists": os.path.exists(db), "turns": turns,
            "embedder": cfg["embedder"], "clusterer": cfg["clusterer"],
            "store_code_text": cfg["store_code_text"], "retention_days": cfg["retention_days"]}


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


def status_card(project_root: str = None):
    """RF-613: the learning status card (what the [LEARNING] envelope section renders), or None.

    Read-only and non-raising by contract: the agent-facing section must be skippable, never fatal.
    """
    try:
        from learning import status as _status

        return _status.read_card(_root(project_root))
    except Exception:
        return None
