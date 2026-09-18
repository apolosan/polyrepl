"""src/python/helpers/jev_escalate.py -- B.5 escalation Noul (Plan §6 Passo 2.2).

One question for the escalation decision: "is the deterministic telemetry line
sufficient to explain this turn, or does the [REFLECTION] block need the
sub-LLM prose?".

Bands and fail-open policy live in `src/repl/reflection_jev_escalate.ts`
(Jev-chosen: 0.85 / 0.50, fallback "subllm").

API:
    heuristic_sufficient(evidence: dict) -> {"noul": float}
"""
from __future__ import annotations

import json
from typing import Any, Mapping

from helpers import jev

_RUBRIC = (
    "The deterministic telemetry line reports only what the code measured: outcome, "
    "duration, output size, truncation. It is SUFFICIENT when the turn is fully "
    "explained by those numbers. It is NOT sufficient when the user would need prose "
    "to understand what happened (an unusual failure shape, a misleading success, "
    "degraded or truncated results, an unexpected interaction)."
)


def _state_text(evidence: Mapping[str, Any]) -> str:
    facts = {
        "turn_ok": bool(evidence.get("ok", True)),
        "error_text": str(evidence.get("error") or "")[:400],
        "duration_ms": evidence.get("durationMs"),
        "output_chars": evidence.get("outputChars"),
        "output_truncated": bool(evidence.get("outputTruncated", False)),
        "anomaly_probability": evidence.get("gateNoul"),
    }
    return f"{_RUBRIC}\n\nTURN EVIDENCE (JSON):\n{json.dumps(facts, ensure_ascii=False)}"


def heuristic_sufficient(evidence: Mapping[str, Any]) -> dict:
    """P(the telemetry line alone explains this turn).

    Returns:
        {"noul": float in [0, 1]}

    Raises:
        helpers.jev.JevUnavailable: when Jev cannot be reached (caller keeps the prose).
    """
    response = jev.system_one_safe(
        _state_text(evidence or {}),
        {
            "sufficient": jev.Noul(
                instructions=(
                    "Is the deterministic telemetry line sufficient to explain this turn to "
                    "the user, without the sub-LLM prose analysis?"
                )
            )
        },
    )
    answer = response.answers["sufficient"]
    try:
        value = float(getattr(answer, "noul", 0.0) or 0.0)
    except (TypeError, ValueError):
        value = 0.0
    return {"noul": max(0.0, min(1.0, value))}
