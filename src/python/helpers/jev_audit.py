"""src/python/helpers/jev_audit.py — Façade + Builder for batched UC auditing.

Public API:
  - audit_uc_group(group_name, ucs) -> dict[uc_id, UcAuditResult]

Design patterns (D6):
  - Builder : builds unified state + N×2 Score questions from per-UC inputs.
  - Façade  : wraps helpers.jev.system_one_safe; inherits cache + circuit + journal.

Reference: docs/TYPESAFE_USE_CASES_DEV_PLAN.md (UC batching optimization).
"""
from __future__ import annotations

from typing import Any, Mapping

import typesafe_sdk as ts

from helpers import jev


_IMPL_LEVELS: tuple[str, ...] = (
    "0_missing: No code exists at any adhesion point; only plan-level intent.",
    "1_stub: File exists but is essentially placeholder; no real behavior.",
    "2_partial: Substantial code present but at least one critical component is missing or unwired.",
    "3_complete: All critical components present, substantive, and wired together.",
)

_WORK_LEVELS: tuple[str, ...] = (
    "0_broken: Code present but tests demonstrably fail or known runtime breakage.",
    "1_untested: Code present but no meaningful test coverage.",
    "2_partial_pass: Some tests pass; some critical paths uncovered or failing.",
    "3_working: All critical unit + integration tests pass; behavior verified end-to-end.",
)

_IMPL_INSTRUCTIONS: str = (
    "Evaluate whether the code in EVIDENCE fully implements the UC described in DESCRIPTION. "
    "Use rubric levels 0..3. Score higher only when ALL critical adhesion points are present "
    "and substantive (non-trivial content, real exports, real test references)."
)

_WORK_INSTRUCTIONS: str = (
    "Evaluate whether the implementation described in EVIDENCE is actually WORKING "
    "(not just present). Use rubric levels 0..3. Score higher when both unit tests AND "
    "integration tests exist AND exercise critical paths."
)

_MIN_UCS: int = 2
_MAX_UCS: int = 8
_MIN_DESC_LEN: int = 10


def audit_uc_group(
    group_name: str,
    ucs: Mapping[str, Mapping[str, Any]],
) -> dict[str, dict[str, Any]]:
    """Classify multiple related UCs in a single Jev call (Façade + Builder).

    Args:
        group_name: human-readable group label (e.g. "RLM tier", "Reflection loop").
        ucs: ordered mapping of uc_id -> {"description": str, "evidence": {prod_files, test_files}}.
            Length must satisfy 2 <= len(ucs) <= 8. Each UC must have a non-empty
            'description' (str, >=10 chars) and non-empty 'evidence' (prod_files OR test_files).

    Returns:
        dict[uc_id, UcAuditResult] preserving input order.
        Each UcAuditResult on success: {impl_score, impl_confidence, impl_probs,
        work_score, work_confidence, work_probs}.
        Each UcAuditResult on JevUnavailable: {unavailable: True, reason: str}.

    Raises:
        ValueError: on invalid input (length, missing description, empty evidence).
    """
    # === Validation (RF-09 first, then RF-08): per-UC invariants before count check ===
    for uc_id, spec in ucs.items():
        if not isinstance(spec, Mapping):
            raise ValueError(
                f"UC {uc_id!r} spec must be a dict, got {type(spec).__name__}"
            )
        desc = spec.get("description")
        if not isinstance(desc, str) or len(desc) < _MIN_DESC_LEN:
            raise ValueError(
                f"UC {uc_id!r} requires 'description' (str, >={_MIN_DESC_LEN} chars); got {desc!r}"
            )
        evidence = spec.get("evidence") or {}
        prod_files = evidence.get("prod_files") or []
        test_files = evidence.get("test_files") or []
        if not prod_files and not test_files:
            raise ValueError(
                f"UC {uc_id!r} requires non-empty evidence (prod_files or test_files)"
            )
    n = len(ucs)
    if n < _MIN_UCS:
        raise ValueError(
            f"audit_uc_group requires at least {_MIN_UCS} UCs (got {n}); "
            "for single-UC use helpers.jev.system_one_safe directly"
        )
    if n > _MAX_UCS:
        raise ValueError(
            f"audit_uc_group accepts at most {_MAX_UCS} UCs (got {n}); "
            "exceeds sanity cap to prevent absurd payloads"
        )

    # === Builder (RF-03, RF-04): delegate to dedicated helpers ===
    state = _build_state(group_name, ucs)
    questions = _build_questions(ucs.keys())

    # === Façade (RF-05, RF-06, RF-07) ===
    try:
        resp = jev.system_one_safe(state=state, questions=questions)
    except jev.JevUnavailable as exc:
        reason = _classify_unavailable_reason(exc)
        return {
            uc_id: {"unavailable": True, "reason": reason}
            for uc_id in ucs.keys()
        }

    # === Parse response (RF-06) ===
    return _parse_audit_response(ucs.keys(), resp)


def _build_state(group_name: str, ucs: Mapping[str, Mapping[str, Any]]) -> dict[str, Any]:
    """Builder (RF-03): unified state preserving insertion order (Python 3.7+)."""
    return {
        "version": "1",
        "group": group_name,
        "ucs": dict(ucs),
    }


def _build_questions(uc_ids) -> dict[str, ts.Score]:
    """Builder (RF-04): N×2 Score questions with stable naming convention."""
    questions: dict[str, ts.Score] = {}
    for uc_id in uc_ids:
        questions[f"{uc_id}__impl"] = ts.Score(
            criteria=list(_IMPL_LEVELS),
            instructions=_IMPL_INSTRUCTIONS,
        )
        questions[f"{uc_id}__work"] = ts.Score(
            criteria=list(_WORK_LEVELS),
            instructions=_WORK_INSTRUCTIONS,
        )
    return questions


def _parse_audit_response(uc_ids, resp: Any) -> dict[str, dict[str, Any]]:
    """Map Jev SystemOneResponse answers back to per-UC UcAuditResult dicts."""
    result: dict[str, dict[str, Any]] = {}
    answers = getattr(resp, "answers", None) or {}
    # Support both dict-like (mock backend) and msgspec struct (real SDK)
    items = answers.items() if hasattr(answers, "items") else []
    for uc_id in uc_ids:
        impl_key = f"{uc_id}__impl"
        work_key = f"{uc_id}__work"
        impl_ans = None
        work_ans = None
        for k, v in items:
            if k == impl_key:
                impl_ans = v
            elif k == work_key:
                work_ans = v
        if impl_ans is None or work_ans is None:
            result[uc_id] = {"unavailable": True, "reason": "missing_answer"}
            continue
        result[uc_id] = {
            "impl_score": float(impl_ans.score),
            "impl_confidence": float(impl_ans.confidence),
            "impl_probs": dict(impl_ans.probabilities),
            "work_score": float(work_ans.score),
            "work_confidence": float(work_ans.confidence),
            "work_probs": dict(work_ans.probabilities),
        }
    return result


def _classify_unavailable_reason(exc: BaseException) -> str:
    """Best-effort classification of JevUnavailable for the unavailable_dict."""
    msg = str(exc).lower()
    # Order matters: more specific patterns first.
    if "circuit-breaker" in msg or ("circuit" in msg and "open" in msg):
        return "circuit_open"
    if "missing" in msg and ("key" in msg or "api_key" in msg or "credential" in msg):
        return "missing_key"
    if "timeout" in msg or "timed out" in msg:
        return "timeout"
    if "redaction" in msg:
        return "redaction_failed"
    return "unavailable"
