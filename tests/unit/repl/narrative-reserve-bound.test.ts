// tests/unit/repl/narrative-reserve-bound.test.ts
//
// RF-3122 (I3 / R6 of docs/5W2H_SUBSECTION_OPTIMIZATION.html): the learned reasoning reserve grew the
// ceiling from 2 560 to 7 045 tokens in one session (journal 2026-11-16, hy4-flash-free), so calls ran
// past their 26 s lease and were aborted with nothing. A capped narrative call now carries the token
// ceiling its REMAINING lease can pay at the measured ~180 output tokens/s; the reserve is clipped to
// it (never below the phase's own answer room), so an over-long answer stops while the lease can still
// pay a fallback.
import { afterEach, describe, expect, it } from "vitest";
import { createHostRegistryBackend } from "../../../src/rlm/backend.js";
import {
  recordReasoningObservation,
  reasoningReserveFor,
  resetReasoningReservesForTests,
} from "../../../src/rlm/reasoning-reserve.js";
import { NARRATIVE_TOKENS_PER_SECOND, narrativeQueryFor, resetNarrativeHedgeForTests } from "../../../src/repl/rlm-wiring.js";
import { resetNarrativeProfileForTests } from "../../../src/repl/narrative-profile.js";

afterEach(() => {
  resetReasoningReservesForTests();
  resetNarrativeProfileForTests();
  resetNarrativeHedgeForTests();
});

const MODEL = { api: "openai-completions", reasoning: true, id: "uncontrollable", provider: "p" };
function recordingRegistry() {
  const sent: Array<Record<string, unknown>> = [];
  return {
    sent,
    complete: async (_m: unknown, _c: unknown, options?: Record<string, unknown>) => {
      sent.push({ ...(options ?? {}) });
      return { role: "assistant", content: [{ type: "text", text: "1. [what] ok?" }], stopReason: "stop", usage: { output: 100, reasoning: 0 } };
    },
  };
}

describe("RF-3122 the reasoning reserve is bounded by the lease", () => {
  it("RF-3122: the measured narrative throughput constant is 180 tokens/s", () => {
    expect(NARRATIVE_TOKENS_PER_SECOND).toBe(180);
  });

  it("RF-3122: a learned 5 000-token reserve is clipped to the ceiling the call may spend", async () => {
    recordReasoningObservation("p/uncontrollable", { sentMaxTokens: 5_000, stopReason: "length" }, 0);
    expect(reasoningReserveFor("p/uncontrollable")).toBeGreaterThanOrEqual(5_000);
    const registry = recordingRegistry();
    const backend = createHostRegistryBackend(registry as never, MODEL as never);
    await backend.complete("p", { maxTokens: 1_280, noThinking: true, maxCeilingTokens: 2_000 } as never);
    expect(registry.sent[0]!.maxTokens).toBe(2_000);
  });

  it("RF-3122: the ceiling never drops below the phase's own answer room", async () => {
    recordReasoningObservation("p/uncontrollable", { sentMaxTokens: 5_000, stopReason: "length" }, 0);
    const registry = recordingRegistry();
    const backend = createHostRegistryBackend(registry as never, MODEL as never);
    await backend.complete("p", { maxTokens: 1_280, noThinking: true, maxCeilingTokens: 500 } as never);
    expect(registry.sent[0]!.maxTokens).toBe(1_280);
  });

  it("RF-NARR-AGNOSTIC-05 (regression): without a ceiling bound the learned reserve applies in full", async () => {
    recordReasoningObservation("p/uncontrollable", { sentMaxTokens: 2_000, stopReason: "length" }, 0);
    const reserve = reasoningReserveFor("p/uncontrollable");
    const registry = recordingRegistry();
    const backend = createHostRegistryBackend(registry as never, MODEL as never);
    await backend.complete("p", { maxTokens: 1_280, noThinking: true } as never);
    expect(registry.sent[0]!.maxTokens).toBe(1_280 + reserve);
  });

  it("RF-3122: the ladder sends the ceiling the REMAINING lease can pay (lease seconds x 180)", async () => {
    let t = 0;
    const seen: Array<Record<string, unknown>> = [];
    const rlm = { llmQuery: async (_p: string, o?: Record<string, unknown>) => { seen.push(o ?? {}); t += 1; return "1. [what] fine?"; } };
    const timers = { now: () => t, setTimeoutFn: (fn: () => void) => { fn(); return {}; }, clearTimeoutFn: () => {} };
    await narrativeQueryFor(rlm as never, undefined, undefined, {}, timers)!("p", { leaseMs: 20_000, maxTokens: 1_280 });
    expect(seen[0]!.maxCeilingTokens).toBe(Math.floor((20_000 / 1_000) * 180));
  });

  it("RF-3122: a call without a lease carries no ceiling bound", async () => {
    const seen: Array<Record<string, unknown>> = [];
    const rlm = { llmQuery: async (_p: string, o?: Record<string, unknown>) => { seen.push(o ?? {}); return "x"; } };
    await narrativeQueryFor(rlm as never, undefined, undefined, {})!("p", { maxTokens: 1_280 });
    expect(seen[0]).not.toHaveProperty("maxCeilingTokens");
  });
});
