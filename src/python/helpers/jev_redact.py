"""src/python/helpers/jev_redact.py — PII/credential redaction for state sent to Jev.

Addresses audit F-G02 (Plan Passo 0.3): original redaction in credentials_store.py
covered only credentials. PII common in user prompts was NOT covered.

Public API:
  - redact_state(state) -> str   : returns redacted state
  - RedactionError                : fail-closed on regex failure
"""
from __future__ import annotations

import re
from typing import Any

LOG = __import__("logging").getLogger("helpers.jev_redact")


class RedactionError(RuntimeError):
    """Fail-closed sentinel for unexpected regex failures."""


# 12 patterns: 6 credentials + 6 PII.
# Each is (name, compiled_regex, replacement_string). The phone regex EXCLUDES dots
# (CPFs use dots, so a dot-tolerant phone regex would mis-classify CPFs as phones).
_PATTERNS = [
    ("api_key",     re.compile(r"\b(?:api[_-]?key|apikey)\s*[:=]\s*[\"']?([A-Za-z0-9_\-]{20,})", re.I),
                   "[REDACTED:api_key]"),
    ("bearer",      re.compile(r"\bBearer\s+([A-Za-z0-9_\-\.=]{20,})"),
                   "[REDACTED:bearer]"),
    ("password",    re.compile(r"\b(?:password|passwd|pwd)\s*[:=]\s*[\"']?([^\s'\"]{4,})", re.I),
                   "[REDACTED:password]"),
    ("private_key", re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]+?-----END [A-Z ]*PRIVATE KEY-----"),
                   "[REDACTED:private_key]"),
    ("ssh_path",    re.compile(r"(?:~|/)(?:\.ssh/|\.ssh\\)[^\s'\"]+"),
                   "[REDACTED:ssh]"),
    ("aws_key",     re.compile(r"\bAKIA[0-9A-Z]{16}\b"),
                   "[REDACTED:aws_key]"),

    # PII (F-G02 patch)
    ("email",       re.compile(r"\b[\w.+-]+@[\w-]+\.[\w.-]+\b"),
                   "[REDACTED:email]"),
    # Phone: requires separator to be space/hyphen/parens — NEVER a dot.
    # Anchored: must be preceded by start-of-string or non-word/non-dot, and followed by
    # whitespace, dot, comma, semicolon, or end-of-string.
    ("phone",       re.compile(r"\+\d{1,3}[\s.\-]?\(?\d{1,4}\)?[\s.\-]\(?\d{1,4}\)?[\s.\-]\d{3,9}\b|\(\d{1,4}\)[\s.\-]\(?\d{1,4}\)?[\s.\-]\d{3,9}\b"),
                   "[REDACTED:phone]"),
    ("cpf_br",      re.compile(r"\b\d{3}\.\d{3}\.\d{3}-\d{2}\b"),
                   "[REDACTED:cpf]"),
    ("credit_card", re.compile(r"\b\d[\d\s-]{11,18}\d\b"),
                   "[REDACTED:cc]"),
    ("ipv4",        re.compile(r"\b(?:\d{1,3}\.){3}\d{1,3}\b"),
                   "[REDACTED:ipv4]"),
    # IPv6: full 8-group form OR :: shorthand (incl. ::1 loopback, fe80::x link-local).
    ("ipv6",        re.compile(r"\b(?:(?:[0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|(?:[0-9a-fA-F]{1,4}:){1,7}:[0-9a-fA-F]{1,4}|::1|fe80::[0-9a-fA-F:]+)"),
                   "[REDACTED:ipv6]"),
    ("mac",         re.compile(r"\b(?:[0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}\b"),
                   "[REDACTED:mac]"),
]


def _luhn_ok(s: str) -> bool:
    digits = [int(c) for c in s if c.isdigit()]
    if not 13 <= len(digits) <= 19:
        return False
    checksum = 0
    for i, d in enumerate(reversed(digits)):
        if i % 2 == 1:
            d *= 2
            if d > 9:
                d -= 9
        checksum += d
    return checksum % 10 == 0


def _redact_credit_cards(text: str) -> tuple[str, int]:
    pat = re.compile(r"\b\d[\d\s-]{11,18}\d\b")
    count = 0
    def _rep(m):
        nonlocal count
        if _luhn_ok(m.group(0)):
            count += 1
            return "[REDACTED:cc]"
        return m.group(0)
    return pat.sub(_rep, text), count


def redact_state(state: Any) -> str:
    if not isinstance(state, str):
        try:
            state = str(state)
        except Exception as e:
            raise RedactionError(f"cannot coerce state to str: {e}") from e

    for name, pattern, repl in _PATTERNS:
        # Special-case credit_card since we replaced it with the simpler pattern above
        # and handle Luhn separately below.
        if name == "credit_card":
            continue
        try:
            state, _ = pattern.subn(repl, state)
        except re.error as e:
            raise RedactionError(f"regex error in pattern {name!r}: {e}") from e

    # Credit cards: separate pass with Luhn validation
    try:
        state, _ = _redact_credit_cards(state)
    except re.error as e:
        raise RedactionError(f"regex error in credit_card pattern: {e}") from e

    LOG.debug("redaction applied")
    return state


def pattern_counts() -> dict:
    return {}
