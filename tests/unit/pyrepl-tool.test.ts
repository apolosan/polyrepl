// RF-94: pyrepl sub-LLM wiring — `buildSessionRlm(ctx, projectRoot, env)` is the
// extracted helper that pyreplTool.execute() uses to build its RLM. Pure function
// (no I/O, no subprocess); given a ctx with modelRegistry+model it returns an
// Rlm; when the gate is closed it returns null (graceful degradation).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildSessionRlm, type BuildSessionRlmEnv } from "../../src/repl/rlm-wiring.js";

type FakeRegistry = {
  complete: (model: unknown, ctx: unknown, options?: unknown) => Promise<{
    content: Array<{ type: string; text?: string }>;
  }>;
};
type FakeModel = { id: string };

function makeCtx(opts: { registry?: FakeRegistry; model?: FakeModel } = {}) {
  return {
    cwd: "/tmp",
    ...(opts.registry !== undefined ? { modelRegistry: opts.registry } : {}),
    ...(opts.model !== undefined ? { model: opts.model } : {}),
  } as unknown as Parameters<typeof buildSessionRlm>[0];
}

describe("RF-94: buildSessionRlm (pyrepl sub-LLM wiring)", () => {
  const PROJECT = "/tmp/rf94";
  const ORIGINAL_ENV = process.env.LUAREPL_RLM;

  beforeEach(() => {
    delete process.env.LUAREPL_RLM;
  });
  afterEach(() => {
    if (ORIGINAL_ENV === undefined) delete process.env.LUAREPL_RLM;
    else process.env.LUAREPL_RLM = ORIGINAL_ENV;
  });

  it("RF-94: returns null when ctx has no modelRegistry (graceful degradation)", () => {
    const rlm = buildSessionRlm(makeCtx({ model: { id: "m" } }), PROJECT, () => process.env);
    expect(rlm).toBeNull();
  });

  it("RF-94: returns null when ctx has no model (graceful degradation)", () => {
    const rlm = buildSessionRlm(makeCtx({ registry: { complete: async () => ({ content: [{ type: "text", text: "ok" }] }) } }), PROJECT, () => process.env);
    expect(rlm).toBeNull();
  });

  it("RF-94: returns null when LUAREPL_RLM=0 (explicit opt-out, even with full ctx)", () => {
    process.env.LUAREPL_RLM = "0";
    const rlm = buildSessionRlm(
      makeCtx({
        registry: { complete: async () => ({ content: [{ type: "text", text: "ok" }] }) },
        model: { id: "m" },
      }),
      PROJECT,
      () => process.env,
    );
    expect(rlm).toBeNull();
  });

  it("RF-94: returns a usable Rlm when ctx has both registry and model", () => {
    const rlm = buildSessionRlm(
      makeCtx({
        registry: { complete: async () => ({ content: [{ type: "text", text: "stub answer" }] }) },
        model: { id: "test-model" },
      }),
      PROJECT,
      () => process.env,
    );
    expect(rlm).not.toBeNull();
    expect(typeof rlm!.llmQuery).toBe("function");
  });

  it("RF-94: the Rlm routes llmQuery through ctx.modelRegistry.complete with the right model + prompt", async () => {
    let captured: { model: unknown; ctx: unknown } | null = null;
    const registry: FakeRegistry = {
      complete: async (model, ctx) => {
        captured = { model, ctx };
        return { content: [{ type: "text", text: "the answer" }] };
      },
    };
    const model: FakeModel = { id: "test-model" };
    const rlm = buildSessionRlm(
      makeCtx({ registry, model }),
      PROJECT,
      () => process.env,
    );
    expect(rlm).not.toBeNull();
    const out = await rlm!.llmQuery("hello, sub-LLM", {});
    expect(out).toBe("the answer");
    expect(captured).not.toBeNull();
    expect((captured!.model as { id: string }).id).toBe("test-model");
    const messages = (captured!.ctx as { messages: Array<{ role: string; content: string }> }).messages;
    expect(messages).toHaveLength(1);
    expect(messages[0]!.role).toBe("user");
    // RF-IO-07/08/09: the prompt now carries the locale directive prepended
    // (choke-point in src/rlm/llm-query.ts::run). The model registry receives
    // the directive + body so it can be told to respond in the expected locale.
    expect(messages[0]!.content).toBe("Respond strictly in American English.\n\nhello, sub-LLM");
  });

  it("RF-94: the env getter is honored (lets tests pin LUAREPL_RLM without mutating process.env)", () => {
    const fakeEnv: BuildSessionRlmEnv = { LUAREPL_RLM: "0" };
    const rlm = buildSessionRlm(
      makeCtx({
        registry: { complete: async () => ({ content: [{ type: "text", text: "ok" }] }) },
        model: { id: "m" },
      }),
      PROJECT,
      () => fakeEnv,
    );
    expect(rlm).toBeNull();
  });
});
