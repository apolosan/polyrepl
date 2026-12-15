// tests/integration/narrative-conformance.test.ts
//
// RF-NARR-DEADLINE / RF-LP-93 / RF-CONF-01 + jev D25: the six backends share
// ONE narrative orchestration (src/repl/learner-pipeline.ts).
//
// After D25 every backend routes its narrative phase through runLearnerPipeline,
// so the six REPLs MUST produce the SAME section set and the SAME degradation
// behaviour for the same evidence. This battery pins that contract at the seam
// the backends share (driving all six real interpreter sessions here would
// require six toolchains; julia/sbcl are absent on most hosts). It also pins
// the routing itself: every backend tool file must call runLearnerPipeline.
//
// Timing is asserted STRUCTURALLY (overlap), not as a fragile wall-clock
// number: with a 300 ms fake registry the OLD sequential graph floors at
// 3 x 300 = 900 ms (specific + merge + reflection); the ruled parallel graph
// completes in ~600 ms. The overlap assertion below (reflection starts before
// the context chain finishes) can only pass on the parallel graph, whatever
// the host's timer slop. A generous 30 s hang guard keeps a serialization
// deadlock from surfacing as a vitest timeout.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { runLearnerPipeline, resetLearnerPipelineForTests, } from "../../src/repl/learner-pipeline.js";
import { rememberLearningActive } from "../../src/repl/learning-flag.js";
import { SITUATION_EMPTY_ENV_NOTICE } from "../../src/repl/situation.js";
import { readEvents, journalPathFor } from "../../src/repl/journal.js";
import { resetProactiveRequestsForTests } from "../../src/repl/learning-proactive.js";
const ROOT = path.resolve(".");
const BACKEND_FILES = [
    "src/tools/luarepl.ts",
    "src/tools/pyrepl.ts",
    "src/tools/jsrepl.ts",
    "src/tools/shellrepl.ts",
    "src/tools/juliaRepl.ts",
    "src/tools/sbclRepl.ts",
];
const LANGUAGES = ["lua", "python", "js", "shell", "julia", "lisp"];
const SPECIFIC = "The agent printed a greeting to the output.";
const MERGE = "Earlier turns prepared the workspace. The agent printed a greeting.";
const REFLECTION_SCORED = "1. [what] What was done? The agent printed a greeting.\n" +
    "2. [reinforcement] Steady progress on the task. [score:+7]";
function tmpRoot(prefix) {
    return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}
/** Real 300 ms delayed fake sub-LLM with wall-clock start/end tracking. */
function makeDelayedQuery(delayMs) {
    const starts = [];
    const ends = [];
    const kindOf = (prompt) => prompt.includes("SITUATION CAPTURE")
        ? "situation"
        : prompt.includes("PREVIOUS GENERAL")
            ? "merge"
            : prompt.includes("ACTION EVIDENCE")
                ? "specific"
                : "reflection";
    const bodyOf = (kind) => kind === "specific"
        ? SPECIFIC
        : kind === "merge"
            ? MERGE
            : kind === "reflection"
                ? REFLECTION_SCORED
                : "unused";
    const query = (prompt) => {
        const kind = kindOf(prompt);
        starts.push({ kind, at: Date.now() });
        return new Promise((resolve) => {
            setTimeout(() => {
                ends.push({ kind, at: Date.now() });
                resolve(bodyOf(kind));
            }, delayMs);
        });
    };
    return { query, starts, ends };
}
describe("RF-LP-93 D25: every backend routes its narrative through the shared pipeline", () => {
    for (const rel of BACKEND_FILES) {
        it(`${rel}: calls runLearnerPipeline`, () => {
            expect(fs.readFileSync(path.join(ROOT, rel), "utf8")).toContain("runLearnerPipeline(");
        });
    }
});
describe("RF-NARR-DEADLINE: identical section sets across the six languages", () => {
    it("same evidence yields the same section presence in every language", async () => {
        const seen = {};
        for (const language of LANGUAGES) {
            const tmp = tmpRoot("narr-conf-");
            try {
                resetLearnerPipelineForTests();
                const { query } = makeDelayedQuery(0);
                const result = await runLearnerPipeline({
                    projectRoot: tmp,
                    language,
                    code: "print('hi')",
                    ok: true,
                    durationMs: 5,
                    rawOutput: "hi\n",
                    stateKeys: [],
                    dumpOk: true,
                    ctx: {},
                    llmQuery: query,
                    turnEntryMs: Date.now(),
                    readContext: async () => null,
                    writeContext: async () => { },
                });
                seen[language] = {
                    context: result.contextSection !== undefined,
                    situation: result.situationSection !== undefined,
                    recommended: result.learningSections.recommendedActions !== undefined,
                    learning: result.learningSections.learning,
                };
                expect(result.contextSection).toBe(SPECIFIC);
                expect(result.reflection).toContain("[score:+7]");
            }
            finally {
                fs.rmSync(tmp, { recursive: true, force: true });
            }
        }
        const first = seen[LANGUAGES[0] ?? "lua"];
        for (const language of LANGUAGES) {
            expect(seen[language], `${language} diverges`).toEqual(first);
        }
    }, 30_000);
    it("no-model degradation is identical in every language", async () => {
        const seen = {};
        for (const language of LANGUAGES) {
            const tmp = tmpRoot("narr-deg-");
            try {
                resetLearnerPipelineForTests();
                // RF-NARR-REG (§5.5): the learner ships ON; this battery compares the
                // NO-MODEL degradation of the narrative itself, so the learner is off.
                rememberLearningActive(false, tmp);
                const result = await runLearnerPipeline({
                    projectRoot: tmp,
                    language,
                    code: "print('hi')",
                    ok: true,
                    durationMs: 5,
                    rawOutput: "hi\n",
                    stateKeys: [],
                    dumpOk: true,
                    ctx: {},
                    turnEntryMs: Date.now(),
                    readContext: async () => null,
                    writeContext: async () => { },
                });
                expect(result.contextSection).toContain("sub-LLM not active this turn");
                expect(result.situationSection).toBeUndefined();
                expect(result.learningSections.recommendedActions).toBeUndefined();
                expect(result.reflection).toContain("sub-LLM not active this turn");
                seen[language] = {
                    contextSection: result.contextSection,
                    situationSection: result.situationSection,
                    learningSections: result.learningSections,
                };
            }
            finally {
                fs.rmSync(tmp, { recursive: true, force: true });
            }
        }
        const first = seen[LANGUAGES[0] ?? "lua"];
        for (const language of LANGUAGES) {
            expect(seen[language], `${language} diverges`).toEqual(first);
        }
    }, 30_000);
    it("learning on with empty env: the unavailable notice is identical in every language", async () => {
        // D44: the notice fires only when BOTH inputs are empty — no model means no
        // fresh context either, so the environment body and the rolling context are
        // both absent and the call is skipped in every language.
        const seen = {};
        for (const language of LANGUAGES) {
            const tmp = tmpRoot("narr-lon-");
            try {
                rememberLearningActive(true, tmp);
                resetLearnerPipelineForTests();
                const result = await runLearnerPipeline({
                    projectRoot: tmp,
                    language,
                    code: "print('hi')",
                    ok: true,
                    durationMs: 5,
                    rawOutput: "hi\n",
                    stateKeys: [],
                    dumpOk: true,
                    ctx: {},
                    turnEntryMs: Date.now(),
                    readContext: async () => null,
                    writeContext: async () => { },
                });
                expect(result.situationSection).toBe(SITUATION_EMPTY_ENV_NOTICE);
                seen[language] = {
                    situationSection: result.situationSection,
                    recommendedActions: result.learningSections.recommendedActions,
                };
            }
            finally {
                fs.rmSync(tmp, { recursive: true, force: true });
            }
        }
        const first = seen[LANGUAGES[0] ?? "lua"];
        for (const language of LANGUAGES) {
            expect(seen[language], `${language} diverges`).toEqual(first);
        }
    }, 30_000);
});
describe("RF-NARR-DEADLINE D25: overlap holds end to end with a 300 ms registry", () => {
    it("reflection starts before the context chain finishes (parallel critical path)", async () => {
        const tmp = tmpRoot("narr-wall-");
        try {
            resetLearnerPipelineForTests();
            const { query, starts, ends } = makeDelayedQuery(300);
            const wall0 = Date.now();
            const result = await runLearnerPipeline({
                projectRoot: tmp,
                language: "lua",
                code: "print('hi')",
                ok: true,
                durationMs: 5,
                rawOutput: "hi\n",
                stateKeys: [],
                dumpOk: true,
                ctx: {},
                llmQuery: query,
                turnEntryMs: Date.now(),
                readContext: async () => null,
                writeContext: async () => { },
            });
            const wall = Date.now() - wall0;
            const reflectionStart = starts.find((s) => s.kind === "reflection")?.at ?? Infinity;
            const specificEnd = ends.find((s) => s.kind === "specific")?.at ?? -Infinity;
            // Structural proof of parallelism: the sequential graph (specific ->
            // merge -> reflection) can never start reflection before specific ends.
            expect(reflectionStart).toBeLessThan(specificEnd);
            expect(result.contextGeneral).toBe(SPECIFIC);
            // Hang guard only — the overlap assertion above carries the requirement.
            expect(wall).toBeLessThan(30_000);
        }
        finally {
            fs.rmSync(tmp, { recursive: true, force: true });
        }
    }, 30_000);
});
const SITUATION = "The working copy is clean and the previous turn succeeded.";
function writeLearningState(root, active) {
    const dir = path.join(root, ".agent");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(dir + "/polyrepl-state.json", JSON.stringify({ __polyrepl_learning_active__: active }));
}
function writeLearningCard(root, sig, label) {
    const dir = path.join(root, ".agent", "learning");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "status.json"), JSON.stringify({ v: 1, turns: 25, min_samples: 20, proactive: [{ sig, label }] }));
}
/** Canned fake sub-LLM keyed by prompt marker (instant replies, fully deterministic). */
function makeCannedQuery() {
    return (prompt) => {
        if (prompt.includes("SITUATION CAPTURE"))
            return Promise.resolve(SITUATION);
        if (prompt.includes("PREVIOUS GENERAL"))
            return Promise.resolve(MERGE);
        if (prompt.includes("ACTION EVIDENCE"))
            return Promise.resolve(SPECIFIC);
        return Promise.resolve(REFLECTION_SCORED);
    };
}
/** Fake host model registry: records every narrative call for the tool-less assertion. */
function makeToolLessRegistry() {
    const calls = [];
    return {
        calls,
        registry: {
            async complete(_model, context, _options) {
                calls.push({ tools: context.tools });
                const prompt = String(context.messages[0]?.content ?? "");
                const text = prompt.includes("SITUATION CAPTURE")
                    ? SITUATION
                    : prompt.includes("PREVIOUS GENERAL")
                        ? MERGE
                        : prompt.includes("ACTION EVIDENCE")
                            ? SPECIFIC
                            : REFLECTION_SCORED;
                return { role: "assistant", content: [{ type: "text", text }], stopReason: "stop" };
            },
        },
    };
}
describe("RNF-2010 D43(2): the learning decision flows through learningSectionsFor in every language", () => {
    it("learning OFF omits every learning section, all six backends", async () => {
        for (const language of LANGUAGES) {
            const tmp = tmpRoot("narr-sec-off-");
            try {
                resetLearnerPipelineForTests();
                // RF-NARR-REG (§5.5): the learner ships ON; this battery exercises the
                // OFF decision, so it is stated explicitly.
                rememberLearningActive(false, tmp);
                const result = await runLearnerPipeline({
                    projectRoot: tmp,
                    language,
                    code: "print('hi')",
                    ok: true,
                    durationMs: 5,
                    rawOutput: "hi\n",
                    stateKeys: [],
                    dumpOk: true,
                    ctx: {},
                    llmQuery: makeCannedQuery(),
                    turnEntryMs: Date.now(),
                    readContext: async () => null,
                    writeContext: async () => { },
                });
                expect(result.learningSections, `${language}: off means no sections`).toEqual({});
                expect(result.situationSection).toBeUndefined();
                expect(result.learningSections.recommendedActions).toBeUndefined();
            }
            finally {
                fs.rmSync(tmp, { recursive: true, force: true });
            }
        }
    }, 30_000);
    it("learning ON with a card takes, marks and journals the proposal, all six backends", async () => {
        for (const language of LANGUAGES) {
            const tmp = tmpRoot("narr-sec-on-");
            try {
                writeLearningState(tmp, true);
                const sig = `test|${language}`;
                const label = `test label ${language}`;
                writeLearningCard(tmp, sig, label);
                resetProactiveRequestsForTests();
                resetLearnerPipelineForTests();
                const result = await runLearnerPipeline({
                    projectRoot: tmp,
                    language,
                    code: "print('hi')",
                    ok: true,
                    durationMs: 5,
                    rawOutput: "hi\n",
                    stateKeys: [],
                    dumpOk: true,
                    ctx: {},
                    llmQuery: makeCannedQuery(),
                    turnEntryMs: Date.now(),
                    readContext: async () => null,
                    writeContext: async () => { },
                });
                expect(result.learningSections.learning, `${language}: proposal rendered`).toContain(label);
                const events = readEvents(journalPathFor(tmp));
                const marked = events.find((e) => e.event === "proactive_surfaced" && e.sig === sig);
                expect(marked, `${language}: proposal marked and journaled`).toBeDefined();
            }
            finally {
                fs.rmSync(tmp, { recursive: true, force: true });
            }
        }
    }, 60_000);
});
describe("RF-NMCP-024 D43(3): the narrative query is tool-less in every language", () => {
    it("every narrative sub-call reaches the registry without tools", async () => {
        for (const language of LANGUAGES) {
            const tmp = tmpRoot("narr-tools-");
            try {
                resetLearnerPipelineForTests();
                // RF-NARR-REG (§5.5): the learner ships ON; this battery counts the
                // narrative calls only (specific + reflection), so the learner is off.
                rememberLearningActive(false, tmp);
                const { calls, registry } = makeToolLessRegistry();
                const result = await runLearnerPipeline({
                    projectRoot: tmp,
                    language,
                    code: "print('hi')",
                    ok: true,
                    durationMs: 5,
                    rawOutput: "hi\n",
                    stateKeys: [],
                    dumpOk: true,
                    ctx: { modelRegistry: registry, model: { id: "test-model" } },
                    turnEntryMs: Date.now(),
                    readContext: async () => null,
                    writeContext: async () => { },
                });
                expect(calls.length, `${language}: specific + reflection`).toBe(2);
                for (const call of calls) {
                    expect(call.tools, `${language}: tool-less`).toBeUndefined();
                }
                expect(result.contextGeneral).toBe(SPECIFIC);
            }
            finally {
                fs.rmSync(tmp, { recursive: true, force: true });
            }
        }
    }, 60_000);
});
describe("RF-2003 D44: empty env with fresh context still runs the situation call", () => {
    it("the rolling context reaches the situation prompt in every language", async () => {
        for (const language of LANGUAGES) {
            const tmp = tmpRoot("narr-d44-");
            try {
                rememberLearningActive(true, tmp);
                resetLearnerPipelineForTests();
                const seen = [];
                const query = async (prompt) => {
                    if (prompt.includes("SITUATION CAPTURE"))
                        seen.push(prompt);
                    return makeCannedQuery()(prompt);
                };
                const result = await runLearnerPipeline({
                    projectRoot: tmp,
                    language,
                    code: "print('hi')",
                    ok: true,
                    durationMs: 5,
                    rawOutput: "hi\n",
                    stateKeys: [],
                    dumpOk: true,
                    ctx: {},
                    llmQuery: query,
                    turnEntryMs: Date.now(),
                    readContext: async () => null,
                    writeContext: async () => { },
                });
                expect(seen, `${language}: situation ran`).toHaveLength(1);
                expect(seen[0]).toContain("Rolling context so far:");
                expect(seen[0]).toContain(SPECIFIC);
                expect(result.situationSection).toBe(SITUATION);
            }
            finally {
                fs.rmSync(tmp, { recursive: true, force: true });
            }
        }
    }, 30_000);
});
