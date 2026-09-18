// src/repl/reflection_jev_escalate.ts -- B.5 reflection escalation (Plan §6 Passo 2.2).
//
// Once the B.3 gate has opened, this module decides WHAT the [REFLECTION] block
// carries: the deterministic telemetry line ("heuristic"), the sub-LLM prose
// ("subllm"), or both concatenated ("both").
//
// Jev decided the policy on the real API (AGENT_STATE.typesafe_jev_passo22_design,
// request req_01a0b294b18c718fb41458322f00b8d8):
//   * bands: 0.85 / 0.50 (Choice "plan_0_85_0_50", conf 0.71)
//   * escalation Jev unavailable => "subllm" (Noul 0.79: never silently drop the prose)
//   * the middle band genuinely earns its tokens (Noul 0.54)
//
// The Noul is phrased "is the deterministic telemetry line sufficient?" so the
// bands are coherent: HIGH => telemetry is enough (skip the prose, save tokens),
// LOW => telemetry cannot explain the turn (prose only), MIDDLE => show both.
// (Jev's own pick for the phrasing, "anomaly_depth", came back at conf 0.22 and
// contradicts the band direction it endorsed, so the coherent reading wins and
// the conflict is recorded rather than hidden.)
//
// Flag OFF keeps today's behavior exactly: mode "subllm" without touching the
// kernel (`POLYREPL_JEV_REFLECTION_ESCALATE=1` opts in).

export type EscalationMode = "heuristic" | "subllm" | "both";

export interface EscalationEvidence {
  /** Did the turn's script execute without raising? */
  ok: boolean;
  /** Error text when the turn failed. */
  error?: string;
  /** Wall-clock duration of the turn, in ms. */
  durationMs?: number;
  /** Characters printed by the turn. */
  outputChars?: number;
  /** Did the pipeline truncate the output? */
  outputTruncated?: boolean;
  /** Anomaly probability the B.3 gate computed, when it consulted Jev. */
  gateNoul?: number;
}

export interface EscalationCtx {
  /** PYREPL kernel handle -- execute(code) runs Python and returns stdout. */
  kernel: { execute: (code: string) => Promise<unknown> };
}

export type EscalationReason =
  | "flag_off"
  | "jev_heuristic"
  | "jev_subllm"
  | "jev_both"
  | "jev_unavailable"
  /** Jev said "telemetry is enough" on a turn that FAILED: prose forced back in. */
  | "failure_keeps_prose";

export interface EscalationResult {
  mode: EscalationMode;
  /** Jev's answer to "is the telemetry line sufficient?", when consulted. */
  noul?: number;
  /** Effective band thresholds (high = "telemetry is enough"). */
  highThreshold: number;
  lowThreshold: number;
  reason: EscalationReason;
}

/** Jev-chosen bands (Choice "plan_0_85_0_50", conf 0.71). */
export const DEFAULT_HIGH_THRESHOLD = 0.85;
export const DEFAULT_LOW_THRESHOLD = 0.5;

/** Journal record for the `jev_reflection_escalate` event. */
export interface EscalationJournalRecord {
  event: "jev_reflection_escalate";
  uc_id: "B.5";
  mode: EscalationMode;
  reason: EscalationReason;
  noul: number | null;
  high_threshold: number;
  low_threshold: number;
}

function envNumber(env: NodeJS.ProcessEnv, key: string, fallback: number): number {
  const raw = env?.[key];
  if (raw === undefined || String(raw).trim() === "") return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(1, Math.max(0, parsed));
}

/** Resolve the bands; a crossed-over pair (low >= high) falls back to the defaults. */
export function resolveBands(env: NodeJS.ProcessEnv = process.env): { high: number; low: number } {
  const high = envNumber(env, "POLYREPL_JEV_REFLECTION_ESCALATE_HIGH", DEFAULT_HIGH_THRESHOLD);
  const low = envNumber(env, "POLYREPL_JEV_REFLECTION_ESCALATE_LOW", DEFAULT_LOW_THRESHOLD);
  if (low >= high) return { high: DEFAULT_HIGH_THRESHOLD, low: DEFAULT_LOW_THRESHOLD };
  return { high, low };
}

/**
 * A turn that failed (ok=false, or an explicit error string) must never lose the
 * prose analysis: the whole point of the reflection on a broken turn is to explain
 * what went wrong. Jev's own fallback endorsed paying the tokens here (noul 0.79),
 * so a "heuristic" verdict on a failure is downgraded to "both" — the telemetry
 * line stays AND the analysis runs.
 */
export function isFailedTurn(evidence: EscalationEvidence): boolean {
  if (evidence?.ok === false) return true;
  return typeof evidence?.error === "string" && evidence.error.trim().length > 0;
}

/** Pure band policy -- the single place the three modes are decided. */
export function modeForNoul(noul: number, high: number, low: number): EscalationMode {
  if (noul >= high) return "heuristic";
  if (noul < low) return "subllm";
  return "both";
}

/**
 * Choose the [REFLECTION] composition for this turn.
 * Never throws: a degraded escalation always keeps the prose (mode "subllm").
 */
export async function reflectionEscalate(
  evidence: EscalationEvidence,
  ctx: EscalationCtx,
): Promise<EscalationResult> {
  const { high, low } = resolveBands();

  // Flag OFF: historical behavior (the sub-LLM prose), kernel untouched.
  if (process.env.POLYREPL_JEV_REFLECTION_ESCALATE !== "1") {
    return { mode: "subllm", highThreshold: high, lowThreshold: low, reason: "flag_off" };
  }

  if (!ctx?.kernel?.execute) return { mode: "subllm", highThreshold: high, lowThreshold: low, reason: "jev_unavailable" };
  if (!process.env.TYPESAFE_API_KEY) return { mode: "subllm", highThreshold: high, lowThreshold: low, reason: "jev_unavailable" };

  const payload = JSON.stringify({
    ok: evidence?.ok ?? true,
    error: evidence?.error ?? "",
    durationMs: evidence?.durationMs ?? null,
    outputChars: evidence?.outputChars ?? null,
    outputTruncated: evidence?.outputTruncated ?? false,
    gateNoul: evidence?.gateNoul ?? null,
  });

  const snippet = `
from helpers import jev_escalate
import json
print(json.dumps(jev_escalate.heuristic_sufficient(${payload})))
`.trim();

  try {
    const raw = await ctx.kernel.execute(snippet);
    if (typeof raw !== "string") return { mode: "subllm", highThreshold: high, lowThreshold: low, reason: "jev_unavailable" };
    const parsed = JSON.parse(raw) as { noul?: unknown };
    const noul = Number(parsed?.noul);
    if (!Number.isFinite(noul)) return { mode: "subllm", highThreshold: high, lowThreshold: low, reason: "jev_unavailable" };

    const clamped = Math.min(1, Math.max(0, noul));
    let mode = modeForNoul(clamped, high, low);
    let reason: EscalationReason =
      mode === "heuristic" ? "jev_heuristic" : mode === "subllm" ? "jev_subllm" : "jev_both";
    if (mode === "heuristic" && isFailedTurn(evidence)) {
      mode = "both";
      reason = "failure_keeps_prose";
    }
    return { mode, noul: clamped, highThreshold: high, lowThreshold: low, reason };
  } catch {
    return { mode: "subllm", highThreshold: high, lowThreshold: low, reason: "jev_unavailable" };
  }
}

/** Build the `jev_reflection_escalate` journal record (pure; caller persists it). */
export function escalateJournalRecord(result: EscalationResult): EscalationJournalRecord {
  return {
    event: "jev_reflection_escalate",
    uc_id: "B.5",
    mode: result.mode,
    reason: result.reason,
    noul: result.noul ?? null,
    high_threshold: result.highThreshold,
    low_threshold: result.lowThreshold,
  };
}
