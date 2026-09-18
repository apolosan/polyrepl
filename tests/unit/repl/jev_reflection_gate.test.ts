// tests/unit/repl/jev_reflection_gate.test.ts
//
// B.3 reflection gate — exhaustive unit battery (Plan §6 Passo 2.1).
//
// The gate decides whether the per-turn reflection sub-LLM call is worth its tokens.
// Per AGENTS.md §5 / I-5, this battery is exhaustive:
//   A. Flag-off default preserves the existing "always reflect" behavior
//   B. Hard failure (ok=false OR non-empty error) ALWAYS opens
//   C. Clean turn (fast + non-empty + non-truncated) ALWAYS closes without Jev
//   D. No kernel or no API key → open with reason "jev_unavailable" (fail-open)
//   E. Kernel returns valid noul: open if >= threshold, closed if < threshold
//   F. Kernel errors: open with reason "jev_unavailable" (catch-all)
//   G. Threshold configuration via env (override + invalid fallback + clamping)
//   H. gateJournalRecord shape + subllm_saved semantics
//   I. Sensitivity sanity check (planted-regression coverage)

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  reflectionGate,
  gateJournalRecord,
  isHardFailure,
  isCleanTurn,
  resolveThreshold,
  DEFAULT_ANOMALY_THRESHOLD,
  CLEAN_TURN_MAX_MS,
  type GateEvidence,
  type GateCtx,
  type GateResult,
} from "../../../src/repl/reflection_jev_gate.js";

/** A fake kernel.execute that returns a fixed noul (stringified JSON). */
function fakeKernel(noul: number | "throw" | "bad-json" | null) {
  return {
    execute: async (_code: string) => {
      if (noul === "throw") throw new Error("kernel boom");
      if (noul === "bad-json") return "{ not valid json";
      if (noul === null) return "null";
      return JSON.stringify({ noul });
    },
  } satisfies GateCtx["kernel"];
}

const FAIL_EVIDENCE: GateEvidence = {
  ok: false,
  error: "boom: hard failure fixture",
  durationMs: 12_345,
  outputChars: 0,
};

const CLEAN_EVIDENCE: GateEvidence = {
  ok: true,
  outputChars: 42,
  durationMs: 100,
  scriptChars: 80,
};

const GRAY_EVIDENCE: GateEvidence = {
  ok: true,
  outputChars: 9_000, // large → not "clean" (clean check is permissive but reasonable)
  durationMs: 9_000,  // > 5000 → not clean (close-but-not-clean)
  scriptChars: 4_000,
};

let savedEnv: Record<string, string | undefined>;

beforeEach(() => {
  savedEnv = {
    POLYREPL_JEV_REFLECTION: process.env.POLYREPL_JEV_REFLECTION,
    POLYREPL_JEV_REFLECTION_GATE_THRESHOLD: process.env.POLYREPL_JEV_REFLECTION_GATE_THRESHOLD,
    TYPESAFE_API_KEY: process.env.TYPESAFE_API_KEY,
  };
  delete process.env.POLYREPL_JEV_REFLECTION;
  delete process.env.POLYREPL_JEV_REFLECTION_GATE_THRESHOLD;
  delete process.env.TYPESAFE_API_KEY;
});

afterEach(() => {
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});


// =============================================================================
// Section A — Flag-off default behavior preserves "always reflect"
// =============================================================================
describe("RF-330 / RF-typesafeai: B.3 gate flag-off default", () => {
  it("A.1: with POLYREPL_JEV_REFLECTION unset, the gate returns 'open' without touching the kernel", async () => {
    const seen: string[] = [];
    const ctx: GateCtx = { kernel: { execute: async (code) => { seen.push(code); return "0.5"; } } };
    const result = await reflectionGate(GRAY_EVIDENCE, ctx);
    expect(result.decision).toBe("open");
    expect(result.reason).toBe("flag_off");
    expect(result.threshold).toBe(DEFAULT_ANOMALY_THRESHOLD);
    expect(seen.length).toBe(0);
  });

  it("A.2: with POLYREPL_JEV_REFLECTION='0', the gate stays open (only '1' enables)", async () => {
    process.env.POLYREPL_JEV_REFLECTION = "0";
    const ctx: GateCtx = { kernel: fakeKernel(0.99) };
    const result = await reflectionGate(GRAY_EVIDENCE, ctx);
    expect(result.decision).toBe("open");
    expect(result.reason).toBe("flag_off");
  });

  it("A.3: flag-off short-circuits even on a clean turn (consistent always-reflect)", async () => {
    delete process.env.POLYREPL_JEV_REFLECTION;
    const result = await reflectionGate(CLEAN_EVIDENCE, { kernel: fakeKernel(0.0) });
    expect(result.decision).toBe("open");
    expect(result.reason).toBe("flag_off");
  });
});


// =============================================================================
// Section B — Hard failure ALWAYS opens (no Jev call)
// =============================================================================
describe("B.3: hard failure is always worth reflecting on", () => {
  it("B.1: ok=false opens the gate with reason 'hard_failure'", async () => {
    process.env.POLYREPL_JEV_REFLECTION = "1";
    process.env.TYPESAFE_API_KEY = "apik_fake";
    const ctx: GateCtx = { kernel: fakeKernel(0.01) }; // would-be-close Jev noul is ignored
    const result = await reflectionGate(FAIL_EVIDENCE, ctx);
    expect(result.decision).toBe("open");
    expect(result.reason).toBe("hard_failure");
  });

  it("B.2: non-empty error string with ok=true also opens the gate", async () => {
    process.env.POLYREPL_JEV_REFLECTION = "1";
    process.env.TYPESAFE_API_KEY = "apik_fake";
    const ctx: GateCtx = { kernel: fakeKernel(0.01) };
    const result = await reflectionGate(
      { ok: true, error: "soft warning" },
      ctx,
    );
    expect(result.decision).toBe("open");
    expect(result.reason).toBe("hard_failure");
  });

  it("B.3: isHardFailure is true for ok=false OR non-empty error", () => {
    expect(isHardFailure({ ok: false })).toBe(true);
    expect(isHardFailure({ ok: true, error: "x" })).toBe(true);
    expect(isHardFailure({ ok: true })).toBe(false);
    expect(isHardFailure({ ok: true, error: "" })).toBe(false);
    expect(isHardFailure({ ok: true, error: "   " })).toBe(false);
  });
});


// =============================================================================
// Section C — Clean turn ALWAYS closes without consulting Jev
// =============================================================================
describe("B.3: a clean turn closes the gate without a Jev call", () => {
  it("C.1: short non-truncated successful turn closes with reason 'clean_turn'", async () => {
    process.env.POLYREPL_JEV_REFLECTION = "1";
    process.env.TYPESAFE_API_KEY = "apik_fake";
    const seen: string[] = [];
    const ctx: GateCtx = { kernel: { execute: async (code) => { seen.push(code); return "0.99"; } } };
    const result = await reflectionGate(CLEAN_EVIDENCE, ctx);
    expect(result.decision).toBe("closed");
    expect(result.reason).toBe("clean_turn");
    expect(seen.length).toBe(0);
  });

  it("C.2: a turn exceeding CLEAN_TURN_MAX_MS is NOT considered clean (gray zone)", async () => {
    expect(isCleanTurn({ ...CLEAN_EVIDENCE, durationMs: CLEAN_TURN_MAX_MS + 1 })).toBe(false);
    expect(isCleanTurn({ ...CLEAN_EVIDENCE, durationMs: CLEAN_TURN_MAX_MS })).toBe(true);
  });

  it("C.3: a truncated turn is NOT considered clean", () => {
    expect(isCleanTurn({ ...CLEAN_EVIDENCE, outputTruncated: true })).toBe(false);
  });

  it("C.4: a turn with zero outputChars is NOT considered clean", () => {
    expect(isCleanTurn({ ...CLEAN_EVIDENCE, outputChars: 0 })).toBe(false);
  });
});


// =============================================================================
// Section D — No kernel / no API key → fail-open with reason 'jev_unavailable'
// =============================================================================
describe("B.3: degraded paths fail OPEN with reason 'jev_unavailable'", () => {
  it("D.1: missing kernel.execute opens with reason 'jev_unavailable'", async () => {
    process.env.POLYREPL_JEV_REFLECTION = "1";
    process.env.TYPESAFE_API_KEY = "apik_fake";
    const result = await reflectionGate(GRAY_EVIDENCE, { kernel: undefined as never });
    expect(result.decision).toBe("open");
    expect(result.reason).toBe("jev_unavailable");
  });

  it("D.2: missing TYPESAFE_API_KEY opens with reason 'jev_unavailable'", async () => {
    process.env.POLYREPL_JEV_REFLECTION = "1";
    delete process.env.TYPESAFE_API_KEY;
    const result = await reflectionGate(GRAY_EVIDENCE, { kernel: fakeKernel(0.01) });
    expect(result.decision).toBe("open");
    expect(result.reason).toBe("jev_unavailable");
  });
});


// =============================================================================
// Section E — Kernel returns valid noul: open/closed by threshold
// =============================================================================
describe("B.3: kernel returns a calibrated noul → open if above threshold, closed otherwise", () => {
  beforeEach(() => {
    process.env.POLYREPL_JEV_REFLECTION = "1";
    process.env.TYPESAFE_API_KEY = "apik_fake";
    process.env.POLYREPL_JEV_REFLECTION_GATE_THRESHOLD = "0.5";
  });

  it("E.1: noul=0.9 (above threshold 0.5) opens with reason 'jev_anomaly'", async () => {
    const ctx: GateCtx = { kernel: fakeKernel(0.9) };
    const result = await reflectionGate(GRAY_EVIDENCE, ctx);
    expect(result.decision).toBe("open");
    expect(result.reason).toBe("jev_anomaly");
    expect(result.noul).toBeCloseTo(0.9);
    expect(result.threshold).toBeCloseTo(0.5);
  });

  it("E.2: noul=0.1 (below threshold 0.5) closes with reason 'jev_clean'", async () => {
    const ctx: GateCtx = { kernel: fakeKernel(0.1) };
    const result = await reflectionGate(GRAY_EVIDENCE, ctx);
    expect(result.decision).toBe("closed");
    expect(result.reason).toBe("jev_clean");
    expect(result.noul).toBeCloseTo(0.1);
  });

  it("E.3: noul=threshold-0.001 closes; noul=threshold+0.001 opens (boundary)", async () => {
    const a = await reflectionGate(GRAY_EVIDENCE, { kernel: fakeKernel(0.499) });
    const b = await reflectionGate(GRAY_EVIDENCE, { kernel: fakeKernel(0.501) });
    expect(a.decision).toBe("closed");
    expect(b.decision).toBe("open");
  });

  it("E.4: noul is clamped to [0, 1] (a kernel returning 2.0 becomes 1.0)", async () => {
    const ctx: GateCtx = { kernel: fakeKernel(2.0) };
    const result = await reflectionGate(GRAY_EVIDENCE, ctx);
    expect(result.noul).toBe(1.0);
    expect(result.decision).toBe("open");
  });
});


// =============================================================================
// Section F — Kernel errors fail OPEN
// =============================================================================
describe("B.3: any kernel error fails OPEN with reason 'jev_unavailable'", () => {
  beforeEach(() => {
    process.env.POLYREPL_JEV_REFLECTION = "1";
    process.env.TYPESAFE_API_KEY = "apik_fake";
  });

  it("F.1: kernel.execute throws → open with reason 'jev_unavailable'", async () => {
    const result = await reflectionGate(GRAY_EVIDENCE, { kernel: fakeKernel("throw") });
    expect(result.decision).toBe("open");
    expect(result.reason).toBe("jev_unavailable");
  });

  it("F.2: kernel returns invalid JSON → open with reason 'jev_unavailable'", async () => {
    const result = await reflectionGate(GRAY_EVIDENCE, { kernel: fakeKernel("bad-json") });
    expect(result.decision).toBe("open");
    expect(result.reason).toBe("jev_unavailable");
  });

  it("F.3: kernel returns null instead of a number → open with reason 'jev_unavailable'", async () => {
    const result = await reflectionGate(GRAY_EVIDENCE, { kernel: fakeKernel(null) });
    expect(result.decision).toBe("open");
    expect(result.reason).toBe("jev_unavailable");
  });
});


// =============================================================================
// Section G — Threshold configuration
// =============================================================================
describe("B.3: threshold resolution honors POLYREPL_JEV_REFLECTION_GATE_THRESHOLD", () => {
  it("G.1: unset env → DEFAULT_ANOMALY_THRESHOLD (0.35)", () => {
    expect(resolveThreshold({} as NodeJS.ProcessEnv)).toBe(DEFAULT_ANOMALY_THRESHOLD);
    expect(DEFAULT_ANOMALY_THRESHOLD).toBe(0.35);
  });

  it("G.2: valid env override (0.7) is honored", () => {
    expect(resolveThreshold({ POLYREPL_JEV_REFLECTION_GATE_THRESHOLD: "0.7" })).toBeCloseTo(0.7);
  });

  it("G.3: invalid env (NaN text) falls back to default", () => {
    expect(resolveThreshold({ POLYREPL_JEV_REFLECTION_GATE_THRESHOLD: "not a number" })).toBe(DEFAULT_ANOMALY_THRESHOLD);
  });

  it("G.4: threshold is clamped to [0, 1] (1.5 → 1.0; -0.5 → 0)", () => {
    expect(resolveThreshold({ POLYREPL_JEV_REFLECTION_GATE_THRESHOLD: "1.5" })).toBe(1.0);
    expect(resolveThreshold({ POLYREPL_JEV_REFLECTION_GATE_THRESHOLD: "-0.5" })).toBe(0.0);
  });

  it("G.5: empty-string env falls back to default (parse error path)", () => {
    expect(resolveThreshold({ POLYREPL_JEV_REFLECTION_GATE_THRESHOLD: "" })).toBe(DEFAULT_ANOMALY_THRESHOLD);
  });
});


// =============================================================================
// Section H — gateJournalRecord shape and semantics
// =============================================================================
describe("B.3: gateJournalRecord produces a stable shape with subllm_saved semantics", () => {
  it("H.1: closed-decision record marks subllm_saved=true (skipping the call)", () => {
    const result: GateResult = { decision: "closed", threshold: 0.35, reason: "clean_turn" };
    const rec = gateJournalRecord(result);
    expect(rec.event).toBe("jev_reflection_gate");
    expect(rec.uc_id).toBe("B.3");
    expect(rec.decision).toBe("closed");
    expect(rec.reason).toBe("clean_turn");
    expect(rec.threshold).toBeCloseTo(0.35);
    expect(rec.noul).toBeNull(); // no Jev call was made
    expect(rec.subllm_saved).toBe(true);
  });

  it("H.2: open-decision record marks subllm_saved=false (the call will run)", () => {
    const result: GateResult = { decision: "open", threshold: 0.5, noul: 0.7, reason: "jev_anomaly" };
    const rec = gateJournalRecord(result);
    expect(rec.decision).toBe("open");
    expect(rec.subllm_saved).toBe(false);
    expect(rec.noul).toBeCloseTo(0.7);
  });

  it("H.3: hard_failure open-decision record omits noul (no Jev was consulted)", () => {
    const result: GateResult = { decision: "open", threshold: 0.35, reason: "hard_failure" };
    const rec = gateJournalRecord(result);
    expect(rec.noul).toBeNull();
    expect(rec.subllm_saved).toBe(false);
  });
});


// =============================================================================
// Section I — Sensitivity sanity (planted-regression coverage)
// =============================================================================
describe("B.3: planted-regression sensitivity", () => {
  it("I.1: a regression that drops the hard_failure fast-path would close on failure (the test catches it)", async () => {
    process.env.POLYREPL_JEV_REFLECTION = "1";
    process.env.TYPESAFE_API_KEY = "apik_fake";
    // Without the fast-path, the gate would call Jev (noul=0.01 → close). With the
    // fast-path, the gate stays open (hard_failure).
    const result = await reflectionGate(FAIL_EVIDENCE, { kernel: fakeKernel(0.01) });
    expect(result.decision).toBe("open");
    expect(result.reason).toBe("hard_failure");
  });

  it("I.2: a regression that removes fail-open would throw or close on Jev errors (the test catches it)", async () => {
    process.env.POLYREPL_JEV_REFLECTION = "1";
    process.env.TYPESAFE_API_KEY = "apik_fake";
    // Without fail-open, Jev errors would propagate or close. With fail-open, gate opens.
    const result = await reflectionGate(GRAY_EVIDENCE, { kernel: fakeKernel("throw") });
    expect(result.decision).toBe("open");
    expect(result.reason).toBe("jev_unavailable");
  });

  it("I.3: a regression that drops the threshold env override would use stale default (the test catches it via G.2)", () => {
    expect(resolveThreshold({ POLYREPL_JEV_REFLECTION_GATE_THRESHOLD: "0.7" })).toBeCloseTo(0.7);
  });
});
