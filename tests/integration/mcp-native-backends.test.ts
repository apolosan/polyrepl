// tests/integration/mcp-native-backends.test.ts
//
// RF-NMCP-005/010/017 + RNF-NMCP-008: the native MCP surface works end-to-end
// in REAL backends (Lua coroutine host-call, JS bridge host-call, shell CLI
// shim) against a REAL fake MCP server spawned over stdio. Turns run through
// the actual tool entry points, so the whole wiring is covered:
// tool -> session -> shim -> host call -> McpManager -> MCP server.
//
// @slow: node subprocess spawns (fake server + bun CLI) per turn.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { luareplTool } from "../../src/tools/luarepl.js";
import { jsreplTool, killAllJsReplForTests } from "../../src/tools/jsrepl.js";
import { shellreplTool, resetShellSessionsForTests } from "../../src/tools/shellrepl.js";
import { resetMcpManagersForTests, rearmMcpSection } from "../../src/mcp/runtime.js";
import { resetHelpersGateForTests } from "../../src/repl/helpers-gate.js";

const STDIO_SERVER = `
let buf = "";
process.stdin.on("data", (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf("\\n")) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    if (!line.trim()) continue;
    const m = JSON.parse(line);
    const reply = (result) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }) + "\\n");
    if (m.method === "initialize") reply({ protocolVersion: "2025-06-18", capabilities: {}, serverInfo: { name: "fake", version: "0.0.1" } });
    else if (m.method === "tools/list") reply({ tools: [
      { name: "echo", description: "echoes", inputSchema: { type: "object", properties: { text: { type: "string" } } } },
    ] });
    else if (m.method === "tools/call") reply({ content: [{ type: "text", text: "echo:" + JSON.stringify(m.params.arguments) }] });
  }
});
`;

let root = "";
let homeBackup: string | undefined;
let uvOfflineBackup: string | undefined;
const ctx = (): { cwd: string } => ({ cwd: root });

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-native-"));
  // Isolate user-level MCP configs (~/.pi/agent/*) so the fixture is exact.
  homeBackup = process.env.HOME;
  process.env.HOME = root;
  // Restriction 15 (c), infrastructure-only: the per-test HOME leaves uv a COLD
  // cache, so uv resolves pythons and wheels over the network (30-60 s), blowing
  // the 30 s cap and racing the teardown rmdir (ENOTEMPTY). Hermetic uv fails
  // fast instead; no assertion changes behaviour.
  uvOfflineBackup = process.env.UV_OFFLINE;
  process.env.UV_OFFLINE = "1";
  process.env.UV_NO_CACHE = "1";
  const server = path.join(root, "fake-server.mjs");
  fs.writeFileSync(server, STDIO_SERVER);
  fs.mkdirSync(path.join(root, ".pi"), { recursive: true });
  fs.writeFileSync(
    path.join(root, ".pi", "mcp.json"),
    JSON.stringify({ mcpServers: { fake: { command: process.execPath, args: [server], directTools: true } } }),
  );
  resetMcpManagersForTests();
  resetHelpersGateForTests();
  rearmMcpSection();
  killAllJsReplForTests();
  resetShellSessionsForTests();
});

afterEach(() => {
  if (homeBackup !== undefined) process.env.HOME = homeBackup;
  if (uvOfflineBackup === undefined) delete process.env.UV_OFFLINE;
  else process.env.UV_OFFLINE = uvOfflineBackup;
  delete process.env.UV_NO_CACHE;
  killAllJsReplForTests();
  resetShellSessionsForTests();
  resetMcpManagersForTests();
  fs.rmSync(root, { recursive: true, force: true });
});

describe("RF-NMCP-005: Lua native surface (host-call channel)", () => {
  it("RF-NMCP-005: mcp.servers/tools/call work and the [MCP] section renders", async () => {
    const result = await luareplTool.execute(
      "call-1",
      {
        code: [
          'local servers, serr = mcp.servers()',
          'local tools, terr = mcp.tools("fake")',
          'local res, rerr = mcp.call("fake", "echo", { a = 1 })',
          'return string.format("servers=%d tools=%d echo=%s", #servers, #tools, tostring(res.text))',
        ].join("\n"),
        timeout_ms: 30_000,
      },
      undefined,
      undefined,
      ctx() as never,
    );
    const text = (result.content[0] as { text?: string }).text ?? "";
    expect(text).toContain('servers=1 tools=1 echo=echo:{"a":1}');
    expect(text).toContain("## [MCP]");
    expect(text).toContain("mcp.call(server, tool, args)");
    expect(text).toContain("fake");
  });

  it("RF-NMCP-005: an unknown server returns the structured error, not a crash", async () => {
    const result = await luareplTool.execute(
      "call-2",
      { code: 'local res, err = mcp.call("ghost", "echo", {}); return tostring(err)', timeout_ms: 30_000 },
      undefined,
      undefined,
      ctx() as never,
    );
    expect(result.content[0]!.text).toContain("unknown MCP server");
  });
});

describe("RF-NMCP-005: JS native surface (bridge host-call)", () => {
  it("RF-NMCP-005: await mcp.servers/tools/call round-trip through the bridge", async () => {
    const result = await jsreplTool.execute(
      "call-3",
      {
        code: [
          "const servers = await mcp.servers();",
          'const tools = await mcp.tools("fake");',
          'const res = await mcp.call("fake", "echo", { a: 1 });',
          'return "servers=" + servers.servers.length + " tools=" + tools.tools.length + " echo=" + res.text;',
        ].join("\n"),
        timeout_ms: 30_000,
      },
      undefined,
      undefined,
      ctx() as never,
    );
    expect((result.content[0] as { text?: string }).text ?? "").toContain('servers=1 tools=1 echo=echo:{"a":1}');
  });
});

describe("RF-NMCP-017/019: shell native surface (one-shot CLI shim)", () => {
  it("RF-NMCP-019: a failed call returns structured JSON and does NOT abort the script", async () => {
    const result = await shellreplTool.execute(
      "call-4b",
      {
        code: [
          "mcp_call fake eccho '{}'", // wrong tool name
          "echo AFTER-FAILURE",
          `mcp_call fake echo '{"after":"fix"}'`,
        ].join("\n"),
        timeout_ms: 60_000,
      },
      undefined,
      undefined,
      ctx() as never,
    );
    const text = (result.content[0] as { text?: string }).text ?? "";
    expect(text).toContain("unknown tool");
    expect(text).toContain("AFTER-FAILURE"); // the script continued
    expect(text).toContain('after'); // and the corrected call worked
  });

  it("RF-NMCP-017: mcp_servers/mcp_tools/mcp_call call the CLI and return the same JSON", async () => {
    const result = await shellreplTool.execute(
      "call-4",
      {
        code: [
          "mcp_servers | head -c 120",
          "echo",
          'mcp_tools fake | head -c 120',
          "echo",
          'mcp_call fake echo \'{"a":1}\'',
        ].join("\n"),
        timeout_ms: 60_000,
      },
      undefined,
      undefined,
      ctx() as never,
    );
    const text = (result.content[0] as { text?: string }).text ?? "";
    expect(text).toContain('"servers"');
    expect(text).toContain('"tools"');
    expect(text).toContain('echo:{\\"a\\":1}');
  });
});
