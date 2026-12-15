"""RF-2001 / RF-2002: deterministic text -> 1024-dim fingerprint for [CONTEXT] and [ENVIRONMENT].

Design (mirrors `learning/embed.py`): bag-of-hashed-tokens plus a small structural block, L2
normalised. No raw text is ever recoverable from the vector (RNF-2004) and the mapping is
deterministic across processes so a project's universes stay comparable over time.

The environment fingerprint additionally hashes the execution-side descriptors (locale, active REPL
language, turn bucket, text length bucket) because RF-2002 requires the environment to capture the
execution context, not only the prose.
"""
import hashlib
import math
import os as _os
import re

EMBED_DIM = 1024
_TEXT_BUCKETS = 896
_STRUCT_BASE = 896
_KEY_REL = _os.path.join(".agent", "learning", "key")
_WORD_RE = re.compile(r"[0-9a-z_]+", re.IGNORECASE)
_LEN_BUCKETS = ((64, 0), (256, 1), (512, 2), (1024, 3))


def _load_key(project_root):
    if not project_root:
        return None
    try:
        with open(_os.path.join(project_root, _KEY_REL), "rb") as f:
            data = f.read()
        return data if data else None
    except OSError:
        return None


def _h(token: str, size: int, key):
    if key:
        return hashlib.blake2b(token.encode("utf-8"), key=key, digest_size=size).digest()
    return hashlib.blake2b(token.encode("utf-8"), digest_size=size).digest()


def tokens(text) -> list:
    """Lowercased word tokens (unicode letters survive via str.isalnum fallback)."""
    if not text:
        return []
    found = _WORD_RE.findall(str(text).lower())
    if found:
        return found
    return [ch for ch in str(text).lower() if ch.isalnum()]


def _len_bucket(text: str) -> int:
    n = len(text or "")
    for limit, idx in _LEN_BUCKETS:
        if n <= limit:
            return idx
    return 4


def _vector(toks, struct, project_root):
    vec = [0.0] * EMBED_DIM
    key = _load_key(project_root)
    counts = {}
    for tok in toks:
        counts[tok] = counts.get(tok, 0) + 1
    for tok, cnt in counts.items():
        digest = _h(tok, 8, key)
        bucket = int.from_bytes(digest, "big") % _TEXT_BUCKETS
        vec[bucket] += 1.0 + math.log(cnt)          # sublinear term frequency
    for i, value in enumerate(struct[:_STRUCT_BASE and 16]):
        vec[_STRUCT_BASE + i] = float(value)
    norm = math.sqrt(sum(x * x for x in vec))
    if norm == 0.0:
        vec[0] = 1.0
        return vec
    return [x / norm for x in vec]


def embed_text(text: str, *, project_root=None, extra_tokens=None) -> list:
    """Action-side fingerprint (RF-2001)."""
    toks = tokens(text)
    if extra_tokens:
        toks = toks + [str(t) for t in extra_tokens]
    struct = (
        _len_bucket(str(text or "")) / 4.0,
        1.0 if text else 0.0,
        1.0 if _WORD_RE.search(str(text or "")) else 0.0,
    )
    return _vector(toks, list(struct), project_root)


def embed_env(record: dict, *, project_root=None) -> list:
    """Environment-side fingerprint (RF-2002): prose + locale + language + turn + length."""
    record = record or {}
    text = str(record.get("text") or "")
    locale = str(record.get("locale") or "en-us")
    lang = str(record.get("lang") or "python")
    turn = record.get("turn")
    extra = [f"locale:{locale}", f"lang:{lang}", f"len:{_len_bucket(text)}"]
    if isinstance(turn, int) and turn >= 0:
        extra.append(f"turn:{turn // 5}")
    toks = tokens(text) + extra
    struct = (
        _len_bucket(text) / 4.0,
        {"en-us": 0.0, "pt-br": 0.5}.get(locale, 1.0),
        0.0 if lang == "python" else 1.0,
    )
    return _vector(toks, list(struct), project_root)


def cosine(a, b) -> float:
    return sum(x * y for x, y in zip(a, b))
