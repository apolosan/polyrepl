"""RF-2004 / RNF-2008: the `(environment, action, score)` pair index.

The SCORE is the reinforcement value of the turn (`[reinforcement] [score:+-N]`, RF-160) and is
MANDATORY: a pair without a finite score inside [-10, +10] is rejected with a machine-readable
reason — never coerced, never recorded.
"""
import json
import math
import os
import time
import uuid

from . import universes as uni

PAIRS_FILE = "pairs.jsonl"
SCORE_MIN, SCORE_MAX = -10.0, 10.0


def pairs_path(project_root: str) -> str:
    return os.path.join(uni.learning_dir(project_root), PAIRS_FILE)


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
            "SELECT env_id, action_id, score, freq, ts FROM pairs ORDER BY score DESC, freq DESC"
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
             "freq": int(freq or 1), "ts": float(ts) if ts is not None else 0.0}
            for env, act, score, freq, ts in rows]


def load_pairs(project_root) -> list:
    """RF-2004: the pair index is an APPEND-ONLY log mirrored into SQL.

    Counting contract (pinned by T-pair/K17-K18): every JSONL line is one recorded pair, so repeating
    the same `(env_id, action_id)` counts repeatedly — `record_pair` appends there. SQL is the
    de-duplicated mirror (`UNIQUE(env_id, action_id)`), therefore a pair already witnessed by the log
    is never counted twice, while SQL-only rows (the post-cutover regime) still advance the floor.
    """
    log = pairs_path(project_root)                     # legacy append-only log
    rows = uni.read_jsonl(log)
    if not rows:
        rows = uni.read_jsonl(os.path.join(os.path.abspath(project_root), PAIRS_FILE))
    out = [row for row in rows if (row.get("env_id"), row.get("action_id")) != (None, None)]
    witnessed = {(row.get("env_id"), row.get("action_id")) for row in out}
    for row in _sql_pairs(project_root):
        if (row["env_id"], row["action_id"]) in witnessed:
            continue                                   # already counted by the append-only log
        out.append(row)
    return out


# L3 / Passo 3: dual-write to JSONL + SQL pairs table. JSONL is authoritative during transition;
# SQL is the warm cache; cutover happens only after 100 consecutive successful SQL writes.
_DUAL_WRITE_ENABLED = True


def set_dual_write_enabled(enabled: bool) -> None:
    """T-pair-04: feature flag toggle. False = JSONL-only (rollback path)."""
    global _DUAL_WRITE_ENABLED
    _DUAL_WRITE_ENABLED = bool(enabled)


def append_pair(store, env_id, action_id, score, freq: int = 1) -> None:
    """T-pair-01..07: persist a (env, action, score) pair to JSONL + SQL.

    CRIT-2 of REDESIGN_NEW_UNSUPERVISED_LEARNING.md: after 100 CONSECUTIVE successful SQL writes,
    `pairs_cutover_done` is set in meta; subsequent calls skip the JSONL write (SQL becomes authoritative).
    Until then, JSONL is always written (cold cache, recoverable). SQL is gated by _DUAL_WRITE_ENABLED.

    Order of operations (so the 100th write still gets a JSONL line):
      1. SQL write (when dual-write enabled)
      2. If cutover_done is already set → return (no JSONL)
      3. JSONL write (pre-cutover)
      4. Increment counter; if >= 100, set pairs_cutover_done

    M-2: counter is "consecutive" — any failure (SQL, JSONL, or commit) resets the counter
    to 0 so that the cutover trigger requires 100 SUCCESSES in a row.
    """
    import json as _json
    score = float(score)
    env_id, action_id, freq = int(env_id), int(action_id), int(freq)
    rec = {"env_id": env_id, "action_id": action_id, "score": score, "freq": freq}
    if not _DUAL_WRITE_ENABLED:
        # Rollback path: JSONL-only (no SQL, no cutover tracking)
        jsonl_path = os.path.join(store.project_root, PAIRS_FILE)
        os.makedirs(os.path.dirname(os.path.abspath(jsonl_path)), exist_ok=True)
        with open(jsonl_path, "a", encoding="utf-8") as fh:
            fh.write(_json.dumps(rec, ensure_ascii=False) + "\n")
        return
    try:
        # 1. SQL write
        store.conn.execute(
            "INSERT OR REPLACE INTO pairs (env_id, action_id, score, freq) VALUES (?, ?, ?, ?)",
            (env_id, action_id, score, freq),
        )
        # 2. Check existing cutover marker BEFORE writing JSONL
        pre_row = store.conn.execute(
            "SELECT value FROM meta WHERE key = 'pairs_cutover_done'"
        ).fetchone()
        if pre_row and pre_row[0] == "1":
            store.conn.commit()
            return  # SQL is now authoritative; skip JSONL
        # 3. JSONL write (still pre-cutover)
        jsonl_path = os.path.join(store.project_root, PAIRS_FILE)
        os.makedirs(os.path.dirname(os.path.abspath(jsonl_path)), exist_ok=True)
        with open(jsonl_path, "a", encoding="utf-8") as fh:
            fh.write(_json.dumps(rec, ensure_ascii=False) + "\n")
        # 4. Increment counter and check threshold
        store.conn.execute(
            "INSERT INTO meta (key, value) VALUES ('sql_write_success_count', '1') "
            "ON CONFLICT(key) DO UPDATE SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT)"
        )
        counter_row = store.conn.execute(
            "SELECT CAST(value AS INTEGER) FROM meta WHERE key = 'sql_write_success_count'"
        ).fetchone()
        if counter_row and int(counter_row[0]) >= 100:
            store.conn.execute(
                "INSERT INTO meta (key, value) VALUES ('pairs_cutover_done', '1') "
                "ON CONFLICT(key) DO NOTHING"
            )
        store.conn.commit()
    except Exception:
        # M-2: reset counter on ANY failure (consecutive semantics). Rollback first, then UPDATE.
        try:
            store.conn.rollback()
        except Exception:
            pass
        try:
            store.conn.execute(
                "UPDATE meta SET value = '0' WHERE key = 'sql_write_success_count'"
            )
            store.conn.commit()
        except Exception:
            pass
        raise


def pair_count(project_root) -> int:
    return len(load_pairs(project_root))


def record_pair(project_root, env_id, action_id, score, meta=None, turn=None) -> dict:
    """RF-2004: append a validated pair. Returns {ok: True, id} or {ok: False, error}."""
    if not env_id or not isinstance(env_id, str):
        return {"ok": False, "error": "env_id is required"}
    if not action_id or not isinstance(action_id, str):
        return {"ok": False, "error": "action_id is required"}
    ok, reason = validate_score(score)
    if not ok:
        return {"ok": False, "error": reason}
    try:
        rows = load_pairs(project_root)
        if turn is not None:
            for row in rows:
                if row.get("turn") == turn and row.get("env_id") == env_id and row.get("action_id") == action_id:
                    return {"ok": False, "error": "duplicate pair for the same turn"}
        uni._ensure_dir(project_root)
        row = {"id": uuid.uuid4().hex[:12], "ts": time.time(), "env_id": env_id,
               "action_id": action_id, "score": float(score), "turn": turn,
               "meta": dict(meta or {})}
        uni._append(pairs_path(project_root), row)
        return {"ok": True, "id": row["id"], "score": row["score"]}
    except Exception as exc:                                   # pragma: no cover - degraded path
        return {"ok": False, "error": f"{type(exc).__name__}: {exc}"}
