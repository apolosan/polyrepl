// tests/unit/repl/narrative-pool-reanchor.test.ts
//
// RF-NARR-POOL-04 (fix plan 2026-11-11-A, Passo 8; debug RC1; owner sign-off 2026-11-11):
// the POST-script narrative pool is constructed FRESH when the script ends —
// effective = narrativeEffectiveBudgetMs(configured, scriptEnd - turnEntry, ceiling) —
// instead of reusing the turn-entry pool. A labelled long turn (grant > script) therefore
// still runs the [reinforcement] verdict (RF-NARR-PAIR-01), while an unlabelled turn stays
// bounded by its 60 s ceiling. Pre-script tasks keep the turn-entry pool.
// RF-NARR-CAP-01/02 at pipeline level: a stage-B cap aborts the provider request and the
// rejection is journaled with phase / aborted_by / remainingMs / elapsedMs.
//
// Fake clock + fake timers + signal-honoring fake sub-LLM; no real provider.
import * as fs from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { runLearnerPipeline, startPreScriptNarrative, resetLearnerPipelineForTests, STAGE_B_LEASE_MS, } from "../../../src/repl/learner-pipeline.js";
import { rememberLearningActive } from "../../../src/repl/learning-flag.js";
import { rememberReflectionActive } from "../../../src/repl/reflection-flag.js";
import { parseReinforcementScore } from "../../../src/repl/learning-v3.js";
import { journalPathFor, readEvents } from "../../../src/repl/journal.js";
import { baseInput, makeClock, makeTimers, tmpRoot, SPECIFIC, MERGE, SITUATION_TEXT } from "../narrative-harness.js";
const STAGE_A_PROSE = "1. [what] What does this script do? It prints a greeting?";
const STAGE_B_LINE = "1. [reinforcement] Steady step on the surface. [score:+8]";
const roots = [];
afterEach(() => {
    resetLearnerPipelineForTests();
    for (const r of roots.splice(0))
        fs.rmSync(r, { recursive: true, force: true });
});
function kindOf(prompt) {
    if (prompt.includes("SITUATION CAPTURE"))
        return "situation";
    if (prompt.includes("PREVIOUS GENERAL"))
        return "merge";
    if (prompt.includes("ACTION EVIDENCE"))
        return "specific";
    if (prompt.includes("REFLECTION STAGE A"))
        return "stageA";
    if (prompt.includes("REINFORCEMENT VERDICT"))
        return "stageB";
    return "reflection";
}
/** Canned per kind; a kind without a canned answer pends until its signal aborts. */
function makeFake() {
    const canned = new Map();
    const signals = new Map();
    const query = (prompt, opts) => {
        const kind = kindOf(prompt);
        signals.set(kind, opts?.signal);
        if (opts?.signal?.aborted)
            return Promise.reject(new Error("PROVIDER_ABORTED"));
        const c = canned.get(kind);
        if (c !== undefined)
            return Promise.resolve(c);
        return new Promise((_, reject) => {
            opts?.signal?.addEventListener("abort", () => reject(new Error("PROVIDER_ABORTED")), { once: true });
        });
    };
    return { query, canned, signals };
}
async function turn(opts) {
    const root = tmpRoot("polyrepl-reanchor-");
    roots.push(root);
    rememberLearningActive(true, root);
    rememberReflectionActive(true, root);
    const clock = makeClock(100_000);
    const timers = makeTimers();
    const fake = makeFake();
    fake.canned.set("situation", SITUATION_TEXT);
    fake.canned.set("stageA", STAGE_A_PROSE);
    fake.canned.set("specific", SPECIFIC);
    fake.canned.set("merge", MERGE);
    if (opts.stageB !== undefined)
        fake.canned.set("stageB", opts.stageB);
    const entry = clock.clock.t;
    const pre = await startPreScriptNarrative({
        projectRoot: root,
        language: "lua",
        code: "print('hi')",
        ctx: {},
        llmQuery: fake.query,
        now: clock.now,
        setTimeoutFn: timers.setTimeoutFn,
        clearTimeoutFn: timers.clearTimeoutFn,
        turnEntryMs: entry,
        ceilingMs: opts.ceilingMs,
        narrativeTotalMs: 60_000,
    });
    clock.advance(opts.scriptMs); // the script runs
    const input = baseInput(root, clock.clock, timers, {
        preNarrative: pre,
        llmQuery: fake.query,
        turnEntryMs: entry,
        readContext: async () => ({ general: "Earlier turns.", turn: 1 }),
    });
    return { root, clock, timers, fake, input };
}
describe("RF-NARR-POOL-04: the post-script pool is re-anchored at script end", () => {
    it("RF-NARR-POOL-04: a 300 s script in a 330 s labelled turn still yields a REAL scored [reinforcement]", async () => {
        const { input } = await turn({ ceilingMs: 330_000, scriptMs: 300_000, stageB: STAGE_B_LINE });
        const result = await runLearnerPipeline(input);
        expect(parseReinforcementScore(result.reflection ?? "")).toBe(8);
        // D8: the script's wall time no longer eats the narrative budget — the
        // pre-script wall is capped at the 26 s pre-script lease, so the pool is
        // sized from that wall against the turn ceiling, not from the script runtime.
        expect(result.narrativeBudgetMs).toBe(60_000);
    });
    it("RF-NARR-POOL-04: the fresh pool is sized from the time LEFT at script end (unlabelled 10 s script)", async () => {
        const { input } = await turn({ ceilingMs: 60_000, scriptMs: 10_000, stageB: STAGE_B_LINE });
        const result = await runLearnerPipeline(input);
        // 60 000 - 10 000 = 50 000 left; reserve 5 500 -> 44 500, never the turn-entry 54 500
        expect(result.narrativeBudgetMs).toBe(44_500);
        expect(parseReinforcementScore(result.reflection ?? "")).toBe(8);
    });
    it("RF-NARR-POOL-04: a whole-ceiling script still leaves the pre-script-lease pool (script wall no longer eats the budget)", async () => {
        const { input, fake } = await turn({ ceilingMs: 60_000, scriptMs: 59_500, stageB: STAGE_B_LINE });
        const result = await runLearnerPipeline(input);
        // D8: preWall is capped at the 26 s pre-script lease -> 60 000 - 26 000 - 5 500
        expect(result.narrativeBudgetMs).toBe(28_500);
        expect(fake.signals.has("stageB")).toBe(true); // the verdict runs: the script wall no longer zeroes the pool
        expect(parseReinforcementScore(result.reflection ?? "")).toBe(8);
    });
});
describe("RF-NARR-CAP-01/02: pipeline wiring of abort-on-cap and the deadline journal", () => {
    it("RF-NARR-CAP-01: a stage-B cap aborts the provider request and journals phase/aborted_by/remaining/elapsed", async () => {
        const { root, timers, fake, input } = await turn({ ceilingMs: 60_000, scriptMs: 10_000 });
        const running = runLearnerPipeline(input);
        for (let i = 0; i < 500 && !fake.signals.has("stageB"); i += 1)
            await new Promise((r) => setImmediate(r));
        const stageBSignal = fake.signals.get("stageB");
        expect(stageBSignal).toBeDefined();
        expect(stageBSignal.aborted).toBe(false);
        timers.fireMs(STAGE_B_LEASE_MS);
        const result = await running; // never throws
        expect(stageBSignal.aborted).toBe(true); // no ghost request
        expect(parseReinforcementScore(result.reflection ?? "")).toBeUndefined();
        const rows = readEvents(journalPathFor(root)).filter((e) => e.event === "narrative_deadline");
        expect(rows).toContainEqual(expect.objectContaining({
            phase: "reflection.query",
            aborted_by: "phase-cap",
            remainingMs: expect.any(Number),
            elapsedMs: expect.any(Number),
        }));
    });
});
