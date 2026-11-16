// tests/unit/repl/narrative-classified-retry.test.ts
//
// RF-3117 (I4 of docs/5W2H_SUBSECTION_OPTIMIZATION.html): a provider failure is CLASSIFIED before the
// ladder decides. Journal evidence (all narrative phases): 438 EmptyResponseError, 50 "Request timed
// out", 27 overloaded_error, 14 "Connection error", 3 rate_limit_error — all terminal until now.
//   transient (overloaded / rate limit / timeout / connection / 5xx) -> ONE jittered retry on the same
//                                     model (Retry-After honoured, capped by the lease), then the next model;
//   empty answer                    -> ONE retry, then the next model;
//   permanent (bad request / unsupported model) -> no retry, straight to the next model;
//   deadline / caller abort         -> terminal, never retried (RF-NARR-LADDER-03).
// RF-3118: a model that REJECTS the reasoning-off request ("Reasoning is mandatory ... cannot be
// disabled", 36 journal hits) is asked again with its lowest reasoning level and remembered.
import { afterEach, describe, expect, it } from "vitest";
import { narrativeQueryFor } from "../../../src/repl/rlm-wiring.js";
import { createNarrativeDeadline } from "../../../src/repl/narrative-deadline.js";
import {
  EmptyResponseError,
  ProviderAbortedError,
  ProviderResponseError,
  createHostRegistryBackend,
  resetReasoningMandatoryForTests,
} from "../../../src/rlm/backend.js";
import { resetNarrativeProfileForTests } from "../../../src/repl/narrative-profile.js";
import { resetNarrativeHedgeForTests } from "../../../src/repl/rlm-wiring.js";

afterEach(() => {
  resetNarrativeProfileForTests();
  resetNarrativeHedgeForTests();
});

const PROSE = "1. [what] Which file is read?";
type Script = (n: number) => string | Error;
function rlmOf(script: Script) {
  const attempts: Array<Record<string, unknown>> = [];
  return {
    attempts,
    rlm: {
      llmQuery: async (_p: string, opts?: Record<string, unknown>) => {
        const n = attempts.push(opts ?? {});
        const out = script(n);
        if (out instanceof Error) throw out;
        return out;
      },
    },
  };
}
/** Timers that fire at once but record the requested waits. */
function instantTimers() {
  const waits: number[] = [];
  return {
    waits,
    timers: {
      now: () => 0,
      setTimeoutFn: (fn: () => void, ms: number) => { waits.push(ms); fn(); return {}; },
      clearTimeoutFn: () => {},
    },
  };
}
const err = (detail: string) => new ProviderResponseError("error", detail);

const TRANSIENT: Array<[string, Error]> = [
  ["overloaded_error", err('529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}')],
  ["rate_limit_error", err('429 {"type":"error","error":{"type":"rate_limit_error","message":"slow down"}}')],
  ["request timed out", err("Request timed out.")],
  ["connection error", err("Connection error.")],
  ["upstream 5xx", err("Streaming response failed: [server_error] upstream service timeout")],
  ["status code with no body", err("503 status code (no body)")],
];

describe("RF-3117 classified retry", () => {
  it.each(TRANSIENT)("RF-3117: a transient %s is retried once on the same model and rung, then answers", async (_l, failure) => {
    const { attempts, rlm } = rlmOf((n) => (n === 1 ? failure : PROSE));
    const { timers, waits } = instantTimers();
    const out = await narrativeQueryFor(rlm as never, undefined, undefined, {}, timers)!("p", { phase: "reflection.query" });
    expect(out).toBe(PROSE);
    expect(attempts.map((a) => a.rung)).toEqual([1, 1]);
    expect(waits.length).toBe(1);
    expect(waits[0]).toBeGreaterThan(0);
    expect(waits[0]).toBeLessThanOrEqual(5_000);
  });

  it("RF-3117: an empty answer is retried once", async () => {
    const { attempts, rlm } = rlmOf((n) => (n === 1 ? new EmptyResponseError() : PROSE));
    const out = await narrativeQueryFor(rlm as never, undefined, undefined, {}, instantTimers().timers)!("p", { phase: "context.query" });
    expect(out).toBe(PROSE);
    expect(attempts).toHaveLength(2);
  });

  it("RF-3117: a second transient failure on the same model is not retried again", async () => {
    const { attempts, rlm } = rlmOf(() => TRANSIENT[0]![1]);
    await expect(narrativeQueryFor(rlm as never, undefined, undefined, {}, instantTimers().timers)!("p", {})).rejects.toThrow(/overloaded/);
    expect(attempts).toHaveLength(2);
  });

  it.each([
    ["a bad request", err('400 {"error":{"message":"invalid request: messages[0] malformed"}}')],
    ["an unsupported model", err("Codex error: The 'x-model' model is not supported when using Codex with a ChatGPT account.")],
    ["an auth failure", err("401 Unauthorized: invalid api key")],
  ])("RF-3117: %s is permanent — never retried on the same model", async (_l, failure) => {
    const { attempts, rlm } = rlmOf(() => failure);
    await expect(narrativeQueryFor(rlm as never, undefined, undefined, {}, instantTimers().timers)!("p", {})).rejects.toBe(failure);
    expect(attempts).toHaveLength(1);
  });

  it("RF-3117: a permanent failure moves straight to the next model of the chain", async () => {
    const { rlm } = rlmOf(() => err("The 'x' model is not supported"));
    const backup = rlmOf(() => PROSE);
    const trace: Record<string, unknown> = {};
    const out = await narrativeQueryFor(rlm as never, undefined, undefined, {}, instantTimers().timers)!("p", {
      modelChain: [{ model: "cheap/free-model", llmQuery: backup.rlm.llmQuery }],
      modelTrace: trace as never,
    } as never);
    expect(out).toBe(PROSE);
    expect(backup.attempts).toHaveLength(1);
    expect(backup.attempts[0]!.rung).toBe(1);
  });

  it("RF-3117: exhausting the transient retry moves to the next model with fresh rungs", async () => {
    const { attempts, rlm } = rlmOf(() => TRANSIENT[1]![1]);
    const backup = rlmOf(() => PROSE);
    const out = await narrativeQueryFor(rlm as never, undefined, undefined, {}, instantTimers().timers)!("p", {
      modelChain: [{ model: "b", llmQuery: backup.rlm.llmQuery }],
    } as never);
    expect(out).toBe(PROSE);
    expect(attempts).toHaveLength(2);
    expect(backup.attempts).toHaveLength(1);
  });

  it("RF-3117: Retry-After is honoured but capped by the lease budget", async () => {
    const { rlm } = rlmOf((n) => (n === 1 ? err('429 rate_limit_error "retry-after": 2') : PROSE));
    const { timers, waits } = instantTimers();
    await narrativeQueryFor(rlm as never, undefined, undefined, {}, timers)!("p", {});
    expect(waits[0]).toBeGreaterThanOrEqual(2_000);
    expect(waits[0]).toBeLessThanOrEqual(5_000);
  });

  it("RF-3117: no retry when the lease cannot pay for one more attempt", async () => {
    let t = 0;
    const { attempts, rlm } = rlmOf(() => { t = 9_000; return TRANSIENT[2]![1]; });
    const timers = { now: () => t, setTimeoutFn: (fn: () => void) => { fn(); return {}; }, clearTimeoutFn: () => {} };
    await expect(narrativeQueryFor(rlm as never, undefined, undefined, {}, timers)!("p", { leaseMs: 10_000 })).rejects.toThrow(/timed out/);
    expect(attempts).toHaveLength(1);
  });

  it("RF-NARR-LADDER-03 (regression): an aborted caller is terminal — no retry, no fallback", async () => {
    const controller = new AbortController();
    const { attempts, rlm } = rlmOf(() => { controller.abort(); return TRANSIENT[0]![1]; });
    const backup = rlmOf(() => PROSE);
    await expect(
      narrativeQueryFor(rlm as never, controller.signal, undefined, {}, instantTimers().timers)!("p", {
        modelChain: [{ model: "b", llmQuery: backup.rlm.llmQuery }],
      } as never),
    ).rejects.toBeDefined();
    expect(attempts).toHaveLength(1);
    expect(backup.attempts).toHaveLength(0);
  });

  it("RF-NARR-LADDER-03 (regression): an expired deadline is terminal", async () => {
    const deadline = createNarrativeDeadline({ totalMs: 1, now: () => 0, setTimeoutFn: () => ({}), clearTimeoutFn: () => {} });
    let calls = 0;
    const rlm = { llmQuery: async () => { calls += 1; (deadline as unknown as { expire?: () => void }).expire?.(); throw TRANSIENT[0]![1]; } };
    const query = narrativeQueryFor(rlm as never, undefined, deadline, {}, instantTimers().timers)!;
    await expect(query("p", {})).rejects.toBeDefined();
    expect(calls).toBeLessThanOrEqual(2);
  });

  it("RF-NARR-LADDER-03 (regression): a provider abort keeps escalating the rung as before", async () => {
    const { attempts, rlm } = rlmOf((n) => (n === 1 ? new ProviderAbortedError("rung timer") : PROSE));
    await narrativeQueryFor(rlm as never, undefined, undefined, {}, instantTimers().timers)!("p", {});
    expect(attempts.map((a) => a.rung)).toEqual([1, 2]);
  });
});

describe("RF-3118 reasoning-mandatory models", () => {
  afterEach(() => resetReasoningMandatoryForTests());
  const MANDATORY = '400 {"message":"Reasoning is mandatory for this endpoint and cannot be disabled."}';
  function registryRejectingOff() {
    const sent: Array<Record<string, unknown>> = [];
    return {
      sent,
      complete: async (_m: unknown, _c: unknown, options?: Record<string, unknown>) => {
        sent.push({ ...(options ?? {}) });
        const off = options?.reasoning === undefined && options?.reasoningEffort === undefined;
        return off
          ? { role: "assistant", content: [], stopReason: "error", errorMessage: MANDATORY }
          : { role: "assistant", content: [{ type: "text", text: PROSE }], stopReason: "stop", usage: {} };
      },
    };
  }
  const MODEL = { api: "pi-messages", reasoning: true, id: "mandatory-reasoner", provider: "p" };

  it("RF-3118: the rejected reasoning-off call is re-sent at the lowest reasoning level and answers", async () => {
    const registry = registryRejectingOff();
    const backend = createHostRegistryBackend(registry as never, MODEL as never);
    const out = await backend.complete("p", { maxTokens: 1024, noThinking: true, thinkingBudgetTokens: 256 });
    expect(out).toBe(PROSE);
    expect(registry.sent).toHaveLength(2);
    expect(registry.sent[1]!.reasoning).toBe("minimal");
  });

  it("RF-3118: the model is remembered — the next call goes straight to reasoning (one request)", async () => {
    const registry = registryRejectingOff();
    const backend = createHostRegistryBackend(registry as never, MODEL as never);
    await backend.complete("p", { maxTokens: 1024, noThinking: true });
    registry.sent.length = 0;
    await backend.complete("p", { maxTokens: 1024, noThinking: true });
    expect(registry.sent).toHaveLength(1);
    expect(registry.sent[0]!.reasoning).toBe("minimal");
  });

  it("RF-3118: another model is not affected by the memory", async () => {
    const r1 = registryRejectingOff();
    await createHostRegistryBackend(r1 as never, MODEL as never).complete("p", { maxTokens: 1024, noThinking: true });
    const r2 = registryRejectingOff();
    await createHostRegistryBackend(r2 as never, { ...MODEL, id: "other" } as never).complete("p", { maxTokens: 1024, noThinking: true });
    expect(r2.sent).toHaveLength(2);
  });

  it("RF-3118: an unrelated 400 is NOT treated as reasoning-mandatory", async () => {
    const registry = {
      sent: 0,
      complete: async () => {
        registry.sent += 1;
        return { role: "assistant", content: [], stopReason: "error", errorMessage: "400 invalid request" };
      },
    };
    const backend = createHostRegistryBackend(registry as never, MODEL as never);
    await expect(backend.complete("p", { maxTokens: 1024, noThinking: true })).rejects.toThrow(/invalid request/);
    expect(registry.sent).toBe(1);
  });
});
