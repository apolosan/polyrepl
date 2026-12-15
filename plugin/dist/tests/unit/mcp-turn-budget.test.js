// tests/unit/mcp-turn-budget.test.ts
//
// RF-NMCP-020: a polyrepl invocation allows EXACTLY ONE MCP tool execution.
// This battery covers the turn-scoped budget primitive itself: the marker
// ledger (also used out-of-process by the shell CLI), the cleanup contract,
// fail-closed behavior, TTL pruning and the "next polyrepl execution" message.
//
// Traceability: every `it` names the RF clause it protects.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MCP_CALLS_PER_TURN, TURN_ENV_DIR, TURN_ENV_ID, TURN_MARKER_TTL_MS, beginMcpTurn, consumeMcpTurnCall, currentMcpTurn, endMcpTurn, resetMcpTurnForTests, turnDirFor, turnMarkerPath, } from "../../src/mcp/turn-budget.js";
let root = "";
let rootB = "";
beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "mcpturn-"));
    rootB = fs.mkdtempSync(path.join(os.tmpdir(), "mcpturn-b-"));
    resetMcpTurnForTests();
    delete process.env[TURN_ENV_ID];
    delete process.env[TURN_ENV_DIR];
});
afterEach(() => {
    resetMcpTurnForTests();
    delete process.env[TURN_ENV_ID];
    delete process.env[TURN_ENV_DIR];
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(rootB, { recursive: true, force: true });
});
describe("RF-NMCP-020a: policy constant", () => {
    it("RF-NMCP-020a: the allowance is exactly one MCP tool execution per turn", () => {
        expect(MCP_CALLS_PER_TURN).toBe(1);
        expect(MCP_CALLS_PER_TURN).not.toBe(2);
    });
});
describe("RF-NMCP-020b: no polyrepl turn keeps the legacy unlimited path", () => {
    it("RF-NMCP-020b: without an active turn every consume is allowed and nothing is written", () => {
        for (let i = 0; i < 3; i += 1)
            expect(consumeMcpTurnCall().ok).toBe(true);
        expect(fs.existsSync(path.join(root, ".agent"))).toBe(false);
        expect(currentMcpTurn()).toBeNull();
    });
});
describe("RF-NMCP-020c: one call per turn, then refusal", () => {
    it("RF-NMCP-020c: the first call is allowed, every later call in the same turn is exhausted", () => {
        beginMcpTurn({ projectRoot: root, id: "turn-a" });
        expect(consumeMcpTurnCall()).toEqual({ ok: true });
        for (let i = 0; i < 2; i += 1) {
            const denied = consumeMcpTurnCall();
            expect(denied.ok).toBe(false);
            if (!denied.ok) {
                expect(denied.reason).toBe("exhausted");
                expect(denied.message).toMatch(/budget/i);
            }
        }
    });
    it("RF-NMCP-020c: the refusal names the next polyrepl execution as the way to call again", () => {
        beginMcpTurn({ projectRoot: root, id: "turn-msg" });
        expect(consumeMcpTurnCall().ok).toBe(true);
        const denied = consumeMcpTurnCall();
        expect(denied.ok).toBe(false);
        if (!denied.ok) {
            expect(denied.message).toMatch(/next polyrepl execution/i);
            expect(denied.message).toMatch(/\b1 MCP tool call\b/i);
        }
    });
    it("RF-NMCP-020c: the consumed marker lives under .agent/mcp/turns of the project root", () => {
        const turn = beginMcpTurn({ projectRoot: root, id: "turn-marker" });
        consumeMcpTurnCall();
        expect(turn.dir).toBe(turnDirFor(root));
        expect(fs.readFileSync(turnMarkerPath(turn), "utf8")).toBe("turn-marker");
    });
});
describe("RF-NMCP-020d: turn lifecycle", () => {
    it("RF-NMCP-020d: ending the turn removes the marker so the next turn starts clean", () => {
        const turn = beginMcpTurn({ projectRoot: root, id: "turn-end" });
        consumeMcpTurnCall();
        const marker = turnMarkerPath(turn);
        expect(fs.existsSync(marker)).toBe(true);
        endMcpTurn(turn);
        expect(fs.existsSync(marker)).toBe(false);
        expect(currentMcpTurn()).toBeNull();
    });
    it("RF-NMCP-020d: a new turn refills the allowance (one call again)", () => {
        const first = beginMcpTurn({ projectRoot: root, id: "turn-1" });
        expect(consumeMcpTurnCall().ok).toBe(true);
        expect(consumeMcpTurnCall().ok).toBe(false);
        endMcpTurn(first);
        beginMcpTurn({ projectRoot: root, id: "turn-2" });
        expect(consumeMcpTurnCall().ok).toBe(true);
    });
    it("RF-NMCP-020d: nested begin/end never refills the budget mid-turn", () => {
        const outer = beginMcpTurn({ projectRoot: root, id: "turn-nested" });
        expect(consumeMcpTurnCall().ok).toBe(true);
        const inner = beginMcpTurn({ projectRoot: root, id: "turn-should-not-apply" });
        expect(inner).toBe(outer); // re-entrant: same instance
        expect(currentMcpTurn()?.id).toBe("turn-nested");
        expect(consumeMcpTurnCall().ok).toBe(false);
        endMcpTurn(inner);
        expect(consumeMcpTurnCall().ok).toBe(false); // still the same turn
        endMcpTurn(outer);
        expect(currentMcpTurn()).toBeNull();
    });
    it("RF-NMCP-020d: end is idempotent and never clears a different live turn", () => {
        const stale = beginMcpTurn({ projectRoot: root, id: "turn-stale" });
        endMcpTurn(stale);
        expect(() => endMcpTurn(stale)).not.toThrow();
        const live = beginMcpTurn({ projectRoot: root, id: "turn-live" });
        endMcpTurn(stale); // stale reference must be ignored
        expect(currentMcpTurn()?.id).toBe("turn-live");
        expect(consumeMcpTurnCall().ok).toBe(true);
        endMcpTurn(live);
    });
});
describe("RF-NMCP-020e: cross-process (env-carried) turns", () => {
    it("RF-NMCP-020e: the CLI path honors the env turn id and is limited to one call", () => {
        process.env[TURN_ENV_ID] = "cli-turn";
        process.env[TURN_ENV_DIR] = turnDirFor(root);
        expect(consumeMcpTurnCall().ok).toBe(true);
        const denied = consumeMcpTurnCall();
        expect(denied.ok).toBe(false);
        if (!denied.ok)
            expect(denied.reason).toBe("exhausted");
        // A different turn id (another polyrepl invocation) is a different ledger.
        process.env[TURN_ENV_ID] = "cli-turn-2";
        expect(consumeMcpTurnCall().ok).toBe(true);
    });
    it("RF-NMCP-020e: two turn ids never share a marker (parallel sessions)", () => {
        const a = beginMcpTurn({ projectRoot: root, id: "session-a" });
        expect(consumeMcpTurnCall().ok).toBe(true);
        endMcpTurn(a);
        const b = beginMcpTurn({ projectRoot: rootB, id: "session-b" });
        expect(a.dir).not.toBe(b.dir);
        expect(consumeMcpTurnCall().ok).toBe(true);
        endMcpTurn(b);
    });
    it("RF-NMCP-020e: an active in-process turn wins over a stale env id", () => {
        beginMcpTurn({ projectRoot: root, id: "in-process" });
        process.env[TURN_ENV_ID] = "stale-env";
        process.env[TURN_ENV_DIR] = turnDirFor(root);
        expect(consumeMcpTurnCall().ok).toBe(true);
        const dir = turnDirFor(root);
        expect(fs.existsSync(path.join(dir, "in-process.used"))).toBe(true);
        expect(fs.existsSync(path.join(dir, "stale-env.used"))).toBe(false);
    });
});
describe("RF-NMCP-020f: fail-closed ledger", () => {
    it("RF-NMCP-020f: an unusable ledger directory denies the call instead of allowing it", () => {
        fs.mkdirSync(path.join(root, ".agent", "mcp"), { recursive: true });
        // A FILE where the turns directory should be makes mkdir fail.
        fs.writeFileSync(path.join(root, ".agent", "mcp", "turns"), "not a directory");
        beginMcpTurn({ projectRoot: root, id: "blocked" });
        const denied = consumeMcpTurnCall();
        expect(denied.ok).toBe(false);
        if (!denied.ok) {
            expect(denied.reason).toBe("unavailable");
            expect(denied.message).toMatch(/not executed|unavailable/i);
            expect(denied.message).toMatch(/next polyrepl execution/i);
        }
    });
});
describe("RF-NMCP-020g: marker hygiene", () => {
    it("RF-NMCP-020g: markers older than the TTL are pruned and fresh ones survive", () => {
        const dir = turnDirFor(root);
        fs.mkdirSync(dir, { recursive: true });
        const stale = path.join(dir, "old-turn.used");
        const fresh = path.join(dir, "fresh-turn.used");
        fs.writeFileSync(stale, "old");
        fs.writeFileSync(fresh, "fresh");
        const old = new Date(Date.now() - TURN_MARKER_TTL_MS - 60_000);
        fs.utimesSync(stale, old, old);
        beginMcpTurn({ projectRoot: root, id: "prune-turn" });
        expect(consumeMcpTurnCall().ok).toBe(true);
        expect(fs.existsSync(stale)).toBe(false);
        expect(fs.existsSync(fresh)).toBe(true);
    });
    it("RF-NMCP-020g: a denied call is O(1) — no growth with repeated refusals", () => {
        beginMcpTurn({ projectRoot: root, id: "fast-turn" });
        expect(consumeMcpTurnCall().ok).toBe(true);
        const started = performance.now();
        for (let i = 0; i < 20; i += 1)
            expect(consumeMcpTurnCall().ok).toBe(false);
        expect(performance.now() - started).toBeLessThan(250);
    });
});
