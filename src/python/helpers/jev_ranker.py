"""src/python/helpers/jev_ranker.py — Speculative fan-out pre-router (Plan §6 Passo 1.1).

Jev is used to RANK candidate strategies BEFORE the orchestrator dispatches
subagents (per RF-162 cap of 2 concurrent subagents). The top-N candidates
(by Jev's predicted likelihood-of-success score) are forwarded to dispatch;
the rest is logged in journal.ts as `sub_llm_skipped` and not spawned.

API:
  - rank(candidates, top_n=2) -> list   : scores each candidate with Jev Score,
                                          sorts desc, returns top-N in original order.
  - JevUnavailable propagates from helpers.jev (caller decides fallback).

Jev pattern used (per Plan F.1):
  - One Score per candidate (multiple Score questions in one call)
  - Score criteria: 0=unlikely, 1=may, 2=very likely
  - Sort candidates by score desc, ties broken by original index (stable)
"""
from __future__ import annotations

from typing import Any, Optional

from helpers import jev


def rank_indices(
    candidates: list[dict[str, Any]],
    top_n: int = 2,
    max_chars_per_candidate: int = 80,
) -> list[int]:
    """Like `rank()`, but returns the POSITIONS of the best candidates.

    The index protocol is what crosses process/JSON boundaries: dicts lose object
    identity through JSON, indices never do. `src/rlm/jev_pre_router.ts` consumes
    this form and maps the positions back to the original subtask references.

    Returns:
        Positions (ascending relevance) of the top-N candidates. Ties are broken
        by the original position, so the ordering is deterministic.

    Raises:
        helpers.jev.JevUnavailable: if Jev is unavailable.
    """
    if not candidates or len(candidates) <= top_n:
        return list(range(len(candidates)))

    lines: list[str] = []
    for i, c in enumerate(candidates):
        intent = str(c.get("intent", "?"))[:max_chars_per_candidate]
        lines.append(f"{i}. {intent}")
    state = "Candidate strategies (rank by likelihood of success):\n" + "\n".join(lines)

    questions: dict[str, Any] = {}
    for i, c in enumerate(candidates):
        intent = str(c.get("intent", "?"))[:max_chars_per_candidate]
        questions[f"score_{i}"] = jev.Score(
            instructions=f"Score candidate {i}: {intent}",
            criteria=[
                "0 = unlikely to succeed",
                "1 = may succeed",
                "2 = very likely to succeed",
            ],
        )

    resp = jev.system_one_safe(state, questions)

    scored: list[tuple[float, int]] = []
    for i, _ in enumerate(candidates):
        try:
            ans = resp.answers[f"score_{i}"]
        except (KeyError, AttributeError) as e:
            raise jev.JevUnavailable(f"missing answers[score_{i}]: {e}") from e
        score = getattr(ans, "score", None)
        if score is None:
            raise jev.JevUnavailable(f"answer score_{i} has no .score attribute")
        scored.append((float(score), i))

    # Sort by score desc, then original position asc (stable, deterministic).
    scored.sort(key=lambda t: (-t[0], t[1]))
    return [i for _, i in scored[:top_n]]


def rank(
    candidates: list[dict[str, Any]],
    top_n: int = 2,
    max_chars_per_candidate: int = 80,
) -> list[dict[str, Any]]:
    """Score each candidate via Jev and return the top-N in original order.

    Args:
        candidates: list of candidate dicts (each must have an "intent" key).
        top_n: number of top candidates to return (default 2 per RF-162).
        max_chars_per_candidate: truncate each intent to this many chars.

    Returns:
        Sub-list of `candidates` (length min(top_n, len(candidates))), ordered by
        original index (stable sort — ties broken by original position).

    Raises:
        helpers.jev.JevUnavailable: if Jev is unavailable (caller falls back to top-N by index).
    """
    if not candidates:
        return []
    if len(candidates) <= top_n:
        return list(candidates)  # all fit; return in original order

    positions = rank_indices(candidates, top_n, max_chars_per_candidate)
    return [candidates[i] for i in positions]
