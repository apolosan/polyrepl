"""shell helper pack (RF-4xx) — system commands via plumbum + sh package.

Layer 0: `plumbum` for ergonomic subprocess (`local[args]`).
Layer 1: `sh` package for Pythonic native commands (`sh.ls("-l")`, `sh.git("status")`).
"""
from typing import List, Tuple

# Layer 0: plumbum (always available — Tier-1)
import plumbum

def cmd(argv: List[str]) -> str:
    """Run a command and return stdout. Uses plumbum local[argv[0]](argv[1:])."""
    binary = plumbum.local[argv[0]]
    return binary[argv[1:]]()

def run(argv: List[str], timeout: int = 60) -> Tuple[str, int]:
    """Run with timeout; returns (stdout, exit_code). Never raises."""
    import subprocess
    try:
        result = subprocess.run(argv, capture_output=True, text=True, timeout=timeout)
        return result.stdout, result.returncode
    except subprocess.TimeoutExpired:
        return "", 124

def run_batch(items: List[List[str]], timeout: int = 60) -> dict:
    """Run a batch of commands; returns {"ok": [...], "errors": [(i, item, err), ...]}."""
    ok, errors = [], []
    for i, item in enumerate(items):
        try:
            stdout, code = run(item, timeout=timeout)
            if code == 0:
                ok.append({"i": i, "item": item, "stdout": stdout, "code": code})
            else:
                errors.append((i, item, f"exit {code}: {stdout[:200]}"))
        except Exception as e:
            errors.append((i, item, f"{type(e).__name__}: {e}"))
    return {"ok": ok, "errors": errors}

# Layer 1: sh package (Tier-1, lazy import for fast path)
def sh_command(name: str):
    """Return a `sh.<name>` callable for Pythonic command execution (e.g., sh_command("ls") == sh.ls)."""
    import sh  # type: ignore
    return getattr(sh, name)

def sh_ls(*args: str) -> str:
    """Convenience: sh.ls("-l"). Returns stdout."""
    import sh  # type: ignore
    return str(sh.ls(*args))

def sh_git(*args: str) -> str:
    """Convenience: sh.git("status"). Returns stdout."""
    import sh  # type: ignore
    return str(sh.git(*args))
