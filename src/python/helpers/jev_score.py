"""src/python/helpers/jev_score.py — Score primitive for the per-turn reflection Jev call.

RF-typesafeai-score-provider: Python wrapper around jev.system_one_safe(state, questions)
that asks Jev for a single Score [0, 3] over reflection evidence (Plan §6 hybrid
reflection path, round 4 amendment).

API:
    score_reflection(evidence: dict) -> {"score": float | None, "reason": str | None}

The "evidence" payload mirrors `src/repl/reflection.ts::ReflectionInput`:
    {
      ok: bool,
      error: str | None,
      durationMs: number | None,
      scriptBytes: number | None,
      outputBytes: number | None,
      outputTruncated: bool,
      stateKeys?: string[],
      prevStateKeys?: string[],
    }

Failure modes (all returned as {score: None, reason: "<code>"}):
    missing_key        — TYPESAFE_API_KEY absent (env + credential store)
    sdk_missing        — typesafe_sdk not installed
    unavailable        — JevUnavailable (circuit-breaker open, connection, etc.)
    missing_answer     — response has no 'score' answer
    invalid_score_type — answer.score is not a number

Design patterns (D6):
    - Adapter    : wrap jev.system_one_safe with the rubric + Score primitive
    - Decorator  : (future) could redact evidence before sending
    - Façade     : single function exposes the contract to the TS adapter

References:
    - Plan: docs/TYPESAFE_USE_CASES_DEV_PLAN.md §11 (B.5 hybrid path, round 4)
    - Source of rubric design: B.5 escalation by Jev (helpers/jev_escalate.py)
"""
from __future__ import annotations

import json
import logging

from helpers.minify import minify_whitespace  # RF-J3/RF-J5: input/output compression for Jev telemetry
from typing import Any, Mapping, Optional

LOG = logging.getLogger("helpers.jev_score")

# Rubric — same shape as jev_escalate / jev_gate but oriented toward "quality score".
# Jev picks a value in [0, 3]: 0 = turn is pathological, 1 = below average,
# 2 = average, 3 = excellent (no anomalies, all heuristics satisfied).
_RUBRIC = (
    "You are scoring the per-turn reflection quality of one polyrepl REPL turn on a "
    "continuous [0, 3] scale. 0 = the turn failed in a way that warrants attention "
    "(crash, silent failure, leaked state, unexpected output shape, etc.). 1 = below "
    "average but functional (slow, wasteful, slightly off). 2 = average, nothing "
    "to highlight. 3 = excellent — fast, minimal, on-target, no waste. Your score "
    "feeds the [reinforcement] axis of the [REFLECTION] block in the user-visible "
    "envelope."
)

_SCORE_MIN = 0.0
_SCORE_MAX = 3.0

# RNF-M2: cap the minified input/output payload size to keep the Jev request
# within the ~32k token budget (jev_tester AGENTS.md section 10.1). 8000 chars
# per field is a conservative balance: enough for typical Python scripts +
# outputs while leaving room for the rubric + question + JSON overhead.
_MINIFIED_FIELD_CAP = 8000

# Ordered rubric the Score primitive requires: typesafe-sdk 0.6.0 (pinned
# >=0.6.0,<0.7) turned `criteria` into a REQUIRED keyword, and calling the legacy
# shape degraded every turn to {"score": None, ...} — the [reinforcement] axis
# lost its Jev source and silently fell back to the sub-LLM self-score.
_CRITERIA = (
    "0 = pathological turn (crash, silent failure, leaked state, unexpected output shape)",
    "1 = below average but functional (slow, wasteful, slightly off)",
    "2 = average, nothing to highlight",
    "3 = excellent — fast, minimal, on-target, no waste",
)

_SCORE_INSTRUCTIONS = (
    "Score this polyrepl turn on a continuous [0, 3] scale for "
    "execution quality. 3 = excellent, 0 = broken or pathological."
)


def _build_score_question(Score: Any, instructions: str) -> Any:
    """Build the Score primitive across typesafe-sdk versions (Adapter).

    The modern shape (criteria = ordered rubric) is tried first because the pinned
    SDK requires it; the legacy shape stays as a fallback for SDKs and test doubles
    whose Score does not accept `criteria` yet.
    """
    try:
        return Score(criteria=list(_CRITERIA), instructions=instructions)
    except TypeError:
        return Score(instructions=instructions)


def _state_text(evidence: Mapping[str, Any]) -> str:
    """Render the rubric + compact evidence block handed to Jev.

    RF-J3 + RF-J4: the literal script (`input`) and the literal REPL output
    (`output`) are embedded as MINIFIED strings (`input_min` / `output_min`)
    so the Jev (TypeSafe) judge sees the actual work product without paying
    the full whitespace cost. RNF-M2 caps each field at 8000 chars; RF-J6
    keeps the contract fail-safe when `input` / `output` are absent.
    """
    facts = {
        "turn_ok": bool(evidence.get("ok", True)),
        "error_text": str(evidence.get("error") or "")[:400],
        "duration_ms": evidence.get("durationMs"),
        "script_bytes": evidence.get("scriptBytes"),
        "output_bytes": evidence.get("outputBytes"),
        "output_truncated": bool(evidence.get("outputTruncated", False)),
        "state_keys_added": len(evidence.get("stateKeys") or []),
        "state_keys_removed": len(evidence.get("prevStateKeys") or [])
        - len(set(evidence.get("prevStateKeys") or []) & set(evidence.get("stateKeys") or [])),
    }

    # RF-J3 / RF-J4 / RF-J5: minify input + output (preserves strings via
    # tokenize; collapses blanks + strips trailing whitespace). Cap at
    # _MINIFIED_FIELD_CAP to respect RNF-M2 token budget. Omit the field
    # entirely when the source is absent so the payload stays small for
    # Jev calls without script/output context (RF-J6).
    # The `input`/`output` keys are emitted whenever their value is a str
    # (including empty string), so telemetry is consistent across turns.
    # When the key is absent OR the value is not a string (e.g. None), the
    # field is omitted (RF-J6 graceful degradation).
    raw_input = evidence.get("input")
    if isinstance(raw_input, str):
        min_input = minify_whitespace(raw_input)
        facts["input_min"] = min_input[:_MINIFIED_FIELD_CAP]
        facts["input_min_len"] = min(_MINIFIED_FIELD_CAP, len(min_input))
        facts["input_truncated"] = len(min_input) > _MINIFIED_FIELD_CAP

    raw_output = evidence.get("output")
    if isinstance(raw_output, str):
        min_output = minify_whitespace(raw_output)
        facts["output_min"] = min_output[:_MINIFIED_FIELD_CAP]
        facts["output_min_len"] = min(_MINIFIED_FIELD_CAP, len(min_output))
        facts["output_truncated"] = len(min_output) > _MINIFIED_FIELD_CAP

    return f"{_RUBRIC}\n\nTURN EVIDENCE (JSON):\n{json.dumps(facts, ensure_ascii=False)}"


def _clamp(value: float) -> float:
    return max(_SCORE_MIN, min(_SCORE_MAX, value))


def score_reflection(evidence: Mapping[str, Any]) -> dict:
    """Ask Jev for P(this turn is a high-quality execution).

    Returns:
        {"score": float in [0, 3], "reason": None}            on success
        {"score": None,    "reason": "<error code>"}         on any failure

    Raises:
        Never. All exceptions are caught and reported in `reason`.
    """
    # Lazy import: keep the import surface tiny for tests that mock helpers.jev.
    try:
        from helpers import jev
    except Exception as e:  # noqa: BLE001 — fail-closed catch-all
        LOG.warning("helpers.jev import failed: %s", e)
        return {"score": None, "reason": f"helpers_import_failed: {e}"}

    # Quick key check — never even call into jev if the key is missing.
    key = jev._cred_key() if hasattr(jev, "_cred_key") else None
    if not key:
        return {"score": None, "reason": "missing_key"}

    # Lazy SDK + Score primitive access (PEP 562 __getattr__ on jev).
    try:
        Score = jev.Score
    except AttributeError as e:
        return {"score": None, "reason": f"sdk_missing: {e}"}

    try:
        response = jev.system_one_safe(
            _state_text(evidence or {}),
            {
                "score": _build_score_question(Score, _SCORE_INSTRUCTIONS)
            },
        )
    except jev.JevUnavailable as e:
        LOG.warning("Jev unavailable: %s", e)
        return {"score": None, "reason": f"unavailable: {e}"}
    except ImportError as e:
        return {"score": None, "reason": f"sdk_missing: {e}"}
    except Exception as e:  # noqa: BLE001 — fail-closed catch-all
        LOG.warning("unexpected error from jev: %s", e)
        return {"score": None, "reason": f"unexpected: {type(e).__name__}: {e}"}

    answers = getattr(response, "answers", None) or {}
    answer = answers.get("score")
    if answer is None:
        return {"score": None, "reason": "missing_answer"}

    raw = getattr(answer, "score", None)
    try:
        value = float(raw) if raw is not None else None  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return {"score": None, "reason": "invalid_score_type"}

    if value is None or value != value:  # second check catches NaN
        return {"score": None, "reason": "invalid_score_type"}

    return {"score": _clamp(value), "reason": None}
