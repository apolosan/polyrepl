// tests/unit/repl/reflection-budget.test.ts
//
// RNF-SF-01 / RNF-SF-02 / RNF-SF-03: the [REFLECTION] phase is time- and byte-bounded.
//
// Contract under test (observable behaviour only — no "the constant looks reasonable"):
//   RNF-SF-01  the effective narrative budget can NEVER exceed 20 s, whatever
//              POLYREPL_NARRATIVE_TOTAL_MS says, and the phase cap is actually
//              enforced against the injected clock: firing the phase timer degrades
//              the reflection while budget remains, and a smaller configured budget
//              moves that very timer;
//   RNF-SF-02  the evidence the prompt carries is bounded in UTF-8 BYTES (script +
//              output <= REFLECTION_PROMPT_EVIDENCE_CAP), the truncation marker is
//              INSIDE the cap, and a multi-byte body is never cut mid-character;
//   RNF-SF-03  a sub-LLM that never answers does not hang the turn: once the
//              deadline expires the pipeline returns with the documented notice.
import { describe, expect, it } from "vitest";
import { runLearnerPipeline, REFLECTION_PHASE_CAP_MS, } from "../../../src/repl/learner-pipeline.js";
import { NARRATIVE_TOTAL_DEFAULT_MS, NARRATIVE_TOTAL_MAX_MS, narrativeTotalMs, } from "../../../src/repl/narrative-deadline.js";
import { generateReflection, REFLECTION_PROMPT_EVIDENCE_CAP, } from "../../../src/repl/reflection.js";
import { baseInput, flush, makeClock, makeFakeQuery, makeTimers, SPECIFIC, tmpRoot, } from "../narrative-harness.js";
const PER_SIDE_CAP = REFLECTION_PROMPT_EVIDENCE_CAP / 2;
/** Slice the SCRIPT fence body out of the reflection prompt. */
function scriptEvidence(prompt) {
    const start = prompt.indexOf("```lua\n");
    expect(start, "the prompt carries a lua evidence fence").toBeGreaterThanOrEqual(0);
    const bodyStart = start + "```lua\n".length;
    const end = prompt.indexOf("\n```", bodyStart);
    expect(end, "the script fence is closed").toBeGreaterThanOrEqual(0);
    return prompt.slice(bodyStart, end);
}
/** Slice the OUTPUT fence body out of the reflection prompt. */
function outputEvidence(prompt) {
    const start = prompt.indexOf("```text\n");
    expect(start, "the prompt carries a text evidence fence").toBeGreaterThanOrEqual(0);
    const bodyStart = start + "```text\n".length;
    const end = prompt.indexOf("\n```", bodyStart);
    expect(end, "the output fence is closed").toBeGreaterThanOrEqual(0);
    return prompt.slice(bodyStart, end);
}
function reflectionInput(overrides = {}) {
    return {
        input: "print('hi')",
        output: "hi\n",
        ok: true,
        stateKeys: [],
        prevStateKeys: [],
        durationMs: 5,
        scriptBytes: 10,
        outputBytes: 3,
        dumpOk: true,
        ...overrides,
    };
}
async function capturedPrompt(inp) {
    let prompt = "";
    await generateReflection(inp, async (p) => {
        prompt = p;
        return "1. [what] What happened? The script printed.\n2. [reinforcement] ok [score:+1]";
    });
    return prompt;
}
// A lone surrogate means the truncation split a character in half. In `u` mode a
// well-formed astral character (🙂) is ONE code point, so it does not match the BMP
// surrogate ranges; only an unpaired half does.
const LONE_SURROGATE = /[\uD800-\uDFFF]/u;
describe("RNF-SF-01: the narrative budget can never exceed 60 s", () => {
    // RNF-SF-01 re-amended 2026-11-10 by owner instruction: the ceiling rose
    // 20 s -> 60 s for the ladder arithmetic (RF-NARR-TOLERANCE-02).
    it("RNF-SF-01: POLYREPL_NARRATIVE_TOTAL_MS cannot raise the budget past 60 s", () => {
        expect(narrativeTotalMs({ POLYREPL_NARRATIVE_TOTAL_MS: "120000" })).toBe(60_000);
        expect(NARRATIVE_TOTAL_MAX_MS).toBeLessThanOrEqual(60_000);
        expect(NARRATIVE_TOTAL_DEFAULT_MS).toBeLessThanOrEqual(60_000);
        // The resolver still honours a value below the ceiling.
        expect(narrativeTotalMs({ POLYREPL_NARRATIVE_TOTAL_MS: "5000" })).toBe(5_000);
    });
    it("RNF-SF-01: firing the phase-cap timer degrades the reflection while budget remains", async () => {
        const root = tmpRoot("polyrepl-reflection-cap-");
        try {
            const clock = makeClock();
            const timers = makeTimers();
            const fake = makeFakeQuery(clock.clock);
            fake.canned.set("specific", SPECIFIC);
            // The reflection stays pending until the test fires its timer.
            const result = await (async () => {
                const pending = runLearnerPipeline(baseInput(root, clock.clock, timers, {
                    llmQuery: fake.query,
                    narrativeTotalMs: NARRATIVE_TOTAL_DEFAULT_MS,
                }));
                await flush();
                // Only the phase cap fires: 4 s of the 20 s budget are still untouched.
                timers.fireMs(REFLECTION_PHASE_CAP_MS);
                return pending;
            })();
            expect(REFLECTION_PHASE_CAP_MS).toBeLessThan(NARRATIVE_TOTAL_DEFAULT_MS);
            expect(result.reflection).toContain("sub-LLM generation failed");
        }
        finally {
            (await import("node:fs")).rmSync(root, { recursive: true, force: true });
        }
    });
    it("RNF-SF-01: a smaller configured budget moves the enforcing timer", async () => {
        const root = tmpRoot("polyrepl-reflection-budget-clock-");
        try {
            const clock = makeClock();
            const timers = makeTimers();
            const fake = makeFakeQuery(clock.clock);
            fake.canned.set("specific", SPECIFIC);
            const configured = 3_000;
            const pending = runLearnerPipeline(baseInput(root, clock.clock, timers, {
                llmQuery: fake.query,
                narrativeTotalMs: configured,
            }));
            await flush();
            // The phase cap is clamped to the remaining budget: no timer at 16 s exists.
            const scheduled = timers.pending.filter((h) => !h.cleared).map((h) => h.ms);
            expect(scheduled).not.toContain(REFLECTION_PHASE_CAP_MS);
            timers.fireMs(configured);
            const result = await pending;
            expect(result.reflection).toContain("sub-LLM generation failed");
        }
        finally {
            (await import("node:fs")).rmSync(root, { recursive: true, force: true });
        }
    });
});
describe("RNF-SF-02: the prompt evidence is byte-bounded", () => {
    it("RNF-SF-02: a multi-byte script and output stay within the byte cap with the marker inside it", async () => {
        // 3000 x 'é' = 6000 bytes but only 3000 UTF-16 units: a character-based cap
        // would emit 4000 bytes for the script alone.
        const script = "é".repeat(3_000);
        // 1500 x '🙂' = 6000 bytes and 3000 UTF-16 units (surrogate pairs).
        const output = "🙂".repeat(1_500);
        const prompt = await capturedPrompt(reflectionInput({ input: script, output }));
        const scriptPart = scriptEvidence(prompt);
        const outputPart = outputEvidence(prompt);
        const scriptBytes = Buffer.byteLength(scriptPart, "utf8");
        const outputBytes = Buffer.byteLength(outputPart, "utf8");
        expect(Buffer.byteLength(script, "utf8")).toBeGreaterThan(PER_SIDE_CAP);
        expect(Buffer.byteLength(output, "utf8")).toBeGreaterThan(PER_SIDE_CAP);
        expect(scriptBytes).toBeLessThanOrEqual(PER_SIDE_CAP);
        expect(outputBytes).toBeLessThanOrEqual(PER_SIDE_CAP);
        expect(scriptBytes + outputBytes).toBeLessThanOrEqual(REFLECTION_PROMPT_EVIDENCE_CAP);
        // The marker is part of the bounded slice, so it is INSIDE the cap.
        expect(scriptPart).toMatch(/\[\+\d+ bytes cut from prompt evidence\]/);
        expect(outputPart).toMatch(/\[\+\d+ bytes cut from prompt evidence\]/);
        // Every byte of the kept prefix is real evidence, not half a character.
        expect(LONE_SURROGATE.test(scriptPart)).toBe(false);
        expect(LONE_SURROGATE.test(outputPart)).toBe(false);
    });
    it("RNF-SF-02: a cut that lands inside a surrogate pair keeps valid UTF-8", async () => {
        // 1 ASCII + 1500 emoji: the naive 2000-UTF-16-unit cut would split pair #1000.
        const input = "a" + "🙂".repeat(1_500);
        const prompt = await capturedPrompt(reflectionInput({ input }));
        const scriptPart = scriptEvidence(prompt);
        expect(Buffer.byteLength(scriptPart, "utf8")).toBeLessThanOrEqual(PER_SIDE_CAP);
        expect(LONE_SURROGATE.test(scriptPart)).toBe(false);
        // The evidence survives round-tripping and the marker reports the byte loss.
        expect(scriptPart).toMatch(/\[\+\d+ bytes cut from prompt evidence\]/);
        expect(scriptPart.startsWith("a🙂")).toBe(true);
    });
    it("RNF-SF-02: evidence below the cap is carried verbatim", async () => {
        const script = "print('é🙂')";
        const prompt = await capturedPrompt(reflectionInput({ input: script, output: "é🙂\n" }));
        expect(scriptEvidence(prompt)).toBe(script);
        expect(outputEvidence(prompt)).toBe("é🙂\n");
    });
});
describe("RNF-SF-03: a hung sub-LLM never hangs the turn", () => {
    it("RNF-SF-03: the pipeline degrades and returns once the deadline expires", async () => {
        const root = tmpRoot("polyrepl-reflection-budget-");
        try {
            const clock = makeClock();
            const timers = makeTimers();
            // A sub-LLM that never answers: the turn must not wait for it.
            const hanging = () => new Promise(() => { });
            const input = baseInput(root, clock.clock, timers, {
                llmQuery: hanging,
                narrativeTotalMs: 1_000,
            });
            const started = Date.now();
            const pending = runLearnerPipeline(input);
            await flush();
            // The fake scheduler only fires when the test says so.
            timers.fireMs(1_000);
            const result = await pending;
            const elapsed = Date.now() - started;
            expect(elapsed).toBeLessThan(2_000);
            // The section DEGRADES: the body carries the documented failure notice
            // instead of an analysis, and the turn never waits for the hung sub-LLM.
            expect(result.reflection).toContain("sub-LLM generation failed");
            expect(result.reflection).toContain("NARRATIVE_DEADLINE_EXCEEDED");
        }
        finally {
            (await import("node:fs")).rmSync(root, { recursive: true, force: true });
        }
    });
});
