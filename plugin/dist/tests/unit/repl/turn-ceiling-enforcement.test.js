// tests/unit/repl/turn-ceiling-enforcement.test.ts
//
// RF-NARR-TOLERANCE-01/02 (PRE-1 + PRE-2): the 60 s TOTAL turn ceiling.
//
// An UNLABELLED turn passes min(timeout_ms, 60 000 - 500) into the script; an
// explicit timeout_ms above 60 000 IS the label and passes the grant verbatim
// (clamped to [100, 1 800 000]); a smaller explicit timeout_ms is honoured.
// The narrative effective budget = min(configured, ceiling - elapsed - reserve)
// with the PRE-2 reserve 500 + min(5 000, remaining).
import { describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { narrativeTotalMs, narrativeEffectiveBudgetMs, turnReserveMs, } from "../../../src/repl/narrative-deadline.js";
import { resolveTurnCeilingMs, scriptDeadlineMs, } from "../../../src/repl/turn-timing.js";
const captured = vi.hoisted(() => []);
vi.mock("../../../src/tools/backend-loader.js", async (importOriginal) => {
    const actual = await importOriginal();
    return {
        ...actual,
        loadBackendTool: async () => ({
            execute: async (_id, params) => {
                captured.push({ ...params });
                return { content: [{ type: "text", text: "ok" }], details: { ok: true } };
            },
        }),
    };
});
const { polyreplTool } = await import("../../../src/tools/polyrepl.js");
function tmpRoot() {
    return fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-ceiling-"));
}
describe("RF-NARR-TOLERANCE-02: the 60 s narrative pool", () => {
    it("the clamp table honours the 60 s ceiling", () => {
        expect(narrativeTotalMs({})).toBe(60_000);
        expect(narrativeTotalMs({ POLYREPL_NARRATIVE_TOTAL_MS: "not-a-number" })).toBe(60_000);
        expect(narrativeTotalMs({ POLYREPL_NARRATIVE_TOTAL_MS: "120000" })).toBe(60_000);
        expect(narrativeTotalMs({ POLYREPL_NARRATIVE_TOTAL_MS: "45000" })).toBe(45_000);
        expect(narrativeTotalMs({ POLYREPL_NARRATIVE_TOTAL_MS: "5000" })).toBe(5_000);
        expect(narrativeTotalMs({ POLYREPL_NARRATIVE_TOTAL_MS: "500" })).toBe(1_000);
    });
    it("the PRE-2 reserve is 500 + min(5 000, remaining)", () => {
        expect(turnReserveMs(60_000)).toBe(5_500);
        expect(turnReserveMs(500)).toBe(1_000);
        expect(turnReserveMs(0)).toBe(500);
        expect(turnReserveMs(-10)).toBe(500);
    });
    it("the effective budget honours the turn ceiling and the reserve", () => {
        expect(narrativeEffectiveBudgetMs(60_000, 0, 60_000)).toBe(54_500);
        expect(narrativeEffectiveBudgetMs(60_000, 59_500, 60_000)).toBe(0);
        // A labelled 30 s grant binds the pool below the configured default.
        expect(narrativeEffectiveBudgetMs(60_000, 0, 30_000)).toBe(24_500);
        expect(narrativeEffectiveBudgetMs(60_000, 25_000, 30_000)).toBe(0);
        // A lowered configured value is honoured verbatim.
        expect(narrativeEffectiveBudgetMs(20_000, 0, 30_000)).toBe(20_000);
    });
});
describe("RF-NARR-TOLERANCE-01: the script deadline under the turn ceiling", () => {
    it("unlabelled: min(explicit or default, ceiling - 500)", () => {
        const unlabelled = resolveTurnCeilingMs({});
        expect(scriptDeadlineMs(unlabelled, undefined)).toBe(59_500);
        expect(scriptDeadlineMs(unlabelled, 120_000)).toBe(59_500);
        expect(scriptDeadlineMs(unlabelled, 5_000)).toBe(5_000);
        expect(scriptDeadlineMs(unlabelled, 100)).toBe(100);
    });
    it("labelled by an explicit timeout_ms above 60 000: the grant, clamped", () => {
        const labelled = resolveTurnCeilingMs({ timeoutMs: 120_000 });
        expect(labelled.tolerant).toBe(true);
        expect(scriptDeadlineMs(labelled, 120_000)).toBe(120_000);
        const huge = resolveTurnCeilingMs({ timeoutMs: 1_800_000 });
        expect(scriptDeadlineMs(huge, 1_800_000)).toBe(1_800_000);
    });
});
describe("RF-NARR-TOLERANCE-01: the polyrepl tool enforces the script deadline", () => {
    it("an unlabelled default call delegates 59 500 ms; explicit grants pass through", async () => {
        const root = tmpRoot();
        try {
            await polyreplTool.execute("t1", { code: "print(1)" }, undefined, undefined, { cwd: root });
            expect(captured[0].timeout_ms).toBe(59_500);
            expect(captured[0].preNarrative).toBeDefined();
            await polyreplTool.execute("t2", { code: "print(1)", timeout_ms: 120_000 }, undefined, undefined, { cwd: root });
            expect(captured[1].timeout_ms).toBe(120_000);
            await polyreplTool.execute("t3", { code: "print(1)", timeout_ms: 5_000 }, undefined, undefined, { cwd: root });
            expect(captured[2].timeout_ms).toBe(5_000);
        }
        finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    });
});
