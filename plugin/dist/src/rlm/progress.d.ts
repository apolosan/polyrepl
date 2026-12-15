import type { Clock } from "./resilience.js";
export interface ProgressThrottle {
    tick(phase: string): void;
    finish(): void;
}
export declare function createProgressThrottle(opts: {
    onUpdate: (message: string) => void;
    clock: Clock;
    /** First event only after this delay (ms) — fast sub-calls stay silent. */
    startDelayMs?: number;
    /** Minimum interval between events (~1 ev/s). */
    minIntervalMs?: number;
}): ProgressThrottle;
