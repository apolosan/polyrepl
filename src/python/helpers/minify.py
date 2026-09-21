# src/python/helpers/minify.py
#
# RF-J3 + RF-J5: pure whitespace minification used by helpers/jev_score.py to compress
# the [INPUT]/[OUTPUT] content before sending it to the Jev (TypeSafe) telemetry payload.
# Saves tokens by collapsing blank lines and stripping trailing whitespace while
# preserving string literals verbatim (via stdlib `tokenize`) and indentation.
#
# Ported from /home/einar/Documentos/jev_tester/src/jev_tester/core/whitespace.py:minify_whitespace
# (R16 mitigation; pure function, no I/O, language-aware via stdlib tokenize).
#
# Design pattern: Pure Function (design-patterns MCP 2026-08-28).
# RNF-M3 invariant: no I/O, no global state, no side effects beyond the returned string.

from __future__ import annotations

import io
import tokenize
from typing import Final

_PLACEHOLDER_FMT: Final[str] = "\x00STR{i}\x00"


def _line_starts(source: str) -> list[int]:
    starts = [0]
    for i, ch in enumerate(source):
        if ch == "\n":
            starts.append(i + 1)
    return starts


def _pos_to_offset(
    starts: list[int], source: str, line: int, col: int
) -> int:
    if 1 <= line <= len(starts):
        return starts[line - 1] + col
    return len(source)


def _protect_strings(source: str) -> tuple[str, list[str]]:
    """Substitute every STRING token with an immutable placeholder.

    Fail-safe: if the source is syntactically invalid, returns (source, []).
    Fast path: a source without quotes has no strings, so tokenize (which dominates
    the cost, ~73% measured in 1k chars) is unnecessary.
    """
    if '"' not in source and "'" not in source:
        return source, []

    protected: list[str] = []
    try:
        tokens = list(tokenize.generate_tokens(io.StringIO(source).readline))
    except (tokenize.TokenError, IndentationError, SyntaxError, UnicodeDecodeError, ValueError):
        return source, []

    starts = _line_starts(source)
    parts: list[str] = []
    last = 0
    for tok in tokens:
        if tok.type == tokenize.STRING:
            start = _pos_to_offset(starts, source, tok.start[0], tok.start[1])
            end = _pos_to_offset(starts, source, tok.end[0], tok.end[1])
            parts.append(source[last:start])
            parts.append(_PLACEHOLDER_FMT.format(i=len(protected)))
            protected.append(source[start:end])
            last = end
    parts.append(source[last:])
    return "".join(parts), protected


def _restore_strings(masked: str, protected: list[str]) -> str:
    for i, original in enumerate(protected):
        masked = masked.replace(_PLACEHOLDER_FMT.format(i=i), original)
    return masked


def minify_whitespace(
    source: str,
    *,
    strip_trailing: bool = True,
    collapse_blank_lines: bool = True,
    preserve_indentation: bool = True,
) -> str:
    """Minify redundant whitespace while preserving semantics.

    Defaults:
    - strip_trailing: remove trailing whitespace per line.
    - collapse_blank_lines: collapse 2+ blank lines into 1.
    - preserve_indentation: keep leading whitespace verbatim.

    Strings are PROTECTED via stdlib `tokenize`.

    Raises:
        TypeError: if `source` is not a str.
    """
    if not isinstance(source, str):
        raise TypeError(
            f"source must be str, got {type(source).__name__}"
        )
    if not source:
        return source

    # 1. Protect strings.
    masked, protected = _protect_strings(source)

    # 2. Detect terminal newline (preserve at end).
    ends_with_newline = masked.endswith("\n")

    # 3. Process line by line.
    lines = masked.split("\n")
    if ends_with_newline and lines:
        lines = lines[:-1]

    out: list[str] = []
    blank_count = 0

    for line in lines:
        if not line.strip():
            blank_count += 1
            if collapse_blank_lines and blank_count > 1:
                continue
            out.append("")
            continue

        blank_count = 0
        stripped_leading = line.lstrip()
        head_len = len(line) - len(stripped_leading)
        head = line[:head_len] if preserve_indentation else ""
        tail = line[head_len:]

        if strip_trailing:
            tail = tail.rstrip()

        out.append(head + tail)

    result = "\n".join(out)
    if ends_with_newline:
        result += "\n"

    return _restore_strings(result, protected)


__all__ = ["minify_whitespace"]
