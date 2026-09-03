"""path helper pack — path manipulation via stdlib `os.path` + `pathlib`.

Layer 0: existing os.path wrappers (back-compat).
Layer 1: pathlib helpers (Path object factory, glob, exists, etc.).
"""
import os
import os.path as _ospath
from pathlib import Path as _Path
from typing import List, Union, Optional


# Layer 0: os.path-based functions (existing API)
def basename(p: str) -> str:
    return _ospath.basename(p)


def dirname(p: str) -> str:
    return _ospath.dirname(p)


def is_absolute(p: str) -> bool:
    return _ospath.isabs(p)


def join(*parts: str) -> str:
    return _ospath.join(*parts)


def resolve(p: str) -> str:
    return _ospath.abspath(p)


def root() -> str:
    return _ospath.abspath(os.sep)


# Layer 1: pathlib wrappers (LLM-friendly — fewer os.path foot-guns)
def Path(p: str) -> _Path:  # noqa: N802 — match pathlib idiom
    """Construct a pathlib.Path from a string. Use this instead of concatenating strings."""
    return _Path(p)


def exists(p) -> bool:
    """True if the path exists (file, dir, symlink, etc.)."""
    return _Path(p).exists()


def is_file(p) -> bool:
    """True if the path is a regular file."""
    return _Path(p).is_file()


def is_dir(p) -> bool:
    """True if the path is a directory."""
    return _Path(p).is_dir()


def parent(p) -> _Path:
    """Return the parent directory as a pathlib.Path."""
    return _Path(p).parent


def name(p) -> str:
    """Return the final path component (no directory)."""
    return _Path(p).name


def suffix(p) -> str:
    """Return the file extension including the leading dot (e.g., '.txt')."""
    return _Path(p).suffix


def glob(p, pattern: str) -> List[str]:
    """Glob under p for `pattern`. Returns matching paths as strings."""
    return [str(x) for x in _Path(p).glob(pattern)]


def read_text(p, encoding: str = "utf-8") -> str:
    """Read file as text. Returns "" if file doesn't exist (no exception)."""
    pp = _Path(p)
    if not pp.exists():
        return ""
    return pp.read_text(encoding=encoding)


def write_text(p, text: str, encoding: str = "utf-8") -> None:
    """Write text to file (creates parent dirs as needed)."""
    pp = _Path(p)
    pp.parent.mkdir(parents=True, exist_ok=True)
    pp.write_text(text, encoding=encoding)


# === Step 5 addition — recursive mkdir ===
def mkdir_p(p: str) -> bool:
    """Create directory `p` (and all parents) like `mkdir -p`. Returns True on success."""
    try:
        _Path(p).mkdir(parents=True, exist_ok=True)
        return True
    except Exception:
        return False
