/**
 * tests/integration/python-helpers-mcp.test.ts
 *
 * RF-97-EXT-01..05 + RF-97-EXT-06..07: pyrepl helpers.mcp performs the FULL MCP
 * stdio handshake (initialize → notifications/initialized → tools/list|call)
 * using NDJSON framing, mirroring the Lua bridge at src/lua/mcp-bridge.mjs.
 *
 * This is the Python-side integration test for the MCP helper. It mirrors
 * tests/integration/helpers-mcp.test.ts (Lua) so the two backends have
 * identical observable behavior over the wire. The fake stdio server is a
 * REAL Node subprocess — no mocks of the layer under test (AGENTS.md P-2).
 *
 * @slow: subprocess spawn per bridge call (~500ms-2s). Legitimate vendor
 * integration case (see AGENTS.md P-5).
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
const ROOT = process.cwd();

// Fake MCP server: speaks NDJSON, responds to initialize / notifications/initialized
// / tools/list / tools/call. Identical contract to the Lua integration test fixture.
const FAKE_SERVER = String.raw`
let buf = "";
let initialized = false;
let initReceived = false;
let notificationsInitializedReceived = false;
process.stdin.on("data", (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, i);
    buf = buf.slice(i + 1);
    if (!line.trim()) continue;
    const m = JSON.parse(line);
    if (m.method === "initialize") {
      initReceived = true;
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: "2025-06-18", capabilities: {}, serverInfo: { name: "fake", version: "0.0.0" } } }) + "\n");
    } else if (m.method === "notifications/initialized") {
      notificationsInitializedReceived = true;
      initialized = true;
    } else if (m.method === "tools/list") {
      if (!notificationsInitializedReceived) {
        process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, error: { code: -32600, message: "session not initialized" } }) + "\n");
        return;
      }
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { tools: [{ name: "echo", description: "echoes arguments", inputSchema: { type: "object" } }] } }) + "\n");
    } else if (m.method === "tools/call") {
      if (!notificationsInitializedReceived) {
        process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, error: { code: -32600, message: "session not initialized" } }) + "\n");
        return;
      }
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: "echo:" + JSON.stringify(m.params.arguments) }] } }) + "\n");
    } else if (m.method === "test/sentinel") {
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { initReceived, notificationsInitializedReceived, initialized } }) + "\n");
    }
  }
});
`;

let root: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "pyrepl-hmcp-"));
  const serverPath = path.join(root, "fake-mcp.mjs");
  fs.writeFileSync(serverPath, FAKE_SERVER);
  fs.mkdirSync(path.join(root, ".pi"), { recursive: true });
  fs.writeFileSync(
    path.join(root, ".pi", "mcp.json"),
    JSON.stringify({
      mcpServers: {
        fake: { command: process.execPath, args: [serverPath] },
        remoteone: { type: "remote", url: "https://mcp.example.com/sse" },
      },
    }),
  );
});

afterEach(() => {
  if (root) fs.rmSync(root, { recursive: true, force: true });
  root = "";
});

// Helper: run a Python snippet that uses helpers.mcp against the temp project_root.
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

describe("helpers.mcp (RF-97-EXT-01..05 — Python stdio integration)", () => {
  it("RF-97-EXT-01 + RF-97-EXT-05: mcp.servers() lists servers configured in the project .pi/mcp.json", () => {
    const r = runPy(`
names = sorted(s["name"] for s in mcp.servers("${root}"))
print(",".join(names))
`);
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toContain("fake");
    expect(r.stdout.trim()).toContain("remoteone");
  }, 30_000);

  it("RF-97-EXT-01 + RF-97-EXT-02 + RF-97-EXT-03: mcp.tools(server) performs the initialize handshake and lists tools", () => {
    // BUG REPRODUCTION: current code skips handshake → fake server returns
    // {error: "session not initialized"} → mcp.tools returns [{error: ...}].
    // After fix: handshake completes, server returns the echo tool.
    const r = runPy(`
out = mcp.tools("fake", "${root}")
print(repr(out))
`);
    expect(r.status).toBe(0);
    expect(r.stdout).not.toMatch(/session not initialized/);
    expect(r.stdout).toMatch(/'name':\s*'echo'|"name":\s*"echo"/);
  }, 30_000);

  it("RF-97-EXT-01 + RF-97-EXT-02 + RF-97-EXT-03: mcp.call(server, tool, args) roundtrips arguments after handshake", () => {
    const r = runPy(`
out = mcp.call("fake", "echo", {"a": 1, "b": [2, 3]}, "${root}")
print(repr(out))
`);
    expect(r.status).toBe(0);
    expect(r.stdout).not.toMatch(/session not initialized/);
    expect(r.stdout).toMatch(/"a":1/);
    expect(r.stdout).toMatch(/"b":\[2,3\]/);
  }, 30_000);

  it("RF-97-EXT-06: unknown server returns err naming the known servers", () => {
    const r = runPy(`
out = mcp.call("ghost", "echo", {}, "${root}")
print(repr(out))
`);
    expect(r.status).toBe(0);
    const out = r.stdout.trim();
    expect(out).toMatch(/ghost/);
    expect(out).toMatch(/fake/);
  }, 30_000);

  it("RF-97-EXT-07a (HTTP dispatch): type='remote' servers are dispatched via HTTP, not rejected", () => {
    // After RF-97-EXT-09..14, `type: 'remote'` is dispatched via Streamable HTTP transport.
    // The fake 'remoteone' points to https://mcp.example.com/sse (unreachable),
    // so the helper attempts HTTP and returns a network error (NOT stdio rejection).
    const r = runPy(`
out = mcp.tools("remoteone", "${root}")
print(repr(out))
`);
    expect(r.status, "python wrapper must exit cleanly (no exception leak)").toBe(0);
    const out = r.stdout.trim();
    // Must NOT contain the legacy stdio-only rejection message.
    expect(out).not.toMatch(/only stdio is supported/);
    // Must surface an HTTP / network-level error to the user.
    expect(out).toMatch(/network|HTTP|ConnectionRefused|timeout|URLError|UnknownHost|RemoteDisconnected|HTTPSConnectionPool|503|429|404/i);
  }, 30_000);

  it("RF-97-EXT-07b (HTTP dispatch): mcp.call() also dispatches via HTTP, not rejected", () => {
    const r = runPy(`
out = mcp.call("remoteone", "anything", {}, "${root}")
print(repr(out))
`);
    expect(r.status).toBe(0);
    const out = r.stdout.trim();
    expect(out).not.toMatch(/only stdio is supported/);
    expect(out).toMatch(/network|HTTP|ConnectionRefused|timeout|URLError|UnknownHost|RemoteDisconnected|HTTPSConnectionPool|503|429|404/i);
  }, 30_000);

  it("RF-97-EXT-07c (HTTP dispatch): servers with url field but no command are dispatched via HTTP", () => {
    // Inject a server with only `url` (no `type`, no `command`) — implicit HTTP transport.
    const cfgPath = path.join(root, ".pi", "mcp.json");
    const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
    cfg.mcpServers.urllonly = { url: "https://mcp.example.com/sse" };
    fs.writeFileSync(cfgPath, JSON.stringify(cfg));

    const r = runPy(`
out = mcp.tools("urllonly", "${root}")
print(repr(out))
`);
    expect(r.status).toBe(0);
    const out = r.stdout.trim();
    expect(out).toMatch(/urllonly/);
    // NOT the legacy stdio-only rejection — should attempt HTTP and report a network error.
    expect(out).not.toMatch(/only stdio is supported/);
    expect(out).toMatch(/network|HTTP|ConnectionRefused|timeout|URLError|UnknownHost|RemoteDisconnected|HTTPSConnectionPool|503|429|404/i);
  }, 30_000);
});
