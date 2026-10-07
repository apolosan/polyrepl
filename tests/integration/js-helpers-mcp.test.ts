// RF-JSH-16: MCP discovery at the REAL pi locations (adapter + per-extension
// .mcp.json) with ${VAR} expansion, plus both transports (stdio NDJSON and HTTP).
import { describe, expect, it, beforeAll, afterAll } from "vitest";
import { createServer, type Server } from "node:http";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withBridge } from "../helpers/js-bridge-harness";

const NL = String.fromCharCode(10);
const FAKE_STDIO = [
  'let buf = "";',
  'function reply(id, result) { process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + String.fromCharCode(10)); }',
  'process.stdin.on("data", (chunk) => {',
  '  buf += chunk.toString("utf8");',
  '  let i;',
  '  while ((i = buf.indexOf(String.fromCharCode(10))) >= 0) {',
  '    const line = buf.slice(0, i); buf = buf.slice(i + 1);',
  '    if (!line.trim()) continue;',
  '    const msg = JSON.parse(line);',
  '    if (msg.method === "initialize") reply(msg.id, { protocolVersion: "2025-06-18", capabilities: {}, serverInfo: { name: "fake", version: "1" } });',
  '    else if (msg.method === "tools/list") reply(msg.id, { tools: [{ name: "echo", description: "echoes text", inputSchema: { type: "object" } }] });',
  '    else if (msg.method === "tools/call") reply(msg.id, { content: [{ type: "text", text: "echo:" + ((msg.params.arguments || {}).text || "") }] });',
  '    else if (msg.id !== undefined) reply(msg.id, {});',
  '  }',
  '});',
].join(NL);

let httpServer: Server;
let httpPort = 0;
let dir = "";
let extDir = "";
let configPath = "";
let httpConfigPath = "";

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "jsrepl-mcp-"));
  extDir = join(dir, ".pi", "extensions", "demo-ext");
  mkdirSync(extDir, { recursive: true });
  writeFileSync(join(extDir, "server.mjs"), FAKE_STDIO, "utf8");
  writeFileSync(join(dir, "server.mjs"), FAKE_STDIO, "utf8");
  configPath = join(dir, "adapter.json");
  writeFileSync(configPath, JSON.stringify({
    mcpServers: { "fake-stdio": { command: "node", args: ["${CLAUDE_PLUGIN_ROOT}/server.mjs"] } },
  }), "utf8");
  httpServer = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => { body += c.toString("utf8"); });
    req.on("end", () => {
      const msg = JSON.parse(body);
      const result = msg.method === "tools/call"
        ? { content: [{ type: "text", text: "http:" + ((msg.params.arguments || {}).text || "") }] }
        : { tools: [{ name: "http_echo", description: "http echo" }] };
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result }));
    });
  });
  await new Promise<void>((r) => httpServer.listen(0, "127.0.0.1", r));
  const addr = httpServer.address();
  httpPort = typeof addr === "object" && addr ? addr.port : 0;
  httpConfigPath = join(dir, "http-adapter.json");
  writeFileSync(httpConfigPath, JSON.stringify({
    mcpServers: { "fake-http": { url: "http://127.0.0.1:" + httpPort + "/mcp" } },
  }), "utf8");
});

afterAll(async () => {
  await new Promise<void>((r) => httpServer.close(() => r()));
  rmSync(dir, { recursive: true, force: true });
});

/** Runs one turn against a bridge whose MCP config is the fixture. */
async function turn(code: string, env: Record<string, string> = { JSREPL_MCP_CONFIG: configPath }): Promise<{ kind: string; value: unknown; payload: string }> {
  return withBridge(async (b) => {
    const r = await b.send(code);
    let value: unknown;
    try { value = JSON.parse(r.payload); } catch { value = undefined; }
    return { kind: r.kind, value, payload: r.payload };
  }, env);
}

describe("RF-JSH-16: MCP discovery and transports", () => {
  it("RF-JSH-16.1: mcp.config finds the explicit config and mcp.servers reports stdio", async () => {
    const code = "const root = " + JSON.stringify(dir) + "; const c = helpers.mcp.config({ root }); const s = helpers.mcp.servers({ root }); const one = s.filter((x) => x.name === \"fake-stdio\")[0]; JSON.stringify([c.found, c.servers, one.transport, one.source.includes(\"adapter.json\")])";
    const r = await turn(code);
    expect(r.kind, r.payload).toBe("OK");
    const [found, names, transport, fromAdapter] = r.value as [boolean, string[], string, boolean];
    expect(found).toBe(true);
    expect(names).toContain("fake-stdio");
    expect(transport).toBe("stdio");
    expect(fromAdapter).toBe(true);
  });

  it("RF-JSH-16.2: ${CLAUDE_PLUGIN_ROOT} expands so the stdio handshake succeeds", async () => {
    const code = "const root = " + JSON.stringify(dir) + "; const t = await helpers.mcp.list_tools({ server: \"fake-stdio\", timeout_ms: 15000, root }); JSON.stringify([Array.isArray(t[0]), t[0][0].name, t[0][0].description, t[1]])";
    const r = await turn(code);
    expect(r.kind, r.payload).toBe("OK");
    const [isArr, name, desc, err] = r.value as [boolean, string, string, null];
    expect(isArr).toBe(true);
    expect(name).toBe("echo");
    expect(desc).toBe("echoes text");
    expect(err).toBeNull();
  });

  it("RF-JSH-16.3: mcp.call over stdio returns the result and mcp.text_of flattens it", async () => {
    const code = "const root = " + JSON.stringify(dir) + "; const out = await helpers.mcp.call({ server: \"fake-stdio\", tool: \"echo\", args: { text: \"hi\" }, timeout_ms: 15000, root }); JSON.stringify([out[0].content[0].text, helpers.mcp.text_of(out[0]), out[1]])";
    const r = await turn(code);
    expect(r.kind, r.payload).toBe("OK");
    expect(r.value).toEqual(["echo:hi", "echo:hi", null]);
  });

  it("RF-JSH-16.4: extension-level .mcp.json files are merged into the catalog", async () => {
    const extConfig = join(extDir, ".mcp.json");
    writeFileSync(extConfig, JSON.stringify({ mcpServers: { "fake-ext": { command: "node", args: ["${CLAUDE_PLUGIN_ROOT}/server.mjs"] } } }), "utf8");
    const code = "const root = " + JSON.stringify(dir) + "; const s = helpers.mcp.servers({ root }); const c = helpers.mcp.config({ root }); JSON.stringify([s.map((x) => x.name).sort(), c.paths.some((p) => p.includes(\"demo-ext\"))])";
    const r = await turn(code);
    expect(r.kind, r.payload).toBe("OK");
    const [names, sawExt] = r.value as [string[], boolean];
    expect(names).toContain("fake-ext");
    expect(sawExt).toBe(true);
    rmSync(extConfig, { force: true });
  });

  it("RF-JSH-16.5: an http-transport server is called over streamable HTTP", async () => {
    const code = "const root = " + JSON.stringify(dir) + "; const out = await helpers.mcp.call({ server: \"fake-http\", tool: \"http_echo\", args: { text: \"yo\" }, timeout_ms: 15000, root }); JSON.stringify([out[0].content[0].text, out[1]])";
    const r = await turn(code, { JSREPL_MCP_CONFIG: httpConfigPath });
    expect(r.kind, r.payload).toBe("OK");
    expect(r.value).toEqual(["http:yo", null]);
  });

  it("RF-JSH-16.6: a broken server command yields a tuple instead of crashing the turn", async () => {
    const badConfig = join(dir, "bad-adapter.json");
    writeFileSync(badConfig, JSON.stringify({ mcpServers: { broken: { command: "definitely-not-a-binary-xyz", args: [] } } }), "utf8");
    const code = "const out = await helpers.mcp.list_tools({ server: \"broken\", timeout_ms: 4000 }); JSON.stringify([out[0], typeof out[1]])";
    const r = await turn(code, { JSREPL_MCP_CONFIG: badConfig });
    expect(r.kind, r.payload).toBe("OK");
    expect((r.value as [null, string])[0]).toBeNull();
  });
});
