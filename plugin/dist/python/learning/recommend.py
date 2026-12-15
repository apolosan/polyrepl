"""RF-2005..RF-2009 / RNF-2003 / RNF-2006 / RNF-2007: the v3 recommendation engine.

Pipeline (once the pair floor is reached): X-Means over ENVIRONMENT_UNIVERSE -> classify the CURRENT
environment -> select the top-K pairs of that cluster ranked by (score desc, frequency desc, ts desc)
-> render each ACTION side as its stored narrative. Below the floor the engine ONLY reports the
progress; it never clusters and never recommends. Every failure degrades to `active: False`.
"""
import json
import math
import os
import time
import base64

from . import keras_ae
from .intent import intent_signature
from . import keras_xmeans as kx
from . import pairs as pv
from . import textvec
from . import universes as uni
from .store import Store

MIN_SAMPLES_DEFAULT = 20
MIN_SAMPLES_MIN, MIN_SAMPLES_MAX = 5, 500
TOP_K_DEFAULT = 3
TOP_K_MIN, TOP_K_MAX = 1, 7
RECOMMENDATION_TEXT_CAP = 400
STATUS_FILE = "v3_status.json"
STATE_FILE = os.path.join(".agent", "polyrepl-state.json")
STATE_TOP_K = "__polyrepl_learning_top_k__"
STATE_MIN_SAMPLES = "__polyrepl_learning_min_samples__"

k_max_for = kx.k_max_for


def _clamp(value, lo, hi, default):
    try:
        number = int(value)
    except (TypeError, ValueError):
        return default
    return max(lo, min(hi, number))


def _state_knob(project_root, key):
    try:
        path = os.path.join(os.path.abspath(project_root or "."), STATE_FILE)
        with open(path, encoding="utf-8") as fh:
            return json.load(fh).get(key)
    except Exception:
        return None


def resolve_top_k(value=None, project_root=None) -> int:
    """Explicit argument > `.agent/polyrepl-state.json` > default; clamped to [1, 7] (RF-2007/RF-2024)."""
    if value is None:
        value = _state_knob(project_root, STATE_TOP_K)
    return _clamp(value, TOP_K_MIN, TOP_K_MAX, TOP_K_DEFAULT)


def resolve_min_samples(value=None, project_root=None) -> int:
    """Explicit argument > state file > default; clamped to [5, 500] (RF-2005)."""
    if value is None:
        value = _state_knob(project_root, STATE_MIN_SAMPLES)
    return _clamp(value, MIN_SAMPLES_MIN, MIN_SAMPLES_MAX, MIN_SAMPLES_DEFAULT)


def status_path(project_root) -> str:
    return os.path.join(uni.learning_dir(project_root), STATUS_FILE)


def read_v3_status(project_root) -> dict:
    default = {"action_universe_size": 0, "env_universe_size": 0, "pair_count": 0,
               "clusters": 0, "cluster_id": None, "top_k": TOP_K_DEFAULT,
               "min_samples": MIN_SAMPLES_DEFAULT, "recommendations_count": 0,
               "active": False, "reason": "no-data", "updated_at": None, "degraded": None}
    try:
        with open(status_path(project_root), encoding="utf-8") as fh:
            data = json.load(fh)
        if isinstance(data, dict):
            default.update(data)
    except Exception:
        pass
    return default


def _write_status(project_root, snap) -> None:
    try:
        os.makedirs(uni.learning_dir(project_root), exist_ok=True)
        tmp = status_path(project_root) + ".tmp"
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(snap, fh, ensure_ascii=False)
        os.replace(tmp, status_path(project_root))
    except Exception:
        pass


def _classify(env_latent, centroids) -> int:
    best, best_d = 0, float("inf")
    for idx, c in enumerate(centroids):
        d = sum((float(a) - float(b)) ** 2 for a, b in zip(env_latent, c))
        if d < best_d:
            best, best_d = idx, d
    return best


# RF-785 (mode knob) + RF-786/RF-787 (similarity-first ranking, 2026-09-28 amendment).
STATE_MODE = "__polyrepl_learning_mode__"
LEARNING_MODES = ("xmeans", "knn")


def resolve_mode(project_root=None):
    """Active ranker mode: `knn` or `xmeans` (default). Never raises (RF-785 / RNF-814)."""
    raw = _state_knob(project_root, STATE_MODE)
    norm = str(raw or "").strip().lower().replace("-", "")
    return norm if norm in LEARNING_MODES else "xmeans"


def _cosine(a, b):
    """Cosine similarity in [-1, 1]; absent/zero/mismatched vectors score 0.0 (RF-786/787)."""
    try:
        if not a or not b or len(a) != len(b):
            return 0.0
        dot = na = nb = 0.0
        for x, y in zip(a, b):
            fx, fy = float(x), float(y)
            dot += fx * fy
            na += fx * fx
            nb += fy * fy
        if na <= 0.0 or nb <= 0.0:
            return 0.0
        return dot / math.sqrt(na * nb)
    except Exception:
        return 0.0


def _intent_select(pairs, action_rows, keep, env_latent, latent_by_env, limit):
    """RF-2007/2008 intent buckets ranked RF-786/787: (-similarity, -score, -freq, -ts).

    The representative of a bucket stays the BEST-scoring pair (RF-2008 narrative);
    `sim` is the MAXIMUM similarity observed among the bucket's member pairs.
    """
    grouped, intent_cache = {}, {}
    for pair in pairs:
        if not keep(pair):
            continue
        env_id = pair.get("env_id")
        if env_id not in latent_by_env:
            continue
        sim = _cosine(env_latent, latent_by_env.get(env_id))
        action_id = pair.get("action_id")
        # RF-2025: only a bucket whose action still resolves to a NARRATIVE is recommendable. Such a
        # pair used to consume a top-K slot and reach the renderer with an empty body, which dropped
        # the item — [RECOMMENDED_ACTIONS] then showed k-1 items and skipped a letter ("b)", "c)").
        text = str((action_rows.get(action_id) or {}).get("text") or "")
        if not text.strip():
            continue
        key = intent_cache.get(action_id)
        if key is None:
            key = intent_signature(text)
            intent_cache[action_id] = key
        score = float(pair.get("score", 0.0))
        ts = float(pair.get("ts") or 0.0)
        entry = grouped.get(key)
        if entry is None:
            grouped[key] = {"action_id": action_id, "score": score, "freq": 1, "ts": ts, "sim": sim,
                            "throughput": pair.get("throughput")}
            continue
        entry["freq"] += 1
        if score > float(entry["score"]):
            entry["score"] = score
            entry["action_id"] = action_id
            entry["throughput"] = pair.get("throughput")   # RF-OS-11: the representative decides
        entry["ts"] = max(float(entry["ts"]), ts)
        entry["sim"] = max(float(entry["sim"]), sim)
    return sorted(grouped.values(),
                  key=lambda e: (-float(e["sim"]), -float(e["score"]),
                                 -int(e["freq"]), -float(e["ts"])))[:limit]


def recommend(project_root, env_latent=None, env_text=None, top_k=None, min_samples=None) -> dict:
    """Recommend up to K actions for the current environment. NEVER raises (RNF-2006)."""
    started = time.perf_counter()
    out = {"active": False, "reason": "no-data", "floor": {"current": 0, "required": MIN_SAMPLES_DEFAULT},
           "mode": "xmeans", "clusters": 0, "cluster_id": None, "recommendations": [], "k_max": 0,
           "runtime_ms": 0.0, "degraded": None}
    try:
        k_resolved = resolve_top_k(top_k, project_root)
        m_resolved = resolve_min_samples(min_samples, project_root)
        mode = resolve_mode(project_root)                     # RF-785
        out["mode"] = mode
        pairs = pv.load_pairs(project_root)
        env_rows = uni.load_env_universe(project_root)
        action_rows = {row.get("id"): row for row in uni.load_action_universe(project_root)
                       if row.get("id")}
        out["floor"] = {"current": len(pairs), "required": m_resolved}
        out["top_k"] = k_resolved
        # RF-OS-27: memory-wide Min-Max bound of the Overall Score throughput term (never the displayed list).
        tps = [float(p["throughput"]) for p in pairs
               if isinstance(p.get("throughput"), (int, float)) and math.isfinite(float(p["throughput"]))
               and float(p["throughput"]) > 0.0]
        if tps:
            out["throughput_max"] = max(tps)
        # RF-AE-LOAD-06: latents written by the pre-fix encoder are moved first; until that finishes the
        # engine stays inactive rather than compare two latent spaces.
        migration = uni.reencode_legacy_latents(project_root)
        if not migration.get("done"):
            out["reason"] = "latent-space-migrating"
            out["migration"] = migration
            return _finish(project_root, out, started)

        if env_latent is None:
            if env_text:
                latent, info = keras_ae.encode_for_runtime(project_root, textvec.embed_text(env_text))
                env_latent = latent
                out["degraded"] = info.get("degraded")
            else:
                out["reason"] = "no-current-vector"
                return _finish(project_root, out, started)

        if len(pairs) < m_resolved:
            out["reason"] = "below-floor"
            return _finish(project_root, out, started)
        if not env_rows:
            out["reason"] = "empty-environment-universe"
            return _finish(project_root, out, started)

        # RF-AE-KERAS-SPACE: cluster ONLY the rows whose latent belongs to the encoder currently in
        # force. A row that recorded a DIFFERENT encoder (e.g. the deterministic fallback written
        # while no artifact existed) lives in another latent space, so mixing it would corrupt the
        # geometry. Rows without an identity (explicitly supplied latents, legacy rows) stay
        # eligible — that is what keeps pre-existing stores usable.
        current = keras_ae.encoder_identity(project_root)
        usable, foreign = [], 0
        for row in env_rows:
            latent = row.get("latent") or []
            if len(latent) != len(env_latent):
                continue
            meta = row.get("meta") if isinstance(row.get("meta"), dict) else {}
            owner = (meta or {}).get("encoder")
            if owner and owner != current:
                foreign += 1
                continue
            usable.append((row, latent))
        if not usable:
            out["reason"] = "no-vectors-in-current-space" if foreign else "no-usable-env-vectors"
            return _finish(project_root, out, started)
        out["space"] = {"current": current, "used": len(usable), "foreign": foreign}
        latents = [latent for _row, latent in usable]

        latent_by_env = {row.get("id"): lat for row, lat in usable}
        if mode == "knn":
            # RF-786: cluster-free exact cosine k-NN — X-Means never runs in this mode.
            ranked = _intent_select(pairs, action_rows, lambda _pair: True, env_latent,
                                    latent_by_env, k_resolved)
        else:
            k_cap = k_max_for(len(latents))
            res = kx.xmeans(latents, k_max=k_cap, seed=0)
            out["clusters"] = res["k"]
            out["k_max"] = k_cap
            out["degraded"] = out["degraded"] or res.get("degraded")
            if res["k"] == 0 or not res["centroids"]:
                out["reason"] = "clustering-empty"
                return _finish(project_root, out, started)
            cluster_id = _classify(env_latent, res["centroids"])
            out["cluster_id"] = cluster_id

            # Labels are 1:1 with `latents`, which is 1:1 with `usable`; pairing on the ORIGINAL
            # env_rows (as before) shifted every label as soon as one row was filtered out.
            label_by_env = {}
            for (row, _latent), label in zip(usable, res["labels"]):
                label_by_env[row.get("id")] = label
            ranked = _intent_select(
                pairs, action_rows,
                lambda pair: label_by_env.get(pair.get("env_id")) == cluster_id,
                env_latent, latent_by_env, k_resolved)
        for rank, entry in enumerate(ranked[:k_resolved], start=1):
            row = action_rows.get(entry["action_id"]) or {}
            text = str(row.get("text") or "")[:RECOMMENDATION_TEXT_CAP]
            rec_line = {"rank": rank, "score": round(float(entry["score"]), 1),
                                           "text": text, "action_id": entry["action_id"],
                                           "freq": int(entry["freq"]),
                                           # RF-2021/RF-2022: the k-NN cosine between the current
                                           # environment and the matched environment row, so the
                                           # [RECOMMENDED_ACTIONS] renderer can show the factor.
                                           "similarity": round(float(entry.get("sim", 0.0)), 4)}
            if entry.get("throughput") is not None:          # RF-OS-12: legacy pairs publish none
                rec_line["throughput"] = float(entry["throughput"])
            out["recommendations"].append(rec_line)
        if out["degraded"]:
            out["active"] = False
            out["reason"] = "encoder-degraded"
        else:
            out["active"] = len(out["recommendations"]) > 0
            out["reason"] = ("ok" if out["active"] else
                                 ("no-pairs-in-cluster" if mode == "xmeans" else "no-pairs-near"))
        return _finish(project_root, out, started)
    except Exception as exc:                                   # pragma: no cover - degraded path
        out["reason"] = "degraded"
        out["degraded"] = f"{type(exc).__name__}"
        return _finish(project_root, out, started)


def _finish(project_root, out, started) -> dict:
    out["runtime_ms"] = (time.perf_counter() - started) * 1000.0
    _write_recommendations(project_root, out)
    snap = {"action_universe_size": len(uni.load_action_universe(project_root)),
            "env_universe_size": len(uni.load_env_universe(project_root)),
            "pair_count": pv.pair_count(project_root),
            "mode": out.get("mode", "xmeans"), "clusters": out.get("clusters", 0),
            "k_max": out.get("k_max", 0),
            "cluster_id": out.get("cluster_id"),
            "top_k": out.get("top_k", TOP_K_DEFAULT),
            "min_samples": out.get("floor", {}).get("required", MIN_SAMPLES_DEFAULT),
            "recommendations_count": len(out.get("recommendations") or []),
            "active": bool(out.get("active")), "reason": out.get("reason"),
            "updated_at": time.time(), "degraded": out.get("degraded"),
            "runtime_ms": out["runtime_ms"]}
    _write_status(project_root, snap)
    return out


def learn_turn(project_root, env_text, action_text, score, meta=None, env_latent=None, action_latent=None,
               throughput=None) -> dict:
    """One-call turn registration: env + action + pair (RF-2001/RF-2002/RF-2004).

    RF-2019/RF-2020/RF-3109: `<uni>.write` is the ONLY writer of this turn's universe rows; it persists
    the latent (+ zstd body) in SQLite under the content-addressed turn_id the pair index references.

    Returns the integer turn_ids (from uni.write) as the canonical env/action IDs.
    """
    # RF-2001/RF-2004/RF-2020: an EMPTY action narrative would collapse every such turn into
    # ONE content-addressed action row (blake2b(kind + NUL + text) + INSERT OR REPLACE) — the
    # reported "actions < environments" divergence. Reject BEFORE any write so the store can
    # never half-record a turn: same policy as the score rule and the dimension guard below.
    # RF-3108: the same collapse happens on the ENVIRONMENT side (a failed [SITUATION] arrives
    # blank). RNF-2008: an out-of-range score is rejected, never coerced.
    reason = None
    if not str(action_text or "").strip():
        reason = "action_text is required (an empty action collapses turns into one row)"
    elif not str(env_text or "").strip():
        reason = "env_text is required (an empty environment collapses turns into one row)"
    else:
        ok, score_reason = pv.validate_score(score)
        if not ok:
            reason = score_reason
    if reason:
        return {"env": {"ok": False, "id": None},
                "action": {"ok": False, "id": None},
                "pair": {"ok": False, "error": reason},
                "degraded": None}
    if env_latent is None:
        env_latent, env_info = keras_ae.encode_for_runtime(project_root, textvec.embed_text(env_text))
    else:
        env_info = {"degraded": None}
    if action_latent is None:
        action_latent, act_info = keras_ae.encode_for_runtime(project_root, textvec.embed_text(action_text))
    else:
        act_info = {"degraded": None}
    env = {"ok": False, "id": None}
    act = {"ok": False, "id": None}
    # Dimension guard kept from the retired legacy writer (universes._record): a wrong-dim latent is
    # rejected before anything is persisted, so a turn can never half-write the store.
    for latent in (env_latent, action_latent):
        if latent is None or len(latent) != uni.LATENT_DIM:
            got = None if latent is None else len(latent)
            return {"env": env, "action": act,
                    "pair": {"ok": False, "error": "latent must be a %d-dim vector (got %s)"
                                                   % (uni.LATENT_DIM, got)},
                    "degraded": env_info.get("degraded") or act_info.get("degraded") or None}
    store = Store(project_root)
    try:
        env_turn_id = uni.write(store, kind="environment", text=env_text, latent=env_latent)
        act_turn_id = uni.write(store, kind="action", text=action_text, latent=action_latent)
        pv.append_pair(store, env_id=env_turn_id, action_id=act_turn_id,
                       score=float(score), freq=1, throughput=throughput)
        env = {"ok": True, "id": int(env_turn_id)}
        act = {"ok": True, "id": int(act_turn_id)}
        pair = {"ok": True, "env_id": env_turn_id, "action_id": act_turn_id,
                "score": float(score), "freq": 1}
    except Exception as exc:                                  # RNF-2006: report, never raise
        pair = {"ok": False, "error": f"{type(exc).__name__}: {exc}"}
    finally:
        store.close()
    return {"env": env, "action": act, "pair": pair,
            "degraded": env_info.get("degraded") or act_info.get("degraded") or None}


def recommendations_path(project_root) -> str:
    return os.path.join(uni.learning_dir(project_root), "recommendations.json")




def _serialize_line(r, *, body_zstd=None, store=None, project_root=None):
    """T-rec-04 wire: include body_zstd_b64 alongside text for downstream TS decompression.

    MED-5/6 of REDESIGN_NEW_UNSUPERVISED_LEARNING.md: accept optional injected sources for
    body_zstd so we don't reopen Store per line and don't rely on a __file__-based heuristic.

    Precedence: body_zstd > store.get_body() > new Store(project_root).
    """
    # RF-2018: freq is a RANKING signal (RF-2007 tie-break / intent-bucket confidence), computed
    # while recommendations are built. No consumer reads it back from recommendations.json, so it
    # is not part of the wire record.
    line = {"rank": r.get("rank"), "score": r.get("score"),
            "text": r.get("text"), "action_id": r.get("action_id")}
    # RF-2023: the similarity factor travels in the read model (4 decimals) so the renderer only
    # formats it — the geometry stays owned by this module.
    if r.get("similarity") is not None:
        line["similarity"] = round(float(r["similarity"]), 4)
    if r.get("throughput") is not None:
        line["throughput"] = float(r["throughput"])
    action_id = r.get("action_id")
    if action_id is None or action_id == "":
        return line
    raw = None
    try:
        if body_zstd is not None:
            raw = body_zstd
        elif store is not None:
            try:
                raw = store.get_body(int(action_id))
            except Exception:
                raw = None
        elif project_root is not None:
            try:
                _db = Store(project_root)
                try:
                    raw = _db.get_body(int(action_id))
                finally:
                    _db.close()
            except Exception:
                raw = None
        if raw is not None:
            line["body_zstd_b64"] = base64.b64encode(raw).decode("ascii")
    except Exception:
        pass
    return line


def _write_recommendations(project_root, out) -> None:
    """Persist the last computed recommendation payload for the TS [RECOMMENDED_ACTIONS] renderer.

    MED-5: opens Store ONCE per call (not per line) and passes it to _serialize_line.
    """
    try:
        store = Store(project_root)
        try:
            payload = {"ts": time.time(), "active": bool(out.get("active")),
                       "reason": out.get("reason"), "floor": out.get("floor"),
                       "clusters": out.get("clusters", 0), "cluster_id": out.get("cluster_id"),
                       "top_k": out.get("top_k", TOP_K_DEFAULT),
                       "degraded": out.get("degraded"),
                       "lines": [_serialize_line(r, store=store)
                                 for r in (out.get("recommendations") or [])]}
            if out.get("throughput_max") is not None:      # RF-OS-27: absent when no pair has one
                payload["throughput_max"] = float(out["throughput_max"])
        finally:
            store.close()
        os.makedirs(uni.learning_dir(project_root), exist_ok=True)
        tmp = recommendations_path(project_root) + ".tmp"
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(payload, fh, ensure_ascii=False)
        os.replace(tmp, recommendations_path(project_root))
    except Exception:
        pass


# ============================================================================
# CLI entry point (RF-2006/RF-2004): ONE process invocation per polyrepl turn.
#
#   python3 -m learning.recommend --project-root <root> --env-text <text> [--top-k N]
#   python3 -m learning.recommend --project-root <root> --record-turn \
#           --env-text <t> --action-text <t> --score <n> [--turn <id>]
#
# Both modes print ONE JSON line and never raise: the host treats any failure as a degradation.
# ============================================================================
def _cli_argv(argv):
    opts = {"project_root": ".", "env_text": None, "action_text": None, "score": None,
            "top_k": None, "turn": None, "record_turn": False, "throughput": None}
    i = 0
    while i < len(argv):
        a = argv[i]
        if a == "--record-turn":
            opts["record_turn"] = True
        elif a == "--project-root" and i + 1 < len(argv):
            i += 1; opts["project_root"] = argv[i]
        elif a == "--env-text" and i + 1 < len(argv):
            i += 1; opts["env_text"] = argv[i]
        elif a == "--action-text" and i + 1 < len(argv):
            i += 1; opts["action_text"] = argv[i]
        elif a == "--score" and i + 1 < len(argv):
            i += 1
            try:
                opts["score"] = float(argv[i])
            except ValueError:
                opts["score"] = None
        elif a == "--throughput" and i + 1 < len(argv):
            i += 1
            try:
                opts["throughput"] = float(argv[i])
            except ValueError:
                opts["throughput"] = None
        elif a == "--top-k" and i + 1 < len(argv):
            i += 1; opts["top_k"] = argv[i]
        elif a == "--turn" and i + 1 < len(argv):
            i += 1; opts["turn"] = argv[i]
        i += 1
    return opts


def run_request(opts: dict) -> dict:
    """RF-LEARN-WARM-02: ONE learner turn as a dict, shared by the CLI and the warm worker.

    The CLI (`main`) prints this dict; `learning/worker.py` returns it verbatim on the JSON-line
    protocol. Single implementation means the two transports can never drift in shape.
    """
    root = opts["project_root"]
    if opts.get("record_turn"):
        res = learn_turn(root, opts.get("env_text") or "", opts.get("action_text") or "",
                         opts.get("score"), meta={"turn": opts.get("turn")},
                         throughput=opts.get("throughput"))
        return {"ok": bool(res.get("pair", {}).get("ok")), "mode": "record-turn",
                "pair": res.get("pair"), "degraded": res.get("degraded")}
    out = recommend(root, env_text=opts.get("env_text"), top_k=opts.get("top_k"))
    return {"ok": True, "mode": "recommend", "active": out.get("active"),
            "reason": out.get("reason"), "floor": out.get("floor"),
            "clusters": out.get("clusters"), "recommendations": out.get("recommendations"),
            "degraded": out.get("degraded")}


def main(argv=None) -> int:
    import sys as _sys
    opts = _cli_argv(_sys.argv[1:] if argv is None else argv)
    try:
        _sys.stdout.write(json.dumps(run_request(opts)) + "\n")
        return 0
    except Exception as exc:                                   # RNF-2006: never traceback at the host
        _sys.stdout.write(json.dumps({"ok": False, "degraded": f"{type(exc).__name__}: {exc}"}) + "\n")
        return 0


# L4 / Passo 4: SQL JOIN reader — top-K pairs for env_id, with bodies (zstd) joined.
import zstandard as _zstd_rec


def topk_for_env(store, env_id: int, k: int = 3) -> list:
    """T-rec-01..03: return top-K pairs for env_id, ordered by (score DESC, freq DESC).

    Each entry is a dict with keys: action_id, score, freq, body_zstd (bytes or None),
    body_text (str), body_missing (bool). body_status='missing' → placeholder text.
    """
    env_id, k = int(env_id), int(k)
    rows = store.conn.execute(
        "SELECT p.action_id, p.score, p.freq, b.body_zstd, v.body_status "
        "FROM pairs p "
        "LEFT JOIN vectors v ON v.turn_id = p.action_id "
        "LEFT JOIN bodies  b ON b.turn_id = p.action_id "
        "WHERE p.env_id = ? "
        "ORDER BY p.score DESC, p.freq DESC LIMIT ?",
        (env_id, k),
    ).fetchall()
    out = []
    for action_id, score, freq, body_zstd, body_status in rows:
        entry = {
            "action_id": int(action_id),
            "score": float(score),
            "freq": int(freq),
            "body_zstd": bytes(body_zstd) if body_zstd is not None else None,
            "body_missing": (body_status == "missing") or (body_zstd is None),
        }
        if entry["body_missing"]:
            entry["body_text"] = "[no saved context — pre-bodies migration]"
        else:
            try:
                entry["body_text"] = _zstd_rec.decompress(entry["body_zstd"]).decode("utf-8")
            except Exception:
                entry["body_text"] = "[corrupted body]"
                entry["body_missing"] = True
        out.append(entry)
    return out


if __name__ == "__main__":
    raise SystemExit(main())
