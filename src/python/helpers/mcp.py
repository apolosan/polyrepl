"""pyrepl MCP integration helpers (RF-97, M3c-extension).

Read MCP server configurations from:
  - project-local: .pi/mcp.json
  - user-global:   ~/.pi/agent/mcp.json

Spawn stdio MCP servers, send JSON-RPC 2.0 requests, and return parsed responses.
The pi MCP server protocol is JSON-RPC 2.0 with Content-Length framed headers
(stdout) and newline-delimited JSON on stdin. We reuse the existing TS-side
`mcp.call` / `mcp.tools` helpers via a one-shot node bridge (`src/lua/mcp-bridge.mjs`
and the Python mirror in `src/python/helpers/mcp.py`).
"""
from __future__ import annotations
import json
import os
import subprocess
from pathlib import Path
from typing import Any


def _read_mcp_json(project_root: str = ".") -> dict:
    """Merge project + global MCP config (project wins on key collision)."""
    candidates = [
        Path(project_root) / ".pi" / "mcp.json",
        Path.home() / ".pi" / "agent" / "mcp.json",
    ]
    out: dict = {"mcpServers": {}}
    for c in candidates:
        if not c.exists():
            continue
        try:
            data = json.loads(c.read_text())
        except Exception:
            continue
        servers = data.get("mcpServers", {})
        for name, conf in servers.items():
            out["mcpServers"][name] = conf
    return out


def servers(project_root: str = ".") -> list:
    """List configured MCP servers (project + global). Returns [{name, command, args, transport}]."""
    cfg = _read_mcp_json(project_root)
    out = []
    for name, conf in cfg.get("mcpServers", {}).items():
        cmd = conf.get("command", "")
        args = conf.get("args", [])
        transport = conf.get("type", "stdio")
        out.append({"name": name, "command": cmd, "args": args, "transport": transport})
    return out


def _spawn_oneshot(server_name: str, request: dict, project_root: str = ".") -> dict:
    """Spawn a stdio MCP server, send one JSON-RPC request, return the parsed response.

    Uses --bun <server> or `node <server>` as a bootstrap heuristic; the actual
    invocation pattern is taken from .pi/mcp.json verbatim.
    """
    cfg = _read_mcp_json(project_root).get("mcpServers", {}).get(server_name)
    if cfg is None:
        return {"error": f"unknown MCP server: {server_name}"}
    cmd = cfg.get("command", "")
    args = cfg.get("args", [])
    env = dict(os.environ)
    env.update(cfg.get("env", {}))
    argv = [cmd] + list(args)
    body = json.dumps(request)
    framed = ("Content-Length: " + str(len(body)) + chr(13) + chr(10) + chr(13) + chr(10) + body).encode("utf-8")
    try:
        proc = subprocess.run(
            argv,
            input=framed,
            capture_output=True,
            timeout=10,
            env=env,
            cwd=project_root,
        )
    except FileNotFoundError as e:
        return {"error": f"server binary not found: {e}"}
    except subprocess.TimeoutExpired:
        return {"error": "MCP server timed out (>10s)"}
    # Parse Content-Length framed response(s)
    out = proc.stdout
    result: dict = {}
    while out:
        # Find header terminator
        sep = out.find(b"\r\n\r\n")
        if sep < 0:
            break
        try:
            header = out[:sep].decode("utf-8", errors="replace")
            length_str = next(
                (line.split(":", 1)[1].strip() for line in header.splitlines() if line.lower().startswith("content-length")),
                "0",
            )
            length = int(length_str)
            body_start = sep + 4
            body = out[body_start : body_start + length]
            result = json.loads(body.decode("utf-8", errors="replace"))
            out = out[body_start + length :]
        except Exception as e:
            result = {"error": f"parse failed: {e}", "raw": out[:200].decode("utf-8", errors="replace")}
            break
    return result or {"error": "no response", "stderr": proc.stderr.decode("utf-8", errors="replace")[:200]}


def tools(server_name: str, project_root: str = ".") -> list:
    """List tools of an MCP server via JSON-RPC `tools/list`."""
    resp = _spawn_oneshot(
        server_name,
        {"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}},
        project_root,
    )
    if "error" in resp:
        return [{"error": resp["error"]}]
    return resp.get("result", {}).get("tools", [])


def call(server_name: str, tool_name: str, arguments: dict | None = None,
        project_root: str = ".") -> dict:
    """Call a tool on a stdio MCP server. Returns the parsed JSON-RPC result."""
    resp = _spawn_oneshot(
        server_name,
        {
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/call",
            "params": {"name": tool_name, "arguments": arguments or {}},
        },
        project_root,
    )
    if "error" in resp:
        return {"error": resp["error"]}
    return resp.get("result", {})
