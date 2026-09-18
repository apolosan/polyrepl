// tests/unit/repl/reflection_jev_escalate.test.ts
//
// Passo 2.2 (B.5 reflection escalation). Traceability: Plan §6 Passo 2.2,
// §11.5, and the Jev decisions in AGENT_STATE.typesafe_jev_passo22_design
// (bands 0.85/0.50 conf 0.71; Jev-unavailable fallback "subllm" noul 0.79).

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_HIGH_THRESHOLD,
  DEFAULT_LOW_THRESHOLD,
  escalateJournalRecord,
  isFailedTurn,
  modeForNoul,
  reflectionEscalate,
  resolveBands,
  type EscalationEvidence,
} from "../../../src/repl/reflection_jev_escalate.js";

const EVIDENCE: EscalationEvidence = { ok: true, outputChars: 300, durationMs: 8_000, gateNoul: 0.72 };

describe("Passo 2.2 — reflection escalation", () => {
  let saved: Record<string, string | undefined>;

  beforeEach(() => {
    saved = {
      POLYREPL_JEV_REFLECTION_ESCALATE: process.env.POLYREPL_JEV_REFLECTION_ESCALATE,
      POLYREPL_JEV_REFLECTION_ESCALATE_HIGH: process.env.POLYREPL_JEV_REFLECTION_ESCALATE_HIGH,
      POLYREPL_JEV_REFLECTION_ESCALATE_LOW: process.env.POLYREPL_JEV_REFLECTION_ESCALATE_LOW,
      TYPESAFE_API_KEY: process.env.TYPESAFE_API_KEY,
    };
    process.env.POLYREPL_JEV_REFLECTION_ESCALATE = "1";
    process.env.TYPESAFE_API_KEY = "apik_fake";
    delete process.env.POLYREPL_JEV_REFLECTION_ESCALATE_HIGH;
    delete process.env.POLYREPL_JEV_REFLECTION_ESCALATE_LOW;
  });

  afterEach(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  describe("flag semantics (regression)", () => {
    it("flag OFF preserves the historical behavior: sub-LLM prose, kernel untouched", async () => {
      delete process.env.POLYREPL_JEV_REFLECTION_ESCALATE;
      const execute = vi.fn();

      const res = await reflectionEscalate(EVIDENCE, { kernel: { execute } });

      expect(res.mode).toBe("subllm");
      expect(res.reason).toBe("flag_off");
      expect(res.noul).toBeUndefined();
      expect(execute).not.toHaveBeenCalled();
    });
  });

  describe("band policy", () => {
    it("the shipped bands are the ones Jev chose", () => {
      expect(DEFAULT_HIGH_THRESHOLD).toBe(0.85);
      expect(DEFAULT_LOW_THRESHOLD).toBe(0.5);
    });

    it("maps the three bands, with the high band inclusive and the low band strict", () => {
      expect(modeForNoul(0.9, 0.85, 0.5)).toBe("heuristic");
      expect(modeForNoul(0.85, 0.85, 0.5)).toBe("heuristic");   // boundary: >= high
      expect(modeForNoul(0.7, 0.85, 0.5)).toBe("both");
      expect(modeForNoul(0.5, 0.85, 0.5)).toBe("both");         // boundary: low is exclusive
      expect(modeForNoul(0.49, 0.85, 0.5)).toBe("subllm");
      expect(modeForNoul(0.0, 0.85, 0.5)).toBe("subllm");
    });

    it("high confidence in the telemetry line drops the prose call entirely", async () => {
      const execute = vi.fn().mockResolvedValue(JSON.stringify({ noul: 0.93 }));

      const res = await reflectionEscalate(EVIDENCE, { kernel: { execute } });

      expect(res).toEqual({ mode: "heuristic", noul: 0.93, highThreshold: 0.85, lowThreshold: 0.5, reason: "jev_heuristic" });
    });

    it("low confidence keeps the prose only", async () => {
      const execute = vi.fn().mockResolvedValue(JSON.stringify({ noul: 0.11 }));

      const res = await reflectionEscalate(EVIDENCE, { kernel: { execute } });

      expect(res.mode).toBe("subllm");
      expect(res.reason).toBe("jev_subllm");
    });

    it("the middle band concatenates both outputs", async () => {
      const execute = vi.fn().mockResolvedValue(JSON.stringify({ noul: 0.62 }));

      const res = await reflectionEscalate(EVIDENCE, { kernel: { execute } });

      expect(res.mode).toBe("both");
      expect(res.reason).toBe("jev_both");
    });

    it("the kernel sees the escalation question and the anomaly probability it produced", async () => {
      const execute = vi.fn().mockResolvedValue(JSON.stringify({ noul: 0.62 }));

      await reflectionEscalate(EVIDENCE, { kernel: { execute } });

      const snippet = String(execute.mock.calls[0]?.[0]);
      expect(snippet).toContain("helpers import jev_escalate");
      expect(snippet).toContain('"gateNoul":0.72');
    });
  });

  describe("band configuration", () => {
    it("env overrides move the bands", async () => {
      process.env.POLYREPL_JEV_REFLECTION_ESCALATE_HIGH = "0.95";
      process.env.POLYREPL_JEV_REFLECTION_ESCALATE_LOW = "0.20";
      const execute = vi.fn().mockResolvedValue(JSON.stringify({ noul: 0.90 }));

      const res = await reflectionEscalate(EVIDENCE, { kernel: { execute } });

      expect(res.mode).toBe("both");
      expect(res.highThreshold).toBe(0.95);
      expect(res.lowThreshold).toBe(0.2);
    });

    it("invalid or crossed-over bands fall back to the Jev defaults", () => {
      expect(resolveBands({} as NodeJS.ProcessEnv)).toEqual({ high: 0.85, low: 0.5 });
      expect(resolveBands({ POLYREPL_JEV_REFLECTION_ESCALATE_HIGH: "abc" } as NodeJS.ProcessEnv))
        .toEqual({ high: 0.85, low: 0.5 });
      expect(resolveBands({
        POLYREPL_JEV_REFLECTION_ESCALATE_HIGH: "0.4",
        POLYREPL_JEV_REFLECTION_ESCALATE_LOW: "0.6",
      } as NodeJS.ProcessEnv)).toEqual({ high: 0.85, low: 0.5 });
    });

    it("out-of-range noul values are clamped before banding", async () => {
      const execute = vi.fn().mockResolvedValue(JSON.stringify({ noul: 12 }));

      const res = await reflectionEscalate(EVIDENCE, { kernel: { execute } });

      expect(res.noul).toBe(1);
      expect(res.mode).toBe("heuristic");
    });
  });

  describe("a failed turn never loses its prose", () => {
    it("classifies failures explicitly", () => {
      expect(isFailedTurn({ ok: false })).toBe(true);
      expect(isFailedTurn({ ok: true, error: "partial" })).toBe(true);
      expect(isFailedTurn({ ok: true })).toBe(false);
    });

    it("downgrades a 'telemetry is enough' verdict on a failure to both", async () => {
      const execute = vi.fn().mockResolvedValue(JSON.stringify({ noul: 0.99 }));

      const res = await reflectionEscalate({ ok: false, error: "Traceback: boom" }, { kernel: { execute } });

      expect(res.mode).toBe("both");
      expect(res.reason).toBe("failure_keeps_prose");
      expect(res.noul).toBe(0.99);
    });

    it("leaves a healthy turn's high-confidence verdict alone", async () => {
      const execute = vi.fn().mockResolvedValue(JSON.stringify({ noul: 0.99 }));

      const res = await reflectionEscalate({ ok: true, outputChars: 10, durationMs: 5 }, { kernel: { execute } });

      expect(res.mode).toBe("heuristic");
      expect(res.reason).toBe("jev_heuristic");
    });
  });

  describe("fail-safe (never silently drop the prose)", () => {
    it("a missing key falls back to the sub-LLM mode", async () => {
      delete process.env.TYPESAFE_API_KEY;
      const execute = vi.fn();

      const res = await reflectionEscalate(EVIDENCE, { kernel: { execute } });

      expect(res.mode).toBe("subllm");
      expect(res.reason).toBe("jev_unavailable");
      expect(execute).not.toHaveBeenCalled();
    });

    it("a dead kernel and malformed payloads keep the prose", async () => {
      for (const impl of [
        vi.fn().mockRejectedValue(new Error("kernel dead")),
        vi.fn().mockResolvedValue(null),
        vi.fn().mockResolvedValue("not-json{"),
        vi.fn().mockResolvedValue(JSON.stringify({ noul: "many" })),
      ]) {
        const res = await reflectionEscalate(EVIDENCE, { kernel: { execute: impl } });
        expect(res.mode).toBe("subllm");
        expect(res.reason).toBe("jev_unavailable");
      }
    });
  });

  describe("journal record", () => {
    it("captures the mode, the bands and the probability", () => {
      const rec = escalateJournalRecord({
        mode: "heuristic", noul: 0.93, highThreshold: 0.85, lowThreshold: 0.5, reason: "jev_heuristic",
      });

      expect(rec).toEqual({
        event: "jev_reflection_escalate", uc_id: "B.5", mode: "heuristic", reason: "jev_heuristic",
        noul: 0.93, high_threshold: 0.85, low_threshold: 0.5,
      });
      expect(JSON.parse(JSON.stringify(rec))).toEqual(rec);
    });
  });
});
