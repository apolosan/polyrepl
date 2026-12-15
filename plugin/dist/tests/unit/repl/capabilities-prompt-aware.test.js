// tests/unit/repl/capabilities-prompt-aware.test.ts
//
// Passo 3.2 (I.1 wire-up): the additive `prompt_aware` sub-block of [HELPERS].
// Traceability: Plan §6 Passo 3.2 (format + backwards-compat + bulk kill switch).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PROMPT_AWARE_MAX, formatPromptAware, packOf, promptAwareFromPlan, promptAwareSection, resolveHelpersPayload, } from "../../../src/repl/capabilities.js";
const PLAN = [
    { name: "df.read_csv", why: "Load a CSV file into a dataframe" },
    { name: "stats.summarize", why: "Summarize a numeric column distribution" },
    { name: "fs.read_file", why: "Read a text file from disk" },
    { name: "text.peek", why: "Preview a long string" },
];
describe("Passo 3.2 — [HELPERS] prompt_aware sub-block", () => {
    let saved;
    beforeEach(() => {
        saved = process.env.POLYREPL_JEV_PLANNER;
    });
    afterEach(() => {
        if (saved === undefined)
            delete process.env.POLYREPL_JEV_PLANNER;
        else
            process.env.POLYREPL_JEV_PLANNER = saved;
    });
    describe("plan -> entries projection", () => {
        it("keeps the first occurrence of each pack with a rank-derived score", () => {
            const entries = promptAwareFromPlan(PLAN);
            expect(entries.map((e) => e.pack)).toEqual(["df", "stats", "fs"]);
            expect(entries[0].score).toBe(1);
            expect(entries[1].score).toBe(0.5);
            expect(entries[2].score).toBe(0.33);
        });
        it("collapses repeated packs and respects the cap", () => {
            const dup = [
                { name: "fs.read_file", why: "first" },
                { name: "fs.write_file", why: "second" },
                { name: "df.read_csv", why: "third" },
            ];
            const entries = promptAwareFromPlan(dup);
            expect(entries.map((e) => e.pack)).toEqual(["fs", "df"]);
            expect(entries[0].reason).toBe("first");
            expect(promptAwareFromPlan(PLAN, 1)).toHaveLength(1);
            expect(PROMPT_AWARE_MAX).toBe(3);
        });
        it("normalizes hostile input: dots without packs, newlines in reasons, junk", () => {
            expect(packOf("fs.read_file")).toBe("fs");
            expect(packOf("nodot")).toBe("nodot");
            expect(packOf("")).toBe("");
            const entries = promptAwareFromPlan([{ name: "fs.read_file", why: "line1\nline2   spaced" }]);
            expect(entries[0].reason).toBe("line1 line2 spaced");
            expect(promptAwareFromPlan([{ name: "", why: "x" }])).toEqual([]);
        });
    });
    describe("rendering", () => {
        it("renders exactly the documented layout", () => {
            const entries = [
                { pack: "data", score: 0.85, reason: "mentions CSV-like data" },
                { pack: "df", score: 0.72, reason: "tabulation intent" },
            ];
            expect(formatPromptAware(entries)).toBe('prompt_aware:\n  - {pack: "data", score: 0.85, reason: "mentions CSV-like data"}' +
                '\n  - {pack: "df", score: 0.72, reason: "tabulation intent"}');
        });
        it("an empty plan renders nothing at all", () => {
            expect(formatPromptAware([])).toBe("");
            expect(promptAwareSection([])).toBe("");
            expect(promptAwareSection(undefined)).toBe("");
        });
        it("quotes inside a reason cannot break the one-line-per-entry contract", () => {
            const block = formatPromptAware([{ pack: "fs", score: 1, reason: 'say "hi" now' }]);
            expect(block.split("\n")).toHaveLength(2);
            expect(block).toContain('reason: "say \'hi\' now"');
        });
    });
    describe("flag semantics and backwards compatibility", () => {
        it("planner OFF: the payload has no prompt_aware block", () => {
            delete process.env.POLYREPL_JEV_PLANNER;
            const entries = promptAwareFromPlan(PLAN);
            const payload = resolveHelpersPayload("## fs\nbody", { mode: "index", packs: ["fs"], promptAware: entries });
            expect(payload).not.toContain("prompt_aware");
        });
        it("planner ON: the block is appended after the static index", () => {
            process.env.POLYREPL_JEV_PLANNER = "1";
            const entries = promptAwareFromPlan(PLAN);
            const payload = resolveHelpersPayload("## fs\nbody", { mode: "index", packs: ["fs"], promptAware: entries });
            expect(payload).toContain("prompt_aware:");
            expect(payload).toContain('{pack: "df", score: 1.00');
            expect(payload.indexOf("prompt_aware:")).toBeGreaterThan(payload.indexOf("flagship"));
        });
        it("bulk mode is a byte-identical kill switch even with the planner ON", () => {
            process.env.POLYREPL_JEV_PLANNER = "1";
            const bulk = "## fs\nfull catalog body";
            expect(resolveHelpersPayload(bulk, {
                mode: "bulk", packs: ["fs"], promptAware: promptAwareFromPlan(PLAN),
            })).toBe(bulk);
        });
        it("planner ON but an empty plan leaves the payload untouched", () => {
            process.env.POLYREPL_JEV_PLANNER = "1";
            const base = resolveHelpersPayload("## fs\nbody", { mode: "index", packs: ["fs"] });
            const withEmpty = resolveHelpersPayload("## fs\nbody", { mode: "index", packs: ["fs"], promptAware: [] });
            expect(withEmpty).toBe(base);
        });
    });
});
