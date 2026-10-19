// tests/unit/mcp-host-calls.test.ts
//
// RF-NMCP-005/006: the REQ host-call protocol for the native MCP surface.
// The dispatcher is exercised against a REAL McpManager with an injected
// transport (no server process) so manager code paths (config lookup,
// enabled/auth gates, result flattening) are covered too.

import { describe, expect, it } from "vitest";
import { createMcpHostCallHandler, isMcpHostKind } from "../../src/mcp/host-calls.js";
import { McpManager } from "../../src/mcp/manager.js";
import type { McpServerConfig } from "../../src/mcp/config.js";
import type { McpTransport } from "../../src/mcp/transport.js";

function cfg(over: Partial<McpServerConfig> & { name: string }): McpServerConfig {
  return {
    transport: "stdio",
    command: "x",
    args: [],
    env: {},
    cwd: null,
    url: null,
    headers: {},
    timeoutMs: 1000,
    directTools: true,
    enabled: true,
    hidden: false,
    needsAuth: false,
    source: "/proj/.pi/mcp.json",
    ...over,
  };
}

function fakeTransport(): McpTransport {
  return {
    alive: true,
    async request(method: string, params: unknown): Promise<unknown> {
      if (method === "initialize") return { serverInfo: { name: "fake", version: "1" } };
      if (method === "tools/list") {
        return { tools: [{ name: "echo", description: "e", inputSchema: { type: "object" } }] };
      }
      if (method === "tools/call") {
        const args = (params as { arguments?: unknown }).arguments;
        return { content: [{ type: "text", text: `echo:${JSON.stringify(args)}` }] };
      }
      return {};
    },
    close() {},
  };
}

function handler(servers: McpServerConfig[]) {
  const manager = new McpManager({
    projectRoot: "/proj",
    autoSweep: false,
    journalPath: "/tmp/polyrepl-mcp-hostcalls-test.log",
    loadConfig: () => ({ servers, warnings: [] }),
    transportFactory: () => fakeTransport(),
  });
  return createMcpHostCallHandler(manager);
}

describe("RF-NMCP-006: host-call kinds", () => {
  it("RF-NMCP-006: recognises exactly the three mcp kinds", () => {
    expect(isMcpHostKind("mcp_servers")).toBe(true);
    expect(isMcpHostKind("mcp_tools")).toBe(true);
    expect(isMcpHostKind("mcp_call")).toBe(true);
    expect(isMcpHostKind("llm_query")).toBe(false);
    expect(isMcpHostKind("mcp_nope")).toBe(false);
  });
});

describe("RF-NMCP-005/006: payload protocol", () => {
  it("RF-NMCP-006: mcp_servers returns the configured server list as JSON", async () => {
    const call = handler([cfg({ name: "fake" }), cfg({ name: "off", enabled: false })]);
    const payload = JSON.parse(await call({ kind: "mcp_servers", prompt: "" })) as { servers: Array<{ name: string; enabled: boolean }> };
    expect(payload.servers.map((s) => s.name)).toEqual(["fake", "off"]);
    expect(payload.servers.find((s) => s.name === "off")?.enabled).toBe(false);
  });

  it("RF-NMCP-006: mcp_tools lists the server tools", async () => {
    const call = handler([cfg({ name: "fake" })]);
    const payload = JSON.parse(await call({ kind: "mcp_tools", prompt: JSON.stringify({ server: "fake" }) })) as { tools: Array<{ name: string }> };
    expect(payload.tools.map((t) => t.name)).toEqual(["echo"]);
  });

  it("RF-NMCP-006: mcp_call round-trips server/tool/args", async () => {
    const call = handler([cfg({ name: "fake" })]);
    const payload = JSON.parse(
      await call({ kind: "mcp_call", prompt: JSON.stringify({ server: "fake", tool: "echo", args: { a: 1 } }) }),
    ) as { ok: boolean; text: string };
    expect(payload.ok).toBe(true);
    expect(payload.text).toBe('echo:{"a":1}');
  });

  it("RF-NMCP-006: malformed payloads return a structured error and never throw", async () => {
    const call = handler([cfg({ name: "fake" })]);
    for (const prompt of ["", "{not json", JSON.stringify({ server: 42 })]) {
      const payload = JSON.parse(await call({ kind: "mcp_call", prompt })) as { error_class: string };
      expect(payload.error_class).toBe("malformed");
    }
  });

  it("RF-NMCP-006: an empty args array (Lua empty table) is accepted as no arguments", async () => {
    const call = handler([cfg({ name: "fake" })]);
    const payload = JSON.parse(
      await call({ kind: "mcp_call", prompt: JSON.stringify({ server: "fake", tool: "echo", args: [] }) }),
    ) as { ok: boolean; text: string };
    expect(payload.ok).toBe(true);
    expect(payload.text).toBe("echo:{}");
  });

  it("RF-NMCP-006: unknown mcp kinds return a structured error", async () => {
    const call = handler([cfg({ name: "fake" })]);
    const payload = JSON.parse(await call({ kind: "mcp_weird", prompt: "" })) as { error_class: string };
    expect(payload.error_class).toBe("malformed");
  });

  it("RF-NMCP-006: disabled and needs-auth servers answer with their error class", async () => {
    const call = handler([cfg({ name: "off", enabled: false }), cfg({ name: "auth", needsAuth: true })]);
    const off = JSON.parse(await call({ kind: "mcp_call", prompt: JSON.stringify({ server: "off", tool: "t" }) })) as { error_class: string };
    const auth = JSON.parse(await call({ kind: "mcp_call", prompt: JSON.stringify({ server: "auth", tool: "t" }) })) as { error_class: string };
    expect(off.error_class).toBe("disabled");
    expect(auth.error_class).toBe("auth");
  });
});
