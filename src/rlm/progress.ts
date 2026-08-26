// M9-lite — RF-25: throttle de onUpdate para sub-chamadas longas (>2s), ~1 ev/s.
// Observer nativo do pi; NUNCA toca o payload de saída.
import type { Clock } from "./resilience.js";

export interface ProgressThrottle {
  tick(phase: string): void;
  finish(): void;
}

export function createProgressThrottle(opts: {
  onUpdate: (message: string) => void;
  clock: Clock;
  /** Primeiro emit só após este delay (ms) — sub-chamadas rápidas ficam mudas. */
  startDelayMs?: number;
  /** Intervalo mínimo entre emits (~1 ev/s). */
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
      /* encerra silenciosamente — payload final é responsabilidade do chamador */
    },
  };
}
