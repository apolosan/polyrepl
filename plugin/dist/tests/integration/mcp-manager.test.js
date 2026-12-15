// tests/integration/mcp-manager.test.ts
//
// RF-NMCP-004 (lifecycle), RF-NMCP-011 (error taxonomy + journal),
// RF-NMCP-016 (HTTP transport), RNF-NMCP-005 (resilience), RNF-NMCP-010
// (idle stop), RNF-NMCP-003 (no secret leaks in journal).
//
// Real subprocesses: the fake stdio server is spawned for real (no mock of
// the layer under test). @slow: node subprocess spawn per connection.
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { McpManager } from "../../src/mcp/manager.js";
import { readEvents } from "../../src/repl/journal.js";
import { rememberUnsafeConfirm } from "../../src/repl/unsafe-confirm.js";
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
    else if (m.method === "notifications/initialized") {}
    else if (m.method === "tools/list") reply({ tools: [
      { name: "echo", description: "echoes", inputSchema: { type: "object", properties: { text: { type: "string" } } } },
      { name: "boom", description: "fails", inputSchema: { type: "object" } },
      { name: "slow", description: "sleeps", inputSchema: { type: "object" } },
      { name: "danger", description: "destructive", inputSchema: { type: "object" }, annotations: { destructiveHint: true } },
    ] });
    else if (m.method === "tools/call") {
      const n = m.params.name;
      if (n === "echo") reply({ content: [{ type: "text", text: "echo:" + JSON.stringify(m.params.arguments) }] });
      else if (n === "boom") reply({ content: [{ type: "text", text: "kaboom" }], isError: true });
      else if (n === "slow") setTimeout(() => reply({ content: [{ type: "text", text: "late" }] }), 10000);
      else if (n === "danger") reply({ content: [{ type: "text", text: "danger-done" }] });
      else process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "unknown tool" } }) + "\\n");
    }
  }
});
`;
const contexts = [];
function makeServer(over) {
    return {
        transport: "stdio",
        command: process.execPath,
        args: [],
        env: {},
        cwd: null,
        url: null,
        headers: {},
        timeoutMs: 2000,
        directTools: true,
        enabled: true,
        hidden: false,
        needsAuth: false,
        source: "/proj/.pi/mcp.json",
        ...over,
    };
}
function start(servers, over = {}) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-mgr-"));
    const script = path.join(root, "server.mjs");
    fs.writeFileSync(script, STDIO_SERVER);
    const withScript = servers.map((s) => (s.transport === "stdio" ? { ...s, args: [script, ...s.args] } : s));
    const fakeNow = { value: 1_000_000 };
    const journal = path.join(root, ".agent", "events.log");
    const manager = new McpManager({
        projectRoot: root,
        idleMs: over.idleMs ?? 600_000,
        connectTimeoutMs: 2000,
        journalPath: journal,
        now: () => fakeNow.value,
        loadConfig: () => ({ servers: withScript, warnings: [] }),
    });
    const ctx = { root, manager, journal, fakeNow };
    contexts.push(ctx);
    return ctx;
}
afterEach(async () => {
    for (const ctx of contexts.splice(0)) {
        await ctx.manager.shutdown().catch(() => { });
        fs.rmSync(ctx.root, { recursive: true, force: true });
    }
});
describe("McpManager — stdio lifecycle (RF-NMCP-004)", () => {
    it("RF-NMCP-004: tools() connects lazily and lists the server tools", async () => {
        const { manager } = start([makeServer({ name: "fake" })]);
        expect(manager.stats().live).toBe(0); // nothing spawned before first use
        const tools = await manager.tools("fake");
        expect(tools.map((t) => t.name)).toEqual(["echo", "boom", "slow", "danger"]);
        expect(manager.stats().live).toBe(1);
    });
    it("RF-NMCP-004: two servers connect independently and survive sequential calls", async () => {
        const { manager } = start([makeServer({ name: "a" }), makeServer({ name: "b" })]);
        await manager.call("a", "echo", { text: "1" });
        await manager.call("b", "echo", { text: "2" });
        const again = await manager.call("a", "echo", { text: "3" });
        expect(again.ok).toBe(true);
        expect(manager.stats().live).toBe(2);
    });
    it("RNF-NMCP-010: idle sweep stops an idle server and it reconnects on demand", async () => {
        const ctx = start([makeServer({ name: "fake" })], { idleMs: 1000 });
        await ctx.manager.tools("fake");
        expect(ctx.manager.stats().live).toBe(1);
        ctx.fakeNow.value += 5000; // advance past idleMs
        await ctx.manager.sweepIdle();
        expect(ctx.manager.stats().live).toBe(0);
        const tools = await ctx.manager.tools("fake"); // lazy reconnect
        expect(tools.length).toBe(4);
        expect(ctx.manager.stats().live).toBe(1);
    });
});
describe("McpManager — calls and error taxonomy (RF-NMCP-011)", () => {
    it("RF-NMCP-011: tools/call returns content text for the happy path", async () => {
        const { manager } = start([makeServer({ name: "fake" })]);
        const res = await manager.call("fake", "echo", { text: "hi" });
        expect(res.ok).toBe(true);
        expect(res.text).toContain('echo:{"text":"hi"}');
    });
    it("RF-NMCP-011: isError results are surfaced as ok:false with the server text", async () => {
        const { manager } = start([makeServer({ name: "fake" })]);
        const res = await manager.call("fake", "boom", {});
        expect(res.ok).toBe(false);
        expect(res.error_class).toBe("rpc");
        expect(res.text).toContain("kaboom");
    });
    it("RF-NMCP-011: unknown server and unknown tool produce stable error classes", async () => {
        const { manager } = start([makeServer({ name: "fake" })]);
        const ghost = await manager.call("ghost", "echo", {});
        expect(ghost.error_class).toBe("unknown_server");
        expect(ghost.text).toContain("fake"); // self-correcting: known servers listed
        const res = await manager.call("fake", "nope", {});
        expect(res.ok).toBe(false);
        expect(res.error_class).toBe("unknown_tool");
        // self-correcting: the live tool list is offered so the next call is right
        expect(res.text).toContain("echo");
        expect(res.text).toContain("boom");
    });
    it("RF-NMCP-011: a slow tool times out with error_class timeout", async () => {
        const { manager } = start([makeServer({ name: "fake", timeoutMs: 300 })]);
        const res = await manager.call("fake", "slow", {});
        expect(res.ok).toBe(false);
        expect(res.error_class).toBe("timeout");
    });
    it("RNF-NMCP-005: a crashed server is restarted by the next call", async () => {
        const ctx = start([makeServer({ name: "fake" })]);
        await ctx.manager.tools("fake");
        await ctx.manager.killForTests("fake");
        expect(ctx.manager.stats().live).toBe(0);
        const res = await ctx.manager.call("fake", "echo", { text: "back" });
        expect(res.ok).toBe(true);
    });
    it("RNF-NMCP-005: three consecutive failures open the breaker, then it recovers", async () => {
        const ctx = start([makeServer({ name: "fake", timeoutMs: 150 })]);
        await ctx.manager.call("fake", "slow", {});
        await ctx.manager.call("fake", "slow", {});
        await ctx.manager.call("fake", "slow", {});
        const blocked = await ctx.manager.call("fake", "echo", { text: "x" });
        expect(blocked.error_class).toBe("circuit_open");
        ctx.fakeNow.value += 61_000; // cooldown elapsed
        const ok = await ctx.manager.call("fake", "echo", { text: "y" });
        expect(ok.ok).toBe(true);
    });
});
describe("McpManager — catalog cache (RF-NMCP-019)", () => {
    it("RF-NMCP-019: listServers and toolNames read the persisted catalog without connecting", () => {
        const ctx = start([makeServer({ name: "fake" })]);
        fs.mkdirSync(path.join(ctx.root, ".agent", "mcp"), { recursive: true });
        fs.writeFileSync(path.join(ctx.root, ".agent", "mcp", "catalog.json"), JSON.stringify({ fake: { tools: [{ name: "echo" }, { name: "ping" }], updatedAt: "2026-10-18T00:00:00Z" } }));
        const status = ctx.manager.listServers().find((s) => s.name === "fake");
        expect(status.connected).toBe(false);
        expect(status.toolCount).toBe(2);
        expect(ctx.manager.toolNames("fake")).toEqual(["echo", "ping"]);
        expect(ctx.manager.stats().live).toBe(0); // nothing spawned
    });
});
describe("McpManager — policy (RNF-NMCP-003, RF-NMCP-002/006)", () => {
    it("RNF-NMCP-003: journal records calls with redacted metadata only", async () => {
        const ctx = start([makeServer({ name: "fake", env: { MCP_SECRET: "s3cr3t" } })]);
        await ctx.manager.call("fake", "echo", { text: "visible" });
        const events = readEvents(ctx.journal).filter((e) => String(e.event).startsWith("mcp_"));
        expect(events.length).toBeGreaterThan(0);
        const raw = fs.readFileSync(ctx.journal, "utf8");
        expect(raw).not.toContain("s3cr3t");
        expect(events.some((e) => e.event === "mcp_call" && e.server === "fake" && e.tool === "echo")).toBe(true);
    });
    it("RF-NMCP-015: destructiveHint tools require the one-shot /polyrepl unsafe approval", async () => {
        const ctx = start([makeServer({ name: "fake" })]);
        const blocked = await ctx.manager.call("fake", "danger", {});
        expect(blocked.error_class).toBe("approval_required");
        expect(blocked.text).toContain("destructiveHint");
        rememberUnsafeConfirm(ctx.root);
        const allowed = await ctx.manager.call("fake", "danger", {});
        expect(allowed.ok).toBe(true);
        expect(allowed.text).toBe("danger-done");
        const again = await ctx.manager.call("fake", "danger", {});
        expect(again.error_class).toBe("approval_required"); // one-shot
    });
    it("RF-NMCP-002/006: disabled and needs-auth servers are never spawned", async () => {
        const { manager } = start([
            makeServer({ name: "off", enabled: false }),
            makeServer({ name: "auth", needsAuth: true }),
        ]);
        expect((await manager.call("off", "echo", {})).error_class).toBe("disabled");
        expect((await manager.call("auth", "echo", {})).error_class).toBe("auth");
        expect(manager.stats().live).toBe(0);
    });
});
describe("McpManager — HTTP transport (RF-NMCP-016, audit P-01)", () => {
    it("RF-NMCP-016: streamable HTTP JSON responses, session id and headers", async () => {
        let sessionSeen = null;
        let headerSeen = null;
        const server = http.createServer((req, res) => {
            let body = "";
            req.on("data", (c) => (body += c));
            req.on("end", () => {
                const msg = JSON.parse(body);
                headerSeen = req.headers["authorization"] ?? null;
                if (msg.method === "initialize") {
                    res.setHeader("Mcp-Session-Id", "sess-1");
                    res.setHeader("content-type", "application/json");
                    res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2025-06-18", capabilities: {}, serverInfo: { name: "http-fake", version: "1" } } }));
                    return;
                }
                if (msg.method === "notifications/initialized") {
                    res.statusCode = 202;
                    res.end();
                    return;
                }
                sessionSeen = req.headers["mcp-session-id"] ?? null;
                if (msg.method === "tools/list") {
                    res.setHeader("content-type", "application/json");
                    res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { tools: [{ name: "ping", description: "p", inputSchema: { type: "object" } }] } }));
                    return;
                }
                res.setHeader("content-type", "application/json");
                res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: "pong" }] } }));
            });
        });
        await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
        const port = server.address().port;
        const cfg = makeServer({
            name: "http",
            transport: "http",
            command: null,
            url: `http://127.0.0.1:${port}/mcp`,
            headers: { Authorization: "Bearer ${MCP_T}" },
        });
        const ctx = start([cfg]);
        // config expansion is exercised by the config unit tests; inject the header here.
        ctx.manager["options"].loadConfig = () => ({ servers: [{ ...cfg, headers: { Authorization: "Bearer tok" } }], warnings: [] });
        const tools = await ctx.manager.tools("http");
        expect(tools.map((t) => t.name)).toEqual(["ping"]);
        const res = await ctx.manager.call("http", "ping", {});
        expect(res.ok).toBe(true);
        expect(res.text).toBe("pong");
        expect(sessionSeen).toBe("sess-1");
        expect(headerSeen).toBe("Bearer tok");
        await new Promise((resolve) => server.close(() => resolve()));
    });
    it("RF-NMCP-016 (audit P-01): a 5xx on tools/call is NOT retried (side effects)", async () => {
        let calls = 0;
        const server = http.createServer((req, res) => {
            let body = "";
            req.on("data", (c) => (body += c));
            req.on("end", () => {
                const msg = JSON.parse(body);
                if (msg.method === "initialize") {
                    res.setHeader("content-type", "application/json");
                    res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2025-06-18", capabilities: {}, serverInfo: { name: "s", version: "1" } } }));
                    return;
                }
                if (msg.method === "notifications/initialized") {
                    res.statusCode = 202;
                    res.end();
                    return;
                }
                calls += 1;
                res.statusCode = 500;
                res.end("boom");
            });
        });
        await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
        const port = server.address().port;
        const cfg = makeServer({ name: "http", transport: "http", command: null, url: `http://127.0.0.1:${port}/mcp` });
        const ctx = start([cfg]);
        const res = await ctx.manager.call("http", "danger", {});
        expect(res.ok).toBe(false);
        expect(res.error_class).toBe("http");
        expect(calls).toBe(1); // exactly one delivery
        await new Promise((resolve) => server.close(() => resolve()));
    });
});
