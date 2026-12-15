// tests/unit/turn-timeout-uniform.test.ts
//
// PRE-3: ONE default and ONE clamp across the six backends.
//
// The six backends had drifted apart: js/julia/sbcl/shell clamped the
// caller's timeout_ms to [100, 1 800 000], lua/python did NOT clamp at all,
// and the DEFAULTS were 120 000 (js/lua/python), 60 000 (julia), 30 000
// (sbcl) and 10 000 (shell) — while the REGISTERED tool (polyrepl, the only
// one pi sees since RF-99) documents "default 120000" for every language.
// The agent was therefore told one contract and given another.
//
// The runtime value is not observable without spawning an interpreter (a
// 120 s script), so the uniformity is asserted at the SOURCE — the pattern
// the project already uses for this exact contract (RF-183) — while the CLAMP
// ITSELF is asserted BEHAVIOURALLY through the shared helper.
//
// Contract pinned here:
//   PRE-3  the shared clamp keeps the documented bounds;
//   PRE-3  every backend resolves the timeout from the SAME default;
//   PRE-3  every backend clamps through the shared helper;
//   PRE-3  every backend schema documents the unified default.
import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import { clampTurnTimeoutMs, TURN_TIMEOUT_DEFAULT_MS, TURN_TIMEOUT_MAX_MS, TURN_TIMEOUT_MIN_MS, } from "../../src/repl/turn-timing.js";
const BACKENDS = [
    ["luarepl", "src/tools/luarepl.ts"],
    ["pyrepl", "src/tools/pyrepl.ts"],
    ["jsrepl", "src/tools/jsrepl.ts"],
    ["juliaRepl", "src/tools/juliaRepl.ts"],
    ["sbclRepl", "src/tools/sbclRepl.ts"],
    ["shellrepl", "src/tools/shellrepl.ts"],
];
describe("PRE-3: one default and one clamp", () => {
    it("PRE-3: the shared clamp keeps the documented bounds", () => {
        expect(TURN_TIMEOUT_DEFAULT_MS).toBe(120_000);
        expect(TURN_TIMEOUT_MIN_MS).toBe(100);
        expect(TURN_TIMEOUT_MAX_MS).toBe(1_800_000);
        expect(clampTurnTimeoutMs(undefined)).toBe(120_000);
        expect(clampTurnTimeoutMs(50)).toBe(100);
        expect(clampTurnTimeoutMs(500)).toBe(500);
        expect(clampTurnTimeoutMs(9_000_000)).toBe(1_800_000);
        expect(clampTurnTimeoutMs(Number.NaN)).toBe(120_000);
    });
    it("PRE-3: every backend resolves the timeout from the SAME default", () => {
        const observed = new Set();
        for (const [name, path] of BACKENDS) {
            const src = fs.readFileSync(path, "utf8");
            const match = /params(?:Obj)?\.timeout_ms\s*\?\?\s*(\d[\d_]*)/.exec(src);
            expect(match, `${path} must resolve the timeout from an explicit default`).not.toBeNull();
            observed.add(Number(String(match[1]).replace(/_/g, "")));
        }
        expect([...observed], "one default across the six backends").toEqual([120_000]);
    });
    it("PRE-3: every backend clamps through the shared helper", () => {
        for (const [name, path] of BACKENDS) {
            const src = fs.readFileSync(path, "utf8");
            expect(src, `${path} must clamp through the shared helper`).toContain("clampTurnTimeoutMs(");
        }
    });
    it("PRE-3: every backend schema documents the unified default", () => {
        for (const [name, path] of BACKENDS) {
            const src = fs.readFileSync(path, "utf8");
            expect(src, `${path} must document the unified default`).toMatch(/default\s+120000/);
        }
    });
});
