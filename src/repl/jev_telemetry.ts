// src/repl/jev_telemetry.ts -- Jev call telemetry (Plan §6 Passo 4.2).
//
// One `jev_call` journal record per Jev (TypeSafe) call, carrying METADATA ONLY:
// which UC asked, the token counts, the latency, whether the cache answered, and
// the threshold decision that followed. The state body is never copied here —
// the same posture `src/rlm/redact.ts` takes for turn output — so telemetry can
// be written to `.agent/events.log` without risking a secret or a payload.

export interface JevCallInput {
  /** Which use case issued the call (F.1, F.2, F.3, B.3, B.5, I.1). */
  ucId: string;
  inputTokens?: number;
  outputTokens?: number;
  latencyMs?: number;
  cacheHit?: boolean;
  /** Human-readable outcome: e.g. "open", "closed", "verified", "subllm". */
  decision?: string;
  /** Optional model identifier reported by the SDK. */
  model?: string;
}

export interface JevCallRecord {
  event: "jev_call";
  uc_id: string;
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
  latency_ms: number;
  cache_hit: boolean;
  decision: string;
  model: string;
}

/** Journal event name — kept next to the builder so both cannot drift. */
export const JEV_CALL_EVENT = "jev_call" as const;

/** Every UC this integration ships, so a typo cannot invent a new one silently. */
export const KNOWN_JEV_USE_CASES = ["F.1", "F.2", "F.3", "B.3", "B.5", "I.1"] as const;

function nonNegativeInt(value: unknown): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return Math.trunc(parsed);
}

/**
 * A decision label is metadata, but it arrives from callers: flatten it to a
 * single short token so a payload can never ride along inside it.
 */
export function sanitizeDecision(value: unknown, max = 64): string {
  const flat = String(value ?? "").replace(/[^A-Za-z0-9_.:-]+/g, "").slice(0, max);
  return flat;
}

/**
 * Build the `jev_call` record. Only whitelisted fields survive, so an object
 * that carries extra keys (a state body, an api key) cannot leak through.
 */
export function jevCallRecord(input: JevCallInput): JevCallRecord {
  const inputTokens = nonNegativeInt(input?.inputTokens);
  const outputTokens = nonNegativeInt(input?.outputTokens);
  const latency = nonNegativeInt(input?.latencyMs);
  const ucId = sanitizeDecision(input?.ucId);
  return {
    event: JEV_CALL_EVENT,
    uc_id: ucId,
    input_tokens: inputTokens,
    output_tokens: outputTokens,
    total_tokens: inputTokens + outputTokens,
    latency_ms: latency,
    cache_hit: input?.cacheHit === true,
    decision: sanitizeDecision(input?.decision),
    model: sanitizeDecision(input?.model, 32),
  };
}

export interface JevCallStats {
  calls: number;
  cacheHits: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  /** Nearest-rank p95 of the measured latencies (0 when there is no data). */
  p95LatencyMs: number;
  meanLatencyMs: number;
}

/** Aggregate a run's records: the numbers Passo 4.1 and the rollout gate need. */
export function aggregateJevCalls(records: readonly JevCallRecord[]): JevCallStats {
  const rows = records ?? [];
  if (rows.length === 0) {
    return { calls: 0, cacheHits: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0, p95LatencyMs: 0, meanLatencyMs: 0 };
  }
  const latencies = rows.map((r) => r.latency_ms).sort((a, b) => a - b);
  const rank = Math.min(latencies.length - 1, Math.max(0, Math.ceil(0.95 * latencies.length) - 1));
  const sum = (pick: (r: JevCallRecord) => number) => rows.reduce((acc, r) => acc + pick(r), 0);
  return {
    calls: rows.length,
    cacheHits: rows.filter((r) => r.cache_hit).length,
    inputTokens: sum((r) => r.input_tokens),
    outputTokens: sum((r) => r.output_tokens),
    totalTokens: sum((r) => r.total_tokens),
    p95LatencyMs: latencies[rank] ?? 0,
    meanLatencyMs: Math.round(sum((r) => r.latency_ms) / rows.length),
  };
}

/** Calls per turn — the p95 ≤ 5/turn rollout gate from the plan. */
export function callsPerTurn(records: readonly JevCallRecord[], turns: number): number {
  const n = Math.trunc(Number(turns));
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(((records?.length ?? 0) / n) * 100) / 100;
}
