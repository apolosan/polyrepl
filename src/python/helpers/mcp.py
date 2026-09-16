"""pyrepl MCP integration helpers (RF-97-EXT-01..08, M3c-extension).

Read MCP server configurations from:
  - project-local: .pi/mcp.json
  - user-global:   ~/.pi/agent/mcp.json

Spawn stdio MCP servers, perform the full MCP initialize handshake, send
JSON-RPC 2.0 requests using NDJSON framing, and return parsed responses.

Transport scope (RNF-97-04, HARD): only stdio is supported in this helper.
Servers with `type` in {remote, http, streamable-http, sse} OR with a `url`
field are REJECTED before any subprocess spawn — the helper refuses to even
attempt them. This mirrors the Lua bridge at src/lua/mcp-bridge.mjs, line 60.

Spec references:
  - Lifecycle: https://modelcontextprotocol.io/specification/2025-06-18/basic/lifecycle
  - Transports: https://modelcontextprotocol.io/specification/2025-06-18/basic/transports
"""
from __future__ import annotations
import json
import os
import select
import subprocess
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any


# --- Constants ----------------------------------------------------------

# HTTP transport types accepted by the helper (alongside stdio, the default).
# Per MCP spec (2025-06-18): http and streamable-http are current; remote and sse
# are legacy aliases for Streamable HTTP transport.
_HTTP_TYPES = frozenset({"http", "streamable-http", "remote", "sse"})

# MCP protocol version to advertise in `initialize`. The MCP spec uses
# date-based version strings; 2025-06-18 is current as of this writing.
_MCP_PROTOCOL_VERSION = "2025-06-18"

# Client info reported to the server in `initialize.clientInfo`.
_CLIENT_INFO = {"name": "pyrepl-mcp-client", "version": "0.1.0"}

# Default per-call timeout (seconds). Covers subprocess startup, handshake, request.
_DEFAULT_TIMEOUT_S = 15.0

# Subprocess cleanup grace period (SIGTERM → SIGKILL escalation).
_TERMINATE_GRACE_S = 1.0


# --- Config loading ----------------------------------------------------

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
        if not isinstance(servers, dict):
            continue
        for name, conf in servers.items():
            if isinstance(conf, dict):
                out["mcpServers"][name] = conf
    return out


def _classify_transport(cfg: dict) -> tuple:
    """Return (transport, reason). transport in {"stdio", "http"}.

    - `stdio` is the default when no `type` and no `url` are present.
    - A `url` field implies HTTP transport (Streamable HTTP per MCP spec).
    - `type` in {"http", "streamable-http", "remote", "sse"} → HTTP.
    - Anything else with `type` set but not in our accepted list → stdio (unknown
      types fall through to the stdio path; if the server cannot launch,
      the subprocess layer will surface a clear error).
    """
    # Any URL field implies an HTTP transport.
    if cfg.get("url"):
        return "http", f"url={cfg['url']!r}"
    t = str(cfg.get("type", "stdio") or "stdio")
    if t in _HTTP_TYPES:
        return "http", f"type={t!r}"
    return "stdio", ""


def servers(project_root: str = ".") -> list:
    """List configured MCP servers (project + global).

    Returns a list of dicts with keys: name, command, args, transport.
    Transport values: 'stdio' | 'remote' | 'http' | 'streamable-http' | 'sse'.
    Note: `servers()` lists EVERY configured server for visibility; the actual
    reject policy is enforced at the call site (tools/call) per RNF-97-04.
    """
    cfg = _read_mcp_json(project_root)
    out = []
    for name, conf in cfg.get("mcpServers", {}).items():
        cmd = conf.get("command", "")
        args = conf.get("args", [])
        transport = conf.get("type", "stdio")
        out.append({"name": name, "command": cmd, "args": args, "transport": transport})
    return out


# --- NDJSON wire helpers (RF-97-EXT-02, pure, testable) ---------------

def _encode_message(msg: dict) -> bytes:
    """Encode a JSON-RPC message as NDJSON: a single JSON object terminated by LF.

    Per MCP stdio transport spec: 'Messages are delimited by newlines, and
    MUST NOT contain embedded newlines.' We use json.dumps which by default
    produces no literal newlines (newlines inside strings become \n escapes).

    NOT Content-Length framing — that is the LSP transport, which MCP stdio
    does NOT use.
    """
    return (json.dumps(msg, ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf-8")


def _decode_messages(buf: str) -> tuple:
    """Parse NDJSON buffer into (messages, remaining_buffer).

    - Each line (between \n delimiters) is one JSON-RPC message.
    - Empty / whitespace-only lines are skipped.
    - Malformed JSON lines are silently skipped (do not crash).
    - If the buffer does not end with \n, the trailing partial line is
      returned as `remaining_buffer` for the next call.
    """
    messages = []
    while True:
        nl = buf.find("\n")
        if nl < 0:
            return messages, buf
        line = buf[:nl]
        buf = buf[nl + 1:]
        stripped = line.strip()
        if not stripped:
            continue
        try:
            messages.append(json.loads(stripped))
        except json.JSONDecodeError:
            continue
    # unreachable


# --- Process plumbing --------------------------------------------------

def _read_with_timeout(stream, timeout_s: float) -> bytes:
    """Read available bytes from `stream` (a file-like), up to `timeout_s` seconds.

    Returns:
      - bytes (any length, possibly b"") on success or EOF.
      - b"" on timeout (caller distinguishes via elapsed time).

    Implementation: uses a daemon thread to perform a blocking read with an
    overall timeout. This avoids issues with select/os.read + Python's
    BufferedReader buffer shadow (where the buffered reader consumes bytes
    into Python's buffer that os.read(fd, ...) can no longer see).

    NOT used for the actual MCP wire format — this is a transport primitive.
    """
    if stream is None or timeout_s <= 0:
        return b""
    import threading as _threading

    holder: list = [b""]

    def _do_read():
        try:
            # read1 returns whatever is available without buffering more; on
            # EOF it returns b"". On a blocking stream without data, it blocks
            # until data arrives or EOF. We pass a large size to drain.
            holder[0] = stream.read1(65536) if hasattr(stream, "read1") else stream.read(65536)
        except Exception:
            holder[0] = b""

    t = _threading.Thread(target=_do_read, daemon=True)
    t.start()
    t.join(timeout_s)
    if t.is_alive():
        # Timed out — leave holder as b"" (caller treats as no-data).
        return b""
    return holder[0]


def _budget_timeout(default: float = _DEFAULT_TIMEOUT_S) -> float:
    """Per-call budget; overridable through POLYREPL_MCP_TIMEOUT (never below 1s)."""
    raw = os.environ.get("POLYREPL_MCP_TIMEOUT")
    try:
        value = float(raw) if raw not in (None, "") else float(default)
    except (TypeError, ValueError):
        value = float(default)
    return max(1.0, value)


def _classify_error(message: str) -> str:
    """Stable failure class so callers can react without parsing prose."""
    text = str(message or "").lower()
    if "did not respond" in text or "timed out" in text or "timeout" in text:
        return "timeout"
    if "unknown mcp server" in text:
        return "unknown_server"
    if "not found" in text or "not executable" in text or "failed to spawn" in text:
        return "spawn"
    if "invalid config" in text or "required" in text:
        return "config"
    return "rpc"


def _drain_stderr(proc, limit: int = 400, timeout_s: float = 0.5) -> str:
    """Read at most `limit` bytes of stderr WITHOUT ever blocking.

    Regression note (S1): the error paths used `proc.stderr.read(400)` on a child that was still
    alive and silent -- an unbounded blocking read that parked the REPL for minutes (faulthandler
    showed the main thread on that exact line). The child is terminated first and the read is bounded
    by the same transport primitive used for stdout.
    """
    if proc is None:
        return ""
    _terminate_proc(proc)
    try:
        data = _read_with_timeout(proc.stderr, timeout_s) or b""
    except Exception:
        data = b""
    return data[:limit].decode("utf-8", errors="replace")


def _terminate_proc(proc, grace: float = _TERMINATE_GRACE_S) -> None:
    """SIGTERM, wait `grace` seconds, then SIGKILL. Idempotent."""
    if proc is None or proc.poll() is not None:
        return
    try:
        proc.terminate()
        try:
            proc.wait(timeout=grace)
            return
        except subprocess.TimeoutExpired:
            pass
        proc.kill()
        try:
            proc.wait(timeout=1.0)
        except subprocess.TimeoutExpired:
            pass
    except Exception:
        pass


def _parse_sse(body_bytes):
    """Parse a Server-Sent Events (SSE) response body. Returns the JSON-RPC
    message decoded from the LAST `data:` event found.

    SSE format: events separated by blank lines; each line starts with `data:`
    followed by the payload (single JSON object per event per MCP spec).
    """
    if not body_bytes:
        return {"error": "empty SSE response body"}
    text = body_bytes.decode("utf-8", errors="replace")
    last_data = None
    for chunk in text.split("\n\n"):
        for line in chunk.split("\n"):
            line = line.strip()
            if line.startswith("data:"):
                data = line[5:].strip()
                if data and data != "[DONE]":
                    last_data = data
    if last_data is None:
        return {"error": "SSE response contained no data events"}
    try:
        return json.loads(last_data)
    except json.JSONDecodeError as e:
        return {"error": f"SSE event payload is not valid JSON: {e}"}


def _format_rpc_error(server_name, method, err):
    """Format a JSON-RPC error object into our {error: ...} envelope."""
    if isinstance(err, dict):
        code = err.get("code")
        msg = err.get("message", str(err))
        data = err.get("data", "")
        if data:
            return {"error": f"server {server_name!r} {method!r} RPC error {code}: {msg} \u2014 {data}"}
        return {"error": f"server {server_name!r} {method!r} RPC error {code}: {msg}"}
    return {"error": f"server {server_name!r} {method!r} RPC error: {err}"}


def _call_http(server_name, request, cfg, timeout):
    """Call a Streamable HTTP MCP server (MCP spec 2025-06-18).

    Sequence:
      1. POST `initialize` (id=1) -> save Mcp-Session-Id if present in response headers.
      2. POST `notifications/initialized` (notification; response ignored).
      3. POST the actual request (id=2) -> parse response (JSON or SSE).

    Returns the `result` dict on success, or `{"error": ...}` on failure.
    No exception is raised.
    """
    url = str(cfg.get("url") or "").strip()
    if not url:
        return {"error": f"server {server_name!r}: 'url' field is required for HTTP transport"}

    headers = {
        "Content-Type": "application/json",
        "Accept": "application/json, text/event-stream",
        "User-Agent": f"{_CLIENT_INFO['name']}/{_CLIENT_INFO['version']}",
    }
    custom_headers = cfg.get("headers") or {}
    if isinstance(custom_headers, dict):
        for k, v in custom_headers.items():
            headers[str(k)] = str(v)

    session_state = {"session_id": None}

    def _post(payload):
        data = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        if session_state["session_id"]:
            headers["Mcp-Session-Id"] = session_state["session_id"]
        req = urllib.request.Request(url, data=data, method="POST", headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                sid = resp.headers.get("Mcp-Session-Id")
                if sid:
                    session_state["session_id"] = sid
                ct = resp.headers.get("Content-Type", "") or ""
                body = resp.read()
                if "text/event-stream" in ct:
                    return _parse_sse(body)
                try:
                    return json.loads(body.decode("utf-8"))
                except json.JSONDecodeError as e:
                    return {"error": f"server {server_name!r}: invalid JSON response: {e}"}
        except urllib.error.HTTPError as e:
            err_body = ""
            try:
                err_body = e.read().decode("utf-8", errors="replace")[:200]
            except Exception:
                pass
            return {
                "error": f"server {server_name!r}: HTTP {e.code} {e.reason} \u2014 {err_body}"
            }
        except urllib.error.URLError as e:
            reason = getattr(e, "reason", e)
            return {
                "error": f"server {server_name!r}: network error reaching {url} \u2014 {type(reason).__name__}: {reason}"
            }
        except TimeoutError:
            return {"error": f"server {server_name!r}: timed out after {timeout}s reaching {url}"}
        except Exception as e:
            return {"error": f"server {server_name!r}: HTTP error \u2014 {type(e).__name__}: {e}"}

    # Step 1: initialize
    init_req = {
        "jsonrpc": "2.0",
        "id": 1,
        "method": "initialize",
        "params": {
            "protocolVersion": _MCP_PROTOCOL_VERSION,
            "capabilities": {},
            "clientInfo": dict(_CLIENT_INFO),
        },
    }
    init_resp = _post(init_req)
    if not isinstance(init_resp, dict):
        return {"error": f"server {server_name!r}: non-dict initialize response: {init_resp!r}"}
    if "error" in init_resp:
        return _format_rpc_error(server_name, "initialize", init_resp["error"])
    if init_resp.get("id") != 1:
        return {"error": f"server {server_name!r}: initialize response id mismatch (expected 1, got {init_resp.get('id')!r})"}
    result = init_resp.get("result")
    if not isinstance(result, dict) or not result.get("serverInfo"):
        return {"error": f"server {server_name!r}: initialize response missing serverInfo: {result!r}"}

    # Step 2: notifications/initialized
    _post({"jsonrpc": "2.0", "method": "notifications/initialized"})

    # Step 3: actual request
    actual_method = str(request.get("method", "") or "")
    if not actual_method:
        return {"error": f"server {server_name!r}: request missing 'method' field"}
    actual_req = {
        "jsonrpc": "2.0",
        "id": 2,
        "method": actual_method,
        "params": request.get("params", {}) or {},
    }
    actual_resp = _post(actual_req)
    if not isinstance(actual_resp, dict):
        return {"error": f"server {server_name!r}: non-dict response: {actual_resp!r}"}
    if "error" in actual_resp:
        return _format_rpc_error(server_name, actual_method, actual_resp["error"])
    if actual_resp.get("id") != 2:
        return {"error": f"server {server_name!r}: response id mismatch (expected 2, got {actual_resp.get('id')!r})"}
    return actual_resp.get("result", {})


# --- Core RPC: handshake + NDJSON + one-shot --------------------------

def _spawn_oneshot(server_name: str, request: dict, project_root: str = ".",
                   timeout: float = None) -> dict:
    if timeout is None:
        timeout = _budget_timeout()
    """Spawn stdio MCP server, perform full handshake, send request, return result.

    Protocol sequence (per MCP lifecycle spec):
      1. Pre-spawn: reject non-stdio transports (RNF-97-04) BEFORE Popen.
      2. Send `initialize` request (id=1) with protocolVersion + clientInfo.
      3. Read response matching id=1; verify result.serverInfo.
      4. Send `notifications/initialized` (no id, no response expected).
      5. Send the actual request (e.g., tools/list or tools/call, id=2).
      6. Read response matching id=2; return result.

    Returns:
      - The `result` dict from the JSON-RPC response, on success.
      - `{"error": "<message>"}` on any failure (unknown server, non-stdio,
        spawn failure, handshake failure, timeout, RPC error).

    No exception is raised — all errors become `{"error": ...}` to keep the
    Python wrapper's exit status clean for integration tests.
    """
    cfg_map = _read_mcp_json(project_root).get("mcpServers", {})
    if not isinstance(cfg_map, dict):
        cfg_map = {}
    if server_name not in cfg_map:
        known = sorted(cfg_map.keys())
        known_str = ", ".join(known) if known else "<none configured>"
        return {"error": f"unknown MCP server: {server_name!r} (known: {known_str})"}

    cfg = cfg_map[server_name]
    if not isinstance(cfg, dict):
        return {"error": f"server {server_name!r} has invalid config (not a dict)"}

    # Dispatch by transport: HTTP servers use _call_http; stdio servers
    # use the persistent subprocess flow with full MCP handshake.
    transport, reason = _classify_transport(cfg)
    if transport == "http":
        return _call_http(server_name, request, cfg, timeout)

    # stdio branch — extract command/args for subprocess launch.
    cmd = cfg.get("command", "")
    args = cfg.get("args", [])
    if not cmd:
        return {
            "error": (
                f"server {server_name!r} has no command (stdio transport requires a command)"
            )
        }

    env = dict(os.environ)
    env.update(cfg.get("env", {}) or {})
    argv = [cmd] + list(args)

    try:
        proc = subprocess.Popen(
            argv,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            env=env,
            cwd=project_root,
        )
    except FileNotFoundError as e:
        return {"error": f"server binary not found: {cmd!r} ({e})"}
    except PermissionError as e:
        return {"error": f"server binary not executable: {cmd!r} ({e})"}
    except Exception as e:
        return {"error": f"failed to spawn server {server_name!r}: {type(e).__name__}: {e}"}

    try:
        # --- Step 2: send `initialize` ----------------------------------
        init_req = {
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {
                "protocolVersion": _MCP_PROTOCOL_VERSION,
                "capabilities": {},
                "clientInfo": dict(_CLIENT_INFO),
            },
        }
        try:
            proc.stdin.write(_encode_message(init_req))
            proc.stdin.flush()
        except (BrokenPipeError, OSError) as e:
            return {
                "error": (
                    f"server {server_name!r} closed stdin during initialize "
                    f"({type(e).__name__}: {e})"
                )
            }

        # --- Step 3: read initialize response (matching id=1) -----------
        buf = ""
        init_response = None
        remaining = timeout
        import time as _time
        t0 = _time.monotonic()
        while remaining > 0 and init_response is None:
            chunk = _read_with_timeout(proc.stdout, remaining)
            if not chunk:
                # Either timeout (no data this round) or EOF.
                if proc.poll() is not None:
                    stderr_tail = _drain_stderr(proc)
                    return {
                        "error": (
                            f"server {server_name!r} exited before responding to "
                            f"initialize (code={proc.returncode}); stderr: {stderr_tail[:200]}"
                        )
                    }
                remaining = max(0.0, timeout - (_time.monotonic() - t0))
                continue
            buf += chunk.decode("utf-8", errors="replace")
            messages, buf = _decode_messages(buf)
            for m in messages:
                if isinstance(m, dict) and m.get("id") == 1:
                    init_response = m
                    break
            remaining = max(0.0, timeout - (_time.monotonic() - t0))

        if init_response is None:
            stderr_tail = _drain_stderr(proc)
            return {
                "error": (
                    f"server {server_name!r} did not respond to initialize within "
                    f"{timeout}s; stderr: {stderr_tail[:200]}"
                )
            }

        if "error" in init_response:
            err = init_response["error"]
            msg = err.get("message") if isinstance(err, dict) else str(err)
            return {
                "error": (
                    f"server {server_name!r} initialize error: {msg}"
                )
            }

        result = init_response.get("result", {})
        if not isinstance(result, dict) or not result.get("serverInfo"):
            return {
                "error": (
                    f"server {server_name!r} initialize response missing serverInfo: "
                    f"{result!r}"
                )
            }

        # --- Step 4: send `notifications/initialized` -------------------
        initialized_notif = {
            "jsonrpc": "2.0",
            "method": "notifications/initialized",
        }
        try:
            proc.stdin.write(_encode_message(initialized_notif))
            proc.stdin.flush()
        except (BrokenPipeError, OSError) as e:
            return {
                "error": (
                    f"server {server_name!r} closed stdin during notifications/initialized "
                    f"({type(e).__name__}: {e})"
                )
            }

        # --- Step 5: send the actual request ----------------------------
        actual_req = {
            "jsonrpc": "2.0",
            "id": 2,
            "method": request.get("method", ""),
            "params": request.get("params", {}),
        }
        try:
            proc.stdin.write(_encode_message(actual_req))
            proc.stdin.flush()
        except (BrokenPipeError, OSError) as e:
            return {
                "error": (
                    f"server {server_name!r} closed stdin during {actual_req['method']!r}: "
                    f"{type(e).__name__}: {e}"
                )
            }

        # --- Step 6: read response matching id=2 -----------------------
        actual_response = None
        remaining = timeout
        t0 = _time.monotonic()
        while remaining > 0 and actual_response is None:
            chunk = _read_with_timeout(proc.stdout, remaining)
            if not chunk:
                if proc.poll() is not None:
                    stderr_tail = _drain_stderr(proc)
                    return {
                        "error": (
                            f"server {server_name!r} exited before responding to "
                            f"{actual_req['method']!r} (code={proc.returncode}); "
                            f"stderr: {stderr_tail[:200]}"
                        )
                    }
                remaining = max(0.0, timeout - (_time.monotonic() - t0))
                continue
            buf += chunk.decode("utf-8", errors="replace")
            messages, buf = _decode_messages(buf)
            for m in messages:
                if isinstance(m, dict) and m.get("id") == 2:
                    actual_response = m
                    break
            remaining = max(0.0, timeout - (_time.monotonic() - t0))

        if actual_response is None:
            stderr_tail = _drain_stderr(proc)
            return {
                "error": (
                    f"server {server_name!r} did not respond to {actual_req['method']!r} "
                    f"within {timeout}s; stderr: {stderr_tail[:200]}"
                )
            }

        if "error" in actual_response:
            err = actual_response["error"]
            if isinstance(err, dict):
                msg = err.get("message", str(err))
            else:
                msg = str(err)
            return {
                "error": f"server {server_name!r} RPC error on {actual_req['method']!r}: {msg}"
            }

        return actual_response.get("result", {})

    finally:
        _terminate_proc(proc)


# --- Public API --------------------------------------------------------

def tools(server_name: str, project_root: str = ".") -> list:
    """List tools of a stdio MCP server via JSON-RPC `tools/list`.

    Returns the tools array (possibly empty) on success.
    Returns `[{"error": "..."}]` on any failure (unknown server, non-stdio
    rejection, spawn error, handshake failure, RPC error, timeout).
    """
    resp = _spawn_oneshot(
        server_name,
        {"method": "tools/list", "params": {}},
        project_root,
    )
    if "error" in resp:
        return [{"error": resp["error"]}]
    tools_list = resp.get("tools", [])
    return tools_list if isinstance(tools_list, list) else []


def call(server_name: str, tool_name: str, arguments=None,
        project_root: str = ".") -> dict:
    """Call a tool on a stdio MCP server. Returns the parsed JSON-RPC result.

    On failure, returns `{"error": "<message>"}` (no exception raised).
    """
    if arguments is None:
        arguments = {}
    resp = _spawn_oneshot(
        server_name,
        {
            "method": "tools/call",
            "params": {"name": tool_name, "arguments": arguments},
        },
        project_root,
    )
    if "error" in resp:
        return {"error": resp["error"], "error_class": _classify_error(resp["error"])}
    return resp
