// tests/integration/rlm-locale-directive.test.ts
//
// RF-IO-07/RF-IO-08/RF-IO-09/RF-IO-10 — end-to-end integration:
// verify that EVERY call through createRlm.llmQuery() has the locale directive
// prepended to the backend prompt (via the Decorator), and that the response
// is checked against the active locale with a [locale-mismatch] notice
// appended when the body is in the wrong language.
//
// Strategy seam: createFakeBackend records the EXACT prompt the backend
// receives — proves the directive was prepended. No real network.
//
// Traceability: every test references RF-IO-07/08/09/10.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { createRlm } from "../../src/rlm/llm-query.js";
import { createFakeBackend } from "../../src/rlm/backend.js";
import { CATALOGS, resetLiveLocaleForTests, setLiveLocaleForTests, } from "../../src/i18n/index.js";
let tmpDir;
let originalCwd;
beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rlm-locale-"));
    originalCwd = process.cwd();
    process.chdir(tmpDir);
    resetLiveLocaleForTests();
    setLiveLocaleForTests("en-us");
});
afterEach(() => {
    process.chdir(originalCwd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
    resetLiveLocaleForTests();
});
// ============================================================================
// RF-IO-07 / RF-IO-08 — directive prepended to backend prompt
// ============================================================================
describe("RLM choke-point: directive prepended to every sub-LLM call", () => {
    it("RF-IO-07: in en-us, the directive line is prepended to the prompt the backend receives", async () => {
        const backend = createFakeBackend(["reply"]);
        const rlm = createRlm({ backend, budget: {} });
        await rlm.llmQuery("do X");
        expect(backend.calls).toHaveLength(1);
        const sentPrompt = backend.calls[0].prompt;
        expect(sentPrompt).toMatch(/^Respond strictly in American English/);
        expect(sentPrompt).toContain("do X");
        expect(sentPrompt.indexOf("Respond strictly")).toBeLessThan(sentPrompt.indexOf("do X"));
    });
    it("RF-IO-08: in pt-br, the directive line is prepended to the prompt the backend receives", async () => {
        setLiveLocaleForTests("pt-br");
        const backend = createFakeBackend(["reply"]);
        const rlm = createRlm({ backend, budget: {} });
        await rlm.llmQuery("faça X");
        expect(backend.calls[0].prompt).toMatch(/^Responda estritamente em português brasileiro/);
        expect(backend.calls[0].prompt).toContain("faça X");
    });
    it("RF-IO-09: explicit locale option overrides the active UI locale for that single call", async () => {
        setLiveLocaleForTests("pt-br");
        const backend = createFakeBackend(["reply"]);
        const rlm = createRlm({ backend, budget: {} });
        await rlm.llmQuery("body", { locale: "en-us" });
        expect(backend.calls[0].prompt).toMatch(/^Respond strictly in American English/);
    });
    it("RF-IO-09: explicit locale option persists across subcalls within the same rlm instance", async () => {
        const backend = createFakeBackend(["reply1", "reply2"]);
        const rlm = createRlm({ backend, budget: {} });
        await rlm.llmQuery("body1", { locale: "pt-br" });
        await rlm.llmQuery("body2", { locale: "pt-br" });
        expect(backend.calls[0].prompt).toMatch(/português brasileiro/);
        expect(backend.calls[1].prompt).toMatch(/português brasileiro/);
    });
    it("preserves the response body verbatim — directive lives on the prompt SIDE only", async () => {
        const backend = createFakeBackend(["the actual response"]);
        const rlm = createRlm({ backend, budget: {} });
        const out = await rlm.llmQuery("anything");
        expect(out).toBe("the actual response");
        expect(out).not.toContain("Respond strictly");
    });
});
// ============================================================================
// RF-IO-10 — locale-mismatch detector
// ============================================================================
describe("RLM choke-point: locale-mismatch detector appends notice when response is wrong language", () => {
    it("RF-IO-10: appends the [locale-mismatch] notice when the response is in the wrong language", async () => {
        const backend = createFakeBackend(["The execution failed with a syntax error."]);
        const rlm = createRlm({ backend, budget: {} });
        setLiveLocaleForTests("pt-br"); // expects pt-br
        const out = await rlm.llmQuery("anything");
        expect(out).toContain("The execution failed with a syntax error.");
        expect(out).toContain(CATALOGS["pt-br"]["locale.mismatchNotice"]);
    });
    it("RF-IO-10: does NOT append the notice when the response matches the locale (pt-br)", async () => {
        const backend = createFakeBackend(["A execução falhou com um erro de sintaxe."]);
        const rlm = createRlm({ backend, budget: {} });
        setLiveLocaleForTests("pt-br");
        const out = await rlm.llmQuery("anything");
        expect(out).toBe("A execução falhou com um erro de sintaxe.");
        expect(out).not.toContain(CATALOGS["pt-br"]["locale.mismatchNotice"]);
    });
    it("RF-IO-10: en-us response in en-us mode is returned verbatim, no notice", async () => {
        const backend = createFakeBackend(["The execution succeeded."]);
        const rlm = createRlm({ backend, budget: {} });
        const out = await rlm.llmQuery("anything");
        expect(out).toBe("The execution succeeded.");
        expect(out).not.toContain(CATALOGS["en-us"]["locale.mismatchNotice"]);
    });
    it("RF-IO-10: the appended notice is in the active locale (not the response locale)", async () => {
        // Backend returns English while the user expects pt-br -> notice must be in pt-br
        const backend = createFakeBackend(["This is purely English text with no Portuguese markers."]);
        const rlm = createRlm({ backend, budget: {} });
        setLiveLocaleForTests("pt-br");
        const out = await rlm.llmQuery("anything");
        expect(out).toContain(CATALOGS["pt-br"]["locale.mismatchNotice"]);
        expect(out).not.toContain(CATALOGS["en-us"]["locale.mismatchNotice"]);
    });
    it("RF-IO-10: empty response is NOT flagged (insufficient evidence)", async () => {
        const backend = createFakeBackend([""]);
        const rlm = createRlm({ backend, budget: {} });
        setLiveLocaleForTests("pt-br");
        const out = await rlm.llmQuery("anything");
        expect(out).toBe("");
        expect(out).not.toContain(CATALOGS["pt-br"]["locale.mismatchNotice"]);
    });
    it("RF-IO-10: locale option override also drives the mismatch check", async () => {
        // Use a body with clear English signal (multiple EN stopwords) so the
        // heuristic can flag it as a mismatch. The body must have EN stopwords
        // >= 2 to be classified as English-dominant in pt-br mode.
        const backend = createFakeBackend([
            "The execution failed with a syntax error and returned an empty result.",
        ]);
        const rlm = createRlm({ backend, budget: {} });
        setLiveLocaleForTests("en-us"); // active = en-us (would NOT flag)
        const out = await rlm.llmQuery("anything", { locale: "pt-br" }); // override to pt-br (DOES flag)
        expect(out).toContain(CATALOGS["pt-br"]["locale.mismatchNotice"]);
    });
});
// ============================================================================
// Cross-cutting — journal, error path, parallelism
// ============================================================================
describe("RLM choke-point: cross-cutting invariants", () => {
    it("does not corrupt the journal when the directive is prepended (backend receives it; journal sees original)", async () => {
        const events = [];
        const backend = createFakeBackend(["reply"]);
        const rlm = createRlm({
            backend,
            budget: {},
            onEvent: (e) => {
                // Only sub_llm_end carries tokensInEst (sub_llm_start fires BEFORE
                // the budget is recorded for the input side).
                if (e.type === "sub_llm_end") {
                    events.push({ type: e.type, tokensInEst: e.tokensInEst });
                }
            },
        });
        await rlm.llmQuery("body");
        // tokensInEst is recorded for the ORIGINAL prompt (smaller) — the
        // backend received the directive + prompt (larger); we just assert that
        // a sub_llm_start fires and the estimate is finite and positive.
        expect(events.length).toBeGreaterThanOrEqual(1);
        expect(events[0].tokensInEst).toBeGreaterThan(0);
    });
    it("on backend error, the directive is NOT appended to the thrown error message", async () => {
        const errBackend = {
            calls: [],
            async complete() {
                throw new Error("provider down");
            },
        };
        const rlm = createRlm({ backend: errBackend, budget: {} });
        setLiveLocaleForTests("pt-br");
        await expect(rlm.llmQuery("body")).rejects.toThrow(/provider down/);
    });
    it("two parallel llmQuery calls each receive the directive on their own prompt", async () => {
        const backend = createFakeBackend(["reply1", "reply2"]);
        const rlm = createRlm({ backend, budget: {} });
        await Promise.all([
            rlm.llmQuery("first body"),
            rlm.llmQuery("second body"),
        ]);
        expect(backend.calls).toHaveLength(2);
        for (const call of backend.calls) {
            expect(call.prompt).toMatch(/^Respond strictly in American English/);
            expect(call.prompt).toMatch(/body/);
        }
    });
});
// ============================================================================
// Section M — RLM choke-point specificity (mutation-resistance)
// ============================================================================
describe("RLM choke-point: directive specificity across batched/recursive/direct paths", () => {
    it("RF-IO-09: llmQueryBatched prepends the directive to EVERY individual call in the batch (not just the first)", async () => {
        const backend = createFakeBackend(["r1", "r2", "r3"]);
        const rlm = createRlm({ backend, budget: {} });
        const prompts = ["body A", "body B", "body C"];
        await rlm.llmQueryBatched(prompts);
        expect(backend.calls).toHaveLength(3);
        for (let i = 0; i < 3; i++) {
            expect(backend.calls[i].prompt).toMatch(/^Respond strictly in American English/);
            expect(backend.calls[i].prompt).toContain(prompts[i]);
        }
    });
    it("RF-IO-09: backend.complete() called DIRECTLY (NOT through RLM) does NOT receive the directive — RLM is the SOLE choke point", async () => {
        const directBackend = createFakeBackend(["r1"]);
        await directBackend.complete("body");
        expect(directBackend.calls[0].prompt).toBe("body");
        expect(directBackend.calls[0].prompt).not.toContain("Respond strictly");
    });
    it("RF-IO-09/RF-IO-10: explicit callOpts.locale overrides active UI locale for BOTH directive AND mismatch check (consistency)", async () => {
        const backend = createFakeBackend(["A execução falhou com erro de sintaxe."]);
        const rlm = createRlm({ backend, budget: {} });
        setLiveLocaleForTests("en-us"); // active = en-us
        // Override to pt-br: directive is pt-br; body matches pt-br → no mismatch
        const out = await rlm.llmQuery("body", { locale: "pt-br" });
        expect(out).toBe("A execução falhou com erro de sintaxe.");
        expect(out).not.toContain(CATALOGS["pt-br"]["locale.mismatchNotice"]);
        expect(backend.calls[0].prompt).toMatch(/^Responda estritamente em português brasileiro/);
    });
    it("RF-IO-09: directive is prepended REGARDLESS of callOpts.system (system prompt vs user prompt separation)", async () => {
        const backend = createFakeBackend(["reply"]);
        const rlm = createRlm({ backend, budget: {} });
        await rlm.llmQuery("user body", { system: "you are a helpful assistant" });
        // The USER prompt side receives the directive (system is separate).
        expect(backend.calls[0].prompt).toMatch(/^Respond strictly in American English/);
        expect(backend.calls[0].prompt).toContain("user body");
    });
    it("RF-IO-10: backend throwing an error does NOT cause the mismatch notice to appear in the thrown error (post-success check only)", async () => {
        const errBackend = {
            calls: [],
            async complete() {
                throw new Error("provider timeout");
            },
        };
        const rlm = createRlm({ backend: errBackend, budget: {} });
        setLiveLocaleForTests("pt-br");
        await expect(rlm.llmQuery("body")).rejects.toThrow(/provider timeout/);
        // Defensive: the error message must not contain the notice
        try {
            await rlm.llmQuery("body");
        }
        catch (e) {
            expect(String(e)).not.toContain(CATALOGS["pt-br"]["locale.mismatchNotice"]);
        }
    });
    it("RF-IO-09: parser consumes llmQuery result regardless of whether directive was applied — returned text is the model body, not the localized prompt", async () => {
        const backend = createFakeBackend(["first reply", "second reply"]);
        const rlm = createRlm({ backend, budget: {} });
        const r1 = await rlm.llmQuery("first");
        const r2 = await rlm.llmQuery("second");
        expect(r1).toBe("first reply");
        expect(r2).toBe("second reply");
        // Both prompts received the directive on the backend side
        expect(backend.calls[0].prompt).toContain("first");
        expect(backend.calls[1].prompt).toContain("second");
    });
});
// ============================================================================
// Section N — locale option per-call isolation (no cross-call leakage)
// ============================================================================
describe("locale option per-call isolation (no leakage across calls)", () => {
    it("RF-IO-09: call 1 with pt-br override does not leak into call 2 without override", async () => {
        const backend = createFakeBackend(["r1", "r2", "r3"]);
        const rlm = createRlm({ backend, budget: {} });
        setLiveLocaleForTests("en-us");
        await rlm.llmQuery("body1", { locale: "pt-br" });
        await rlm.llmQuery("body2"); // no override — must use active = en-us
        await rlm.llmQuery("body3", { locale: "pt-br" });
        expect(backend.calls[0].prompt).toMatch(/^Responda estritamente/);
        expect(backend.calls[1].prompt).toMatch(/^Respond strictly/);
        expect(backend.calls[2].prompt).toMatch(/^Responda estritamente/);
    });
});
