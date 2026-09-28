"""RF-2002 / RF-2003 / RF-2012 / RNF-2003: the [SITUATION]/[SITUACAO] capture contract.

DESIGN (explicit user instruction, 2026-09-26): the environment must be INTERPRETED by an
RLM/sub-LLM and rendered as NATURAL LANGUAGE, exactly like [CONTEXT] — NOT read from the existing
[ENV]/[AMBIENTE] section. The label [ENVIRONMENT] is ALREADY TAKEN by that pre-existing runtime
section (lang/versions/rep/libs), which MUST NOT be created, modified or replaced; the new
interpretive section is therefore named [SITUATION]/[SITUACAO]:

    [CONTEXT]   = interpretation of the ACTION  (feeds ACTION_UNIVERSE)
    [SITUATION] = interpretation of the EXECUTION ENVIRONMENT (feeds ENVIRONMENT_UNIVERSE)

The sub-LLM CALL itself lives in the TypeScript host (it owns the model registry, mirroring
`src/repl/context.ts`); this module owns the pure, testable half: the locale-aware prompt and the
normalisation of the answer (2000-char cap, fence/control-char stripping, degradation record).
"""
import re
import time

SECTION = "SITUATION"
CAPTURE_CAP = 2000
_FENCE_RE = re.compile(r"^\s*```.*$", re.MULTILINE)
_CTRL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")

_MISSION = (
    "SITUATION CAPTURE - interpret the EXECUTION ENVIRONMENT of the current turn and describe it in "
    "natural language, exactly as the [CONTEXT] section describes the action. Cover: the state of the "
    "repository/working copy, the active tooling and runtime, recent failures or green results, open "
    "blockers, and anything that should change how the next action is chosen. "
    "Answer with plain prose only: no code fences, no lists, at most {cap} characters."
)
_LOCALE_LINE = {
    "en-us": "Answer in American English.",
    "pt-br": "Answer in Portuguese (pt-br).",
}


def build_prompt(context_general=None, turn_meta=None, locale="en-us") -> str:
    """Locale-aware sub-LLM prompt for the [SITUATION] section (RF-2003)."""
    meta = turn_meta or {}
    parts = [
        _MISSION.format(cap=CAPTURE_CAP),
        _LOCALE_LINE.get(locale, _LOCALE_LINE["en-us"]),
        "Active REPL language: %s." % meta.get("lang", "python"),
        "Turn: %s." % meta.get("turn", "?"),
    ]
    if meta.get("env_body"):
        parts.append("Runtime facts already reported by [ENV] (context only, do NOT repeat verbatim):\n%s"
                     % str(meta["env_body"])[:600])
    if context_general:
        parts.append("Rolling context so far:\n%s" % str(context_general)[:1200])
    return "\n".join(parts)


def normalize_capture(text) -> str:
    """Strip fences/control chars, trim, cap at CAPTURE_CAP. Never raises (RNF-2003)."""
    if not text:
        return ""
    body = str(text)
    body = _FENCE_RE.sub("", body)
    body = _CTRL_RE.sub("", body)
    body = body.strip()
    return body[:CAPTURE_CAP]


def empty_capture(reason: str) -> dict:
    return {"text": "", "degraded": str(reason or "unknown"), "ok": False, "section": SECTION}


def build_record(text, turn_meta=None, locale="en-us") -> dict:
    meta = turn_meta or {}
    body = normalize_capture(text)
    return {"text": body, "locale": locale, "lang": meta.get("lang", "python"),
            "turn": meta.get("turn"), "ts": time.time(), "ok": bool(body), "section": SECTION}
