// tests/unit/repl/reflection-stage-a-cache.test.ts
//
// RF-3123 (I9 of docs/5W2H_SUBSECTION_OPTIMIZATION.html): stage A reads the script ONLY, so a
// byte-identical script in the same project, backend and UI locale reuses the model prose it already
// produced instead of paying another sub-LLM call (an agent re-runs the same probe or test command
// often). Only MODEL prose is cached; a degraded stage A is retried next time. Bounded (64 entries).
import { afterEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import { STAGE_A_CACHE_MAX, resetLearnerPipelineForTests, startPreScriptNarrative, } from "../../../src/repl/learner-pipeline.js";
import { rememberReflectionActive } from "../../../src/repl/reflection-flag.js";
import { rememberLocale } from "../../../src/i18n/index.js";
import { tmpRoot } from "../narrative-harness.js";
const roots = [];
afterEach(() => {
    resetLearnerPipelineForTests();
    for (const r of roots.splice(0))
        fs.rmSync(r, { recursive: true, force: true });
});
function project() {
    const root = tmpRoot("polyrepl-stagea-cache-");
    roots.push(root);
    rememberReflectionActive(true, root);
    return root;
}
function counter(reply = (n) => `1. [what] Answer number ${n}?`) {
    let stageA = 0;
    const llmQuery = async (prompt) => {
        if (!prompt.includes("REFLECTION STAGE A"))
            return "other";
        stageA += 1;
        const r = reply(stageA);
        if (r instanceof Error)
            throw r;
        return r;
    };
    return { llmQuery, calls: () => stageA };
}
async function stageA(root, code, llmQuery, language = "lua") {
    const pre = await startPreScriptNarrative({ projectRoot: root, language, code, ctx: {}, llmQuery: llmQuery });
    return pre.stageATask;
}
describe("RF-3123 content-addressed stage A cache", () => {
    it("RF-3123: an identical script reuses the model prose without a second call", async () => {
        const root = project();
        const q = counter();
        const first = await stageA(root, "print(1)", q.llmQuery);
        const second = await stageA(root, "print(1)", q.llmQuery);
        expect(q.calls()).toBe(1);
        expect(second.analysis).toBe(first.analysis);
        expect(second.llmUsed).toBe(true);
        expect(second.cached).toBe(true);
        expect(first.cached).toBeUndefined();
    });
    it.each([
        ["a different script", "print(2)", "lua"],
        ["the same script on another backend", "print(1)", "js"],
    ])("RF-3123: %s is a cache miss", async (_l, code, language) => {
        const root = project();
        const q = counter();
        await stageA(root, "print(1)", q.llmQuery);
        await stageA(root, code, q.llmQuery, language);
        expect(q.calls()).toBe(2);
    });
    it("RF-3123: a locale change is a cache miss (the prose language differs)", async () => {
        const root = project();
        const q = counter();
        await stageA(root, "print(1)", q.llmQuery);
        rememberLocale("pt-br", root);
        await stageA(root, "print(1)", q.llmQuery);
        expect(q.calls()).toBe(2);
    });
    it("RF-3123: two projects never share entries", async () => {
        const q = counter();
        await stageA(project(), "print(1)", q.llmQuery);
        await stageA(project(), "print(1)", q.llmQuery);
        expect(q.calls()).toBe(2);
    });
    it("RF-3123: a degraded stage A is never cached — the next identical turn asks the model again", async () => {
        const root = project();
        const q = counter((n) => (n === 1 ? new Error("upstream 400 bad request") : "1. [what] Recovered?"));
        const first = await stageA(root, "print(1)", q.llmQuery);
        expect(first.llmUsed).toBe(false);
        const second = await stageA(root, "print(1)", q.llmQuery);
        expect(q.calls()).toBe(2);
        expect(second.analysis).toContain("Recovered?");
    });
    it("RF-3123: the cache is bounded — the oldest entry is evicted past STAGE_A_CACHE_MAX", async () => {
        expect(STAGE_A_CACHE_MAX).toBe(64);
        const root = project();
        const q = counter();
        for (let i = 0; i <= STAGE_A_CACHE_MAX; i++)
            await stageA(root, `print(${i})`, q.llmQuery);
        expect(q.calls()).toBe(STAGE_A_CACHE_MAX + 1);
        await stageA(root, "print(64)", q.llmQuery); // newest: hit
        expect(q.calls()).toBe(STAGE_A_CACHE_MAX + 1);
        await stageA(root, "print(0)", q.llmQuery); // oldest: evicted
        expect(q.calls()).toBe(STAGE_A_CACHE_MAX + 2);
    });
    it("RF-3123: resetLearnerPipelineForTests clears the cache (test isolation)", async () => {
        const root = project();
        const q = counter();
        await stageA(root, "print(1)", q.llmQuery);
        resetLearnerPipelineForTests();
        await stageA(root, "print(1)", q.llmQuery);
        expect(q.calls()).toBe(2);
    });
});
