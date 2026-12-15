"""pyrepl pi-config helpers — read/write .pi/* project + global config (RF-97).

Compressed API:
  pi.project_config()     → parsed .pi/settings.json (project-local)
  pi.global_config()      → parsed ~/.pi/agent/settings.json
  pi.list_packages()      → names from packages[]
  (MCP is NATIVE since ADR-0024 — use mcp.servers() / mcp.call(); no helper pack.)
  pi.active_tools(pi)     → mirror of ExtensionAPI.getActiveTools()
  pi.session_info(pi)    → minimal snapshot of session state (cwd, model, agentVersion)
"""
from __future__ import annotations
import json
from pathlib import Path


def project_config(project_root: str = ".") -> dict:
    p = Path(project_root) / ".pi" / "settings.json"
    if not p.exists():
        return {}
    try:
        return json.loads(p.read_text())
    except Exception:
        return {}


def global_config() -> dict:
    p = Path.home() / ".pi" / "agent" / "settings.json"
    if not p.exists():
        return {}
    try:
        return json.loads(p.read_text())
    except Exception:
        return {}


def list_packages(project_root: str = ".") -> list:
    cfg = project_config(project_root)
    pkgs = cfg.get("packages", [])
    return [p.split("/")[-1] for p in pkgs if isinstance(p, str)]


def session_info(pi, project_root: str = ".") -> dict:
    """Build a minimal session snapshot from a live ExtensionAPI."""
    info = {"cwd": getattr(pi, "cwd", project_root)}
    model = getattr(pi, "model", None)
    if model is not None:
        info["model"] = getattr(model, "id", str(model))
    return info


def apply_env_overrides(pi, env: dict) -> int:
    """Set environment variables via the pi context (returns count of overrides applied)."""
    proc_env = getattr(pi, "env", None)
    if not isinstance(proc_env, dict):
        return 0
    n = 0
    for k, v in env.items():
        proc_env[k] = str(v)
        n += 1
    return n
