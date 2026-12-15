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
    "repository/working copy, recent failures or green results, open blockers, and anything that should "
    "change how the next action is chosen. Do NOT narrate the active runtime, kernel versions, library "
    "versions, or REPL/lua language: those are already reported in [ENV] and are NOT business context. "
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
        # RF-2012/RF-DENY (s7): never invite the sub-LLM to narrate runtime state.
        # Bare interpreter metadata stays because RF-2003 asserts the prompt carries it.
        "Language: %s." % meta.get("lang", "python"),
        "Turn: %s." % meta.get("turn", "?"),
    ]
    if meta.get("env_body"):
        parts.append("Runtime facts already reported by [ENV] (context only, do NOT repeat verbatim):\n%s"
                     % str(meta["env_body"])[:600])
    if context_general:
        parts.append("Rolling context so far:\n%s" % str(context_general)[:1200])
    return "\n".join(parts)


# TERM-level denylist: only the runtime span is removed, the surrounding domain prose survives
# (RF-2012/RF-DENY). Order matters — the narrower runtime forms run before the generic version form.
_REPL_DENYLIST_RE = [
    (re.compile(r"\bipykernel\b\s*[\d.]*", re.IGNORECASE), "ipykernel"),
    (re.compile(r"\bkernel\s+\d[\d.]*", re.IGNORECASE), "kernel version"),
    (re.compile(r"\bREPL\s+(?:python|lua|julia|lisp|sbcl|shell|bash|sh)\b", re.IGNORECASE), "REPL lang"),
    # Julia/SBCL surface parity: the language-qualified REPL span must go on every surface.
    (re.compile(r"\b(?:Julia|SBCL|Common\s+Lisp|Lisp)\s+REPL\b", re.IGNORECASE), "julia/lisp REPL"),
    (re.compile(r"\b(?:JULIAREPL|LISPREPL)\b", re.IGNORECASE), "julia/lisp repl tag"),
    # Shell surface parity (RF-SH-026): the shell REPL span/tag must go too.
    (re.compile(r"\b(?:Bash|POSIX\s+shell|Shell)\s+REPL\b", re.IGNORECASE), "shell REPL"),
    (re.compile(r"\bSHREPL\b", re.IGNORECASE), "shrepl"),
    (re.compile(r"\brepl process exited before sentinel\b", re.IGNORECASE), "shell sentinel"),
    # JS surface parity: the language-qualified REPL span must go on every surface.
    (re.compile(r"\bREPL\b[^.;!?\n]{0,28}?\b(?:JavaScript|JS|js|Node\.js|node|nodejs)\b", re.IGNORECASE), "REPL js lang"),
    (re.compile(r"\b(?:JavaScript|JS)\s+REPL\b", re.IGNORECASE), "js REPL"),
    (re.compile(r"\bJSREPL\b", re.IGNORECASE), "jsrepl"),
    (re.compile(r"\bNode\.js\b", re.IGNORECASE), "nodejs"),
    (re.compile(r"\bbridge\.mjs\b", re.IGNORECASE), "bridge"),
    (re.compile(r"\bnode(?:js)?\s+\d+\.\d+(?:\.\d+)*\b", re.IGNORECASE), "node version"),
    (re.compile(r"\bactive\s+REPL\s+language\s*:\s*\S+", re.IGNORECASE), "REPL language"),
    (re.compile(r"\b[A-Za-z_][A-Za-z0-9_]*\s+\d+\.\d+(?:\.\d+)?\b"), "lib version"),
]


def sanitize_for_domains(text) -> str:
    """TERM-level strip of REPL runtime info from a domain narrative. RF-2012/RF-DENY.

    Mirrors situation.sanitizeSituation(). Only the runtime spans are removed — dropping whole
    sentences (the earlier shape) destroyed domain prose whenever a request shared a sentence with
    a runtime token, which the s1 contract forbids. Caps the result at CAPTURE_CAP (s5) and returns
    "" when nothing but runtime info remains (s6). Never raises.
    """
    if not text:
        return ""
    body = str(text)
    for rx, _label in _REPL_DENYLIST_RE:
        body = rx.sub(" ", body)
    return re.sub(r"\s+", " ", body).strip()[:CAPTURE_CAP]


def normalize_capture(text) -> str:
    """Strip fences/control chars, trim, sanitize, cap at CAPTURE_CAP. Never raises (RNF-2003)."""
    if not text:
        return ""
    body = str(text)
    body = _FENCE_RE.sub("", body)
    body = _CTRL_RE.sub("", body)
    body = sanitize_for_domains(body)
    body = body.strip()
    return body[:CAPTURE_CAP]


def empty_capture(reason: str) -> dict:
    return {"text": "", "degraded": str(reason or "unknown"), "ok": False, "section": SECTION}


def build_record(text, turn_meta=None, locale="en-us") -> dict:
    meta = turn_meta or {}
    body = normalize_capture(text)
    return {"text": body, "locale": locale, "lang": meta.get("lang", "python"),
            "turn": meta.get("turn"), "ts": time.time(), "ok": bool(body), "section": SECTION}
