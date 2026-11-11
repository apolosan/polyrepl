// tests/unit/repl/narrative-journal-instrumentation.test.ts
//
// RF-NARR-JOURNAL-01: every sub-LLM event names WHO ran and WHEN. The events
// carry the model (per-call override > rlm default > provider's own meta),
// the session, the turn id, the provider-side timing (providerStartTs at the
// backend call, ttfbMs at the first onResponse) and the gate wait. The
// attribution survives the error path — a failed call is attributed too.
// gateWaitMs/turnId/model/session are JOURNAL-ONLY fields: they never reach
// the provider options.
import { describe, expect, it } from "vitest";
import { createRlm } from "../../../src/rlm/llm-query.js";
import type { CompleteOptions } from "../../../src/rlm/backend.js";
import type { SubLlmEvent } from "../../../src/rlm/llm-query.js";

const USAGE = { inputTokens: 10, outputTokens: 5, reasoningTokens: 0, totalTokens: 15 };

interface FakeOpts extends Record<string, unknown> {
  onResponse?: (m: unknown) => void;
}

function scriptedBackend(script: (opts: FakeOpts) => Promise<string>) {
  return { complete: (prompt: string, opts?: FakeOpts) => script(opts ?? {}) };
}

function capture() {
  const events: SubLlmEvent[] = [];
  return { events, onEvent: (e: SubLlmEvent) => events.push(e) };
}

describe("RF-NARR-JOURNAL-01: every sub-LLM event carries the who/when attribution", () => {
  it("start and end name the model, session, turn, provider timing and gate wait", async () => {
    const { events, onEvent } = capture();
    const backend = scriptedBackend(async (opts) => {
      opts.onResponse?.({ stopReason: "stop", usage: USAGE, provider: "fake", model: "m-y", options: {} });
      return "PROSE";
    });
    const rlm = createRlm({
      backend: backend as never,
      budget: {},
      onEvent,
      // M1: the rlm-level defaults
      model: "m-x",
      session: "sess-1",
    } as never);
    await rlm.llmQuery("p", {
      rung: 1,
      phase: "reflection.query",
      // M3/M4: the per-call overrides
      model: "m-y",
      turnId: "t-7",
      gateWaitMs: 40,
    } as never as CompleteOptions);

    const start = events.find((e) => e.type === "sub_llm_start");
    expect(start?.model).toBe("m-y");
    expect(start?.session).toBe("sess-1");
    expect(start?.turnId).toBe("t-7");

    const end = events.find((e) => e.type === "sub_llm_end");
    expect(end?.model).toBe("m-y");
    expect(end?.session).toBe("sess-1");
    expect(end?.turnId).toBe("t-7");
    expect(end?.gateWaitMs).toBe(40);
    expect(typeof end?.providerStartTs).toBe("number");
    // ttfbMs is measured at the FIRST onResponse and fits inside the duration.
    expect(typeof end?.ttfbMs).toBe("number");
    expect(end?.ttfbMs as number).toBeLessThanOrEqual(end?.durationMs as number);
  });

  it("without a per-call model the journal falls back: rlm default on start, provider meta on end", async () => {
    const { events, onEvent } = capture();
    const backend = scriptedBackend(async (opts) => {
      opts.onResponse?.({ stopReason: "stop", usage: USAGE, provider: "fake", model: "m-meta", options: {} });
      return "PROSE";
    });
    const rlm = createRlm({
      backend: backend as never,
      budget: {},
      onEvent,
      model: "m-x",
      session: "sess-1",
    } as never);
    await rlm.llmQuery("p", { rung: 2, phase: "context.query" } as never as CompleteOptions);
    const start = events.find((e) => e.type === "sub_llm_start");
    expect(start?.model).toBe("m-x");
    const end = events.find((e) => e.type === "sub_llm_end");
    expect(end?.model).toBe("m-meta");
    expect(end?.session).toBe("sess-1");
  });

  it("the error event keeps the model/session/turn attribution", async () => {
    const { events, onEvent } = capture();
    const backend = {
      complete: async () => {
        throw new Error("PROVIDER_ERROR: HTTP 500");
      },
    };
    const rlm = createRlm({
      backend: backend as never,
      budget: {},
      onEvent,
      model: "m-x",
      session: "sess-1",
    } as never);
    await rlm.llmQuery("p", {
      turnId: "t-8",
      model: "m-z",
      rung: 1,
      phase: "situation.query",
    } as never as CompleteOptions).catch(() => undefined);
    const errEv = events.find((e) => e.type === "sub_llm_error");
    expect(errEv?.model).toBe("m-z");
    expect(errEv?.session).toBe("sess-1");
    expect(errEv?.turnId).toBe("t-8");
  });
});
