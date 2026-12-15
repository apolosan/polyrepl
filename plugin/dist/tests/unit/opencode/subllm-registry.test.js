// RF-OC-SUBLLM-01..05: under OpenCode the RLM sub-LLM runs through `ctx.experimental.generate.text`
// (stateless: no session, history or tools) with the session's own model, behind the same
// `HostRegistryLike.complete()` contract the pi and Claude Code registries implement.
import { describe, expect, it } from "vitest";
import { createOpenCodeRegistry, openCodeModel } from "../../../src/opencode/subllm.js";
const ctxOf = (systemPrompt, messages) => ({ systemPrompt, messages });
describe("RF-OC-SUBLLM: sub-LLM over OpenCode's generate API", () => {
    it("RF-OC-SUBLLM-01: sends system + conversation as one prompt with the session model and returns its text as an assistant message", async () => {
        const calls = [];
        const reg = createOpenCodeRegistry(async (input) => { calls.push(input); return { text: "narrative", tokens: { input: 12, output: 3 } }; });
        const model = openCodeModel({ providerID: "anthropic", id: "claude-x" });
        const r = await reg.complete(model, ctxOf("SYS-RULES", [{ role: "user", content: "first" }, { role: "assistant", content: [{ type: "text", text: "second" }] }]));
        expect(calls).toHaveLength(1);
        expect(calls[0].model).toEqual({ providerID: "anthropic", id: "claude-x" });
        expect(calls[0].prompt).toMatch(/SYS-RULES[\s\S]*first[\s\S]*second/);
        expect(r.content).toEqual([{ type: "text", text: "narrative" }]);
        expect(r.stopReason).toBe("stop");
        expect(r.usage.input).toBe(12);
        expect(r.usage.output).toBe(3);
    });
    it("RF-OC-SUBLLM-02: with no session model known yet the model is omitted (OpenCode's default model answers)", async () => {
        const calls = [];
        const reg = createOpenCodeRegistry(async (input) => { calls.push(input); return { text: "ok" }; });
        await reg.complete(openCodeModel(undefined), ctxOf(undefined, [{ role: "user", content: "q" }]));
        expect(calls[0].model).toBeUndefined();
    });
    it("RF-OC-SUBLLM-03: a provider failure is an error message (stopReason error + reason), never a thrown exception", async () => {
        const reg = createOpenCodeRegistry(async () => { throw new Error("provider down"); });
        const r = await reg.complete(openCodeModel(undefined), ctxOf(undefined, [{ role: "user", content: "q" }]));
        expect(r.stopReason).toBe("error");
        expect(r.errorMessage).toContain("provider down");
    });
    it("RF-OC-SUBLLM-04: timeoutMs bounds a call the API cannot cancel", async () => {
        const reg = createOpenCodeRegistry(() => new Promise(() => undefined));
        const t0 = Date.now();
        const r = await reg.complete(openCodeModel(undefined), ctxOf(undefined, [{ role: "user", content: "q" }]), { timeoutMs: 60 });
        expect(Date.now() - t0).toBeLessThan(2_000);
        expect(r.stopReason).toBe("error");
        expect(r.errorMessage).toMatch(/timeout/);
    });
    it("RF-OC-SUBLLM-05: an already-aborted signal returns an aborted error without calling the provider", async () => {
        let called = false;
        const reg = createOpenCodeRegistry(async () => { called = true; return { text: "x" }; });
        const ac = new AbortController();
        ac.abort();
        const r = await reg.complete(openCodeModel(undefined), ctxOf(undefined, [{ role: "user", content: "q" }]), { signal: ac.signal });
        expect(called).toBe(false);
        expect(r.stopReason).toBe("aborted");
    });
    it("RF-OC-SUBLLM-05b: openCodeModel keeps its identity when the session model is updated in place", () => {
        const m = openCodeModel(undefined);
        const same = m;
        Object.assign(m, openCodeModel({ providerID: "openai", id: "gpt-y" }));
        expect(same.provider).toBe("openai");
        expect(same.id).toBe("gpt-y");
    });
});
