// tests/integration/jev-reflection-escalate.test.ts
//
// Passo 2.2 integration: what the [REFLECTION] block actually carries over a
// realistic replay, and what happens when Jev disappears mid-run.
//
// Traceability: Plan §6 Passo 2.2 (Validação) + §11.5.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  escalateJournalRecord,
  reflectionEscalate,
  type EscalationEvidence,
} from "../../src/repl/reflection_jev_escalate.js";

/** 30 turns spanning the three bands, the way a real session mixes them. */
function buildReplay(): Array<{ evidence: EscalationEvidence; jev: number }> {
  const turns: Array<{ evidence: EscalationEvidence; jev: number }> = [];
  for (let i = 0; i < 10; i += 1) {
    turns.push({ evidence: { ok: false, error: `boom ${i}`, durationMs: 400 }, jev: 0.2 });
  }
  for (let i = 0; i < 10; i += 1) {
    turns.push({ evidence: { ok: true, outputChars: 500, durationMs: 12_000, gateNoul: 0.6 }, jev: 0.7 });
  }
  for (let i = 0; i < 10; i += 1) {
    turns.push({ evidence: { ok: true, outputChars: 20, durationMs: 90, gateNoul: 0.4 }, jev: 0.95 });
  }
  return turns;
}

describe("Passo 2.2 — reflection escalation over a 30-turn replay", () => {
  let saved: Record<string, string | undefined>;

  beforeEach(() => {
    saved = {
      POLYREPL_JEV_REFLECTION_ESCALATE: process.env.POLYREPL_JEV_REFLECTION_ESCALATE,
      TYPESAFE_API_KEY: process.env.TYPESAFE_API_KEY,
    };
    process.env.POLYREPL_JEV_REFLECTION_ESCALATE = "1";
    process.env.TYPESAFE_API_KEY = "apik_fake";
  });

  afterEach(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it("routes every turn to exactly one mode, and a tenth of them skip the prose", async () => {
    const replay = buildReplay();
    const modes: string[] = [];
    const records = [];

    for (const { evidence, jev } of replay) {
      const execute = vi.fn().mockResolvedValue(JSON.stringify({ noul: jev }));
      const res = await reflectionEscalate(evidence, { kernel: { execute } });
      modes.push(res.mode);
      records.push(escalateJournalRecord(res));
    }

    expect(modes).toHaveLength(replay.length);
    expect(modes.filter((m) => m === "subllm")).toHaveLength(10);
    expect(modes.filter((m) => m === "both")).toHaveLength(10);
    expect(modes.filter((m) => m === "heuristic")).toHaveLength(10);
    expect(modes.every((m) => ["heuristic", "subllm", "both"].includes(m))).toBe(true);

    // Every failing turn still shows prose (never "heuristic" on a failure).
    records.forEach((rec, i) => {
      if (replay[i]!.evidence.ok === false) expect(rec.mode).not.toBe("heuristic");
      expect(rec.uc_id).toBe("B.5");
    });
  });

  it("flag OFF is a pure no-op: every turn gets the historical sub-LLM mode", async () => {
    delete process.env.POLYREPL_JEV_REFLECTION_ESCALATE;
    const replay = buildReplay();

    for (const { evidence } of replay) {
      const execute = vi.fn();
      const res = await reflectionEscalate(evidence, { kernel: { execute } });
      expect(res.mode).toBe("subllm");
      expect(res.reason).toBe("flag_off");
      expect(execute).not.toHaveBeenCalled();
    }
  });

  it("a Jev outage mid-replay never drops the prose and never throws", async () => {
    const replay = buildReplay();
    const modes: string[] = [];

    for (const { evidence } of replay) {
      const execute = vi.fn().mockRejectedValue(new Error("jev down"));
      const res = await reflectionEscalate(evidence, { kernel: { execute } });
      modes.push(res.mode);
    }

    expect(modes).toEqual(new Array(replay.length).fill("subllm"));
  });
});
