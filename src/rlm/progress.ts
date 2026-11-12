// M9-lite — RF-25: throttle de onUpdate para sub-chamadas longas (>2s), ~1 ev/s.
// DORMANT: no production importer; reachable from tests only (hygiene audit 2026-11-11).
// The pi-native Observer; it NEVER touches the output payload.
import type { Clock } from "./resilience.js";

export interface ProgressThrottle {
  tick(phase: string): void;
  finish(): void;
}

export function createProgressThrottle(opts: {
  onUpdate: (message: string) => void;
  clock: Clock;
  /** First event only after this delay (ms) — fast sub-calls stay silent. */
  startDelayMs?: number;
  /** Minimum interval between events (~1 ev/s). */
  minIntervalMs?: number;
}): ProgressThrottle {
  const startDelayMs = opts.startDelayMs ?? 2000;
  const minIntervalMs = opts.minIntervalMs ?? 1000;
  const startedAt = opts.clock.now();
  let lastEmitAt: number | null = null;

  return {
    tick(phase) {
      const now = opts.clock.now();
      if (now - startedAt < startDelayMs) return;
      if (lastEmitAt !== null && now - lastEmitAt < minIntervalMs) return;
      lastEmitAt = now;
      opts.onUpdate(`${phase} (${Math.round((now - startedAt) / 1000)}s)`);
    },
    finish() {
      /* ends silently — the final payload is the caller's responsibility */
    },
  };
}
