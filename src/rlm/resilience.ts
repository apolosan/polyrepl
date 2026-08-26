// M8 — RF-23 circuit breaker + RF-24 timeout adaptativo.
// Padrões Retry/Exception-Recovery (plano §3); estado Memento-ável (sem closures ocultas).
export type Clock = { now: () => number; advance: (ms: number) => void };

export function makeFakeClock(startMs = 0): Clock {
  let t = startMs;
  return {
    now: () => t,
    advance: (ms) => { t += ms; },
  };
}

export type BreakerState = "CLOSED" | "OPEN" | "HALF_OPEN";

export interface CircuitBreaker {
  state(): BreakerState;
  canPass(): boolean;
  recordSuccess(): void;
  recordFailure(): void;
  /** Snapshot serializável para AGENT_STATE.cb (Memento). */
  snapshot(): { failures: number; openedAt: number | null };
}

export function createCircuitBreaker(opts: {
  threshold?: number;
  cooldownMs?: number;
  clock: Clock;
}): CircuitBreaker {
  const threshold = Math.max(1, opts.threshold ?? 3);
  const cooldownMs = Math.max(0, opts.cooldownMs ?? 5000);
  let failures = 0;
  let openedAt: number | null = null;

  const state = (): BreakerState => {
    if (failures < threshold || openedAt === null) return "CLOSED";
    return opts.clock.now() - openedAt >= cooldownMs ? "HALF_OPEN" : "OPEN";
  };

  return {
    state,
    canPass: () => state() !== "OPEN",
    recordSuccess: () => {
      failures = 0;
      openedAt = null;
    },
    recordFailure: () => {
      failures++;
      if (failures >= threshold) openedAt = opts.clock.now();
    },
    snapshot: () => ({ failures, openedAt }),
  };
}

/**
 * RF-24: próximo timeout = clamp(p50×1.5, floor=100ms, cap=120000ms).
 * Heurística documentada no plano §3-M8b (sem EWMA/ML).
 */
export function adaptiveTimeout(durationsMs: readonly number[]): number {
  const FLOOR = 100;
  const CAP = 120_000;
  if (durationsMs.length === 0) return FLOOR;
  const sorted = [...durationsMs].sort((a, b) => a - b);
  const p50 = sorted[Math.floor(sorted.length / 2)]!;
  return Math.min(CAP, Math.max(FLOOR, Math.round(p50 * 1.5)));
}
