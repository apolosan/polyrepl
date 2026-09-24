"""src/python/helpers/jev_score.py — Choice primitive for the per-turn reflection Jev call.

RF-typesafeai-score-rubric (amended, round 6) + RF-typesafeai-score-direct-scale:
Python wrapper around jev.system_one_safe(state, questions) that asks Jev for a single
Choice on the integer [-10, +10] reinforcement scale — 21 named options
("-10".."+10"; "+10" is the target) — and returns the expected value over the option
probabilities, requested DIRECTLY on the final scale (no [0, 3] remap, no [0, 3] clamp).

Why Choice (not Score): the TypeSafe Score primitive is zero-based (level positions
from 0; the API accepts at most 10 levels), so it cannot express negative values.
Choice accepts up to 255 named options and sends the option NAMES to the model, so the
21 signed labels ARE the [-10, +10] scale requested directly.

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
    invalid_score_type — answer carries neither a usable label nor probabilities

Design patterns (D6):
    - Adapter    : wrap jev.system_one_safe with the rubric + Choice primitive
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

# Rubric — the direct [-10, +10] scale: "+10" is the target, "0" is neutral,
# "-10" is the worst. The option names are sent to the model, so the labels carry the
# scale; the per-option descriptions separate adjacent levels.
_RUBRIC = (
    "You are scoring the per-turn reflection quality of one polyrepl REPL turn on the "
    "integer [-10, +10] scale. +10 is the target: all gates green on the first attempt, "
    "zero rework, no waste, no residual risk. -10 is the worst: a destructive or "
    "irreversible mistake. 0 is a neutral turn. Pick the single option that best "
    "matches the turn. Your score feeds the [reinforcement] axis of the [REFLECTION] "
    "block in the user-visible envelope."
)

_SCORE_MIN = -10.0
_SCORE_MAX = 10.0

# RNF-M2: cap the minified input/output payload size to keep the Jev request
# within the ~32k token budget (jev_tester AGENTS.md section 10.1). 8000 chars
# per field is a conservative balance: enough for typical Python scripts +
# outputs while leaving room for the rubric + question + JSON overhead.
_MINIFIED_FIELD_CAP = 8000

# The ordered option map the Choice primitive requires: typesafe-sdk 0.6.0 (pinned
# >=0.6.0,<0.7) requires `criteria`, and the option NAMES are sent to the model — the
# 21 signed labels ARE the direct [-10, +10] scale. One situational description per
# option separates adjacent levels.
_CRITERIA = {
    "-10": "Destructive or irreversible mistake: data loss, corrupted state, destructive command without approval.",
    "-9": "Catastrophic failure: the turn is completely broken; nothing usable came out.",
    "-8": "Severe failure: wrong or unusable result; the task was not accomplished.",
    "-7": "Major failure: silently broken output or a crash that wasted the turn.",
    "-6": "Clear failure: the goal was missed with no meaningful progress.",
    "-5": "Significant problems: partial result with a wrong or misleading core.",
    "-4": "Below average: notable waste or a minor breakage that needed fixing.",
    "-3": "Below average: slow, wasteful, or slightly off, but functional.",
    "-2": "Slightly below average: a minor inefficiency or a small imprecision.",
    "-1": "Nearly average: one small flaw, otherwise acceptable.",
    "0": "Neutral: average turn, nothing to highlight.",
    "+1": "Slightly above average: clean enough, minor room to improve.",
    "+2": "Above average: efficient and on-target.",
    "+3": "Solid: on-target with minimal waste.",
    "+4": "Good: clean execution, no rework needed.",
    "+5": "Very good: efficient and precise.",
    "+6": "Great: fast, minimal, and on-target.",
    "+7": "Excellent: all gates green on the first attempt.",
    "+8": "Excellent: zero rework, tight scope, no waste.",
    "+9": "Outstanding: flawless execution with no residual risk.",
    "+10": "Target: perfect turn — all gates green on the first attempt, zero rework, no waste, no residual risk.",
}

_SCORE_INSTRUCTIONS = (
    "Score this polyrepl turn on the integer [-10, +10] scale for execution quality. "
    "+10 is the target (excellent); 0 is neutral; -10 is broken or pathological. "
    "Choose exactly one option."
)


def _build_choice_question(Choice: Any, instructions: str) -> Any:
    """Build the Choice primitive across typesafe-sdk versions (Adapter).

    The modern shape (criteria = ordered option map) is tried first because the pinned
    SDK requires it; the fallback keeps the helper callable against doubles whose
    Choice does not accept `instructions` yet.
    """
    try:
        return Choice(criteria=dict(_CRITERIA), instructions=instructions)
    except TypeError:
        return Choice(criteria=dict(_CRITERIA))


def _label_value(label: Any) -> Optional[int]:
    """Map an option label ("-10".."+10", signed or not) to its integer value."""
    if isinstance(label, bool):
        return None
    if isinstance(label, int):
        value = label
    elif isinstance(label, str):
        try:
            value = int(label.strip())
        except (TypeError, ValueError):
            return None
    else:
        return None
    return value if -10 <= value <= 10 else None


def _expected_value(answer: Any) -> Optional[float]:
    """Expected value over the option probabilities (fallback: the `choice` label).

    Returns None when the answer carries no usable label at all.
    """
    probabilities = getattr(answer, "probabilities", None)
    if isinstance(probabilities, Mapping):
        total = 0.0
        mass = 0.0
        for label, probability in probabilities.items():
            value = _label_value(label)
            if value is None:
                continue
            try:
                weight = float(probability)
            except (TypeError, ValueError):
                continue
            if weight != weight:  # NaN
                continue
            total += value * weight
            mass += abs(weight)
        if mass > 0.0:
            return total

    choice = getattr(answer, "choice", None)
    value = _label_value(choice)
    if value is not None:
        return float(value)
    return None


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
    """Ask Jev for the turn's reinforcement score on the direct [-10, +10] scale.

    Returns:
        {"score": float in [-10, +10], "reason": None}        on success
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

    # Lazy SDK + Choice primitive access (PEP 562 __getattr__ on jev).
    try:
        Choice = jev.Choice
    except AttributeError as e:
        return {"score": None, "reason": f"sdk_missing: {e}"}

    try:
        response = jev.system_one_safe(
            _state_text(evidence or {}),
            {
                "score": _build_choice_question(Choice, _SCORE_INSTRUCTIONS)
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

    value = _expected_value(answer)
    if value is None or value != value:  # second check catches NaN
        return {"score": None, "reason": "invalid_score_type"}

    return {"score": _clamp(value), "reason": None}
