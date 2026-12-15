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


def centroid_similarity(a, b) -> float:
    """Cosine between two centroids — the scale-free similarity used by the separation gate.

    RF-SEPARATION: `intra_sim` alone is encoder-dependent (cosine cohesion moves with the reducer),
    so a cluster is judged by how much TIGHTER it is than it is similar to its closest sibling.
    """
    if not a or not b:
        return 0.0
    num = sum(float(x) * float(y) for x, y in zip(a, b))
    da = sum(float(x) * float(x) for x in a) ** 0.5
    db = sum(float(y) * float(y) for y in b) ** 0.5
    return num / (da * db) if da and db else 0.0


#: Ordered gate evaluation. The audit comes FIRST because it is evidence about the cluster's own
#: turns (a demonstrated failure), which outranks any numeric shortfall.
_GATES = (
    ("size", "min_cluster", MIN_PATTERN_SAMPLES, int),
    ("sessions", "min_sessions", 3, int),
    ("intra_sim", "similarity_min", 0.35, float),
    ("separation", "separation_min", 0.05, float),
    ("stability", "stability_min", 0.6, float),
)


def candidate_verdict(cluster: dict, cfg: dict) -> dict:
    """RF-GATE-VERDICT (audit F-02/F-07): WHY a cluster is (or is not) promotion-capable.

    `is_candidate()` used to collapse six gates into a bare bool, so a zero-candidate run could not
    be diagnosed: a broken corpus and a blocked gate looked identical. This returns the same
    decision with its cause and its margin::

        {"ok": bool, "gate": str|None, "value": num|None, "threshold": num|None, "gap": num|None}

    `gap` is the distance to passing (always >= 0), so "how far from promoting" is quantifiable.
    The verdict is PURE: it never mutates the cluster it judges.

    ABSENCE vs MEASUREMENT: a caller that never measured `separation` must not be vetoed by it
    (legacy callers predate the term), but an EXPLICIT -1.0 is a real veto — a lone cluster has no
    sibling to separate from, and absence of siblings is absence of evidence.
    """
    cfg = cfg or {}
    veto = audit_veto(cluster, cfg)
    if veto is not None:
        # The audit reports its own statistic; `gap` is how far ABOVE the ceiling it went.
        value = float(veto.get("value") or 0.0)
        threshold = float(veto.get("threshold") or 0.0)
        return {"ok": False, "gate": "audit", "value": value, "threshold": threshold,
                "gap": max(0.0, value - threshold), "stat": veto.get("stat")}

    for name, key, fallback, cast in _GATES:
        if name == "separation" and "separation" not in cluster:
            continue                      # never measured -> not evidence against
        threshold = cast(cfg.get(key, fallback))
        value = cast(cluster.get(name, 0))
        if value < threshold:
            return {"ok": False, "gate": name, "value": value, "threshold": threshold,
                    "gap": threshold - value}
    return {"ok": True, "gate": None, "value": None, "threshold": None, "gap": None}


def is_candidate(cluster: dict, cfg: dict) -> bool:
    """A cluster is promotion-capable only when it is frequent, multi-session, tight, SEPARATED from
    its siblings, stable AND its own audit evidence does not forbid it (S9).

    One rule, two views: this is exactly ``candidate_verdict(cluster, cfg)["ok"]``, so the bool and
    its explanation can never drift apart.
    """
    return candidate_verdict(cluster, cfg)["ok"]


def should_promote(cluster: dict, cfg: dict, demoted: bool = False) -> bool:
    """RF-AUTO-PROMOTION: the promotion POLICY, extracted so it is testable on its own.

    Defense in depth, deliberately redundant with the `candidates` filter upstream: the pipeline
    must never promote a cluster whose verdict refuses it, even if a caller hands over an unfiltered
    list. A demoted artifact is also never re-promoted automatically — demotion is a human decision
    to revert, and the pipeline must not silently undo it.
    """
    if demoted:
        return False
    return candidate_verdict(cluster, cfg)["ok"]


def blocked_by_gate(clusters: list, cfg: dict) -> dict:
    """{gate: count} over the clusters that were refused — the named cause of a zero-candidate run."""
    counts = {}
    for cluster in clusters or []:
        verdict = candidate_verdict(cluster, cfg)
        if not verdict["ok"]:
            counts[verdict["gate"]] = counts.get(verdict["gate"], 0) + 1
    return counts


def near_misses(clusters: list, cfg: dict, limit: int = 5) -> list:
    """The refused clusters closest to passing, nearest first — what to fix, not just what failed."""
    rows = []
    for cluster in clusters or []:
        verdict = candidate_verdict(cluster, cfg)
        if verdict["ok"]:
            continue
        rows.append({"id": cluster.get("id"), "label": cluster.get("label"),
                     "gate": verdict["gate"], "value": verdict["value"],
                     "threshold": verdict["threshold"], "gap": verdict["gap"],
                     "size": int(cluster.get("size", 0))})
    rows.sort(key=lambda r: (float(r["gap"]), int(r["id"] or 0)))
    return rows[:max(0, int(limit))]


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
