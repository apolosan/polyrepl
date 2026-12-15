// tests/unit/narrative-probe.test.ts
//
// RF-NARR-PROBE-01: MEASURE THE PROVIDER, NOT THE SCHEDULE.
//
// The 2026-11-10 incident (.agent/events.log) proved the narrative cannot fit
// its window because the provider IGNORES the token and thinking budgets we
// send: 1709 estimated tokens came back under a 1024-token ceiling, and the
// first answer was usually reasoning-only. Picking the lever — option A
// (reasoning off), option G (a cheaper model) or a re-derived ceiling (K) —
// needs measurement, and the measurement must run through the production path:
// a shell probe cannot reach the provider (it lives behind the host model
// registry).
//
// The matrix (P1..P8) and the decision rule are fixed BEFORE the run
// (docs/TIMEOUT_PLAN.md §6), so the probe can never be re-tuned to fit its own
// result.
//
// Contract pinned here:
//   RF-NARR-PROBE-01  the matrix covers P1..P8 with the documented shapes;
//   RF-NARR-PROBE-01  the report records latency, stopReason and usage;
//   RF-NARR-PROBE-01  a failing cell is recorded and the matrix continues;
//   RF-NARR-PROBE-01  the decision rule is exactly the pre-registered one;
//   RF-NARR-PROBE-01  a cheaper model is detected from the registry price;
//   RF-NARR-PROBE-01  the report lands in .agent/probe, never .agent/learning.
import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { buildNarrativeProbeMatrix, cheapestModelId, decideNarrativeProbe, runNarrativeProbe, writeNarrativeProbeReport, NARRATIVE_PROBE_DIR, } from "../../src/repl/narrative-probe.js";
/** A probe call that answers instantly with prose. */
function proseCall(latencyMs = 100) {
    return async () => ({
        ok: true,
        latencyMs,
        stopReason: "stop",
        usage: { inputTokens: 800, outputTokens: 120, totalTokens: 920 },
        reasoningOnly: false,
        textChars: 480,
    });
}
function cellReport(over) {
    const latenciesMs = over.latenciesMs ?? [100];
    return {
        id: over.id,
        label: over.id,
        repeat: over.repeat ?? latenciesMs.length,
        promptMode: over.promptMode ?? "narrative",
        latenciesMs,
        p50Ms: over.p50Ms ?? latenciesMs[0],
        p95Ms: over.p95Ms ?? latenciesMs[latenciesMs.length - 1],
        stopReasons: over.stopReasons ?? ["stop"],
        usage: over.usage ?? { inputTokens: 800, outputTokens: 120, totalTokens: 920 },
        reasoningOnlyCount: over.reasoningOnlyCount ?? 0,
        proseCount: over.proseCount ?? 1,
        errors: over.errors ?? [],
        useCheapestModel: over.useCheapestModel ?? false,
    };
}
describe("RF-NARR-PROBE-01: the matrix is fixed before the run", () => {
    it("RF-NARR-PROBE-01: the matrix covers P1..P8 in the documented order", () => {
        const matrix = buildNarrativeProbeMatrix();
        expect(matrix.map((c) => c.id)).toEqual(["P1", "P2", "P3", "P4", "P5", "P6", "P7", "P8"]);
    });
    it("RF-NARR-PROBE-01: P1 sends today's bounded-thinking request", () => {
        const p1 = buildNarrativeProbeMatrix().find((c) => c.id === "P1");
        expect(p1.request).toEqual({
            maxTokens: 1024,
            thinkingBudgetTokens: 256,
            reasoningEffort: "minimal",
        });
    });
    it("RF-NARR-PROBE-01: P2 and P8 ask for NO reasoning, P3 sends no thinking key at all", () => {
        const matrix = buildNarrativeProbeMatrix();
        const p2 = matrix.find((c) => c.id === "P2");
        const p3 = matrix.find((c) => c.id === "P3");
        const p8 = matrix.find((c) => c.id === "P8");
        expect(p2.request.noThinking).toBe(true);
        expect(p2.request.thinkingBudgetTokens).toBeUndefined();
        expect(p8.request.noThinking).toBe(true);
        expect(p3.request.thinkingBudgetTokens).toBeUndefined();
        expect(p3.request.noThinking).toBeUndefined();
        expect(p3.request.reasoningEffort).toBeUndefined();
    });
    it("RF-NARR-PROBE-01: P4 is the 2-token floor control and P6 targets the cheapest model", () => {
        const matrix = buildNarrativeProbeMatrix();
        expect(matrix.find((c) => c.id === "P4").promptMode).toBe("short");
        expect(matrix.find((c) => c.id === "P6").useCheapestModel).toBe(true);
    });
    it("RF-NARR-PROBE-01: P7 and P8 repeat twenty times to expose the p95", () => {
        const matrix = buildNarrativeProbeMatrix();
        expect(matrix.find((c) => c.id === "P7").repeat).toBe(20);
        expect(matrix.find((c) => c.id === "P8").repeat).toBe(20);
    });
});
describe("RF-NARR-PROBE-01: the report carries the provider's own accounting", () => {
    it("RF-NARR-PROBE-01: every cell records latency, stopReason and usage", async () => {
        const report = await runNarrativeProbe({
            call: proseCall(250),
            prompts: { short: "ok", narrative: ["a", "b"] },
            now: () => 1_700_000_000_000,
        });
        const p1 = report.cells.find((c) => c.id === "P1");
        expect(p1.latenciesMs).toEqual([250]);
        expect(p1.p50Ms).toBe(250);
        expect(p1.stopReasons).toEqual(["stop"]);
        expect(p1.usage).toMatchObject({ inputTokens: 800, outputTokens: 120 });
        expect(p1.proseCount).toBe(1);
        expect(p1.errors).toEqual([]);
    });
    it("RF-NARR-PROBE-01: a failing cell is recorded and the matrix CONTINUES", async () => {
        const report = await runNarrativeProbe({
            call: async (cell) => {
                if (cell.id === "P2")
                    throw new Error("provider exploded");
                return { ok: true, latencyMs: 10, stopReason: "stop", reasoningOnly: false };
            },
            prompts: { short: "ok", narrative: ["a"] },
            now: () => 1_700_000_000_000,
        });
        const p2 = report.cells.find((c) => c.id === "P2");
        expect(p2.errors.length).toBeGreaterThan(0);
        expect(p2.errors[0]).toContain("provider exploded");
        // The cells AFTER the failing one still ran.
        expect(report.cells.find((c) => c.id === "P8").latenciesMs.length).toBe(20);
    });
    it("RF-NARR-PROBE-01: the narrative prompt set is rotated across the repeats", async () => {
        const seen = [];
        await runNarrativeProbe({
            call: async (_cell, prompt) => {
                seen.push(prompt);
                return { ok: true, latencyMs: 1, stopReason: "stop", reasoningOnly: false };
            },
            prompts: { short: "short-prompt", narrative: ["n0", "n1", "n2"] },
            now: () => 1_700_000_000_000,
        });
        const p7Prompts = seen.filter((p) => p.startsWith("n"));
        expect(new Set(p7Prompts)).toEqual(new Set(["n0", "n1", "n2"]));
        expect(seen).toContain("short-prompt");
    });
    it("RF-NARR-PROBE-01: the report is written OUTSIDE the learning lane", async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "probe-"));
        try {
            const report = await runNarrativeProbe({
                call: proseCall(1),
                prompts: { short: "ok", narrative: ["a"] },
                now: () => 1_700_000_000_000,
            });
            const file = writeNarrativeProbeReport(dir, report);
            expect(file.startsWith(path.join(dir, NARRATIVE_PROBE_DIR))).toBe(true);
            expect(file.endsWith(".json")).toBe(true);
            const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
            expect(parsed.cells.length).toBe(8);
            expect(fs.existsSync(path.join(dir, ".agent", "learning"))).toBe(false);
        }
        finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });
});
describe("RF-NARR-PROBE-01: the decision rule is the pre-registered one", () => {
    it("RF-NARR-PROBE-01: a much faster prose-producing P2 justifies option A", () => {
        const decision = decideNarrativeProbe({
            activeModel: "provider/active",
            cheapestModel: undefined,
            cells: [
                cellReport({ id: "P1", p50Ms: 10_000, proseCount: 1 }),
                cellReport({ id: "P2", p50Ms: 3_000, proseCount: 1 }),
            ],
        });
        expect(decision.optionA).toBe("justified");
        expect(decision.rationale).toContain("P2");
    });
    it("RF-NARR-PROBE-01: equally slow P1 and P2 DROP option A", () => {
        const decision = decideNarrativeProbe({
            activeModel: "provider/active",
            cheapestModel: undefined,
            cells: [
                cellReport({ id: "P1", p50Ms: 9_000, proseCount: 1 }),
                cellReport({ id: "P2", p50Ms: 8_800, proseCount: 1 }),
            ],
        });
        expect(decision.optionA).toBe("dropped");
    });
    it("RF-NARR-PROBE-01: a faster P2 that returns NO prose does not justify option A", () => {
        const decision = decideNarrativeProbe({
            activeModel: "provider/active",
            cheapestModel: undefined,
            cells: [
                cellReport({ id: "P1", p50Ms: 10_000, proseCount: 1 }),
                cellReport({ id: "P2", p50Ms: 3_000, proseCount: 0, reasoningOnlyCount: 1 }),
            ],
        });
        expect(decision.optionA).not.toBe("justified");
    });
    it("RF-NARR-PROBE-01: a cheaper registered model makes option G available", () => {
        const decision = decideNarrativeProbe({
            activeModel: "provider/active",
            cheapestModel: "provider/cheap",
            cells: [
                cellReport({ id: "P1", p50Ms: 10_000, proseCount: 1 }),
                cellReport({ id: "P2", p50Ms: 3_000, proseCount: 1 }),
            ],
        });
        expect(decision.optionG).toBe(true);
    });
    it("RF-NARR-PROBE-01: a missing P1/P2 measurement is inconclusive, never a verdict", () => {
        const decision = decideNarrativeProbe({
            activeModel: "provider/active",
            cheapestModel: undefined,
            cells: [cellReport({ id: "P2", p50Ms: 3_000, proseCount: 1 })],
        });
        expect(decision.optionA).toBe("inconclusive");
        expect(decision.optionG).toBe(false);
    });
});
describe("RF-NARR-PROBE-01: the cheapest model comes from the registry price", () => {
    it("RF-NARR-PROBE-01: the cheapest model is the one with the lowest blended price", () => {
        const cheapest = cheapestModelId([
            { id: "active", provider: "p", price: { input: 10, output: 30 } },
            { id: "cheap", provider: "p", price: { input: 1, output: 2 } },
            { id: "mid", provider: "p", price: { input: 5, output: 15 } },
        ], "p/active");
        expect(cheapest).toBe("p/cheap");
    });
    it("RF-NARR-PROBE-01: no cheaper model exists when the active one is already the cheapest", () => {
        const cheapest = cheapestModelId([
            { id: "active", provider: "p", price: { input: 1, output: 2 } },
            { id: "other", provider: "p", price: { input: 10, output: 30 } },
        ], "p/active");
        expect(cheapest).toBeUndefined();
    });
    it("RF-NARR-PROBE-01: an unpriced catalogue yields no cheapest model (no ranking, no guess)", () => {
        expect(cheapestModelId([{ id: "a", provider: "p" }], "p/a")).toBeUndefined();
    });
});
