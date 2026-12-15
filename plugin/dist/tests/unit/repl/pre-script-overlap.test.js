// tests/unit/repl/pre-script-overlap.test.ts
//
// RF-NARR-OVERLAP-01..03 + RF-NARR-LADDER-04 (leases): the script runs IN
// PARALLEL with [SITUATION] and the reflection stage A; after the script
// returns, ONLY the [reinforcement] stage is processed from [INPUT]+[OUTPUT].
// The situation reads the context of turn N-1 from DISK (never a serialized
// REPL round-trip) plus the script, never the output.
import { afterEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { runLearnerPipeline, startPreScriptNarrative, STAGE_A_LEASE_MS, STAGE_B_LEASE_MS, SITUATION_LADDER_LEASE_MS, postChainBudgetMs, resetLearnerPipelineForTests, } from "../../../src/repl/learner-pipeline.js";
import { readLastGeneral, writeLastGeneral, } from "../../../src/repl/learning-context-store.js";
import { rememberLearningActive } from "../../../src/repl/learning-flag.js";
import { rememberReflectionActive } from "../../../src/repl/reflection-flag.js";
import { parseReinforcementScore } from "../../../src/repl/learning-v3.js";
import { baseInput, makeClock, makeTimers, tmpRoot, SPECIFIC, MERGE, SITUATION_TEXT, } from "../narrative-harness.js";
const GENERAL_PREV = "The previous turn prepared the workspace.";
const STAGE_A_PROSE = "1. [what] What does this script do? It prints a greeting?\n" +
    "2. [why] Why print a greeting? To probe the surface?";
const STAGE_B_LINE = "1. [reinforcement] Steady step on the surface. [score:+8]";
const roots = [];
afterEach(() => {
    resetLearnerPipelineForTests();
    for (const root of roots.splice(0)) {
        fs.rmSync(root, { recursive: true, force: true });
    }
});
function overlapKind(prompt) {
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
function makeOverlapFake(clock) {
    const starts = [];
    const prompts = new Map();
    const canned = new Map();
    const query = (prompt, opts) => {
        const kind = overlapKind(prompt);
        if (opts?.signal?.aborted === true)
            return Promise.reject(abortError());
        starts.push(`${kind}@${clock.t}`);
        prompts.set(kind, [...(prompts.get(kind) ?? []), prompt]);
        const c = canned.get(kind);
        if (c instanceof Error)
            return Promise.reject(c);
        if (typeof c === "string")
            return Promise.resolve(c);
        if (typeof c === "function")
            return Promise.resolve(c());
        return new Promise((resolve, reject) => {
            opts?.signal?.addEventListener("abort", () => reject(abortError()), { once: true });
        });
    };
    return { query, starts, prompts, canned, kinds: () => starts.map((s) => s.split("@")[0]) };
}
function abortError() {
    const e = new Error("PROVIDER_ABORTED: sub-LLM request aborted");
    e.name = "ProviderAbortedError";
    return e;
}
describe("learning-context-store: the disk context of turn N-1", () => {
    it("writeLastGeneral / readLastGeneral round-trip the general", () => {
        const root = tmpRoot("polyrepl-overlap-");
        roots.push(root);
        expect(readLastGeneral(root)).toBeNull();
        writeLastGeneral(root, GENERAL_PREV, 3);
        expect(readLastGeneral(root)).toEqual({ general: GENERAL_PREV, turn: 3 });
    });
    it("a corrupt sidecar reads as null (never throws)", () => {
        const root = tmpRoot("polyrepl-overlap-");
        roots.push(root);
        writeLastGeneral(root, GENERAL_PREV, 1);
        fs.writeFileSync(path.join(root, ".agent", "learning", "last-context.json"), "not-json{{{");
        expect(readLastGeneral(root)).toBeNull();
    });
});
describe("RF-NARR-OVERLAP-01: the situation reads ctx N-1 + script, never the output", () => {
    it("the situation prompt carries the N-1 general and the script, and never the output", async () => {
        const root = tmpRoot("polyrepl-overlap-");
        roots.push(root);
        rememberLearningActive(true, root);
        rememberReflectionActive(false, root);
        writeLastGeneral(root, GENERAL_PREV, 2);
        const clock = makeClock();
        const timers = makeTimers();
        const fake = makeOverlapFake(clock.clock);
        const pre = await startPreScriptNarrative({
            projectRoot: root,
            language: "lua",
            code: "print('hi')",
            ctx: {},
            llmQuery: fake.query,
            now: clock.now,
            setTimeoutFn: timers.setTimeoutFn,
            clearTimeoutFn: timers.clearTimeoutFn,
            turnEntryMs: clock.clock.t,
        });
        const situationPrompt = fake.prompts.get("situation")?.[0] ?? "";
        expect(situationPrompt).toContain(GENERAL_PREV);
        expect(situationPrompt).toContain("print('hi')");
        expect(situationPrompt).not.toContain("OUTPUT");
        expect(pre.situationTask).toBeDefined();
    });
    it("turn 0 (no sidecar): the situation prompt carries the script only", async () => {
        const root = tmpRoot("polyrepl-overlap-");
        roots.push(root);
        rememberLearningActive(true, root);
        rememberReflectionActive(false, root);
        const clock = makeClock();
        const timers = makeTimers();
        const fake = makeOverlapFake(clock.clock);
        await startPreScriptNarrative({
            projectRoot: root,
            language: "lua",
            code: "print('hi')",
            ctx: {},
            llmQuery: fake.query,
            now: clock.now,
            setTimeoutFn: timers.setTimeoutFn,
            clearTimeoutFn: timers.clearTimeoutFn,
            turnEntryMs: clock.clock.t,
        });
        const situationPrompt = fake.prompts.get("situation")?.[0] ?? "";
        expect(situationPrompt).toContain("print('hi')");
        expect(situationPrompt).not.toContain(GENERAL_PREV);
    });
});
describe("RF-NARR-OVERLAP-02: situation + stage A start before the script ends", () => {
    it("both pre-script tasks are in flight the moment startPreScriptNarrative returns", async () => {
        const root = tmpRoot("polyrepl-overlap-");
        roots.push(root);
        rememberLearningActive(true, root);
        rememberReflectionActive(true, root);
        const clock = makeClock();
        const timers = makeTimers();
        const fake = makeOverlapFake(clock.clock);
        await startPreScriptNarrative({
            projectRoot: root,
            language: "lua",
            code: "print('hi')",
            ctx: {},
            llmQuery: fake.query,
            now: clock.now,
            setTimeoutFn: timers.setTimeoutFn,
            clearTimeoutFn: timers.clearTimeoutFn,
            turnEntryMs: clock.clock.t,
        });
        expect(fake.starts).toContain("situation@0");
        expect(fake.starts).toContain("stageA@0");
    });
    it("the chain and stage B run strictly AFTER the script (stage B kicked before the chain is awaited, D7)", async () => {
        const root = tmpRoot("polyrepl-overlap-");
        roots.push(root);
        rememberLearningActive(true, root);
        rememberReflectionActive(true, root);
        writeLastGeneral(root, GENERAL_PREV, 1);
        const clock = makeClock();
        const timers = makeTimers();
        const fake = makeOverlapFake(clock.clock);
        fake.canned.set("situation", SITUATION_TEXT);
        fake.canned.set("stageA", STAGE_A_PROSE);
        fake.canned.set("stageB", STAGE_B_LINE);
        fake.canned.set("specific", () => {
            clock.advance(3_000);
            return SPECIFIC;
        });
        fake.canned.set("merge", () => {
            clock.advance(3_000);
            return MERGE;
        });
        const pre = await startPreScriptNarrative({
            projectRoot: root,
            language: "lua",
            code: "print('hi')",
            ctx: {},
            llmQuery: fake.query,
            now: clock.now,
            setTimeoutFn: timers.setTimeoutFn,
            clearTimeoutFn: timers.clearTimeoutFn,
            turnEntryMs: clock.clock.t,
        });
        const input = baseInput(root, clock.clock, timers, {
            preNarrative: pre,
            llmQuery: fake.query,
            readContext: async () => ({ general: GENERAL_PREV, turn: 1 }),
        });
        const result = await runLearnerPipeline(input);
        const kinds = fake.kinds();
        const stageAAt = kinds.indexOf("stageA");
        const specificAt = kinds.indexOf("specific");
        const stageBAt = kinds.indexOf("stageB");
        expect(stageAAt).toBeGreaterThanOrEqual(0);
        expect(specificAt).toBeGreaterThan(stageAAt);
        // D7: the verdict is kicked BEFORE the context chain is awaited, so it
        // reaches the wire before the chain's specific call.
        expect(stageBAt).toBeLessThan(specificAt);
        // The situation section is the pre-script capture, not a chain byproduct.
        expect(result.situationSection ?? "").toContain("working copy");
        // The merged reflection carries stage A prose AND the stage B score.
        const reflection = result.reflection ?? "";
        expect(reflection).toContain("What does this script do?");
        expect(reflection).toContain("[score:+8]");
        expect(parseReinforcementScore(reflection)).toBe(8);
    });
    it("A18: no serialized REPL round-trip happens before the script (readContext is post-script)", async () => {
        const root = tmpRoot("polyrepl-overlap-");
        roots.push(root);
        rememberLearningActive(true, root);
        rememberReflectionActive(true, root);
        const clock = makeClock();
        const timers = makeTimers();
        const fake = makeOverlapFake(clock.clock);
        fake.canned.set("situation", SITUATION_TEXT);
        fake.canned.set("stageA", STAGE_A_PROSE);
        fake.canned.set("stageB", STAGE_B_LINE);
        fake.canned.set("specific", SPECIFIC);
        let readContextAt = -1;
        let readContextCalls = 0;
        const pre = await startPreScriptNarrative({
            projectRoot: root,
            language: "lua",
            code: "print('hi')",
            ctx: {},
            llmQuery: fake.query,
            now: clock.now,
            setTimeoutFn: timers.setTimeoutFn,
            clearTimeoutFn: timers.clearTimeoutFn,
            turnEntryMs: clock.clock.t,
        });
        const stageAStartedAt = clock.clock.t;
        clock.advance(10); // the script "runs"
        const input = baseInput(root, clock.clock, timers, {
            preNarrative: pre,
            llmQuery: fake.query,
            readContext: async () => {
                readContextCalls += 1;
                readContextAt = clock.clock.t;
                return null;
            },
        });
        await runLearnerPipeline(input);
        expect(readContextCalls).toBe(1);
        expect(readContextAt).toBeGreaterThan(stageAStartedAt);
    });
});
describe("RF-NARR-OVERLAP-03: a cancelled turn stops paying", () => {
    it("after the caller aborts, no further narrative call starts and the turn still returns", async () => {
        const root = tmpRoot("polyrepl-overlap-");
        roots.push(root);
        rememberLearningActive(true, root);
        rememberReflectionActive(true, root);
        const clock = makeClock();
        const timers = makeTimers();
        const fake = makeOverlapFake(clock.clock);
        const controller = new AbortController();
        const pre = await startPreScriptNarrative({
            projectRoot: root,
            language: "lua",
            code: "print('hi')",
            ctx: {},
            llmQuery: fake.query,
            now: clock.now,
            setTimeoutFn: timers.setTimeoutFn,
            clearTimeoutFn: timers.clearTimeoutFn,
            turnEntryMs: clock.clock.t,
            signal: controller.signal,
        });
        expect(fake.starts.length).toBeGreaterThan(0);
        controller.abort();
        const input = baseInput(root, clock.clock, timers, {
            preNarrative: pre,
            llmQuery: fake.query,
            readContext: async () => null,
        });
        const result = await runLearnerPipeline(input); // never throws
        const kinds = fake.kinds();
        expect(kinds).not.toContain("stageB");
        expect(kinds).not.toContain("specific");
        expect(kinds).not.toContain("merge");
        expect(result.reflection).toBeDefined(); // degraded, never broken
    });
});
describe("RF-NARR-LADDER-04: the split-phase leases and the post-script chain budget", () => {
    it("the leases are stageA 26 s, stageB 8 s, situation 25 s", () => {
        expect(STAGE_A_LEASE_MS).toBe(26_000);
        expect(STAGE_B_LEASE_MS).toBe(20_000); // RF-3114 (2026-11-16, exception d: owner approved D1 "stage B lease 8 s -> 20 s")
        expect(SITUATION_LADDER_LEASE_MS).toBe(25_000); // RF-NARR-SIT-01: pays the measured answer window
    });
    it("postChainBudgetMs reserves the stage B slice and floors at zero", () => {
        expect(postChainBudgetMs(60_000)).toBe(40_000); // 60 000 - 20 000 stage-B lease // RF-3114 (2026-11-16, exception d: owner approved D1 "stage B lease 8 s -> 20 s")
        expect(postChainBudgetMs(20_000)).toBe(0); // the window floors at the lease
    });
});
