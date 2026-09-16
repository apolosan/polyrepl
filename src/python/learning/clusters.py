"""RF-556/557: candidate rules + per-pack revert/error audit (plan B8, audit F-11)."""
from collections import defaultdict

from . import config as CFG

from .config import MIN_PATTERN_SAMPLES


def audit_veto(cluster: dict, cfg: dict) -> dict:
    """S9: does the cluster's OWN evidence forbid promoting it? Returns the reason or None.

    Evidence order:
      * error_rate = turns with (status != ok or helper traceback) / turns;
      * reverts    = helper -> primitive switches inside a session (a regression signal that a healthy
                     error rate does not excuse);
      * noise guard: below `audit_min_turns` there is no evidence, only anecdote — no veto.

    The verdict is EXPLICABLE by construction: it names the statistic, the measured value and the
    threshold, so a wrong veto can be argued with instead of being invisible.
    """
    if not CFG.audit_veto_enabled():
        return None
    records = list(cluster.get("records") or [])
    if len(records) < int(cfg.get("audit_min_turns", CFG.AUDIT_MIN_TURNS)):
        return None
    audit = pack_audit(records)
    turns = sum(entry["turns"] for entry in audit.values())
    bad = sum(entry["bad"] for entry in audit.values())
    rate = (bad / turns) if turns else 0.0
    max_rate = float(cfg.get("audit_max_error_rate", CFG.AUDIT_MAX_ERROR_RATE))
    if rate > max_rate:
        return {"id": cluster.get("id"), "label": cluster.get("label"), "stat": "error_rate",
                "value": round(rate, 4), "threshold": max_rate, "turns": turns}
    reverts = detect_reverts(records)
    max_reverts = int(cfg.get("audit_max_reverts", CFG.AUDIT_MAX_REVERTS))
    if reverts > max_reverts:
        return {"id": cluster.get("id"), "label": cluster.get("label"), "stat": "reverts",
                "value": reverts, "threshold": max_reverts, "turns": turns}
    return None


def is_candidate(cluster: dict, cfg: dict) -> bool:
    """A cluster is promotion-capable only when it is frequent, multi-session, tight, stable AND its
    own audit evidence does not forbid it (S9)."""
    if audit_veto(cluster, cfg) is not None:
        return False
    return (
        int(cluster.get("size", 0)) >= int(cfg.get("min_cluster", MIN_PATTERN_SAMPLES))
        and int(cluster.get("sessions", 0)) >= int(cfg.get("min_sessions", 3))
        and float(cluster.get("intra_sim", 0.0)) >= float(cfg.get("similarity_min", 0.72))
        and float(cluster.get("stability", 0.0)) >= float(cfg.get("stability_min", 0.6))
    )


def score(cluster: dict) -> float:
    return (
        float(cluster.get("size", 0))
        * float(cluster.get("sessions", 0))
        * float(cluster.get("intra_sim", 0.0))
        * float(cluster.get("stability", 0.0))
    )


def rank(clusters: list) -> list:
    """Deterministic ranking: score desc, then id asc (no dict-order dependence)."""
    return sorted(clusters, key=lambda c: (-score(c), int(c.get("id", 0))))


def pack_audit(records: list) -> dict:
    """Per-pack error audit (H23): promote nothing that is demonstrably failing.

    errs       = turns whose status is not ok
    helper_errs= turns carrying a helper-attributable traceback flag
    error_rate = turns with (status != ok or helper traceback) / turns
    """
    audit = defaultdict(lambda: {"turns": 0, "errs": 0, "helper_errs": 0, "bad": 0})
    for rec in records:
        bad = (rec.get("status") or "ok") != "ok" or bool(rec.get("helper_traceback"))
        for pack in rec.get("packs") or ["(none)"]:
            entry = audit[pack]
            entry["turns"] += 1
            if (rec.get("status") or "ok") != "ok":
                entry["errs"] += 1
            if rec.get("helper_traceback"):
                entry["helper_errs"] += 1
            if bad:
                entry["bad"] += 1
    out = {}
    for pack, entry in audit.items():
        entry["error_rate"] = entry["bad"] / entry["turns"] if entry["turns"] else 0.0
        out[pack] = entry
    return out


def detect_reverts(records: list) -> int:
    """Counts helper -> primitive next-turn switches inside the same session (H23 evidence)."""
    ordered = sorted(records, key=lambda r: (r.get("session"), r.get("turn_index", 0)))
    reverts = 0
    for prev, cur in zip(ordered, ordered[1:]):
        if prev.get("session") != cur.get("session"):
            continue
        if (prev.get("packs") or []) and not (cur.get("packs") or []) and (cur.get("primitives") or []):
            reverts += 1
    return reverts
