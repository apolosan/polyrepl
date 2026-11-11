// RF-NARR-DEADLINE: one shared, non-resetting deadline for a whole narrative phase.
//
// D26: covers narrative calls + Jev scoring + learner CLI. Expiry uses documented
// fallbacks (NOTICE_NO_LLM / omitted sections) — never an exception, never a hang.
// D27: per-call timeout is always clamped to the shared deadline's remaining time.
//
// RF-NARR-REG (docs/REGRESSION_FIX.md §5.1, C1): the window was pinned to 12 s
// while the observed sub-LLM latency on the reference host is 3 s - 37 s per
// narrative call. A window smaller than the work is unsatisfiable BY CONSTRUCTION:
// the reflection was aborted at 12.013 s in production and the [SITUATION] call
// (scheduled last) never started. The budget now defaults to 20 s.
//
// RNF-SF-01: 20 s is also the CEILING. POLYREPL_NARRATIVE_TOTAL_MS may only LOWER the
// budget; there is no operator raise-cap anymore, so the configured value can never
// exceed the documented 20 s ceiling.
//
// Propagate cancellation via AbortSignal; reject late results instead of racing.

// RNF-SF-01 (amended 2026-11-10 by owner instruction): the pool default is the
// 60 s turn ceiling and the env knob may only LOWER it.
export const NARRATIVE_TOTAL_DEFAULT_MS = 60_000;
export const NARRATIVE_TOTAL_MIN_MS = 1_000;
export const NARRATIVE_TOTAL_MAX_MS = 60_000;

export const TURN_CEILING_MS = 60_000;
export const NARRATIVE_FINALIZATION_RESERVE_MS = 500;
export const HOST_CALL_CEILING_MS = TURN_CEILING_MS - NARRATIVE_FINALIZATION_RESERVE_MS;

/** POLYREPL_NARRATIVE_TOTAL_MS, clamped to [1000, 20000]; junk/absent -> 20_000 (RF-NARR-LAT, RNF-SF-01). */
export function narrativeTotalMs(
  env: Record<string, string | undefined> = process.env,
): number {
  const raw = env.POLYREPL_NARRATIVE_TOTAL_MS;
  if (raw === undefined || String(raw).trim() === "") return NARRATIVE_TOTAL_DEFAULT_MS;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return NARRATIVE_TOTAL_DEFAULT_MS;
  const asInt = Math.trunc(parsed);
  return Math.min(NARRATIVE_TOTAL_MAX_MS, Math.max(NARRATIVE_TOTAL_MIN_MS, asInt));
}

/**
 * PRE-2: the finalization reserve = 500 + min(5 000, remaining) — the snapshot
 * dump and the context write behind the narrative share this bound, so the
 * turn cannot overrun its ceiling from below.
 */
export function turnReserveMs(remainingMs: number): number {
  return NARRATIVE_FINALIZATION_RESERVE_MS + Math.min(5_000, Math.max(0, remainingMs));
}

/**
 * effective = min(configuredMs, max(0, ceilingMs - elapsedMs - reserve)) where
 * the reserve is the PRE-2 dynamic one. `ceilingMs` defaults to the 60 s turn
 * ceiling; a labelled turn passes its grant so a small grant binds the pool.
 */
export function narrativeEffectiveBudgetMs(
  configuredMs: number,
  elapsedMs: number,
  ceilingMs: number = TURN_CEILING_MS,
): number {
  const left = Math.max(0, ceilingMs - elapsedMs);
  const remaining = left - turnReserveMs(left);
  const effective = Math.min(configuredMs, Math.max(0, remaining));
  return effective < 0 ? 0 : effective;
}

/** effective = max(0, HOST_CALL_CEILING_MS - elapsedMs) */
export function hostCallBudgetMs(elapsedMs: number): number {
  const v = HOST_CALL_CEILING_MS - elapsedMs;
  return Math.min(HOST_CALL_CEILING_MS, Math.max(0, v));
}

export class NarrativeDeadlineExceededError extends Error {
  readonly phase: string;
  constructor(phase: string) {
    super(`NARRATIVE_DEADLINE_EXCEEDED: ${phase}`);
    this.name = "NarrativeDeadlineExceededError";
    this.phase = phase;
  }
}

export interface NarrativeDeadline {
  readonly totalMs: number;
  readonly startedAt: number;
  remainingMs(): number;
  expired(): boolean;
  readonly signal: AbortSignal;
  run<T>(phase: string, fn: (signal: AbortSignal) => Promise<T>, capMs?: number): Promise<T>;
  guard<T>(phase: string, p: Promise<T>): Promise<T>;
}

export function createNarrativeDeadline(opts?: {
  totalMs?: number;
  now?: () => number;
  setTimeoutFn?: (fn: () => void, ms: number) => unknown;
  clearTimeoutFn?: (handle: unknown) => void;
}): NarrativeDeadline {
  const totalMs = opts?.totalMs ?? narrativeTotalMs();
  const now = opts?.now ?? (() => Date.now());
  const setTimeoutFn = opts?.setTimeoutFn ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimeoutFn = opts?.clearTimeoutFn ?? ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>));

  const startedAt = now();
  const controller = new AbortController();

  const remainingMs = (): number => {
    const left = totalMs - (now() - startedAt);
    return left > 0 ? left : 0;
  };

  const abortIfExpired = (): boolean => {
    if (remainingMs() <= 0) {
      if (!controller.signal.aborted) {
        try {
          controller.abort();
        } catch {
          /* ignore */
        }
      }
      return true;
    }
    return false;
  };

  const expired = (): boolean => abortIfExpired();

  // Total-expiry timer (uses injectable scheduler).
  const totalHandle = setTimeoutFn(() => {
    if (!controller.signal.aborted) {
      try {
        controller.abort();
      } catch {
        /* ignore */
      }
    }
  }, totalMs);

  const run = <T>(
    phase: string,
    fn: (signal: AbortSignal) => Promise<T>,
    capMs?: number,
  ): Promise<T> => {
    if (expired()) {
      return Promise.reject(new NarrativeDeadlineExceededError(phase));
    }
    const cap = Math.min(capMs === undefined ? Infinity : capMs, remainingMs());
    if (!Number.isFinite(cap) || cap <= 0) {
      return Promise.reject(new NarrativeDeadlineExceededError(phase));
    }

    let settled = false;
    let timerHandle: unknown = null;

    return new Promise<T>((resolve, reject) => {
      const finishReject = (err: unknown) => {
        if (settled) return;
        settled = true;
        if (timerHandle !== null) clearTimeoutFn(timerHandle);
        controller.signal.removeEventListener("abort", onAbort);
        reject(err);
      };
      const onAbort = () => finishReject(new NarrativeDeadlineExceededError(phase));

      controller.signal.addEventListener("abort", onAbort, { once: true });

      timerHandle = setTimeoutFn(() => {
        finishReject(new NarrativeDeadlineExceededError(phase));
      }, cap);

      // Kick off fn on a microtask so synchronous throws are captured.
      Promise.resolve()
        .then(() => fn(controller.signal))
        .then(
          (value) => {
            if (settled) return;
            settled = true;
            if (timerHandle !== null) clearTimeoutFn(timerHandle);
            controller.signal.removeEventListener("abort", onAbort);
            resolve(value);
          },
          (err) => {
            if (settled) return;
            settled = true;
            if (timerHandle !== null) clearTimeoutFn(timerHandle);
            controller.signal.removeEventListener("abort", onAbort);
            reject(err);
          },
        );
    });
  };

  const guard = <T>(phase: string, p: Promise<T>): Promise<T> => {
    if (expired()) {
      return Promise.reject(new NarrativeDeadlineExceededError(phase));
    }
    let settled = false;
    let timerHandle: unknown = null;

    return new Promise<T>((resolve, reject) => {
      const finishReject = (err: unknown) => {
        if (settled) return;
        settled = true;
        if (timerHandle !== null) clearTimeoutFn(timerHandle);
        controller.signal.removeEventListener("abort", onAbort);
        reject(err);
      };
      const onAbort = () => finishReject(new NarrativeDeadlineExceededError(phase));

      controller.signal.addEventListener("abort", onAbort, { once: true });

      const cap = remainingMs();
      timerHandle = setTimeoutFn(() => {
        finishReject(new NarrativeDeadlineExceededError(phase));
      }, cap > 0 ? cap : 0);

      p.then(
        (value) => {
          if (settled) return;
          settled = true;
          if (timerHandle !== null) clearTimeoutFn(timerHandle);
          controller.signal.removeEventListener("abort", onAbort);
          resolve(value);
        },
        (err) => {
          if (settled) return;
          settled = true;
          if (timerHandle !== null) clearTimeoutFn(timerHandle);
          controller.signal.removeEventListener("abort", onAbort);
          reject(err);
        },
      );
    });
  };

  // Keep totalHandle referenced to avoid lint (noUnusedLocals) — it drives expiry in real timers.
  void totalHandle;

  return {
    totalMs,
    startedAt,
    remainingMs,
    expired,
    signal: controller.signal,
    run,
    guard,
  };
}
