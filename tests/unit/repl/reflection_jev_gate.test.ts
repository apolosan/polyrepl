// tests/unit/repl/reflection_jev_gate.test.ts
//
// Passo 2.1 (B.3 reflection gate). Traceability: Plan §6 Passo 2.1 + §11.4,
// and the Jev design decisions recorded in AGENT_STATE as
// typesafe_jev_passo21_design / _design_r2 (threshold 0.35, medium evidence,
// deterministic failure fast-path, fail-open when Jev is unavailable).

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CLEAN_TURN_MAX_MS,
  DEFAULT_ANOMALY_THRESHOLD,
  gateJournalRecord,
  isCleanTurn,
  isHardFailure,
  reflectionGate,
  resolveThreshold,
  type GateEvidence,
} from "../../../src/repl/reflection_jev_gate.js";

const CLEAN: GateEvidence = { ok: true, outputChars: 120, durationMs: 40, scriptChars: 90 };
const GRAY: GateEvidence = { ok: true, outputChars: 200, durationMs: 9_000, scriptChars: 300 };

describe("Passo 2.1 — reflection gate", () => {
  let saved: Record<string, string | undefined>;

  beforeEach(() => {
    saved = {
      POLYREPL_JEV_REFLECTION: process.env.POLYREPL_JEV_REFLECTION,
      POLYREPL_JEV_REFLECTION_GATE_THRESHOLD: process.env.POLYREPL_JEV_REFLECTION_GATE_THRESHOLD,
      TYPESAFE_API_KEY: process.env.TYPESAFE_API_KEY,
    };
    process.env.POLYREPL_JEV_REFLECTION = "1";
    process.env.TYPESAFE_API_KEY = "apik_fake";
    delete process.env.POLYREPL_JEV_REFLECTION_GATE_THRESHOLD;
  });

  afterEach(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  describe("flag semantics", () => {
    it("flag OFF keeps today's behavior: open, and the kernel is never touched", async () => {
      delete process.env.POLYREPL_JEV_REFLECTION;
      const execute = vi.fn();

      const res = await reflectionGate(CLEAN, { kernel: { execute } });

      expect(res).toEqual({ decision: "open", threshold: DEFAULT_ANOMALY_THRESHOLD, reason: "flag_off" });
      expect(execute).not.toHaveBeenCalled();
    });
  });

  describe("deterministic fast paths (Jev: failure dominates, 2.02)", () => {
    it("a failed turn opens the gate without spending a Jev call", async () => {
      const execute = vi.fn();

      const res = await reflectionGate({ ok: false, error: "Traceback: boom" }, { kernel: { execute } });

      expect(res.decision).toBe("open");
      expect(res.reason).toBe("hard_failure");
      expect(res.noul).toBeUndefined();
      expect(execute).not.toHaveBeenCalled();
    });

    it("error text alone counts as a hard failure even when ok is true", async () => {
      const execute = vi.fn();

      const res = await reflectionGate({ ok: true, error: "  partial failure  ", outputChars: 10 }, { kernel: { execute } });

      expect(res.reason).toBe("hard_failure");
      expect(execute).not.toHaveBeenCalled();
    });

    it("a clean turn closes the gate without asking Jev (this is where tokens are saved)", async () => {
      const execute = vi.fn();

      const res = await reflectionGate(CLEAN, { kernel: { execute } });

      expect(res).toEqual({ decision: "closed", threshold: DEFAULT_ANOMALY_THRESHOLD, reason: "clean_turn" });
      expect(execute).not.toHaveBeenCalled();
    });

    it("fast-path classification is explicit for the boundary cases", () => {
      expect(isHardFailure(CLEAN)).toBe(false);
      expect(isHardFailure({ ok: false })).toBe(true);
      expect(isCleanTurn(CLEAN)).toBe(true);
      expect(isCleanTurn({ ...CLEAN, durationMs: CLEAN_TURN_MAX_MS + 1 })).toBe(false);
      expect(isCleanTurn({ ...CLEAN, outputChars: 0 })).toBe(false);
      expect(isCleanTurn({ ...CLEAN, outputTruncated: true })).toBe(false);
      expect(isCleanTurn({ ...CLEAN, ok: false })).toBe(false);
    });
  });

  describe("gray zone: Jev decides", () => {
    it("noul above the threshold opens the gate and reports the probability", async () => {
      const execute = vi.fn().mockResolvedValue(JSON.stringify({ noul: 0.81 }));

      const res = await reflectionGate(GRAY, { kernel: { execute } });

      expect(execute).toHaveBeenCalledTimes(1);
      expect(String(execute.mock.calls[0]?.[0])).toContain("helpers import jev_gate");
      expect(String(execute.mock.calls[0]?.[0])).toContain("9000");
      expect(res).toEqual({ decision: "open", noul: 0.81, threshold: DEFAULT_ANOMALY_THRESHOLD, reason: "jev_anomaly" });
    });

    it("noul below the threshold closes the gate", async () => {
      const execute = vi.fn().mockResolvedValue(JSON.stringify({ noul: 0.12 }));

      const res = await reflectionGate(GRAY, { kernel: { execute } });

      expect(res.decision).toBe("closed");
      expect(res.reason).toBe("jev_clean");
      expect(res.noul).toBe(0.12);
    });

    it("the comparison is inclusive: noul == threshold opens", async () => {
      const execute = vi.fn().mockResolvedValue(JSON.stringify({ noul: DEFAULT_ANOMALY_THRESHOLD }));

      const res = await reflectionGate(GRAY, { kernel: { execute } });

      expect(res.decision).toBe("open");
    });

    it("truncated and empty-output turns are gray zone, not clean", async () => {
      const execute = vi.fn().mockResolvedValue(JSON.stringify({ noul: 0.9 }));

      await reflectionGate({ ...CLEAN, outputTruncated: true }, { kernel: { execute } });
      await reflectionGate({ ...CLEAN, outputChars: 0 }, { kernel: { execute } });

      expect(execute).toHaveBeenCalledTimes(2);
    });

    it("out-of-range noul values are clamped before the comparison", async () => {
      const execute = vi.fn().mockResolvedValue(JSON.stringify({ noul: 7 }));

      const res = await reflectionGate(GRAY, { kernel: { execute } });

      expect(res.noul).toBe(1);
      expect(res.decision).toBe("open");
    });
  });

  describe("threshold policy", () => {
    it("env override changes the boundary", async () => {
      process.env.POLYREPL_JEV_REFLECTION_GATE_THRESHOLD = "0.9";
      const execute = vi.fn().mockResolvedValue(JSON.stringify({ noul: 0.5 }));

      const res = await reflectionGate(GRAY, { kernel: { execute } });

      expect(res.threshold).toBe(0.9);
      expect(res.decision).toBe("closed");
    });

    it("invalid or out-of-range overrides fall back safely", () => {
      expect(resolveThreshold({} as NodeJS.ProcessEnv)).toBe(DEFAULT_ANOMALY_THRESHOLD);
      expect(resolveThreshold({ POLYREPL_JEV_REFLECTION_GATE_THRESHOLD: "abc" } as NodeJS.ProcessEnv))
        .toBe(DEFAULT_ANOMALY_THRESHOLD);
      expect(resolveThreshold({ POLYREPL_JEV_REFLECTION_GATE_THRESHOLD: "-4" } as NodeJS.ProcessEnv)).toBe(0);
      expect(resolveThreshold({ POLYREPL_JEV_REFLECTION_GATE_THRESHOLD: "9" } as NodeJS.ProcessEnv)).toBe(1);
    });

    it("the shipped default is the value Jev chose (0.35), not the plan's 0.5", () => {
      expect(DEFAULT_ANOMALY_THRESHOLD).toBe(0.35);
    });
  });

  describe("fail-open (Jev round 1: noul 0.78)", () => {
    it("a missing key still reflects", async () => {
      delete process.env.TYPESAFE_API_KEY;
      const execute = vi.fn();

      const res = await reflectionGate(GRAY, { kernel: { execute } });

      expect(res).toEqual({ decision: "open", threshold: DEFAULT_ANOMALY_THRESHOLD, reason: "jev_unavailable" });
      expect(execute).not.toHaveBeenCalled();
    });

    it("a dead kernel, a non-string return and malformed payloads all fail open", async () => {
      for (const impl of [
        vi.fn().mockRejectedValue(new Error("kernel dead")),
        vi.fn().mockResolvedValue(42),
        vi.fn().mockResolvedValue("not-json{"),
        vi.fn().mockResolvedValue(JSON.stringify({ noul: "many" })),
        vi.fn().mockResolvedValue(JSON.stringify({})),
      ]) {
        const res = await reflectionGate(GRAY, { kernel: { execute: impl } });
        expect(res.decision).toBe("open");
        expect(res.reason).toBe("jev_unavailable");
      }
    });
  });

  describe("journal record", () => {
    it("marks the turn as saved only when the gate closed", () => {
      const closed = gateJournalRecord({ decision: "closed", reason: "clean_turn", threshold: 0.35 });
      const open = gateJournalRecord({ decision: "open", reason: "hard_failure", threshold: 0.35 });

      expect(closed).toEqual({
        event: "jev_reflection_gate", uc_id: "B.3", decision: "closed",
        reason: "clean_turn", noul: null, threshold: 0.35, subllm_saved: true,
      });
      expect(open.subllm_saved).toBe(false);
    });
  });
});
