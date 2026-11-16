"""RF-2001 / RF-2002 / RF-3109: project-scoped ACTION_UNIVERSE and ENVIRONMENT_UNIVERSE.

SQLite (`<project>/.agent/learning/learning.sqlite`) is the ONLY store: each row is a latent vector
(`vectors`) plus its zstd-compressed narrative (`bodies`), keyed by a content-addressed turn id the
pair index references. Reads are tolerant: a missing or unreadable store yields [], never an exception.
"""
import array
import hashlib as _hashlib
import os

import zstandard as _zstd

from . import keras_ae

LATENT_DIM = keras_ae.LATENT_DIM
TEXT_CAP = 2000                                    # RNF-2003: stored narrative cap


def learning_dir(project_root: str) -> str:
    return os.path.join(os.path.abspath(project_root), ".agent", "learning")


def _sql_universe(project_root, kind: str) -> list:
    """RF-2001/RF-2002: the universe rows of one kind. Tolerant (RNF-2006): a missing or unreadable
    store yields [], never an exception and never a side effect (no DB is created).
    """
    db = os.path.join(learning_dir(project_root), "learning.sqlite")
    if not os.path.exists(db):
        return []
    store = None
    try:
        from .store import Store                       # local import: avoids a cycle
        store = Store(project_root)
        rows = store.conn.execute(
            "SELECT v.turn_id, v.dim, v.vec, b.body_zstd FROM vectors v "
            "LEFT JOIN bodies b ON b.turn_id = v.turn_id WHERE v.kind = ? ORDER BY v.turn_id",
            (kind,),
        ).fetchall()
    except Exception:
        return []
    finally:
        if store is not None:
            try:
                store.close()
            except Exception:
                pass
    out = []
    for turn_id, dim, vec, body_zstd in rows:
        try:
            latent = list(array.array("f", bytes(vec)))[: int(dim or 0)]
        except Exception:
            continue
        text = ""
        if body_zstd is not None:
            try:
                text = _zstd.decompress(bytes(body_zstd)).decode("utf-8")
            except Exception:
                text = ""                              # corrupt body: keep the row, drop the text
        out.append({"id": int(turn_id), "kind": kind, "ts": None,
                    "text": text, "latent": latent, "meta": {}})
    return out


def load_action_universe(project_root) -> list:
    return _sql_universe(project_root, "action")


def load_env_universe(project_root) -> list:
    return _sql_universe(project_root, "environment")


def write(store, kind: str, text: str, latent) -> int:
    """T-univ-01..03 / RF-3109: persist (latent + zstd-compressed text) atomically; return turn_id.

    Idempotent: same (kind, text) -> same turn_id. Atomic: a compression failure rolls back the vector.
    """
    text = str(text)[:TEXT_CAP]                        # id and body are derived from the SAME capped text
    payload = (str(kind) + "\x00" + text).encode("utf-8")
    # Mask to 63 bits — SQLite INTEGER is signed 64-bit (max 2^63 - 1). blake2b 8 bytes is 64-bit unsigned.
    turn_id = int(_hashlib.blake2b(payload, digest_size=8).hexdigest(), 16) & 0x7FFFFFFFFFFFFFFF
    xs = [float(x) for x in latent]
    packed = array.array("f", xs).tobytes()
    norm = sum(x * x for x in xs) ** 0.5
    try:
        store.conn.execute(
            "INSERT OR REPLACE INTO vectors (turn_id, dim, vec, norm, kind) VALUES (?, ?, ?, ?, ?)",
            (int(turn_id), len(xs), packed, norm, str(kind)),
        )
        compressed = _zstd.compress(text.encode("utf-8"))
        store.put_body(turn_id=turn_id, body_zstd=compressed, length=len(compressed))
    except Exception:
        # T-univ-02: rollback any uncommitted vector insert when compression fails.
        try:
            store.conn.rollback()
        except Exception:
            pass
        raise
    return int(turn_id)


def counts(project_root) -> dict:
    from . import pairs as pv
    return {"action": len(load_action_universe(project_root)),
            "environment": len(load_env_universe(project_root)),
            "pairs": pv.pair_count(project_root)}
