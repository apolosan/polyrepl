"""RNF-521 / RF-520: deterministic hybrid embedder — ORIGINAL dimension 1024 (user requirement).

The vector encodes the *capability fingerprint* of a turn (packs, libraries, verbs, classes,
status, size bucket) and never the raw text, so the store stays privacy-safe (P-02) while still
separating "csv -> groupby -> write" from "send email" in the latent space.
"""
import hashlib
import math
import os as _os

EMBED_DIM = 1024
_TEXT_BUCKETS = 768          # token hashing
_STRUCT_BASE = 768
_STRUCT_FEATURES = 16
_COMBO_BASE = 784
_ACTIVATION_BASE = 912       # pack x verb co-occurrence buckets
_SIZE_BUCKETS = ((128, 0), (512, 1), (2048, 2), (8192, 3))

# P-12 (RF-744/745/746 + RNF-743/744): salted HMAC. When .agent/learning/key exists and is
# non-empty, blake2b is keyed with its bytes; otherwise it falls back to the unsalted hash
# so existing test corpora and golden vectors stay bit-identical. The key never appears in
# the embedding (RNF-743); a config version bump on first key creation triggers re-embed
# (RNF-744) handled at the consolidate layer.
_KEY_REL = _os.path.join(".agent", "learning", "key")


def _load_key(project_root):
    """Return the bytes of .agent/learning/key, or None when absent/empty/unreadable."""
    if not project_root:
        return None
    try:
        with open(_os.path.join(project_root, _KEY_REL), "rb") as f:
            data = f.read()
        return data if data else None
    except OSError:
        return None


def _h(tok, digest_size, key):
    """blake2b wrapper: keyed when key is provided, plain otherwise (deterministic)."""
    if key:
        return hashlib.blake2b(tok.encode("utf-8"), key=key, digest_size=digest_size).digest()
    return hashlib.blake2b(tok.encode("utf-8"), digest_size=digest_size).digest()


def _bucket(size: int) -> int:
    for limit, idx in _SIZE_BUCKETS:
        if size <= limit:
            return idx
    return 4


def _tokens(rec: dict) -> list:
    toks = []
    for key, prefix in (("packs", "pack"), ("libs", "lib"), ("verbs", "verb"), ("classes", "class")):
        for value in rec.get(key) or []:
            toks.append(f"{prefix}:{value}")
    toks.append(f"status:{rec.get('status', '?')}")
    toks.append(f"size:{_bucket(int(rec.get('script_bytes') or 0))}")
    return toks


def embed(rec: dict, project_root=None) -> list:
    vec = [0.0] * EMBED_DIM
    for tok in _tokens(rec):
        digest = _h(tok, 8, _load_key(project_root))
        vec[int.from_bytes(digest, "big") % _TEXT_BUCKETS] += 1.0
    packs = sorted(set(rec.get("packs") or []))
    libs = sorted(set(rec.get("libs") or []))
    verbs = sorted(set(rec.get("verbs") or []))
    classes = sorted(set(rec.get("classes") or []))
    vec[_STRUCT_BASE + 0] = min(1.0, len(packs) / 4.0)
    vec[_STRUCT_BASE + 1] = min(1.0, len(libs) / 4.0)
    vec[_STRUCT_BASE + 2] = min(1.0, len(verbs) / 4.0)
    vec[_STRUCT_BASE + 3] = min(1.0, len(classes) / 4.0)
    vec[_STRUCT_BASE + 4] = 1.0 if (rec.get("status") or "ok") != "ok" else 0.0
    vec[_STRUCT_BASE + 5] = _bucket(int(rec.get("script_bytes") or 0)) / 4.0
    vec[_STRUCT_BASE + 6] = 1.0 if packs and not libs else 0.0
    vec[_STRUCT_BASE + 7] = 1.0 if libs and not packs else 0.0
    for i, pack in enumerate(packs[:8]):
        digest = _h(f"combo:{pack}", 4, _load_key(project_root))
        vec[_COMBO_BASE + i] = 1.0 + (int.from_bytes(digest, "big") % 7) / 10.0
    for i, lib in enumerate(libs[:8]):
        digest = _h(f"combolib:{lib}", 4, _load_key(project_root))
        vec[_COMBO_BASE + 8 + i] = 1.0 + (int.from_bytes(digest, "big") % 7) / 10.0
    for pack in packs:
        for verb in verbs:
            digest = _h(f"act:{pack}:{verb}", 4, _load_key(project_root))
            vec[_ACTIVATION_BASE + (int.from_bytes(digest, "big") % (EMBED_DIM - _ACTIVATION_BASE))] += 0.5
    norm = math.sqrt(sum(x * x for x in vec))
    if norm == 0.0:
        vec[0] = 1.0
        return vec
    return [x / norm for x in vec]


def cosine(a: list, b: list) -> float:
    return sum(x * y for x, y in zip(a, b))
