// tests/unit/clm/mirror-guard.test.ts
// RF-CLM-036: mirror guard compatible with polyrepl tool.
// Bypass fires only when callerTool === "polyrepl" AND the call originates
// from within the REPL wrapper (same turn, not nested LLM re-invocation).
import { beforeEach, describe, expect, it } from "vitest";
import { canEditMirror, beginTurnGuard, endTurnGuard, _resetForTests, } from "../../../src/clm/mirror-guard.js";
describe("mirror-guard (RF-CLM-036)", () => {
    beforeEach(() => _resetForTests());
    it("RF-CLM-036: first call in a turn is allowed (no callerTool)", () => {
        beginTurnGuard("turn-1");
        expect(canEditMirror("turn-1", "read")).toBe(true);
    });
    it("RF-CLM-036: a second non-polyrepl call is rejected", () => {
        beginTurnGuard("turn-1");
        canEditMirror("turn-1", "read");
        expect(canEditMirror("turn-1", "edit")).toBe(false);
    });
    it("RF-CLM-036: polyrepl tool can make multiple calls (bypass)", () => {
        beginTurnGuard("turn-1");
        expect(canEditMirror("turn-1", "polyrepl")).toBe(true);
        expect(canEditMirror("turn-1", "polyrepl")).toBe(true);
        expect(canEditMirror("turn-1", "polyrepl")).toBe(true);
    });
    it("RF-CLM-036: endTurnGuard resets the per-turn state", () => {
        beginTurnGuard("turn-1");
        canEditMirror("turn-1", "read");
        endTurnGuard("turn-1");
        expect(canEditMirror("turn-1", "read")).toBe(true);
    });
    it("RF-CLM-036: separate turns are tracked independently", () => {
        beginTurnGuard("turn-1");
        canEditMirror("turn-1", "read");
        beginTurnGuard("turn-2");
        expect(canEditMirror("turn-2", "read")).toBe(true);
    });
});
