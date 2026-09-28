"""RF-2001 / RF-2002 / RNF-2003 / RNF-2004: project-scoped ACTION_UNIVERSE and ENVIRONMENT_UNIVERSE.

Append-only JSONL under `<project>/.agent/learning/` — one line per latent vector, each carrying the
narrative that produced it (capped at 2000 chars) so the recommender can later render the ACTION
side back to natural language (RF-2008). Reads are tolerant: a corrupt line is skipped, never fatal.
"""
import json
import os
import time
import uuid

from . import keras_ae

TEXT_CAP = 2000
LATENT_DIM = keras_ae.LATENT_DIM


def _bodies_enabled(project_root: str) -> bool:
    """MED-4 of REDESIGN_NEW_UNSUPERVISED_LEARNING.md: read __polyrepl_bodies_enabled__.

    When False (default), universes.write() also writes JSONL (cold fallback for pre-bodies
    consumers). When True, SQL is authoritative and JSONL is skipped.
    Returns False when the state file or key is absent.
    """
    state_path = os.path.join(project_root, ".agent", "polyrepl-state.json")
    if not os.path.exists(state_path):
        return False
    try:
        with open(state_path, encoding="utf-8") as fh:
            st = json.load(fh)
        return bool(st.get("__polyrepl_bodies_enabled__"))
    except Exception:
        return False
DEFAULT_MAX_ENTRIES = 5000
ACTION_FILE = "action_universe.jsonl"
ENV_FILE = "env_universe.jsonl"


def learning_dir(project_root: str) -> str:
    return os.path.join(os.path.abspath(project_root), ".agent", "learning")


def action_path(project_root: str) -> str:
    return os.path.join(learning_dir(project_root), ACTION_FILE)


def env_path(project_root: str) -> str:
    return os.path.join(learning_dir(project_root), ENV_FILE)


def _ensure_dir(project_root: str) -> None:
    d = learning_dir(project_root)
    os.makedirs(d, exist_ok=True)
    try:
        os.chmod(d, 0o700)
    except OSError:
        pass


def read_jsonl(path: str) -> list:
    rows = []
    try:
        with open(path, encoding="utf-8") as fh:
            for line in fh:
                line = line.strip()
                if not line:
                    continue
                try:
                    obj = json.loads(line)
                    if isinstance(obj, dict):
                        rows.append(obj)
                except (ValueError, TypeError):
                    continue                                   # corrupt line: skip, never raise
    except OSError:
        return []
    return rows


def _append(path: str, row: dict) -> None:
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    with open(path, "a", encoding="utf-8") as fh:
        fh.write(json.dumps(row, ensure_ascii=False) + "\n")
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass


def _trim(path: str, max_entries: int) -> None:
    rows = read_jsonl(path)
    if len(rows) <= max_entries:
        return
    keep = rows[-max_entries:]
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        for row in keep:
            fh.write(json.dumps(row, ensure_ascii=False) + "\n")
    os.replace(tmp, path)


def _record(project_root, path, text, latent, meta, max_entries, kind) -> dict:
    try:
        body = str(text or "")[:TEXT_CAP]
        if latent is None:
            vec = None
            info = {"degraded": "latent_required"}
            from . import textvec                                  # local import: avoids a cycle
            vec = textvec.embed_text(body, project_root=project_root)
            latent, info = keras_ae.encode_with_bootstrap(project_root, vec)
        else:
            latent = [float(x) for x in latent]
            info = {"degraded": None}
        if len(latent) != LATENT_DIM:
            return {"ok": False, "error": f"latent must be a {LATENT_DIM}-dim vector (got {len(latent)})"}
        _ensure_dir(project_root)
        extra = {"degraded": info.get("degraded")}
        if info.get("latent_src"):      # RF-AE-KERAS-SPACE: which encoder produced this latent
            extra["encoder"] = info["latent_src"]
        row = {"id": uuid.uuid4().hex[:12], "kind": kind, "ts": time.time(),
               "text": body, "latent": latent,
               "meta": dict(meta or {}, **extra)}
        # MED-4-extended: skip JSONL when L1 storage is authoritative (bodies_enabled=true).
        # The legacy UUID-based row is still constructed (returned to caller) but not persisted.
        if _bodies_enabled(project_root):
            return {"ok": True, "id": row["id"], "degraded": info.get("degraded")}
        _append(path, row)
        if max_entries and max_entries > 0:
            _trim(path, int(max_entries))
        return {"ok": True, "id": row["id"], "degraded": info.get("degraded")}
    except Exception as exc:                                   # pragma: no cover - degraded path
        return {"ok": False, "error": f"{type(exc).__name__}: {exc}"}


def record_action(project_root, text, latent=None, meta=None, max_entries=DEFAULT_MAX_ENTRIES) -> dict:
    """RF-2001: append one action latent to the project's ACTION_UNIVERSE."""
    return _record(project_root, action_path(project_root), text, latent, meta, max_entries, "action")


def record_env(project_root, text, latent=None, meta=None, max_entries=DEFAULT_MAX_ENTRIES) -> dict:
    """RF-2002: append one environment latent to the project's ENVIRONMENT_UNIVERSE."""
    return _record(project_root, env_path(project_root), text, latent, meta, max_entries, "environment")


def _sql_universe(project_root, kind: str) -> list:
    """RF-2001/RF-2002 (CQRS read projection): the SQL view used while bodies are authoritative.

    `write()` stops emitting the JSONL line when `__polyrepl_bodies_enabled__` is true (T-univ-05),
    so reading JSONL in that mode returns zero rows forever. Reads are tolerant (RNF-2006): a missing
    or unreadable store yields [], never an exception and never a side effect (no DB is created).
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
    if _bodies_enabled(project_root):
        return _sql_universe(project_root, "action")
    return read_jsonl(action_path(project_root))


def load_env_universe(project_root) -> list:
    if _bodies_enabled(project_root):
        return _sql_universe(project_root, "environment")
    return read_jsonl(env_path(project_root))


# L2 / Passo 2: write a latent + compressed body to the store; return turn_id.
# Idempotent: same (kind, text) → same turn_id (T-univ-03). Atomic: compression failure rolls
# back the vector insert (T-univ-02).
import array
import hashlib as _hashlib
import zstandard as _zstd


def write(store, kind: str, text: str, latent) -> int:
    """T-univ-01..03 + MED-4: persist (latent + zstd-compressed text) atomically; return turn_id.

    MED-4 of REDESIGN_NEW_UNSUPERVISED_LEARNING.md: when __polyrepl_bodies_enabled__=False
    (default), also write the JSONL line (cold fallback for pre-bodies consumers).
    When True, JSONL is skipped and SQL is authoritative.
    """
    payload = (str(kind) + "\x00" + str(text)).encode("utf-8")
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
        compressed = _zstd.compress(str(text).encode("utf-8"))
        store.put_body(turn_id=turn_id, body_zstd=compressed, length=len(compressed))
    except Exception:
        # T-univ-02: rollback any uncommitted vector insert when compression fails.
        try:
            store.conn.rollback()
        except Exception:
            pass
        raise
    turn_id = int(turn_id)
    # MED-4: cold-fallback JSONL write when bodies feature is disabled
    if not _bodies_enabled(store.project_root):
        jsonl_path = (action_path if kind == "action" else env_path)(store.project_root)
        _ensure_dir(store.project_root)
        _append(jsonl_path, {"id": turn_id, "kind": kind, "ts": time.time(),
                              "text": str(text), "latent": xs, "meta": {}})
    return turn_id


def counts(project_root) -> dict:
    from . import pairs as pv
    return {"action": len(load_action_universe(project_root)),
            "environment": len(load_env_universe(project_root)),
            "pairs": pv.pair_count(project_root)}
