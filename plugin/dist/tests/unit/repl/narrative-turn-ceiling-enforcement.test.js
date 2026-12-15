// tests/unit/repl/narrative-turn-ceiling-enforcement.test.ts
//
// RF-NARR-CEIL-01: the turn ceiling bounds the NARRATIVE wall clock, never the
// script. The post-script fresh pool counts ONLY the wall the narrative itself
// already spent pre-script (bounded by `preScriptMaxCapMs`) — a long script
// must NOT drain the narrative pool (D8 re-anchor), and the narrative wall
// must never exceed the ceiling. When the pre-script wall alone saturates the
// ceiling, the pool is 0, the context phase is refused BEFORE it starts
// (never paid for), and the reported [CONTEXT] degradation cause is the
// truthful `budget`.
import { afterEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import { runLearnerPipeline, resetLearnerPipelineForTests, } from "../../../src/repl/learner-pipeline.js";
import { createNarrativeDeadline } from "../../../src/repl/narrative-deadline.js";
import { journalPathFor } from "../../../src/repl/journal.js";
import { generateReflectionStageA } from "../../../src/repl/reflection-stages.js";
import { rememberReflectionActive } from "../../../src/repl/reflection-flag.js";
import { baseInput, makeClock, makeTimers, tmpRoot, kindOf, SPECIFIC, MERGE, REFLECTION_SCORED, } from "../narrative-harness.js";
const STAGE_INPUT = {
    input: "x",
    output: "",
    ok: true,
    stateKeys: [],
    durationMs: 0,
    scriptBytes: 1,
    outputBytes: 0,
    dumpOk: true,
};
function cannedSeam(calls) {
    return (prompt, opts) => {
        const kind = kindOf(prompt);
        calls.push({ kind, opts: opts ?? {} });
        const body = kind === "specific" ? SPECIFIC : kind === "merge" ? MERGE : REFLECTION_SCORED;
        return Promise.resolve(body);
    };
}
function readJournal(root) {
    const p = journalPathFor(root);
    if (!fs.existsSync(p))
        return [];
    return fs
        .readFileSync(p, "utf8")
        .split("\n")
        .filter((l) => l.trim() !== "")
        .map((l) => JSON.parse(l));
}
const roots = [];
afterEach(() => {
    resetLearnerPipelineForTests();
    for (const r of roots.splice(0))
        fs.rmSync(r, { recursive: true, force: true });
});
describe("RF-NARR-CEIL-01: the ceiling bounds the narrative wall, never the script", () => {
    it("a long script does not drain the narrative pool: the context phase still runs", async () => {
        const root = tmpRoot("polyrepl-narr-ceil-a-");
        roots.push(root);
        rememberReflectionActive(true, root);
        const clock = makeClock();
        const timers = makeTimers();
        const calls = [];
        const input = baseInput(root, clock.clock, timers, { llmQuery: cannedSeam(calls) });
        // The script ran for 500 s under a 60 s ceiling: only the NARRATIVE's own
        // pre-script wall (credited at most 26 s) may count against the ceiling.
        clock.advance(500_000);
        const pre = {
            deadline: createNarrativeDeadline({
                totalMs: 60_000,
                now: clock.now,
                setTimeoutFn: timers.setTimeoutFn,
                clearTimeoutFn: timers.clearTimeoutFn,
            }),
            learningActive: false,
            reflectionActive: true,
            effectiveBudgetMs: 60_000,
            turnEntryMs: 0,
            configuredMs: 60_000,
            ceilingMs: 60_000,
            journalPath: journalPathFor(root),
            stageATask: generateReflectionStageA(STAGE_INPUT, () => Promise.resolve(REFLECTION_SCORED), "lua"),
            // D8 anchors: when the narrative STARTED, how much pre-script wall it
            // may at most be credited, and which turn it belongs to.
            narrativeStartMs: 0,
            preScriptMaxCapMs: 26_000,
            turnId: "t-ceil-a",
        };
        const result = await runLearnerPipeline({ ...input, preNarrative: pre });
        // The pool survives the script: narrative wall, not script wall.
        expect(result.narrativeBudgetMs).toBeGreaterThanOrEqual(10_000);
        expect(result.narrativeBudgetMs).toBeLessThanOrEqual(60_000);
        // The context query RAN (a drained pool would have refused it pre-start).
        const contextCalls = calls.filter((c) => c.kind === "specific" || c.kind === "merge");
        expect(contextCalls.length).toBeGreaterThanOrEqual(1);
        // The context phase keeps its own cap (bounded by CONTEXT_PHASE_CAP_MS).
        for (const c of contextCalls) {
            expect(c.opts.leaseMs ?? 0).toBeLessThanOrEqual(12_000);
        }
        // The reflection verdict still published the score.
        expect(result.reflection).toContain("[score:+7]");
    });
    it("a pre-script wall that saturates the ceiling leaves pool 0 and refuses the context phase before it starts", async () => {
        const root = tmpRoot("polyrepl-narr-ceil-b-");
        roots.push(root);
        rememberReflectionActive(true, root);
        const clock = makeClock();
        const timers = makeTimers();
        const calls = [];
        const input = baseInput(root, clock.clock, timers, { llmQuery: cannedSeam(calls) });
        clock.advance(500_000);
        const pre = {
            deadline: createNarrativeDeadline({
                totalMs: 30_000,
                now: clock.now,
                setTimeoutFn: timers.setTimeoutFn,
                clearTimeoutFn: timers.clearTimeoutFn,
            }),
            learningActive: false,
            reflectionActive: true,
            effectiveBudgetMs: 30_000,
            turnEntryMs: 0,
            configuredMs: 30_000,
            ceilingMs: 30_000,
            journalPath: journalPathFor(root),
            stageATask: generateReflectionStageA(STAGE_INPUT, () => Promise.resolve(REFLECTION_SCORED), "lua"),
            narrativeStartMs: 0,
            // The pre-script wall may credit the WHOLE ceiling: it saturates it.
            preScriptMaxCapMs: 30_000,
            turnId: "t-ceil-b",
        };
        const result = await runLearnerPipeline({ ...input, preNarrative: pre });
        // The narrative wall consumed the whole ceiling: pool 0.
        expect(result.narrativeBudgetMs).toBe(0);
        // The context phase was refused BEFORE it started — never paid for.
        expect(calls.filter((c) => c.kind === "specific" || c.kind === "merge")).toEqual([]);
        // The truthful cause survives into the journal (M6): `budget`, not `provider`.
        const contextEvent = readJournal(root).find((e) => e.event === "context");
        expect(contextEvent).toBeDefined();
        expect(contextEvent?.cause).toBe("budget");
    });
});
