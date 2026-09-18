"""src/python/helpers/jev_gate.py -- B.3 anomaly Noul for the reflection gate.

Plan §6 Passo 2.1: before the per-turn reflection sub-LLM call, ask Jev ONE Noul:
"does this turn contain anomalies worth analyzing?".

Owns no policy: the threshold (Jev-chosen default 0.35), the deterministic
fast-paths and the fail-open rule live in `src/repl/reflection_jev_gate.ts`,
where they are tested. This module only speaks to Jev and normalizes the answer.

API:
    anomaly(evidence: dict) -> {"noul": float}

Failure mode: `helpers.jev.JevUnavailable` propagates; the caller fails OPEN
(still runs the reflection sub-LLM) per Jev round-1 guidance (noul=0.78).
"""
from __future__ import annotations

import json
from typing import Any, Mapping

from helpers import jev

# Only the signals Jev ranked as carrying information (round 1, real API):
# ok_false 2.02, duration 1.14, error_text 0.71, empty_output 0.69,
# truncation 0.36, retry 0.10. The weak ones are still passed so the model can
# weigh context, but the rubric is driven by the strong ones.
_RUBRIC = (
    "An anomalous turn is one where the analyst would plausibly learn something: an "
    "execution failure, an unexpected or degraded result, output that had to be "
    "truncated, or an unusually expensive turn. A routine successful turn that "
    "printed what was asked is NOT anomalous."
)


def _state_text(evidence: Mapping[str, Any]) -> str:
    """Render the compact evidence block handed to Jev."""
    facts = {
        "turn_ok": bool(evidence.get("ok", True)),
        "error_text": str(evidence.get("error") or "")[:400],
        "duration_ms": evidence.get("durationMs"),
        "output_chars": evidence.get("outputChars"),
        "output_truncated": bool(evidence.get("outputTruncated", False)),
        "script_chars": evidence.get("scriptChars"),
        "retry_attempts": evidence.get("retryAttempts", 0),
    }
    return f"{_RUBRIC}\n\nTURN EVIDENCE (JSON):\n{json.dumps(facts, ensure_ascii=False)}"


def anomaly(evidence: Mapping[str, Any]) -> dict:
    """Ask Jev for P(this turn is worth analyzing).

    Returns:
        {"noul": float in [0, 1]}

    Raises:
        helpers.jev.JevUnavailable: when Jev cannot be reached (caller fails open).
    """
    response = jev.system_one_safe(
        _state_text(evidence or {}),
        {
            "anomaly": jev.Noul(
                instructions=(
                    "Does this turn contain anomalies worth analyzing by the execution-"
                    "reflection analyst? Answer yes only if the evidence shows something "
                    "the analyst would learn from."
                )
            )
        },
    )
    answer = response.answers["anomaly"]
    try:
        value = float(getattr(answer, "noul", 0.0) or 0.0)
    except (TypeError, ValueError):
        value = 0.0
    return {"noul": max(0.0, min(1.0, value))}
