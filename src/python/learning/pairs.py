"""RF-2004 / RNF-2008 / RF-3109: the `(environment, action, score)` pair index, stored in SQLite only.

The SCORE is the reinforcement value of the turn (`[reinforcement] [score:+-N]`, RF-160) and is
MANDATORY: a pair without a finite score inside [-10, +10] is rejected with a machine-readable
reason — never coerced, never recorded (`validate_score`, enforced by `recommend.learn_turn`).
"""
import math
import os

from . import universes as uni

SCORE_MIN, SCORE_MAX = -10.0, 10.0


def validate_score(score):
    """(ok, reason). Booleans are rejected (they are ints in Python), so is NaN/Inf."""
    if isinstance(score, bool) or score is None:
        return False, "score must be a finite number in [-10, +10] (got %r)" % (score,)
    if not isinstance(score, (int, float)):
        return False, "score must be a number (got %s)" % type(score).__name__
    value = float(score)
    if math.isnan(value) or math.isinf(value):
        return False, "score must be finite"
    if value < SCORE_MIN or value > SCORE_MAX:
        return False, "score out of range [-10, +10]: %r" % (value,)
    return True, None


def _sql_pairs(project_root) -> list:
    """RF-2004: the SQL half of the pair index. Tolerant: [] on any failure, never raises."""
    db = os.path.join(uni.learning_dir(project_root), "learning.sqlite")
    if not os.path.exists(db):
        return []
    store = None
    try:
        from .store import Store                       # local import: avoids a cycle
        store = Store(project_root)
        rows = store.conn.execute(
            "SELECT env_id, action_id, score, freq, ts, throughput FROM pairs ORDER BY score DESC, freq DESC"
        ).fetchall()
    except Exception:
        return []
    finally:
        if store is not None:
            try:
                store.close()
            except Exception:
                pass
    # `ts` is NULL for every row written by append_pair (it inserts env/action/score/freq only).
    # A None here used to reach `float(pair.get("ts", 0.0))` in the recommender and raised TypeError,
    # degrading the whole pass to `reason: degraded`. Normalise at the boundary: the row contract is
    # "ts is a float"; the key must never be present with a non-numeric value.
    return [{"env_id": int(env), "action_id": int(act), "score": float(score),
             "freq": int(freq or 1), "ts": float(ts) if ts is not None else 0.0,
             "throughput": clean_throughput(tp)}
            for env, act, score, freq, ts, tp in rows]


def load_pairs(project_root) -> list:
    """RF-2004: every recorded pair (one row per distinct `(env_id, action_id)`)."""
    return _sql_pairs(project_root)


def clean_throughput(value):
    """RF-OS-09: a finite positive B/s figure, else None (NULL) — never coerced."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    value = float(value)
    return value if math.isfinite(value) and value > 0.0 else None


def append_pair(store, env_id, action_id, score, freq: int = 1, throughput=None) -> None:
    """RF-2004 / RF-3109: persist one `(env, action, score)` pair and commit."""
    try:
        store.conn.execute(
            "INSERT OR REPLACE INTO pairs (env_id, action_id, score, freq, throughput) VALUES (?, ?, ?, ?, ?)",
            (int(env_id), int(action_id), float(score), int(freq), clean_throughput(throughput)),
        )
        store.conn.commit()
    except Exception:
        try:
            store.conn.rollback()
        except Exception:
            pass
        raise


def pair_count(project_root) -> int:
    return len(load_pairs(project_root))
