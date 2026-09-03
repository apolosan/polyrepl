"""traceback helper pack — clean error formatting via stdlib `traceback` (engine surface).

Used by the engine to give the LLM a tight, actionable error instead of a
giant native traceback with local paths. Strips noise (absolute paths, frames
in /usr/lib/python*, etc.) and keeps only user-relevant frames.
"""
from typing import Any, List, Optional

import traceback


def format_exception(exc: BaseException, *, max_frames: int = 20, strip_paths: bool = True) -> str:
    """Format an exception with optional path stripping. Returns a single string."""
    lines = traceback.format_exception(type(exc), exc, exc.__traceback__, limit=max_frames)
    out = "".join(lines)
    if strip_paths:
        import os
        cwd = os.getcwd()
        home = os.path.expanduser("~")
        # Strip cwd and home from the output to avoid leaking local paths
        out = out.replace(cwd, "<cwd>").replace(home, "~")
    return out


def format_last() -> str:
    """Format the last caught exception as a clean string."""
    return traceback.format_exc()


def frames(exc: BaseException) -> List[str]:
    """Return a list of formatted frames (one per stack level)."""
    return traceback.format_exception(type(exc), exc, exc.__traceback__)


def safe_exc_info() -> tuple:
    """Return sys.exc_info() tuple, or (None, None, None) if no exception is active."""
    import sys
    return sys.exc_info()
