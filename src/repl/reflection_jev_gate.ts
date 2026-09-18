// src/repl/reflection_jev_gate.ts -- B.3 reflection gate (Plan §6 Passo 2.1).
//
// Decides whether the per-turn reflection sub-LLM call is worth its tokens.
// The decision shape was chosen with Jev on the real API (see the two requests
// recorded in AGENT_STATE as typesafe_jev_passo21_design[_r2]):
//
//   * default threshold 0.35  (Jev round-2 Choice, prob 0.78; round-1 had already
//     rejected the plan's 0.5 with noul 0.32)
//   * evidence handed to Jev = the "medium" set (round-2 Choice, prob 0.57)
//   * hard failure opens the gate DETERMINISTICALLY (round-2 was a near tie,
//     0.48 vs 0.51 at conf 0.26 -- broken toward the safe side: never skip the
//     analysis of a turn that actually failed, and never pay a Jev call for it)
//   * Jev unavailable => FAIL OPEN, still reflect (round-1 Noul 0.78)
//
// Flag OFF keeps today's behavior exactly: the gate returns "open" without
// touching the kernel (`POLYREPL_JEV_REFLECTION=1` opts in).
//
// Design patterns: Strategy (threshold policy is pure), Façade (the kernel
// protocol is hidden), Chain-of-Responsibility (fast paths -> Jev -> fallback).

export interface GateEvidence {
  /** Did the turn's script execute without raising? */
  ok: boolean;
  /** Error text when the turn failed. */
  error?: string;
  /** Wall-clock duration of the turn, in ms. */
  durationMs?: number;
  /** Number of characters the turn printed (after truncation). */
  outputChars?: number;
  /** Did the pipeline truncate the output (50KB / 2000 lines)? */
  outputTruncated?: boolean;
  /** Size of the executed script, in characters. */
  scriptChars?: number;
  /** How many times the same intent was re-attempted this turn. */
  retryAttempts?: number;
}

export interface GateCtx {
  /** PYREPL kernel handle -- execute(code) runs Python and returns stdout. */
  kernel: { execute: (code: string) => Promise<unknown> };
}

export type GateReason =
  | "flag_off"
  | "hard_failure"
  | "clean_turn"
  | "jev_anomaly"
  | "jev_clean"
  | "jev_unavailable";

export interface GateResult {
  /** "open" => run the reflection sub-LLM; "closed" => collapse to the action line. */
  decision: "open" | "closed";
  /** Jev's anomaly probability, when the kernel was consulted. */
  noul?: number;
  /** Effective threshold used for the comparison. */
  threshold: number;
  /** Why the decision came out this way (telemetry). */
  reason: GateReason;
}

/** Jev-chosen default (round-2 Choice: 0.35 with 0.78 of the probability mass). */
export const DEFAULT_ANOMALY_THRESHOLD = 0.35;

/** A "clean" turn must be faster than this to skip the analyst without asking Jev. */
export const CLEAN_TURN_MAX_MS = 5_000;

/** Journal record for the `jev_reflection_gate` event (Plan §6 Passo 2.1 logs). */
export interface GateJournalRecord {
  event: "jev_reflection_gate";
  uc_id: "B.3";
  decision: "open" | "closed";
  reason: GateReason;
  noul: number | null;
  threshold: number;
  subllm_saved: boolean;
}

/** Resolve the threshold: env override -> Jev default. Invalid values fall back. */
export function resolveThreshold(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.POLYREPL_JEV_REFLECTION_GATE_THRESHOLD;
  if (raw === undefined || String(raw).trim() === "") return DEFAULT_ANOMALY_THRESHOLD;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return DEFAULT_ANOMALY_THRESHOLD;
  return Math.min(1, Math.max(0, parsed));
}

/** Deterministic fast path: a turn that failed is always worth analyzing. */
export function isHardFailure(evidence: GateEvidence): boolean {
  if (evidence?.ok === false) return true;
  return typeof evidence?.error === "string" && evidence.error.trim().length > 0;
}

/**
 * Deterministic fast path: a successful, non-truncated, non-empty, fast turn
 * with nothing to report is not worth an analyst call.
 */
export function isCleanTurn(evidence: GateEvidence): boolean {
  if (evidence?.ok !== true) return false;
  if (isHardFailure(evidence)) return false;
  if (evidence.outputTruncated === true) return false;
  if (!Number.isFinite(evidence.outputChars as number) || (evidence.outputChars as number) <= 0) return false;
  if (Number.isFinite(evidence.durationMs as number) && (evidence.durationMs as number) > CLEAN_TURN_MAX_MS) return false;
  return true;
}

function decide(decision: "open" | "closed", reason: GateReason, threshold: number, noul?: number): GateResult {
  return noul === undefined ? { decision, threshold, reason } : { decision, threshold, noul, reason };
}

/**
 * Decide whether to spend the reflection sub-LLM call on this turn.
 * Never throws: every degraded path fails OPEN (reflect), per Jev round 1.
 */
export async function reflectionGate(
  evidence: GateEvidence,
  ctx: GateCtx,
): Promise<GateResult> {
  const threshold = resolveThreshold();

  // Flag OFF: unchanged behavior -- always reflect, never touch the kernel.
  if (process.env.POLYREPL_JEV_REFLECTION !== "1") return decide("open", "flag_off", threshold);

  // Fast paths (Jev: "failure" dominates; clean turns are the savings).
  if (isHardFailure(evidence)) return decide("open", "hard_failure", threshold);
  if (isCleanTurn(evidence)) return decide("closed", "clean_turn", threshold);

  // Gray zone: only here is a Jev call justified.
  if (!ctx?.kernel?.execute) return decide("open", "jev_unavailable", threshold);
  if (!process.env.TYPESAFE_API_KEY) return decide("open", "jev_unavailable", threshold);

  const payload = JSON.stringify({
    ok: evidence.ok,
    error: evidence.error ?? "",
    durationMs: evidence.durationMs ?? null,
    outputChars: evidence.outputChars ?? null,
    outputTruncated: evidence.outputTruncated ?? false,
    scriptChars: evidence.scriptChars ?? null,
    retryAttempts: evidence.retryAttempts ?? 0,
  });

  const snippet = `
from helpers import jev_gate
import json
print(json.dumps(jev_gate.anomaly(${payload})))
`.trim();

  try {
    const raw = await ctx.kernel.execute(snippet);
    if (typeof raw !== "string") return decide("open", "jev_unavailable", threshold);
    const parsed = JSON.parse(raw) as { noul?: unknown };
    const noul = Number(parsed?.noul);
    if (!Number.isFinite(noul)) return decide("open", "jev_unavailable", threshold);
    const clamped = Math.min(1, Math.max(0, noul));
    return clamped >= threshold
      ? decide("open", "jev_anomaly", threshold, clamped)
      : decide("closed", "jev_clean", threshold, clamped);
  } catch {
    return decide("open", "jev_unavailable", threshold);
  }
}

/** Build the `jev_reflection_gate` journal record (pure; caller persists it). */
export function gateJournalRecord(result: GateResult): GateJournalRecord {
  return {
    event: "jev_reflection_gate",
    uc_id: "B.3",
    decision: result.decision,
    reason: result.reason,
    noul: result.noul ?? null,
    threshold: result.threshold,
    subllm_saved: result.decision === "closed",
  };
}
