"""src/python/helpers/jev_citation.py - F.3 citation verdict helper (Plan Passo 1.5).

Thin wrapper over `helpers.jev` that asks the SINGLE question the citation checker
needs: "given this claim and these source chunks, is the claim verified?".

It deliberately owns no policy: the threshold (>= 0.6), the chunk ranking and the
fail-open behavior live in `src/rlm/citation_check.ts`, which is where the policy
is tested. This module only speaks to Jev and normalizes the answer.

API:
    choose(claim, chunks) -> {"choice": str, "confidence": float}

Failure mode: `helpers.jev.JevUnavailable` propagates to the caller, which turns
it into `status="pending"` (fail-open — a claim is never marked wrong without Jev).
"""
from __future__ import annotations

from typing import Any, Sequence

from helpers import jev

VERDICTS = ("verified", "partial", "unverifiable", "wrong")
MAX_CHUNK_CHARS = 1500
MAX_CHUNKS = 3


def _state_text(claim: str, chunks: Sequence[str]) -> str:
    """Render the evidence block handed to Jev (bounded, one chunk per section)."""
    parts = [f"CLAIM:\n{claim.strip()}\n", "SOURCE CHUNKS:"]
    for i, chunk in enumerate(chunks[:MAX_CHUNKS]):
        body = str(chunk)[:MAX_CHUNK_CHARS]
        parts.append(f"[chunk {i}]\n{body}")
    return "\n".join(parts)


def choose(claim: str, chunks: Sequence[str]) -> dict:
    """Ask Jev for the verdict on `claim` given `chunks`.

    Returns:
        {"choice": one of VERDICTS, "confidence": float in [0, 1]}

    Raises:
        helpers.jev.JevUnavailable: when Jev cannot be reached (caller fails open).
    """
    state = _state_text(claim, chunks)
    questions: dict[str, Any] = {
        "verdict": jev.Choice(
            instructions="Decide whether the CLAIM is supported by the SOURCE CHUNKS.",
            criteria={
                "verified": "the chunks state the claim explicitly and fully",
                "partial": "the chunks support part of the claim, or state it incompletely",
                "unverifiable": "the chunks do not contain enough information to decide",
                "wrong": "the chunks contradict the claim",
            },
        )
    }
    resp = jev.system_one_safe(state, questions)
    answer = resp.answers["verdict"]
    choice = str(getattr(answer, "choice", "") or "").strip().lower()
    if choice not in VERDICTS:
        choice = "unverifiable"
    try:
        confidence = float(getattr(answer, "confidence", 0.0) or 0.0)
    except (TypeError, ValueError):
        confidence = 0.0
    return {"choice": choice, "confidence": max(0.0, min(1.0, confidence))}
