"""src/python/helpers/jev_planner.py -- I.1 prompt -> helper sequence planner (Plan §6 Passo 3.1).

Design fixed with Jev on the real API (AGENT_STATE.typesafe_jev_passo31_design,
request req_01a0b296578b77e48807f06104fb8987):
  * output = an ORDERED list of {name, why} calls            (Choice, conf 0.99)
  * strictly ADVISORY, never executed                        (Noul 0.93)
  * unknown names are filtered out AND reported              (Choice, conf 0.47)
  * worth shipping                                           (Noul 0.72)
  * granularity: "dynamic" came back at conf 0.29, so the code keeps the
    behaviour dynamic but bounded by MAX_STEPS (an unbounded plan is a token
    hazard, and the low-confidence answer does not justify removing the cap).

Shape of the work split (this is the "find and judge evidence" pattern):
  1. CODE narrows the catalog lexically -- deterministic, cheap, testable.
  2. JEV picks the best next call per step from those candidates (one call).
  3. CODE post-filters: unknown names are dropped and reported (`dropped`),
     duplicates collapse, and the plan is capped at `max_steps`.
  The `why` never comes from the model: it is the helper's own docstring line,
  so the explanation cannot be invented either.

Nothing here executes a helper. The agent reads the plan and decides.
"""
from __future__ import annotations

import json
import re
from typing import Any, Mapping, Sequence

from helpers import jev

MAX_STEPS = 5
CANDIDATE_LIMIT = 20
# Ask a couple of extra questions beyond the output cap: a duplicate suggestion or
# a dropped invented name must consume a QUESTION, not a plan slot. The plan itself
# is still hard-capped at `max_steps` (see `plan()`).
QUESTION_SLACK = 2
_MIN_TOKEN = 4

_WORD_SPLIT = re.compile(r"[^a-z0-9_]+")


def _tokens(text: str) -> set[str]:
    """Lowercase alphanumeric tokens worth matching on (len >= 4)."""
    return {t for t in _WORD_SPLIT.split(str(text).lower()) if len(t) >= _MIN_TOKEN}


def _entry_name(entry: Any) -> str:
    if isinstance(entry, Mapping):
        return str(entry.get("name") or "").strip()
    return str(entry or "").strip()


def _entry_doc(entry: Any) -> str:
    if isinstance(entry, Mapping):
        return str(entry.get("doc") or entry.get("description") or "").strip()
    return ""


def rank_candidates(prompt: str, catalog: Sequence[Any], limit: int = CANDIDATE_LIMIT) -> list[str]:
    """Lexically rank catalog entries against the prompt (deterministic retrieval).

    A prompt token matches an entry when it appears as a whole word inside the
    entry's name or docstring. Entries with no overlap are dropped: a helper the
    prompt never mentions is not evidence.
    """
    prompt_tokens = _tokens(prompt)
    if not prompt_tokens or not catalog:
        return []

    scored: list[tuple[int, int, str]] = []
    for index, entry in enumerate(catalog):
        name = _entry_name(entry)
        if not name:
            continue
        haystack = f"{name} {_entry_doc(entry)}".lower()
        haystack_tokens = _tokens(haystack.replace(".", " ").replace("_", " "))
        score = sum(len(tok) for tok in prompt_tokens & haystack_tokens)
        if score > 0:
            scored.append((-score, index, name))

    scored.sort()
    return [name for _, _, name in scored[: max(0, limit)]]


def _state_text(prompt: str, candidates: Sequence[str], context: Mapping[str, Any] | None) -> str:
    """Render the planner state: the prompt, the candidate helpers, and (when given)
    the AGENT_STATE memories that supply project context to Jev."""
    parts = [
        "USER PROMPT:",
        str(prompt).strip()[:2000],
        "",
        "CANDIDATE HELPER CALLS (these are the ONLY valid names):",
        *[f"- {name}" for name in candidates],
    ]
    if context:
        parts += ["", "PROJECT CONTEXT (from AGENT_STATE):",
                  json.dumps(context, ensure_ascii=False)[:2000]]
    return "\n".join(parts)


def _questions(candidates: Sequence[str], question_count: int) -> dict:
    """One Choice per step: which helper call is the best next move?"""
    options = {name: name for name in candidates}
    questions = {}
    for step in range(1, question_count + 1):
        questions[f"step_{step}"] = jev.Choice(
            instructions=(
                f"Which helper call is the best step {step} for this prompt? "
                "Prefer the earliest useful call. If no remaining helper is useful, "
                "pick the option 'none'."
            ),
            criteria={**options, "none": "no further helper call is useful"},
        )
    return questions


def plan(
    prompt: str,
    catalog: Sequence[Any],
    context: Mapping[str, Any] | None = None,
    max_steps: int = MAX_STEPS,
) -> dict:
    """Produce an advisory, ordered helper plan for `prompt`.

    Returns:
        {"steps": [{"name": str, "why": str}], "dropped": [str], "candidates": int}

    Raises:
        helpers.jev.JevUnavailable: if Jev is unavailable (caller degrades).
    """
    catalog = list(catalog or [])
    docs = {_entry_name(e): _entry_doc(e) for e in catalog if _entry_name(e)}
    candidates = rank_candidates(prompt, catalog)
    if not candidates or max_steps <= 0:
        return {"steps": [], "dropped": [], "candidates": len(candidates)}

    question_count = max_steps + QUESTION_SLACK
    response = jev.system_one_safe(
        _state_text(prompt, candidates, context),
        _questions(candidates, question_count),
    )

    steps: list[dict] = []
    dropped: list[str] = []
    seen: set[str] = set()
    for step in range(1, question_count + 1):
        if len(steps) >= max_steps:
            break  # the PLAN is capped; the scan is not
        answer = response.answers.get(f"step_{step}")
        choice = str(getattr(answer, "choice", "") or "").strip()
        if not choice or choice == "none":
            continue
        if choice in seen:
            continue
        if choice not in docs:
            # The model invented a name: never show it, but never hide the event.
            dropped.append(choice)
            continue
        seen.add(choice)
        steps.append({"name": choice, "why": docs.get(choice, "")})

    return {"steps": steps, "dropped": dropped, "candidates": len(candidates)}
