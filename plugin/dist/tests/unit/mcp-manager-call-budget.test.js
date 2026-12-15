// tests/unit/mcp-manager-call-budget.test.ts
//
// RF-NMCP-020: the McpManager.call() choke point enforces the one-call-per-
// polyrepl-execution policy. Injected transport (no spawn): the contract under
// test is the POLICY, not the wire. Every entry point that executes a tool —
// host-call channel, sub-LLM hooks, normalized names — must share the budget,
// while discovery (tools/list) stays free.
//
// Traceability: each `it` names the RF clause it protects.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { McpManager } from "../../src/mcp/manager.js";
import { createMcpHostCallHandler } from "../../src/mcp/host-calls.js";
import { beginMcpTurn, consumeMcpTurnCall, endMcpTurn, resetMcpTurnForTests, } from "../../src/mcp/turn-budget.js";
import { readEvents } from "../../src/repl/journal.js";
class FakeTransport {
    alive = true;
    requests = [];
    toolExecutions = 0;
    async request(method, params) {
        this.requests.push(method);
        if (method === "tools/list") {
            return { tools: [{ name: "echo", description: "echoes", inputSchema: { type: "object" } }] };
        }
        if (method === "tools/call") {
            this.toolExecutions += 1;
            const args = params.arguments ?? {};
            return { content: [{ type: "text", text: "echo:" + JSON.stringify(args) }] };
        }
        return {};
    }
    close() {
        this.alive = false;
    }
}
let root = "";
let transport;
let manager;
let turn = null;
const SERVER = {
    name: "fake",
    transport: "stdio",
    command: "unused",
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
    source: "/fixture/.pi/mcp.json",
};
beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-budget-"));
    transport = new FakeTransport();
    manager = new McpManager({
        projectRoot: root,
        autoSweep: false,
        journalPath: path.join(root, ".agent", "events.log"),
        loadConfig: () => ({ servers: [SERVER], warnings: [] }),
        transportFactory: () => transport,
    });
    resetMcpTurnForTests();
});
afterEach(() => {
    if (turn) {
        endMcpTurn(turn);
        turn = null;
    }
    resetMcpTurnForTests();
    fs.rmSync(root, { recursive: true, force: true });
});
describe("RF-NMCP-020h: legacy path preserved outside a polyrepl turn", () => {
    it("RF-NMCP-020h: without a turn the manager still executes every call (no regression)", async () => {
        expect((await manager.call("fake", "echo", { n: 1 })).ok).toBe(true);
        expect((await manager.call("fake", "echo", { n: 2 })).ok).toBe(true);
        expect(transport.toolExecutions).toBe(2);
    });
});
describe("RF-NMCP-020i: one execution per turn at the choke point", () => {
    it("RF-NMCP-020i: the second call is refused with turn_budget_exhausted and never reaches the server", async () => {
        turn = beginMcpTurn({ projectRoot: root, id: "manager-turn" });
        const first = await manager.call("fake", "echo", { n: 1 });
        expect(first.ok).toBe(true);
        expect(first.text).toContain('echo:{"n":1}');
        const second = await manager.call("fake", "echo", { n: 2 });
        expect(second.ok).toBe(false);
        expect(second.error_class).toBe("turn_budget_exhausted");
        expect(second.text).toMatch(/next polyrepl execution/i);
        expect(transport.toolExecutions).toBe(1);
        expect(transport.requests.filter((r) => r === "tools/call")).toHaveLength(1);
    });
    it("RF-NMCP-020i: a refusal is not counted as a manager call (stats().calls stays 1)", async () => {
        turn = beginMcpTurn({ projectRoot: root, id: "stats-turn" });
        await manager.call("fake", "echo", { n: 1 });
        await manager.call("fake", "echo", { n: 2 });
        await manager.call("fake", "echo", { n: 3 });
        expect(manager.stats().calls).toBe(1);
    });
    it("RF-NMCP-020i: repeated refusals do not trip the circuit breaker", async () => {
        turn = beginMcpTurn({ projectRoot: root, id: "breaker-turn" });
        await manager.call("fake", "echo", { n: 1 });
        for (let i = 0; i < 3; i += 1) {
            expect((await manager.call("fake", "echo", { n: 2 })).error_class).toBe("turn_budget_exhausted");
        }
        endMcpTurn(turn);
        turn = null;
        turn = beginMcpTurn({ projectRoot: root, id: "breaker-turn-2" });
        const after = await manager.call("fake", "echo", { n: 3 });
        expect(after.ok).toBe(true);
        expect(after.error_class).toBeUndefined();
    });
    it("RF-NMCP-020i: the denial is journaled with the stable error class", async () => {
        turn = beginMcpTurn({ projectRoot: root, id: "journal-turn" });
        await manager.call("fake", "echo", { n: 1 });
        await manager.call("fake", "echo", { n: 2 });
        const events = readEvents(path.join(root, ".agent", "events.log"));
        const denied = events.filter((e) => e.event === "mcp_call" && e.error_class === "turn_budget_exhausted");
        expect(denied).toHaveLength(1);
        expect(denied[0]?.tool).toBe("echo");
    });
});
describe("RF-NMCP-020j: every execution entry point shares the budget", () => {
    it("RF-NMCP-020j: the host-call channel (Lua/Python/JS) is limited to one mcp_call", async () => {
        turn = beginMcpTurn({ projectRoot: root, id: "hostcall-turn" });
        const handler = createMcpHostCallHandler(manager);
        const first = JSON.parse(await handler({ kind: "mcp_call", prompt: JSON.stringify({ server: "fake", tool: "echo", args: { a: 1 } }) }));
        expect(first.ok).toBe(true);
        const second = JSON.parse(await handler({ kind: "mcp_call", prompt: JSON.stringify({ server: "fake", tool: "echo", args: { a: 2 } }) }));
        expect(second.ok).toBe(false);
        expect(second.error_class).toBe("turn_budget_exhausted");
        expect(second.error).toMatch(/next polyrepl execution/i);
        expect(transport.toolExecutions).toBe(1);
    });
    it("RF-NMCP-020j: a normalized-name call consumes the same single slot", async () => {
        turn = beginMcpTurn({ projectRoot: root, id: "normalized-turn" });
        await manager.tools("fake"); // discovery is free
        const viaNormalized = await manager.callNormalized("mcp__fake__echo", { a: 1 });
        expect(viaNormalized.ok).toBe(true);
        const direct = await manager.call("fake", "echo", { a: 2 });
        expect(direct.error_class).toBe("turn_budget_exhausted");
        expect(transport.toolExecutions).toBe(1);
    });
});
describe("RF-NMCP-020k: discovery is free, execution is scarce", () => {
    it("RF-NMCP-020k: servers/tools/list operations never consume the single slot", async () => {
        turn = beginMcpTurn({ projectRoot: root, id: "discovery-turn" });
        expect(manager.listServers()).toHaveLength(1);
        expect(manager.toolNames("fake")).toEqual([]);
        await manager.tools("fake");
        await manager.tools("fake");
        await manager.tools("fake");
        expect(manager.toolNames("fake")).toEqual(["echo"]);
        const call = await manager.call("fake", "echo", { n: 1 });
        expect(call.ok).toBe(true);
        const after = await manager.call("fake", "echo", { n: 2 });
        expect(after.error_class).toBe("turn_budget_exhausted");
        // tools/list ran once (connect) + tools/call once; three `tools()` reads
        // reuse the live connection.
        expect(transport.requests.filter((r) => r === "tools/list")).toHaveLength(1);
        expect(transport.requests.filter((r) => r === "tools/call")).toHaveLength(1);
    });
});
describe("RF-NMCP-020l: failed attempts still consume the turn slot", () => {
    it("RF-NMCP-020l: an unknown server burns the slot (no retry within the same turn)", async () => {
        turn = beginMcpTurn({ projectRoot: root, id: "ghost-turn" });
        const ghost = await manager.call("ghost", "echo", {});
        expect(ghost.error_class).toBe("unknown_server");
        expect(ghost.text).toMatch(/known: fake/);
        const blocked = await manager.call("fake", "echo", {});
        expect(blocked.error_class).toBe("turn_budget_exhausted");
        expect(transport.requests).toHaveLength(0);
    });
    it("RF-NMCP-020l: an unknown tool burns the slot (validated against the live list)", async () => {
        turn = beginMcpTurn({ projectRoot: root, id: "unknowntool-turn" });
        const bad = await manager.call("fake", "nope", {});
        expect(bad.error_class).toBe("unknown_tool");
        expect(bad.text).toMatch(/available: echo/);
        const blocked = await manager.call("fake", "echo", {});
        expect(blocked.error_class).toBe("turn_budget_exhausted");
        expect(transport.toolExecutions).toBe(0);
    });
    it("RF-NMCP-020l: a disabled server burns the slot before any connection", async () => {
        const disabledManager = new McpManager({
            projectRoot: root,
            autoSweep: false,
            journalPath: path.join(root, ".agent", "events.log"),
            loadConfig: () => ({ servers: [{ ...SERVER, enabled: false }], warnings: [] }),
            transportFactory: () => transport,
        });
        turn = beginMcpTurn({ projectRoot: root, id: "disabled-turn" });
        expect((await disabledManager.call("fake", "echo", {})).error_class).toBe("disabled");
        expect((await disabledManager.call("fake", "echo", {})).error_class).toBe("turn_budget_exhausted");
        expect(transport.requests).toHaveLength(0);
    });
});
describe("RF-NMCP-020m: scope boundaries", () => {
    it("RF-NMCP-020m: a budget begun for another project root does not leak into this one", async () => {
        const other = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-budget-other-"));
        try {
            turn = beginMcpTurn({ projectRoot: other, id: "other-turn" });
            expect(consumeMcpTurnCall().ok).toBe(true);
            expect(consumeMcpTurnCall().ok).toBe(false);
            expect(fs.existsSync(path.join(root, ".agent", "mcp", "turns"))).toBe(false);
        }
        finally {
            fs.rmSync(other, { recursive: true, force: true });
        }
    });
    it("RF-NMCP-020m: ending the turn restores the legacy path for direct manager consumers", async () => {
        turn = beginMcpTurn({ projectRoot: root, id: "resume-turn" });
        expect((await manager.call("fake", "echo", { n: 1 })).ok).toBe(true);
        expect((await manager.call("fake", "echo", { n: 2 })).ok).toBe(false);
        endMcpTurn(turn);
        turn = null;
        expect((await manager.call("fake", "echo", { n: 3 })).ok).toBe(true);
        expect((await manager.call("fake", "echo", { n: 4 })).ok).toBe(true);
        expect(transport.toolExecutions).toBe(3);
    });
});
