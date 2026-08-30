"""state helper pack (RF-87/88, M3b3, plan \u00a73.6) \u2014 Lua state contract + RF-100 mnemonic helpers + RF-200/201 compression + max-length extensions."""
from typing import Any

_store: dict = {}

# RF-100 minimum length (mnemonic threshold). RF-201 removed the upper cap
# (was MNEMONIC_MAX = 48) so keys can carry the maximum descriptive content
# the agent prefers. No practical upper bound on key length.
MNEMONIC_MIN = 12
STOPWORDS = {
    "a", "an", "and", "or", "of", "for", "in", "on", "with", "as", "at", "by", "from",
    "that", "this", "it", "its", "is", "are", "be", "reflects", "active", "into", "via", "per", "to", "tool", "the", "reflect",
}
_GENERIC = {"tmp", "data", "test", "fix", "key", "value", "tmp_data"}


def _validate_key_internal(key: str) -> dict:
    """Internal validator returning {valid, reason, suggestion} (RF-100 + RF-201)."""
    import re
    k = str(key or "")
    ln = len(k)
    if k == "AGENT_VERSION":
        return {"valid": True, "reason": "system_key", "suggestion": None}
    if ln < MNEMONIC_MIN:
        return {
            "valid": False,
            "reason": "too_short_mnemonic: length " + str(ln) + " < " + str(MNEMONIC_MIN),
            "suggestion": "use state.suggest_key(title='...', prefix='fix', rf='RF-XX') to generate a descriptive 12+ char snake_case key, e.g. 'fix_rf93_pyrepl_preview_header'",
        }
    # RF-201: upper-length cap removed (was MNEMONIC_MAX=48); max-length keys
    # are accepted to maximize descriptive expressiveness.
    if not re.match(r"^[a-z][a-z0-9_]*$", k):
        return {
            "valid": False,
            "reason": "not_snake_case: must be ^[a-z][a-z0-9_]*$",
            "suggestion": "convert to lower snake_case, e.g. 'fix_rf93_pyrepl_preview_header'",
        }
    if "__" in k or k.startswith("_") or k.endswith("_"):
        return {
            "valid": False,
            "reason": "invalid_underscore",
            "suggestion": "avoid leading/trailing/double underscores",
        }
    segs = [s for s in k.split("_") if s]
    if len(segs) < 2:
        return {
            "valid": False,
            "reason": "needs_more_segments: at least 2 segments required",
            "suggestion": "add descriptor words, e.g. 'fix_rf93_pyrepl_preview_header'",
        }
    if k in _GENERIC:
        return {
            "valid": False,
            "reason": "too_generic",
            "suggestion": "use state.suggest_key to generate descriptive key",
        }
    return {"valid": True, "reason": "ok", "suggestion": None}


def _suggest_key_internal(title: str, prefix: str = None, rf: str = None) -> str:
    import re
    t = str(title or "")
    p = str(prefix).lower().strip() if prefix else None
    r = str(rf).lower().replace("-", "").replace("_", "") if rf else None
    if r:
        r = re.sub(r"[^a-z0-9]", "", r)
    low = t.lower()
    low = re.sub(r"[^a-z0-9]+", " ", low)
    words = []
    for w in low.split():
        if len(w) >= 3 and w not in STOPWORDS:
            if w not in words:
                words.append(w)
    if len(words) < 2:
        words = []
        for w in low.split():
            if len(w) >= 2 and w not in STOPWORDS:
                if w not in words:
                    words.append(w)
    picked = words[:3]
    if len(words) >= 4:
        picked = [words[0], words[-2], words[-1]]
    base = "_".join(picked)
    parts = []
    if p:
        p_clean = re.sub(r"[^a-z0-9]", "", p)
        if p_clean:
            parts.append(p_clean)
    if r:
        parts.append(r)
    if base:
        parts.append(base)
    key = "_".join(parts)
    key = key.lower()
    key = re.sub(r"[^a-z0-9_]+", "_", key)
    key = re.sub(r"__+", "_", key).strip("_")
    # RF-201: pad to MNEMONIC_MIN; do not truncate at the upper end.
    if len(key) < MNEMONIC_MIN and len(picked) < 3 and len(words) > len(picked):
        for i in range(len(picked), min(3, len(words))):
            if len(key) < MNEMONIC_MIN:
                key = key + "_" + words[i]
    if not re.match(r"^[a-z][a-z0-9_]*$", key):
        key = "fix_" + key
    return key


def set(key: str, value: Any) -> bool:
    _store[key] = value
    return True


def get(key: str, default: Any = None) -> Any:
    return _store.get(key, default)


def keys() -> list:
    return sorted(_store.keys())


def suggest_key(title: str, prefix: str = None, rf: str = None) -> str:
    """Generate mnemonic snake_case key from title (RF-100)."""
    return _suggest_key_internal(title, prefix, rf)


def validate_key(key: str) -> dict:
    """Validate AGENT_STATE key mnemonic quality (RF-100 + RF-201). Returns {valid, reason, suggestion}."""
    return _validate_key_internal(key)


def set_smart(key: str, value: Any, description: str = None):
    """Smart set with mnemonic validation (RF-100 + RF-201). Validates top-level key before writing. Returns (ok, err)."""
    top = str(key).split(".")[0] if "." in str(key) else str(key)
    v = _validate_key_internal(top)
    if not v["valid"]:
        return None, "invalid key '" + top + "': " + (v["reason"] or "unknown") + " \u2014 suggestion: " + (v["suggestion"] or "use state.suggest_key")
    if "." in str(key):
        parts = str(key).split(".")
        cur = _store
        for p in parts[:-1]:
            if p not in cur or not isinstance(cur[p], dict):
                cur[p] = {}
            cur = cur[p]
        cur[parts[-1]] = value
    else:
        _store[str(key)] = value
    if description is not None:
        if "__key_descriptions" not in _store:
            _store["__key_descriptions"] = {}
        _store["__key_descriptions"][str(key).split(".")[0]] = str(description)
    return True, None


def keys_detailed() -> list:
    """List _store keys with mnemonic validation details (RF-100 + RF-201)."""
    out = []
    for k in sorted(_store.keys()):
        if k == "__key_descriptions":
            continue
        v = _validate_key_internal(k)
        segs = len([s for s in k.split("_") if s])
        out.append({"key": k, "valid": v["valid"], "reason": v["reason"], "suggestion": v["suggestion"], "length": len(k), "segments": segs})
    return out


def describe(key: str, description: str) -> bool:
    """Attach human description to a mnemonic key (RF-100). No length cap (RF-201)."""
    if "__key_descriptions" not in _store:
        _store["__key_descriptions"] = {}
    _store["__key_descriptions"][str(key)] = str(description)
    return True


def mnemonic_guidance() -> str:
    """Return convention guidance for mnemonic keys (RF-100 + RF-201)."""
    return "Convention RF-100/201: keys >= 12 chars (no upper cap), lower snake_case, at least 2 segments (e.g. 'fix_rf93_pyrepl_preview_header', 'analysis_session_polyrepl_scope', 'feat_rlm_chunking_overlap'). RF-201 removed the legacy 48-char upper cap so keys may carry maximum descriptive expressiveness. Use state.suggest_key(title, prefix, rf) to generate, state.validate_key(key) to check, state.set_smart(key, value, description) to write validated keys with description, state.keys_detailed() to audit, state.describe(key, description) to attach comprehensive docs. Avoid short keys like 'fix', 'tmp', 'fix_rf93' (too_short_mnemonic); prefer 3+ descriptor words; descriptions have no length cap so attach the full rationale."

# RF-207/208/209: mnemonic context registration helpers
import hashlib as _hashlib

_CONTEXT_PREVIEW_HEAD = 200
_CONTEXT_PREVIEW_TAIL = 100
_CONTEXT_SYSTEM_KEYS = {
    "AGENT_VERSION",
    "context",
    "__key_descriptions",
    "__polyrepl_last_used_language__",
    "__polyrepl_tool_active__",
}


def _context_hash_body(body: str) -> str:
    """SHA-256 hex digest (32 chars) of the body for cross-reference + integrity."""
    return _hashlib.sha256((body or "").encode("utf-8")).hexdigest()[:32]


def _context_topic_tokens(text: str) -> set:
    import re as _re
    return {w for w in _re.findall(r"[a-z0-9]+", (text or "").lower()) if len(w) >= 3}


def _context_topic_overlap(a_text: str, b_text: str) -> float:
    A = _context_topic_tokens(a_text)
    B = _context_topic_tokens(b_text)
    if not A or not B:
        return 0.0
    inter = len(A & B)
    union = len(A) + len(B) - inter
    return (inter / union) if union else 0.0


def _context_compact(payload: dict, rf: str = None) -> dict:
    """Compact a full payload to its storable form (RF-209)."""
    body = str(payload.get("body", "") or "")
    meta_in = dict(payload.get("meta") or {})
    if rf:
        meta_in.setdefault("rf", rf)
    preview = body[:_CONTEXT_PREVIEW_HEAD]
    preview_tail = body[-_CONTEXT_PREVIEW_TAIL:] if len(body) > _CONTEXT_PREVIEW_HEAD else ""
    compact = {
        "kind": payload.get("kind") or "other",
        "captured_at": payload.get("captured_at") or _now_iso(),
        "body_hash": _context_hash_body(body),
        "preview": preview,
        "preview_tail": preview_tail,
        "body_length": len(body),
        "intent": payload.get("intent", "") or "",
    }
    if meta_in:
        compact["meta"] = meta_in
    return compact


def _now_iso() -> str:
    """ISO-8601 UTC timestamp (no external deps)."""
    import datetime as _dt
    return _dt.datetime.now(_dt.timezone.utc).isoformat().replace("+00:00", "Z")


def context_register(payload, options=None):
    """Register a context under a mnemonic key (RF-207/208). Match-based update by topic overlap.

    payload: dict with {kind, intent, body, meta?, rf?, captured_at?}
    options: dict with {rf?, minOverlap?} (optional)

    Returns (result_dict, None) where result_dict = {key, action, compact}.
    On failure returns (None, err_string)."""
    if not isinstance(payload, dict):
        return None, "payload must be a dict"
    intent = payload.get("intent")
    if not isinstance(intent, str) or not intent:
        return None, "intent is required (string, non-empty)"
    opts = options or {}
    rf = opts.get("rf") or payload.get("rf")
    compact = _context_compact(payload, rf=rf)
    # Topic-match search (RF-208)
    state = _store
    best_key = None
    best_score = 0.0
    for k, v in list(state.items()):
        if k in _CONTEXT_SYSTEM_KEYS:
            continue
        if not (isinstance(v, dict) and v.get("body_hash") and v.get("intent")):
            continue
        if rf and (not v.get("meta") or v["meta"].get("rf") != rf):
            continue
        score = _context_topic_overlap(intent, v["intent"])
        if score >= 0.4 and score > best_score:
            best_key, best_score = k, score
    if best_key:
        state[best_key] = compact
        return {"key": best_key, "action": "updated", "compact": compact}, None
    # Derive a new mnemonic key via suggest_key (same contract as Lua helper).
    base = suggest_key(title=payload["intent"], rf=rf)
    final = base
    suffix = 2
    while final in _CONTEXT_SYSTEM_KEYS or final in _store:
        final = base + "_" + str(suffix)
        suffix += 1
    state[final] = compact
    return {"key": final, "action": "created", "compact": compact}, None


def context_recover(options=None):
    """Iterate every registered context (RF-209). Returns list of {key, body_hash, intent, kind, captured_at, meta}."""
    opts = options or {}
    topic = opts.get("topic")
    out = []
    for k, v in _store.items():
        if k in _CONTEXT_SYSTEM_KEYS:
            continue
        if not (isinstance(v, dict) and v.get("body_hash") and v.get("intent")):
            continue
        if topic and _context_topic_overlap(topic, v["intent"]) < 0.4:
            continue
        out.append({
            "key": k,
            "body_hash": v["body_hash"],
            "intent": v["intent"],
            "kind": v["kind"],
            "captured_at": v["captured_at"],
            "meta": v.get("meta"),
        })
    out.sort(key=lambda x: x["key"])
    return out


def context_keys():
    """List every context key in AGENT_STATE (sorted, no system keys)."""
    return [k for k in sorted(_store.keys()) if k not in _CONTEXT_SYSTEM_KEYS and isinstance(_store[k], dict) and _store[k].get("body_hash")]


def context_decompress(key, full_body=None):
    """Decompress a compact context entry. When full_body is provided AND its hash matches, returns the full payload. Without full_body, returns preview-as-body."""
    compact = _store.get(key)
    if not isinstance(compact, dict) or not compact.get("body_hash"):
        return None, "not a context entry: " + str(key)
    if full_body is not None:
        if _context_hash_body(full_body) != compact["body_hash"]:
            return None, "hash mismatch: expected " + compact["body_hash"]
        body = full_body
    else:
        body = compact["preview"]
        if compact.get("preview_tail"):
            gap = compact["body_length"] - len(compact["preview"]) - len(compact["preview_tail"])
            body = compact["preview"] + " ... [+ " + str(gap) + " chars] ... " + compact["preview_tail"]
    return {
        "kind": compact["kind"],
        "captured_at": compact["captured_at"],
        "intent": compact["intent"],
        "body": body,
        "meta": compact.get("meta"),
    }, None

