// tests/unit/mcp-declare-failfast.test.ts
//
// RF-NMCP-021/022/023 + RNF-NMCP-021/022/023/024.
//
// Field defect (2026-10-20): a configured server that completes `initialize`
// but never answers `tools/list` made `McpManager.declaredTools()` block for the
// full per-server timeout (60 s) on EVERY call, and the failure was neither
// cached nor journaled. Because the sub-LLM tool hooks call `declaredTools()`
// once per sub-LLM call (4 per turn), a single mute server added ~241 s of dead
// wait to every turn (measured: hooks.tools() = 60_288 ms; with the mute server
// removed = 5 ms).
//
// The contract under test is the DECLARATION policy, not the wire: an injected
// transport (no spawn) and an injected clock keep the battery deterministic and
// inside the P5 speed budget.
//
// @slow justification (P5): a LATENCY BOUND cannot be verified without waiting.
// Each test that asserts "does not block past the budget" deliberately lets the
// injected transport hang for its slice (60-400 ms) so the bound is observed
// rather than assumed. The slices are far below the field timeout (60 s) and the
// whole file stays under the 5 s suite budget.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_DECLARE_BUDGET_MS, DEFAULT_DECLARE_COOLDOWN_MS, McpManager, } from "../../src/mcp/manager.js";
import { McpTransportError } from "../../src/mcp/transport.js";
import { readEvents } from "../../src/repl/journal.js";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
/**
 * A transport whose `tools/list` behaviour is programmable per server.
 * `mute` models the field defect: `initialize` succeeds, `tools/list` never
 * answers (the request rejects only when its own timeout elapses — exactly what
 * StdioTransport does). It honours the `timeoutMs` argument it is given, which
 * is the seam that lets a bounded declaration budget take effect.
 *
 * Attempts are recorded in the module-level {@link attemptLog} rather than on
 * the instance: a failed connect closes and discards its transport, so the next
 * attempt is served by a NEW instance and a per-instance counter would hide it.
 */
class ProgrammableTransport {
    name;
    mode;
    alive = true;
    requests = [];
    constructor(name, mode) {
        this.name = name;
        this.mode = mode;
    }
    async request(method, _params, timeoutMs = 60_000) {
        this.requests.push(method);
        if (method !== "tools/list")
            return {};
        attemptLog.push(this.name);
        if (this.mode === "ok" || this.mode === "recovered") {
            return { tools: [{ name: `${this.name}_tool`, inputSchema: { type: "object" } }] };
        }
        // mute: never answers. Reject when the caller's own timeout elapses.
        await new Promise((resolve) => setTimeout(resolve, timeoutMs));
        throw new McpTransportError("timeout", `server "${this.name}" did not respond to tools/list`);
    }
    close() {
        this.alive = false;
    }
}
/** Every `tools/list` attempt, in order, across every transport instance. */
const attemptLog = [];
/** Attempts recorded for one server name. */
function attemptsFor(name) {
    return attemptLog.filter((n) => n === name).length;
}
function server(name, overrides = {}) {
    return {
        name,
        transport: "stdio",
        command: "unused",
        args: [],
        env: {},
        cwd: null,
        url: null,
        headers: {},
        timeoutMs: 60_000, // the field default that made the defect 60 s wide
        directTools: true,
        enabled: true,
        hidden: false,
        needsAuth: false,
        source: "/fixture/.pi/mcp.json",
        ...overrides,
    };
}
let root = "";
let journalPath = "";
let fakeNow = 1_000_000;
const transports = new Map();
/** Rebuild with per-server modes; keeps one transport instance per server name. */
function buildManagerWithModes(modes, opts = {}) {
    transports.clear();
    const servers = Object.keys(modes).map((n) => server(n));
    return new McpManager({
        projectRoot: root,
        autoSweep: false,
        journalPath,
        now: () => fakeNow,
        ...(opts.budgetMs === undefined ? {} : { declareBudgetMs: opts.budgetMs }),
        ...(opts.cooldownMs === undefined ? {} : { declareCooldownMs: opts.cooldownMs }),
        loadConfig: () => ({ servers, warnings: [] }),
        transportFactory: (cfg) => {
            const t = new ProgrammableTransport(cfg.name, modes[cfg.name] ?? "ok");
            transports.set(cfg.name, t);
            return t;
        },
    });
}
beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-declare-"));
    journalPath = path.join(root, ".agent", "events.log");
    fakeNow = 1_000_000;
    transports.clear();
    attemptLog.length = 0;
});
afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
});
// ---------------------------------------------------------------------------
// RNF-NMCP-021 — performance: one mute server must not block the declaration
// ---------------------------------------------------------------------------
describe("RNF-NMCP-021: declaration is bounded by the budget, not by the per-server timeout", () => {
    // @slow: waits out the 200 ms budget to observe the bound (see file header).
    it("RNF-NMCP-021: a mute server does not hold declaredTools() past the budget", async () => {
        const manager = buildManagerWithModes({ mute: "mute" }, { budgetMs: 200 });
        const started = Date.now();
        const declared = await manager.declaredTools();
        const elapsed = Date.now() - started;
        // The field defect made this 60_000 ms. The budget must bound it.
        expect(elapsed).toBeLessThan(1500);
        expect(elapsed).toBeGreaterThanOrEqual(150); // it did wait for the budget
        expect(declared).toHaveLength(0);
    });
    // @slow: four mute servers share ONE 200 ms budget (see file header).
    it("RNF-NMCP-021: four mute servers still complete within ONE budget (not 4x)", async () => {
        const manager = buildManagerWithModes({ muteA: "mute", muteB: "mute", muteC: "mute", muteD: "mute" }, { budgetMs: 200 });
        const started = Date.now();
        await manager.declaredTools();
        const elapsed = Date.now() - started;
        // The budget is TOTAL, not per server: the cost of N mute servers must not
        // scale with N (a per-server budget would make this ~800 ms).
        expect(elapsed).toBeLessThan(500);
        // Fair slices mean EVERY failure is learned in that single budget window,
        // so the next call (the next sub-LLM of the turn) is free of all four.
        for (const name of ["muteA", "muteB", "muteC", "muteD"]) {
            expect(attemptsFor(name)).toBe(1);
        }
        const secondStarted = Date.now();
        await manager.declaredTools();
        expect(Date.now() - secondStarted).toBeLessThan(50);
        for (const name of ["muteA", "muteB", "muteC", "muteD"]) {
            expect(attemptsFor(name)).toBe(1);
        }
    });
    // @slow: the mute server consumes its 400 ms slice (see file header).
    it("RNF-NMCP-021: a healthy server alongside a mute one is still declared", async () => {
        const manager = buildManagerWithModes({ mute: "mute", good: "ok" }, { budgetMs: 400 });
        const declared = await manager.declaredTools();
        expect(declared.map((t) => t.server)).toEqual(["good"]);
        expect(declared[0].name).toBe("mcp__good__good_tool");
    });
});
// ---------------------------------------------------------------------------
// RF-NMCP-021 — negative cache: the failure is remembered, then retried once
// ---------------------------------------------------------------------------
describe("RF-NMCP-021: a failed declaration is remembered for the cooldown window", () => {
    // @slow: first call waits out the 150 ms budget (see file header).
    it("RF-NMCP-021: the second call inside the cooldown does NOT re-attempt the connect", async () => {
        const manager = buildManagerWithModes({ mute: "mute" }, { budgetMs: 150, cooldownMs: 300_000 });
        await manager.declaredTools();
        expect(attemptsFor("mute")).toBe(1);
        const started = Date.now();
        await manager.declaredTools();
        const elapsed = Date.now() - started;
        // No new attempt, and therefore no new wait.
        expect(attemptsFor("mute")).toBe(1);
        expect(elapsed).toBeLessThan(50);
    });
    // @slow: one 150 ms budget covers the whole burst (see file header).
    it("RF-NMCP-021: a burst of calls (one turn = several sub-LLM calls) pays the budget ONCE", async () => {
        const manager = buildManagerWithModes({ mute: "mute" }, { budgetMs: 150, cooldownMs: 300_000 });
        const turnStarted = Date.now();
        await manager.declaredTools(); // sub-LLM 1 ([CONTEXT])
        await manager.declaredTools(); // sub-LLM 2 ([SITUATION])
        await manager.declaredTools(); // sub-LLM 3 ([SITUATION])
        await manager.declaredTools(); // sub-LLM 4 ([REFLECTION])
        const turnElapsed = Date.now() - turnStarted;
        // This is the field defect: 4 x 60_000 ms. The contract is 1 x budget.
        expect(attemptsFor("mute")).toBe(1);
        expect(turnElapsed).toBeLessThan(1500);
    });
    // @slow: two budget windows (initial + half-open retry).
    it("RF-NMCP-021: after the cooldown expires the server is retried exactly once (half-open)", async () => {
        const manager = buildManagerWithModes({ mute: "mute" }, { budgetMs: 150, cooldownMs: 300_000 });
        await manager.declaredTools();
        expect(attemptsFor("mute")).toBe(1);
        fakeNow += 300_001; // cooldown elapsed
        await manager.declaredTools();
        expect(attemptsFor("mute")).toBe(2);
        // ...and only once: the retry failed again, so the cooldown is renewed.
        await manager.declaredTools();
        expect(attemptsFor("mute")).toBe(2);
    });
    // @slow: waits out the 150 ms budget before recovering (see file header).
    it("RF-NMCP-021: a server that recovered during the cooldown is re-adopted", async () => {
        const servers = [server("flaky")];
        let mode = "mute";
        const manager = new McpManager({
            projectRoot: root,
            autoSweep: false,
            journalPath,
            now: () => fakeNow,
            declareBudgetMs: 150,
            declareCooldownMs: 300_000,
            loadConfig: () => ({ servers, warnings: [] }),
            transportFactory: () => ({
                alive: true,
                async request(method, _p, timeoutMs = 60_000) {
                    if (method !== "tools/list")
                        return {};
                    if (mode === "ok")
                        return { tools: [{ name: "flaky_tool" }] };
                    await new Promise((r) => setTimeout(r, timeoutMs));
                    throw new McpTransportError("timeout", "mute");
                },
                close() { },
            }),
        });
        expect(await manager.declaredTools()).toHaveLength(0);
        fakeNow += 300_001;
        mode = "ok";
        const recovered = await manager.declaredTools();
        expect(recovered.map((t) => t.server)).toEqual(["flaky"]);
        // Recovered -> the cooldown is cleared, so the next call is free.
        fakeNow += 1;
        expect(await manager.declaredTools()).toHaveLength(1);
    });
    // @slow: the mute server consumes its 300 ms slice (see file header).
    it("RF-NMCP-021: the cooldown is per server — a mute one never suppresses a healthy one", async () => {
        const manager = buildManagerWithModes({ mute: "mute", good: "ok" }, { budgetMs: 300 });
        await manager.declaredTools();
        const declared = await manager.declaredTools();
        expect(declared.map((t) => t.server)).toEqual(["good"]);
    });
});
// ---------------------------------------------------------------------------
// RF-NMCP-022 — the budget is configurable and cannot be bypassed
// ---------------------------------------------------------------------------
describe("RF-NMCP-022: the declaration budget is explicit and total", () => {
    it("RF-NMCP-022: the default budget is exported and sane (well under the per-server timeout)", () => {
        expect(DEFAULT_DECLARE_BUDGET_MS).toBeGreaterThan(0);
        expect(DEFAULT_DECLARE_BUDGET_MS).toBeLessThanOrEqual(10_000);
        expect(DEFAULT_DECLARE_COOLDOWN_MS).toBeGreaterThan(DEFAULT_DECLARE_BUDGET_MS);
    });
    it("RF-NMCP-022: a zero budget still terminates without hanging or throwing", async () => {
        const manager = buildManagerWithModes({ mute: "mute" }, { budgetMs: 0 });
        const started = Date.now();
        const declared = await manager.declaredTools();
        expect(Date.now() - started).toBeLessThan(1500);
        expect(declared).toHaveLength(0);
    });
    it("RF-NMCP-022: a server without directTools is never contacted during declaration", async () => {
        const servers = [server("hidden", { directTools: false })];
        const manager = new McpManager({
            projectRoot: root,
            autoSweep: false,
            journalPath,
            now: () => fakeNow,
            loadConfig: () => ({ servers, warnings: [] }),
            transportFactory: (cfg) => {
                const t = new ProgrammableTransport(cfg.name, "ok");
                transports.set(cfg.name, t);
                return t;
            },
        });
        expect(await manager.declaredTools()).toHaveLength(0);
        expect(transports.size).toBe(0);
    });
});
// ---------------------------------------------------------------------------
// RF-NMCP-023 / RNF-NMCP-023 — the failure is observable
// ---------------------------------------------------------------------------
describe("RF-NMCP-023: a failed declaration is journaled instead of silently swallowed", () => {
    // @slow: waits out the 150 ms budget to reach the journaled failure.
    it("RF-NMCP-023: emits mcp_declare_failed with server, error_class and durationMs", async () => {
        const manager = buildManagerWithModes({ mute: "mute" }, { budgetMs: 150 });
        await manager.declaredTools();
        const events = readEvents(journalPath).filter((e) => e.event === "mcp_declare_failed");
        expect(events).toHaveLength(1);
        expect(events[0].server).toBe("mute");
        expect(events[0].error_class).toBe("timeout");
        expect(typeof events[0].durationMs).toBe("number");
    });
    // @slow: waits out the 150 ms budget once (see file header).
    it("RF-NMCP-023: a skipped server inside the cooldown is NOT journaled again (no log spam)", async () => {
        const manager = buildManagerWithModes({ mute: "mute" }, { budgetMs: 150, cooldownMs: 300_000 });
        await manager.declaredTools();
        await manager.declaredTools();
        await manager.declaredTools();
        const events = readEvents(journalPath).filter((e) => e.event === "mcp_declare_failed");
        expect(events).toHaveLength(1);
    });
    it("RF-NMCP-023: a healthy declaration emits no failure event", async () => {
        const manager = buildManagerWithModes({ good: "ok" });
        await manager.declaredTools();
        expect(readEvents(journalPath).filter((e) => e.event === "mcp_declare_failed")).toHaveLength(0);
    });
});
// ---------------------------------------------------------------------------
// RNF-NMCP-024 — no regression on the healthy path
// ---------------------------------------------------------------------------
describe("RNF-NMCP-024: the healthy declaration path is unchanged", () => {
    it("RNF-NMCP-024: a healthy server is declared and its catalog is persisted", async () => {
        const manager = buildManagerWithModes({ good: "ok" });
        const declared = await manager.declaredTools();
        expect(declared).toHaveLength(1);
        const catalogPath = path.join(root, ".agent", "mcp", "catalog.json");
        expect(fs.existsSync(catalogPath)).toBe(true);
        const catalog = JSON.parse(fs.readFileSync(catalogPath, "utf8"));
        expect(catalog.good?.tools).toHaveLength(1);
    });
    it("RNF-NMCP-024: a persisted catalog is used without contacting the server", async () => {
        fs.mkdirSync(path.join(root, ".agent", "mcp"), { recursive: true });
        fs.writeFileSync(path.join(root, ".agent", "mcp", "catalog.json"), JSON.stringify({ cached: { tools: [{ name: "cached_tool" }] } }));
        const manager = buildManagerWithModes({ cached: "mute" });
        const declared = await manager.declaredTools();
        expect(declared.map((t) => t.name)).toEqual(["mcp__cached__cached_tool"]);
        expect(attemptsFor("cached")).toBe(0);
    });
    it("RNF-NMCP-024: repeated healthy declarations stay fast (no budget consumed)", async () => {
        const manager = buildManagerWithModes({ good: "ok" }, { budgetMs: 3000 });
        await manager.declaredTools();
        const started = Date.now();
        await manager.declaredTools();
        await manager.declaredTools();
        expect(Date.now() - started).toBeLessThan(50);
    });
});
