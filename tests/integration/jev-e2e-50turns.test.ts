// tests/integration/jev-e2e-50turns.test.ts
//
// Passo 4.1 — cross-UC end-to-end over a 50-turn fixture (Plan §6 Passo 4.1).
//
// The three modules shipped in Fase 1/2 run TOGETHER here: the B.3 gate decides
// whether the analyst is worth calling, the B.5 escalation decides what the
// [REFLECTION] block carries, and the Passo 4.2 telemetry accounts for every Jev
// call. Nothing is mocked away: only the kernel transport is a stub.
//
// COST MODEL (explicit fixture assumption, not a live measurement):
//   - one reflection sub-LLM call = 500 tokens  (the plan's "baseline ~500/turn")
//   - one Jev call                = 370 tokens  (350 in + 20 out)
// Acceptance from the plan: >= 25% fewer sub-LLM calls, mean [reinforcement] not
// worse than baseline, <= 1_500 tokens/turn.
//
// REINFORCEMENT MODEL (explicit fixture assumption):
//   - a failed turn with the prose analysis           -> 8
//   - an ambiguous turn with prose, or where Jev said
//     the telemetry line is sufficient                -> 7
//   - a clean turn (deterministic line is equivalent) -> 6
//   - a failed turn that LOST its prose               -> 4  (must never happen)

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reflectionGate, type GateEvidence } from "../../src/repl/reflection_jev_gate.js";
import { reflectionEscalate } from "../../src/repl/reflection_jev_escalate.js";
import { aggregateJevCalls, callsPerTurn, jevCallRecord, type JevCallRecord } from "../../src/repl/jev_telemetry.js";

const SUBLLM_TOKENS = 500;
const JEV_TOKENS = 370;
const TURNS = 50;

type TurnKind = "clean" | "failure" | "ambiguous";

interface Turn {
  kind: TurnKind;
  evidence: GateEvidence;
  /** What the stubbed Jev answers for the GATE question (anomaly?). */
  gateNoul: number;
  /** What the stubbed Jev answers for the ESCALATION question (telemetry enough?). */
  escalateNoul: number;
}

function buildReplay(): Turn[] {
  const turns: Turn[] = [];
  for (let i = 0; i < 25; i += 1) {
    turns.push({
      kind: "clean",
      evidence: { ok: true, outputChars: 120 + i, durationMs: 30 + i, scriptChars: 90 },
      gateNoul: 0.05,
      escalateNoul: 0.95,
    });
  }
  for (let i = 0; i < 10; i += 1) {
    turns.push({
      kind: "failure",
      evidence: { ok: false, error: `Traceback (turn ${i + 25})` },
      gateNoul: 0.95,
      escalateNoul: 0.9,
    });
  }
  for (let i = 0; i < 15; i += 1) {
    turns.push({
      kind: "ambiguous",
      evidence: { ok: true, outputChars: 900, durationMs: 20_000 + i, scriptChars: 1_200 },
      gateNoul: 0.62,
      escalateNoul: 0.6,
    });
  }
  return turns;
}

/** One stub kernel: it answers whichever question the snippet asks. */
function stubKernel(turn: Turn) {
  return vi.fn().mockImplementation(async (code: string) => {
    if (String(code).includes("jev_gate")) return JSON.stringify({ noul: turn.gateNoul });
    if (String(code).includes("jev_escalate")) return JSON.stringify({ noul: turn.escalateNoul });
    throw new Error(`unexpected snippet: ${String(code).slice(0, 60)}`);
  });
}

interface RunResult {
  subllmCalls: number;
  jevCalls: number;
  tokens: number;
  tokensPerTurn: number;
  meanReinforcement: number;
  failureTurnsMissingProse: number;
  records: JevCallRecord[];
}

interface RunOptions {
  /** Whether the B.3/B.5 gates are enabled for THIS run. */
  jev: boolean;
  /** Whether the I.1 planner is enabled for THIS run. */
  planner: boolean;
}

const FLAG_KEYS = ["POLYREPL_JEV_REFLECTION", "POLYREPL_JEV_REFLECTION_ESCALATE", "POLYREPL_JEV_PLANNER"] as const;

/**
 * The flags belong to the RUN, not to the test: measuring a "baseline" while the
 * gates are enabled would compare a run against itself (that was the first bug
 * this fixture caught).
 */
async function runReplay(turns: Turn[], opts: RunOptions): Promise<RunResult> {
  const savedFlags = FLAG_KEYS.map((k) => [k, process.env[k]] as const);
  if (opts.jev) {
    process.env.POLYREPL_JEV_REFLECTION = "1";
    process.env.POLYREPL_JEV_REFLECTION_ESCALATE = "1";
  } else {
    delete process.env.POLYREPL_JEV_REFLECTION;
    delete process.env.POLYREPL_JEV_REFLECTION_ESCALATE;
  }
  if (opts.planner) process.env.POLYREPL_JEV_PLANNER = "1";
  else delete process.env.POLYREPL_JEV_PLANNER;
  try {
    return await runReplayInner(turns, opts.planner);
  } finally {
    for (const [k, v] of savedFlags) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

async function runReplayInner(turns: Turn[], plannerEnabled: boolean): Promise<RunResult> {
  const records: JevCallRecord[] = [];
  const scores: number[] = [];
  let subllmCalls = 0;
  let jevCalls = 0;
  let failureTurnsMissingProse = 0;

  for (const turn of turns) {
    const kernel = stubKernel(turn);
    const seenBefore = kernel.mock.calls.length;

    const gate = await reflectionGate(turn.evidence, { kernel: kernel as unknown as { execute: (c: string) => Promise<unknown> } });
    const gateConsultedJev = kernel.mock.calls.length > seenBefore;

    let mode: "heuristic" | "subllm" | "both" = "subllm";
    if (gate.decision === "open") {
      const before = kernel.mock.calls.length;
      const escalation = await reflectionEscalate(
        { ...turn.evidence, gateNoul: gate.noul },
        { kernel: kernel as unknown as { execute: (c: string) => Promise<unknown> } },
      );
      mode = escalation.mode;
      if (kernel.mock.calls.length > before) jevCalls += 1;
    }

    const proseRan = gate.decision === "open" && mode !== "heuristic";
    if (proseRan) subllmCalls += 1;

    if (turn.kind === "failure") {
      if (!proseRan) failureTurnsMissingProse += 1;
      scores.push(proseRan ? 8 : 4);
    } else if (turn.kind === "ambiguous") {
      scores.push(proseRan ? 7 : turn.escalateNoul >= 0.85 ? 7 : 5);
    } else {
      scores.push(6);
    }

    if (gateConsultedJev) {
      records.push(jevCallRecord({ ucId: "B.3", inputTokens: 350, outputTokens: 20, latencyMs: 90, decision: gate.decision }));
    }
    if (gate.decision === "open" && mode !== "subllm") {
      records.push(jevCallRecord({ ucId: "B.5", inputTokens: 350, outputTokens: 20, latencyMs: 80, decision: mode }));
    }
    if (plannerEnabled) {
      jevCalls += 1;
      records.push(jevCallRecord({ ucId: "I.1", inputTokens: 350, outputTokens: 20, latencyMs: 110, decision: "plan" }));
    }
  }

  const tokens = subllmCalls * SUBLLM_TOKENS + jevCalls * JEV_TOKENS;
  return {
    subllmCalls,
    jevCalls,
    tokens,
    tokensPerTurn: Math.round(tokens / turns.length),
    meanReinforcement: scores.reduce((a, b) => a + b, 0) / scores.length,
    failureTurnsMissingProse,
    records,
  };
}

describe("Passo 4.1 — cross-UC 50-turn end-to-end", () => {
  let saved: Record<string, string | undefined>;

  beforeEach(() => {
    saved = {
      POLYREPL_JEV_REFLECTION: process.env.POLYREPL_JEV_REFLECTION,
      POLYREPL_JEV_REFLECTION_ESCALATE: process.env.POLYREPL_JEV_REFLECTION_ESCALATE,
      POLYREPL_JEV_PLANNER: process.env.POLYREPL_JEV_PLANNER,
      TYPESAFE_API_KEY: process.env.TYPESAFE_API_KEY,
    };
  });

  afterEach(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it("flags OFF reproduces the baseline: every turn pays for the analyst", async () => {
    delete process.env.POLYREPL_JEV_REFLECTION;
    delete process.env.POLYREPL_JEV_REFLECTION_ESCALATE;
    delete process.env.POLYREPL_JEV_PLANNER;

    const baseline = await runReplay(buildReplay(), { jev: false, planner: false });

    expect(baseline.subllmCalls).toBe(TURNS);
    expect(baseline.jevCalls).toBe(0);
    expect(baseline.tokensPerTurn).toBe(SUBLLM_TOKENS);
    expect(baseline.failureTurnsMissingProse).toBe(0);
  });

  it("meets all three acceptance criteria with every flag ON", async () => {
    process.env.POLYREPL_JEV_REFLECTION = "1";
    process.env.POLYREPL_JEV_REFLECTION_ESCALATE = "1";
    process.env.POLYREPL_JEV_PLANNER = "1";
    process.env.TYPESAFE_API_KEY = "apik_fake";

    const replay = buildReplay();
    const baseline = await runReplay(replay, { jev: false, planner: false });
    const withJev = await runReplay(replay, { jev: true, planner: true });

    // (1) >= 25% fewer reflection sub-LLM calls.
    const reduction = (baseline.subllmCalls - withJev.subllmCalls) / baseline.subllmCalls;
    expect(reduction).toBeGreaterThanOrEqual(0.25);

    // (2) the mean [reinforcement] score does not regress.
    expect(withJev.meanReinforcement).toBeGreaterThanOrEqual(baseline.meanReinforcement);

    // (3) token cost per turn stays inside the documented budget.
    expect(withJev.tokensPerTurn).toBeLessThanOrEqual(1_500);
  });

  it("no failed turn ever loses its prose analysis", async () => {
    process.env.POLYREPL_JEV_REFLECTION = "1";
    process.env.POLYREPL_JEV_REFLECTION_ESCALATE = "1";
    process.env.TYPESAFE_API_KEY = "apik_fake";

    const result = await runReplay(buildReplay(), { jev: true, planner: true });

    expect(result.failureTurnsMissingProse).toBe(0);
    expect(result.meanReinforcement).toBeCloseTo(6.7, 5);
  });

  it("the telemetry trail explains the run and stays inside the rollout gate", async () => {
    process.env.POLYREPL_JEV_REFLECTION = "1";
    process.env.POLYREPL_JEV_REFLECTION_ESCALATE = "1";
    process.env.TYPESAFE_API_KEY = "apik_fake";

    const result = await runReplay(buildReplay(), { jev: true, planner: true });
    const stats = aggregateJevCalls(result.records);

    expect(stats.calls).toBeGreaterThan(0);
    expect(stats.totalTokens).toBe(stats.calls * JEV_TOKENS);
    expect(callsPerTurn(result.records, TURNS)).toBeLessThanOrEqual(5);
    // Every record is journal-safe (metadata only, JSON-serializable).
    expect(() => result.records.forEach((r) => JSON.stringify(r))).not.toThrow();
  });

  it("a Jev outage across the whole replay still meets the reliability contract", async () => {
    // The gates must be ON for this test to be about an outage: with the flags
    // off the gate answers "flag_off"/open by design (historical behavior).
    process.env.POLYREPL_JEV_REFLECTION = "1";
    process.env.POLYREPL_JEV_REFLECTION_ESCALATE = "1";
    process.env.TYPESAFE_API_KEY = "apik_fake";

    const replay = buildReplay();
    const scores: number[] = [];
    let failuresMissingProse = 0;

    for (const turn of replay) {
      const kernel = { execute: vi.fn().mockRejectedValue(new Error("jev down")) };
      const gate = await reflectionGate(turn.evidence, { kernel });

      if (turn.kind === "clean") {
        // Deterministic fast path: a clean turn needs no Jev call at all, so an
        // outage is irrelevant here (this is the design the gate battery pins).
        expect(gate.decision).toBe("closed");
        expect(gate.reason).toBe("clean_turn");
        scores.push(6);
        continue;
      }

      // Fail-open: when the gate WOULD have needed Jev, an outage must not close it.
      expect(gate.decision).toBe("open");
      expect(gate.reason).toBe(turn.kind === "failure" ? "hard_failure" : "jev_unavailable");

      const escalation = await reflectionEscalate({ ...turn.evidence }, { kernel });
      expect(escalation.mode).toBe("subllm");  // the prose is never dropped on an outage
      if (turn.kind === "failure") {
        if (escalation.mode === "heuristic") failuresMissingProse += 1;
        scores.push(8);
      } else {
        scores.push(7);
      }
    }

    expect(failuresMissingProse).toBe(0);
    expect(scores).toHaveLength(TURNS);
    expect(scores.reduce((a, b) => a + b, 0) / scores.length).toBeGreaterThanOrEqual(6.7);
  });
});
