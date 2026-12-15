export type Clock = {
    now: () => number;
    advance: (ms: number) => void;
};
export declare function makeFakeClock(startMs?: number): Clock;
export type BreakerState = "CLOSED" | "OPEN" | "HALF_OPEN";
export interface CircuitBreaker {
    state(): BreakerState;
    canPass(): boolean;
    recordSuccess(): void;
    recordFailure(): void;
    /** Serializable snapshot for AGENT_STATE.cb (Memento). */
    snapshot(): {
        failures: number;
        openedAt: number | null;
    };
}
export declare function createCircuitBreaker(opts: {
    threshold?: number;
    cooldownMs?: number;
    clock: Clock;
}): CircuitBreaker;
/**
 * RF-24: the next timeout = clamp(p50×1.5, floor=100ms, cap=120000ms).
 * The heuristic documented in plan §3-M8b (no EWMA/ML).
 */
export declare function adaptiveTimeout(durationsMs: readonly number[]): number;
