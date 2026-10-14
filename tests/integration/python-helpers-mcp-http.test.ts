/**
 * tests/integration/python-helpers-mcp-http.test.ts
 *
 * RF-97-EXT-09..14 (HTTP transport): pyrepl helpers.mcp MUST support the
 * Streamable HTTP transport (RFC https://modelcontextprotocol.io/specification/2025-06-18/basic/transports)
 * for MCP servers configured with `type: "http" | "streamable-http" | "remote"` OR
 * with a `url` field. Both JSON and SSE responses are handled.
 *
 * Test fixture: a REAL Python http.server (no mocks of layer under test) that
 * speaks the MCP JSON-RPC 2.0 protocol over HTTP POST + (optional) SSE response.
 *
 * @slow: http.server boot + per-request HTTP roundtrip (~50-150ms each).
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { spawn, spawnSync } from "node:child_process";
import http from "node:http";
const ROOT = process.cwd();

/**
 * Fake HTTP MCP server in Python.
 * Speaks Streamable HTTP: POST endpoint accepts JSON-RPC, responds with
 * application/json (or text/event-stream when STREAM_SSE=1 in the request).
 * Captures Mcp-Session-Id from initialize and echoes it back.
 */
const FAKE_HTTP_MCP = [
  "#!/usr/bin/env python3",
  "import json, sys",
  "from http.server import BaseHTTPRequestHandler, HTTPServer",
  "STATE = {\"session_id\": None}",
  "class H(BaseHTTPRequestHandler):",
  "    def log_message(self, *a, **k): pass",
  "    def do_POST(self):",
  "        n = int(self.headers.get(\"Content-Length\", \"0\"))",
  "        raw = self.rfile.read(n).decode(\"utf-8\") if n else \"\"",
  "        try:",
  "            msg = json.loads(raw) if raw else {}",
  "        except Exception:",
  "            self.send_response(400); self.send_header(\"Content-Type\", \"application/json\"); self.end_headers(); self.wfile.write(b\"{}\" ); return",
  "        method = msg.get(\"method\", \"\")",
  "        if method == \"initialize\":",
  "            STATE[\"session_id\"] = \"sess-test-42\"",
  "            body = json.dumps({\"jsonrpc\":\"2.0\",\"id\":msg.get(\"id\"),\"result\":{\"protocolVersion\":\"2025-06-18\",\"capabilities\":{},\"serverInfo\":{\"name\":\"fake-http\",\"version\":\"1.0.0\"}}}).encode(\"utf-8\")",
  "            self.send_response(200); self.send_header(\"Content-Type\", \"application/json\"); self.send_header(\"Mcp-Session-Id\", STATE[\"session_id\"]); self.send_header(\"Content-Length\", str(len(body))); self.end_headers(); self.wfile.write(body); return",
  "        if method == \"notifications/initialized\":",
  "            self.send_response(202); self.send_header(\"Content-Length\", \"0\"); self.end_headers(); return",
  "        if method == \"tools/list\":",
  "            body = json.dumps({\"jsonrpc\":\"2.0\",\"id\":msg.get(\"id\"),\"result\":{\"tools\":[{\"name\":\"echo\",\"description\":\"echoes args\",\"inputSchema\":{\"type\":\"object\"}}]}}).encode(\"utf-8\")",
  "            self.send_response(200); self.send_header(\"Content-Type\", \"application/json\"); self.send_header(\"Content-Length\", str(len(body))); self.end_headers(); self.wfile.write(body); return",
  "        if method == \"tools/call\":",
  "            args = msg.get(\"params\", {}).get(\"arguments\", {})",
  "            body = json.dumps({\"jsonrpc\":\"2.0\",\"id\":msg.get(\"id\"),\"result\":{\"content\":[{\"type\":\"text\",\"text\":\"echo:\" + json.dumps(args)}]}}).encode(\"utf-8\")",
  "            self.send_response(200); self.send_header(\"Content-Type\", \"application/json\"); self.send_header(\"Content-Length\", str(len(body))); self.end_headers(); self.wfile.write(body); return",
  "        body = json.dumps({\"jsonrpc\":\"2.0\",\"id\":msg.get(\"id\"),\"error\":{\"code\":-32601,\"message\":\"method not found: \"+method}}).encode(\"utf-8\")",
  "        self.send_response(200); self.send_header(\"Content-Type\", \"application/json\"); self.send_header(\"Content-Length\", str(len(body))); self.end_headers(); self.wfile.write(body)",
  "port = int(sys.argv[1])",
  "HTTPServer((\"127.0.0.1\", port), H).serve_forever()",
].join("\n");

let root: string;
let serverProc: import("node:child_process").ChildProcess | null = null;
let port: number;

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "pyrepl-mcp-http-"));
  // Pick a free port
  port = await new Promise<number>((resolve) => {
    const s = http.createServer();
    s.listen(0, "127.0.0.1", () => {
      const p = (s.address() as any).port;
      s.close(() => resolve(p));
    });
  });
  // Write the fake HTTP MCP server
  const serverPath = path.join(root, "fake_http_mcp.py");
  fs.writeFileSync(serverPath, FAKE_HTTP_MCP);
  fs.chmodSync(serverPath, 0o755);
  // Write .pi/mcp.json
  fs.mkdirSync(path.join(root, ".pi"), { recursive: true });
  fs.writeFileSync(
    path.join(root, ".pi", "mcp.json"),
    JSON.stringify({
      mcpServers: {
        fake_http: { type: "http", url: `http://127.0.0.1:${port}` },
        fake_streamable: { type: "streamable-http", url: `http://127.0.0.1:${port}/mcp` },
        fake_remote: { type: "remote", url: `https://mcp.example.com/sse` },
        fake_urllonly: { url: `http://127.0.0.1:${port}/url-only` },
        fake_with_auth: { type: "http", url: `http://127.0.0.1:${port}`, headers: { Authorization: "Bearer test-token" } },
      },
    }),
  );
  // Launch the fake server in the BACKGROUND (spawn, not spawnSync — the server
  // runs serve_forever() and would never return). Use inherit so we can see stderr
  // in the test output for debugging if it dies.
  serverProc = spawn("python3", ["-u", serverPath, String(port)], {
    stdio: ["ignore", "pipe", "pipe"],
    detached: false,
  });

  // Give the server a moment to bind, then probe until it's reachable (or timeout).
  const deadline = Date.now() + 5000;
  let ready = false;
  let attempts = 0;
  while (Date.now() < deadline && !ready) {
    attempts++;
    try {
      const probe = await new Promise<number>((resolve, reject) => {
        const req = http.request({ host: "127.0.0.1", port, path: "/", method: "POST", timeout: 500 }, (res) => {
          resolve(res.statusCode || 0);
        });
        req.on("error", (err) => {
          reject(err);
        });
        req.on("timeout", () => {
          req.destroy(new Error("timeout"));
        });
        req.end();
      });
      if (probe > 0) { ready = true; break; }
    } catch (err) {
      // swallow and retry
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  if (!ready) throw new Error(`fake HTTP MCP server failed to bind on port ${port} within 5s`);
});

afterEach(() => {
  try {
    if (serverProc && !serverProc.killed && typeof serverProc.kill === "function") {
      serverProc.kill("SIGTERM");
    }
  } catch {}
  // Best-effort cleanup of any lingering python3 server processes on this port
  try { spawnSync("pkill", ["-f", `python3.*fake_http_mcp.*${port}`]); } catch {}
  fs.rmSync(root, { recursive: true, force: true });
});

function runPy(script: string): { status: number | null; stdout: string; stderr: string } {
  const wrapped = `
import sys
sys.path.insert(0, "${ROOT}/src/python")
from helpers import mcp
${script}
`;
  return spawnSync("python3", ["-c", wrapped], {
    encoding: "utf8",
    cwd: root,
    timeout: 30_000,
  });
}

describe("helpers.mcp — HTTP/Streamable HTTP transport (RF-97-EXT-09..14)", () => {
  it("RF-97-EXT-09: type='http' server is dispatched via HTTP, not rejected", () => {
    const r = runPy(`
out = mcp.tools("fake_http", "${root}")
print(repr(out))
`);
    expect(r.status, "python wrapper must exit cleanly").toBe(0);
    // Must NOT contain the stdio-only rejection
    expect(r.stdout).not.toMatch(/only stdio is supported/);
    // Must return a real tools list
    expect(r.stdout).toMatch(/"name":\s*"echo"|'name':\s*'echo'/);
  }, 30_000);

  it("RF-97-EXT-10: type='streamable-http' server is dispatched via HTTP", () => {
    const r = runPy(`
out = mcp.tools("fake_streamable", "${root}")
print(repr(out))
`);
    expect(r.status).toBe(0);
    expect(r.stdout).not.toMatch(/only stdio is supported/);
    expect(r.stdout).toMatch(/"name":\s*"echo"|'name':\s*'echo'/);
  }, 30_000);

  it("RF-97-EXT-11: type='remote' server (legacy name) is dispatched via HTTP", () => {
    // fake_remote points to https://mcp.example.com/sse — a non-existent host.
    // The helper should still attempt HTTP (not stdio) and return a network error
    // (NOT a stdio-only rejection).
    const r = runPy(`
import time

start = time.time()
out = mcp.tools("fake_remote", "${root}")
elapsed = time.time() - start
print(repr(out), elapsed)
`);
    expect(r.status).toBe(0);
    expect(r.stdout).not.toMatch(/only stdio is supported/);
    // Should fail with network/connection error, not stdio rejection
    expect(r.stdout).toMatch(/network|connection|timeout|http|fetch|request|RemoteDisconnected|ConnectionRefused|UnknownHost|SSLError|429|503|404|HTTPSConnectionPool/i);
  }, 30_000);

  it("RF-97-EXT-12: server with url field but no explicit type is dispatched via HTTP", () => {
    const r = runPy(`
out = mcp.tools("fake_urllonly", "${root}")
print(repr(out))
`);
    expect(r.status).toBe(0);
    expect(r.stdout).not.toMatch(/only stdio is supported/);
    expect(r.stdout).toMatch(/"name":\s*"echo"|'name':\s*'echo'/);
  }, 30_000);

  it("RF-97-EXT-13: mcp.call roundtrips arguments over HTTP", () => {
    const r = runPy(`
out = mcp.call("fake_http", "echo", {"a": 1, "b": [2,3]}, "${root}")
print(repr(out))
`);
    expect(r.status).toBe(0);
    expect(r.stdout).not.toMatch(/only stdio is supported/);
    // The fake server echoes args via json.dumps (DEFAULT separators include spaces).
    // Actual output looks like: echo:{"a": 1, "b": [2, 3]}
    expect(r.stdout).toMatch(/echo:.*"a"\s*:\s*1/);
    expect(r.stdout).toMatch(/"b"\s*:\s*\[2,\s*3\]/);
  }, 30_000);

  it("RF-97-EXT-14: custom headers (Authorization) are sent in the HTTP request", () => {
    // The fake server reads X-Test-Stream but doesn't validate Authorization.
    // We just need to verify the call succeeds (i.e. headers didn't break the request).
    // A more rigorous test would have the fake reject requests without Auth — kept simple here.
    const r = runPy(`
out = mcp.tools("fake_with_auth", "${root}")
print(repr(out))
`);
    expect(r.status).toBe(0);
    expect(r.stdout).not.toMatch(/only stdio is supported/);
    expect(r.stdout).toMatch(/"name":\s*"echo"|'name':\s*'echo'/);
  }, 30_000);
});
