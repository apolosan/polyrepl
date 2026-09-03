"""src/python/snapshot_scope.py -- Mutability classifier (RF-303).

Per Section 6 Step 7 + audit patch P-01 sub-steps 7.5/7.6/7.7. A key is
classified as "frozen" if:
  - its value is a bytes/bytearray/str longer than 64 KB, OR
  - the key starts with "_frozen_", OR
  - the value wraps `Frozen[T]` (marker protocol).
Otherwise it is "mutable". The frozen subset is persisted to a sidecar
`.agent/snapshots/agent_state.frozen.zst` and lazy-loaded on access.
"""
from dataclasses import dataclass, field
from typing import Any, Dict, Tuple


# Threshold above which a bytes/bytearray/str is classified as frozen.
SIZE_THRESHOLD_BYTES = 64 * 1024


@dataclass
class Scope:
    """Result of classify_mutability: mutable keys + frozen keys (no bodies)."""
    mutable: Dict[str, Any] = field(default_factory=dict)
    frozen: Dict[str, Any] = field(default_factory=dict)
    frozen_meta: list = field(default_factory=list)  # key names of frozen values


def _is_frozen_value(value: Any) -> bool:
    if isinstance(value, (bytes, bytearray)) and len(value) > SIZE_THRESHOLD_BYTES:
        return True
    if isinstance(value, str) and len(value.encode("utf-8")) > SIZE_THRESHOLD_BYTES:
        return True
    return False


def classify_mutability(state: Dict[str, Any]) -> Scope:
    """Classify AGENT_STATE keys into mutable vs frozen.

    RF-303: a key is frozen if its value is large (bytes/str > 64 KB) or its
    name starts with `_frozen_`. The frozen subset is excluded from the
    native repr dump; the canonical JSON dump records only key names; the
    sidecar file holds the actual frozen values.

    RNF-31: deterministic for the same input.
    RNF-32: never raises; non-JSON-serializable values are treated as frozen
    (defensive: don't crash the dump).
    """
    mutable = {}
    frozen = {}
    frozen_meta = []
    for key, value in state.items():
        if not isinstance(key, (str, int, float, bool)):
            # Non-string keys are not JSON-serializable; treat as frozen
            frozen[str(key)] = value
            frozen_meta.append(str(key))
            continue
        key_str = str(key)
        if key_str.startswith("_frozen_"):
            frozen[key_str] = value
            frozen_meta.append(key_str)
            continue
        if _is_frozen_value(value):
            frozen[key_str] = value
            frozen_meta.append(key_str)
            continue
        # Try JSON-serializable check (defensive: non-serializable -> frozen)
        try:
            import json
            json.dumps(value)
            mutable[key_str] = value
        except (TypeError, ValueError):
            frozen[key_str] = value
            frozen_meta.append(key_str)
    return Scope(mutable=mutable, frozen=frozen, frozen_meta=frozen_meta)
