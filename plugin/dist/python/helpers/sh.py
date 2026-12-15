"""sh helper pack (RF-87/88, M3b3, plan §3.6). Lua helpers.sh contract."""
import shutil
import subprocess

def run(cmd: str, timeout: int = 60) -> tuple:
    """Run a shell command. Returns (stdout, exit_code) per Lua sh.run contract."""
    try:
        r = subprocess.run(cmd, shell=True, capture_output=True, text=True, timeout=timeout)
        return (r.stdout + r.stderr, r.returncode)
    except subprocess.TimeoutExpired:
        return ("", 124)

def has(bin: str) -> bool:
    """Capability detection: True when the executable exists on PATH."""
    return shutil.which(str(bin)) is not None

def run_batch(items, timeout: int = 60) -> dict:
    """Run a batch of items returning {ok:[values], errors:[(i,item,err)]}."""
    out = {"ok": [], "errors": []}
    for i, it in enumerate(items):
        try:
            out["ok"].append(run(it, timeout))
        except Exception as e:
            out["errors"].append((i, it, str(e)))
    return out
