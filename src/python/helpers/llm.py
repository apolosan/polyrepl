"""pyrepl LLM helpers — token-aware compression (RF-97).

Compressed API:
  llm.estimate_tokens(text)        → approx token count (chars/4 heuristic)
  llm.chunk(text, max_tokens)       → list of chunks within token budget
  llm.pack(sections, max_tokens)    → fit as many sections as possible
  llm.truncate(text, max_tokens)    → text shortened to fit budget (word-aware)
  llm.head_tail_summary(text, n)     → (head, tail) — first n + last n words
"""
from __future__ import annotations
import re
from typing import Iterable


_CHARS_PER_TOKEN = 4  # RF-97 heuristic (matches RLM convention)


def estimate_tokens(text: str) -> int:
    return max(1, (len(text) + _CHARS_PER_TOKEN - 1) // _CHARS_PER_TOKEN)


def chunk(text: str, max_tokens: int, overlap_tokens: int = 0) -> list:
    """Split text into chunks of <= max_tokens. Word-boundary aware."""
    if max_tokens <= 0:
        return []
    max_chars = max_tokens * _CHARS_PER_TOKEN
    overlap_chars = overlap_tokens * _CHARS_PER_TOKEN
    chunks: list = []
    i = 0
    while i < len(text):
        end = min(i + max_chars, len(text))
        if end < len(text):
            # Try to break on a word boundary
            ws = text.rfind(" ", i, end)
            if ws > i + max_chars // 2:
                end = ws
        chunks.append(text[i:end])
        if end >= len(text):
            break
        i = end - overlap_chars if overlap_chars and end > overlap_chars else end
    return chunks


def pack(sections: Iterable, max_tokens: int) -> list:
    """Greedy fit sections into a token budget. Each section is a {name, text} dict."""
    out: list = []
    used = 0
    for s in sections:
        cost = estimate_tokens(s["text"])
        if used + cost > max_tokens:
            continue
        out.append(s)
        used += cost
    return out


def truncate(text: str, max_tokens: int) -> str:
    max_chars = max_tokens * _CHARS_PER_TOKEN
    if len(text) <= max_chars:
        return text
    truncated = text[: max_chars - 50]
    # cut at last space
    ws = truncated.rfind(" ")
    if ws > max_chars // 2:
        truncated = truncated[:ws]
    return truncated + f"… [+{len(text) - len(truncated)} chars cut]"


def head_tail_summary(text: str, n: int = 50) -> tuple:
    words = text.split()
    if len(words) <= n * 2:
        return (text, "")
    head = " ".join(words[:n])
    tail = " ".join(words[-n:])
    return (head, tail)


def find_import_block(source: str) -> str:
    """Extract all top-level import statements (saves tokens when summarizing a file)."""
    import re as _re
    pattern = _re.compile(r"^(?:from\s+\S+\s+import\s+\S+|\s*import\s+\S+.*)$", _re.MULTILINE)
    return "\n".join(pattern.findall(source))
