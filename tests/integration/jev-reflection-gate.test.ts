// tests/integration/jev-reflection-gate.test.ts
//
// Passo 2.1 integration: a 50-turn replay that encodes the plan's acceptance
// criterion -- ">= 30% fewer reflection sub-LLM calls, without skipping the
// analysis of turns that needed it".
//
// Traceability: Plan §6 Passo 2.1 (Validação) + §11.4.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  gateJournalRecord,
  reflectionGate,
  type GateEvidence,
} from "../../src/repl/reflection_jev_gate.js";

/** Deterministic 50-turn replay: 20 clean, 10 hard failures, 20 gray-zone. */
function buildReplay(): Array<{ turn: number; evidence: GateEvidence; jev: number }> {
  const turns: Array<{ turn: number; evidence: GateEvidence; jev: number }> = [];
  for (let i = 0; i < 20; i += 1) {
    turns.push({ turn: i, evidence: { ok: true, outputChars: 100 + i, durationMs: 30 + i, scriptChars: 80 }, jev: 0.05 });
  }
  for (let i = 20; i < 30; i += 1) {
    turns.push({ turn: i, evidence: { ok: false, error: `Traceback (turn ${i})` }, jev: 0.9 });
  }
  for (let i = 30; i < 50; i += 1) {
    // Slow successful turns: genuinely ambiguous, so Jev decides; half anomalous.
    turns.push({
      turn: i,
      evidence: { ok: true, outputChars: 800, durationMs: 20_000 + i, scriptChars: 1_200 },
      jev: i % 2 === 0 ? 0.72 : 0.10,
    });
  }
  return turns;
}

describe("Passo 2.1 — reflection gate over a 50-turn replay", () => {
  let saved: Record<string, string | undefined>;

  beforeEach(() => {
    saved = {
      POLYREPL_JEV_REFLECTION: process.env.POLYREPL_JEV_REFLECTION,
      TYPESAFE_API_KEY: process.env.TYPESAFE_API_KEY,
    };
    process.env.POLYREPL_JEV_REFLECTION = "1";
    process.env.TYPESAFE_API_KEY = "apik_fake";
  });

  afterEach(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it("cuts reflection calls by >= 30% while never skipping a failed turn", async () => {
    const replay = buildReplay();
    const decisions: Array<{ turn: number; decision: string; reason: string; ok: boolean }> = [];

    for (const { turn, evidence, jev } of replay) {
      const execute = vi.fn().mockResolvedValue(JSON.stringify({ noul: jev }));
      const res = await reflectionGate(evidence, { kernel: { execute } });
      decisions.push({ turn, decision: res.decision, reason: res.reason, ok: evidence.ok });
    }

    const closed = decisions.filter((d) => d.decision === "closed");
    const savedRatio = closed.length / replay.length;

    expect(savedRatio).toBeGreaterThanOrEqual(0.3);

    // False-negative guard: no turn that actually failed may be skipped.
    const skippedFailures = decisions.filter((d) => d.ok === false && d.decision === "closed");
    expect(skippedFailures).toEqual([]);

    // The savings must come from the deterministic clean path, not from luck.
    expect(decisions.filter((d) => d.reason === "clean_turn")).toHaveLength(20);
    expect(decisions.filter((d) => d.reason === "hard_failure")).toHaveLength(10);
    expect(decisions.filter((d) => d.reason === "jev_clean")).toHaveLength(10);
    expect(decisions.filter((d) => d.reason === "jev_anomaly")).toHaveLength(10);

    // Jev is consulted only in the gray zone: 20 of 50 turns.
    expect(decisions.filter((d) => d.reason === "jev_anomaly" || d.reason === "jev_clean")).toHaveLength(20);
  });

  it("the journal trail explains every decision for later auditing", async () => {
    const replay = buildReplay();
    const records: Array<{ uc_id: string; event: string; subllm_saved: boolean }> = [];
    for (const { evidence, jev } of replay) {
      const execute = vi.fn().mockResolvedValue(JSON.stringify({ noul: jev }));
      records.push(gateJournalRecord(await reflectionGate(evidence, { kernel: { execute } })));
    }

    expect(records).toHaveLength(50);
    expect(records.every((r) => r.uc_id === "B.3" && r.event === "jev_reflection_gate")).toBe(true);
    expect(records.filter((r) => r.subllm_saved).length).toBeGreaterThanOrEqual(15);
    // Every record is JSON-serializable (it goes to .agent/events.log verbatim).
    expect(() => records.forEach((r) => JSON.stringify(r))).not.toThrow();
  });

  it("flag OFF reproduces the historical behavior exactly (all 50 turns reflected)", async () => {
    delete process.env.POLYREPL_JEV_REFLECTION;
    const replay = buildReplay();
    let calls = 0;

    for (const { evidence } of replay) {
      const execute = vi.fn();
      const res = await reflectionGate(evidence, { kernel: { execute } });
      if (res.decision === "open") calls += 1;
      expect(execute).not.toHaveBeenCalled();
    }

    expect(calls).toBe(replay.length);
  });

  it("a Jev outage mid-replay degrades safely: failures still open, nothing throws", async () => {
    const replay = buildReplay();
    const outcomes: string[] = [];

    for (const { evidence } of replay) {
      const execute = vi.fn().mockRejectedValue(new Error("jev down"));
      const res = await reflectionGate(evidence, { kernel: { execute } });
      outcomes.push(res.decision);
      if (evidence.ok === false) expect(res.decision).toBe("open");
    }

    expect(outcomes).toHaveLength(50);
    expect(outcomes).not.toContain(undefined);
  });
});
