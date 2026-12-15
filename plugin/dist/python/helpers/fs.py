"""RF-87/88: fs helper pack (M3b3, plan §3.6).

Mirrors the Lua helpers.fs API:
  fs.read_file(path, opts?) -> (text, err)
  fs.write_file(path, text)  -> bool (reason on stderr)
  fs.write_file_checked(path, text) -> (bool, err)
  fs.exists(path)            -> bool
  fs.ls(dir)                -> list[str]
  fs.mkdir_p(dir)           -> True | raises

Returns (value, err) tuples per the Lua contract (no silent failures).
"""
from typing import List, Tuple
import os, sys, tempfile

def read_file(path: str, opts: dict = None) -> Tuple[str, str]:
    opts = opts or {}
    try:
        with open(path, "r", encoding=opts.get("encoding", "utf-8")) as f:
            data = f.read()
        return (data, None)
    except FileNotFoundError as e:
        return (None, f"ENOENT: {path}")
    except OSError as e:
        return (None, str(e))

def write_file(path: str, text: str) -> bool:
    """fs.write_file(path, text) -> bool. False on failure, never raises; the reason goes to stderr."""
    ok, err = write_file_checked(path, text)
    if not ok:
        print("fs.write_file: " + str(err), file=sys.stderr)
    return ok

def write_file_checked(path: str, text: str) -> Tuple[bool, str]:
    """fs.write_file_checked(path, text) -> (bool, err)

    Non-breaking sibling of write_file (P-05): reports failure as data instead of raising,
    so callers can branch on the tuple without changing write_file's historical bool contract.
    """
    try:
        parent = os.path.dirname(path) or "."
        mkdir_p(parent)
        with open(path, "w", encoding="utf-8") as fh:
            fh.write(text)
        return (True, None)
    except Exception as exc:  # noqa: BLE001 - the contract is to report, not to raise
        return (False, f"{type(exc).__name__}: {exc}")


def exists(path: str) -> bool:
    return os.path.exists(path)

def ls(dir: str) -> List[str]:
    try:
        return sorted(os.listdir(dir))
    except OSError:
        return []

def mkdir_p(dir: str) -> bool:
    if not dir:
        return True
    os.makedirs(dir, exist_ok=True)
    return True
