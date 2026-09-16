"""P-08 (RF-754/755 + RNF-740): in-process helpers.* call counter.

The regex-over-script metric in the original plan (F-08) was Goodhart-prone — a model that
mentions a helper without calling it counted as a hit. This module replaces that metric with
a per-process counter incremented at every `helpers.<pack>.<fn>(...)` call site. The counter
is read by `learning-telemetry.ts` at end-of-turn and persisted into the `turns` row as JSON.

The counter is deliberately in-process and ephemeral — cross-session aggregation happens
in SQLite, not here. That keeps the hot path O(1) and lock-free; if a process is killed
mid-turn the partial counts are lost (acceptable; the JSONL telemetry is the source of truth).
"""
import copy


_counts: dict[str, dict[str, int]] = {}


def record(pack: str | None, fn: str | None) -> None:
    """Increment the named pack/function once. Empty/None inputs are no-ops (defensive)."""
    if not pack or not fn:
        return
    pack_map = _counts.get(pack)
    if pack_map is None:
        pack_map = {}
        _counts[pack] = pack_map
    pack_map[fn] = pack_map.get(fn, 0) + 1


def snapshot() -> dict[str, dict[str, int]]:
    """Return a deep copy of the current counter state. The copy is safe to mutate."""
    return copy.deepcopy(_counts)


def reset() -> None:
    """Wipe the counter. Called at the start of every turn to scope counts to that turn."""
    _counts.clear()
