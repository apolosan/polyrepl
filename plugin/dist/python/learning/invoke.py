"""RF-AUTO-INVOCATION (2026-09-20, plan Phase 5 / requirement R3): invoke the learned behavior.

The operator requirement is that the whole path is automatic — created automatically, promoted
automatically, and USED automatically when the context matches. Until now `helpers.skills.run()`
was a manual call that nothing ever made, so a promoted artifact sat in a directory forever.

THE DECISION (D-G1, recorded in `docs/VALIDATION_PLAN_UNSUPERVISED_LEARNING.md`): the artifact that
`synthesize()` emits is a deterministic SHELL — its `run()` echoes the parameters and performs no
work (measured: `return " ".join(parts)`). Executing that automatically would be "automatic
wrongness": a confident no-op reported as success. Invocation is therefore a TWO-ARM decision:

  * ``surface`` — the matching skill is put in front of the agent, with its slug and parameters.
    This is the arm that makes reuse actually happen today, and it is safe by construction: it
    produces a reference, not an effect.
  * ``execute`` — reserved for an artifact that DECLARES itself executable (``EXECUTABLE = True``,
    the O-1 template expansion) AND has proven EQUIVALENCE with the observed behavior. No such
    artifact exists today, so this arm must never be taken by accident.

Guardrails, all of them testable in isolation: the kill switch (``auto_invoke``), demotion (two
consecutive failures), supersession, the disjoint-family veto (a shared task class must never merge
two different capability families), and single effect (one arm, never both).

Observability is fire-and-forget by contract: `record()` never raises into the pipeline it observes.
"""
from __future__ import annotations

import json
import os

from . import journal as _journal

#: Arms of the decision. `none` is the only one that produces no effect at all.
ACTION_NONE = "none"
ACTION_SURFACE = "surface"
ACTION_EXECUTE = "execute"

MAX_SLUG = 64
MAX_PARAM = 24
MAX_PARAMS = 6


def _bounded(value, limit: int) -> str:
    return str(value if value is not None else "")[:limit]


def _packs_of(signature: str) -> set:
    """Packs carried by a signature (canonical CSV or legacy JSON notation)."""
    head = (signature or "").split("|")[0].strip().strip("[]")
    parts = [p.strip().strip("'\"") for p in head.replace(",", " ").split()]
    return {p for p in parts if p}


def _signature_of(record: dict) -> str:
    """The capability identity of an INCOMING turn, in the same notation `skills.signature_for`
    emits for a cluster: sorted packs, then the verbs in the order they were observed."""
    packs = sorted({str(p) for p in (record.get("packs") or []) if p})
    verbs = [str(v) for v in (record.get("verbs") or []) if v]
    return "%s|%s" % (",".join(packs), ",".join(verbs))


def _cosine(a, b) -> float:
    if not a or not b:
        return 0.0
    dot = sum(x * y for x, y in zip(a, b))
    na = sum(x * x for x in a) ** 0.5
    nb = sum(y * y for y in b) ** 0.5
    return 0.0 if na == 0 or nb == 0 else dot / (na * nb)


def _usable(skill: dict) -> bool:
    """A skill that cannot legitimately be reused right now: not promoted, demoted, or superseded."""
    return bool(skill.get("promoted")) and not skill.get("demoted") and not skill.get("superseded_by")


def _arm_for(skill: dict) -> str:
    """`execute` requires a DECLARATION and PROOF; anything else may only be surfaced."""
    if bool(skill.get("executable")) and bool(skill.get("equivalence_ok")):
        return ACTION_EXECUTE
    return ACTION_SURFACE


def plan(record: dict, skills: list, cfg: dict = None) -> dict:
    """Decide what to do with one incoming turn. PURE: it never mutates `record` or `skills`.

    Order of evidence, cheapest and strongest first: exact signature -> centroid cosine. An exact
    signature match is not a similarity, it is an identity, so it short-circuits everything else.
    """
    cfg = cfg or {}
    decision = {"action": ACTION_NONE, "reason": "no_promoted", "slug": None, "params": []}
    if not bool(cfg.get("auto_invoke", True)):
        decision["reason"] = "disabled"
        return decision

    candidates = [s for s in (skills or []) if isinstance(s, dict) and _usable(s)]
    if not candidates:
        # Distinguish "nothing promoted" from "promoted but refused": the operator needs to know
        # whether the learner is idle or the breaker fired.
        any_skill = [s for s in (skills or []) if isinstance(s, dict)]
        decision["reason"] = "refused" if any_skill else "no_promoted"
        return decision

    signature = _signature_of(record)
    packs = _packs_of(signature)
    sim_min = float(cfg.get("dedup_similarity_min", 0.85))

    best = None
    for skill in candidates:
        row_sig = str(skill.get("signature") or "")
        row_packs = _packs_of(row_sig)
        if packs and row_packs and not (packs & row_packs):
            continue                     # disjoint capability families are DIFFERENT behaviors
        if signature and row_sig and signature == row_sig:
            best = (1.0, skill, "signature")
            break                        # identity beats every similarity
        sim = _cosine(record.get("centroid") or [], skill.get("centroid") or [])
        if sim >= sim_min and (best is None or sim > best[0]):
            best = (sim, skill, "centroid")

    if best is None:
        decision["reason"] = "no_match"
        return decision

    _, skill, reason = best
    decision["action"] = _arm_for(skill)
    decision["reason"] = reason
    decision["slug"] = _bounded(skill.get("slug"), MAX_SLUG)
    params = skill.get("params") or []
    decision["params"] = [_bounded(p, MAX_PARAM) for p in list(params)[:MAX_PARAMS]]
    return decision


def record(project_root: str, decision: dict, record_: dict = None) -> bool:
    """Journal the decision. Fire-and-forget: it never raises into the pipeline it observes.

    A `none` decision is NOT recorded as an invocation — doing nothing is not an action, and a
    journal full of non-events would hide the real ones.
    """
    try:
        action = str((decision or {}).get("action") or ACTION_NONE)
        if action == ACTION_NONE:
            return False
        return _journal.append_event(
            project_root, "invoke", outcome=action, slug=decision.get("slug") or "-",
            sig=_signature_of(record_ or {}), source="py",
            reason=decision.get("reason") or "-")
    except Exception:
        return False


def report_line(decision: dict) -> str:
    """One bounded ASCII line for the envelope, or "" when nothing was invoked."""
    try:
        action = str((decision or {}).get("action") or ACTION_NONE)
        if action == ACTION_NONE:
            return ""
        slug = _bounded(decision.get("slug") or "-", MAX_SLUG)
        params = ",".join(decision.get("params") or [])
        call = f"({params})" if params else "()"
        return f"reuse: {slug}{call} via {action}"
    except Exception:
        return ""


def plan_from_store(project_root: str, record_: dict, cfg: dict = None) -> dict:
    """Convenience wrapper: read the promoted skills from the store, then decide."""
    from . import skills as _skills
    from . import store as _store

    try:
        store = _store.Store(project_root)
        try:
            rows = store.skill_rows()
        finally:
            store.close()
    except Exception:
        rows = []
    for row in rows:
        if not row.get("params"):
            try:
                row["params"] = _skills.describe(project_root, row["slug"]).get("params") or []
            except Exception:
                row["params"] = []
    return plan(record_, rows, cfg)


def main(argv=None) -> int:
    """CLI: decide for a JSON record on stdin (used by the host and by smoke checks)."""
    import sys

    root = os.path.abspath(os.environ.get("PYREPL_PROJECT_ROOT") or os.getcwd())
    try:
        record_ = json.loads(sys.stdin.read() or "{}")
    except Exception:
        record_ = {}
    from . import config as _config

    decision = plan_from_store(root, record_, _config.ensure(root))
    record(root, decision, record_)
    line = report_line(decision)
    if line:
        print(line)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
