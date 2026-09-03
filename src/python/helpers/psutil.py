"""psutil helper pack — process / memory / disk inspection via psutil (Tier-1).

Used by the agent to manage the local machine:
  - check RAM consumption before saving large files
  - list or kill stuck processes
  - inspect disk usage
"""
from typing import Any, Dict, List

import psutil


def virtual_memory() -> Dict[str, Any]:
    """Return total/available/percent memory info (all values in bytes)."""
    vm = psutil.virtual_memory()
    return {
        "total": vm.total,
        "available": vm.available,
        "percent": vm.percent,
        "used": vm.used,
        "free": vm.free,
    }


def cpu_percent(interval: float = 0.1) -> float:
    """Return current CPU utilization as a percent."""
    return psutil.cpu_percent(interval=interval)


def disk_usage(path: str = "/") -> Dict[str, Any]:
    """Return disk usage stats for the given path (defaults to root)."""
    du = psutil.disk_usage(path)
    return {"total": du.total, "used": du.used, "free": du.free, "percent": du.percent}


def list_processes(attrs: List[str] = None) -> List[Dict[str, Any]]:
    """Snapshot of running processes. attrs filters process.as_dict() output."""
    pids = psutil.pids()[:200]  # cap to avoid huge output
    out = []
    for pid in pids:
        try:
            proc = psutil.Process(pid)
            d = proc.as_dict(attrs=attrs or ["pid", "name", "username", "status"])
            d["status"] = str(d.get("status", ""))
            out.append(d)
        except (psutil.NoSuchProcess, psutil.AccessDenied):
            continue
    return out


def kill_process(pid: int, *, force: bool = False) -> None:
    """Terminate a process by PID. Raises psutil.NoSuchProcess if not found."""
    proc = psutil.Process(pid)
    proc.kill() if force else proc.terminate()


def cpu_count(logical: bool = True) -> int:
    """Return the number of logical CPUs (or physical cores if logical=False)."""
    return psutil.cpu_count(logical=logical) or 1
