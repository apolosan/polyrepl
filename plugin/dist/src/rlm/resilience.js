export function makeFakeClock(startMs = 0) {
    let t = startMs;
    return {
        now: () => t,
        advance: (ms) => { t += ms; },
    };
}
export function createCircuitBreaker(opts) {
    const threshold = Math.max(1, opts.threshold ?? 3);
    const cooldownMs = Math.max(0, opts.cooldownMs ?? 5000);
    let failures = 0;
    let openedAt = null;
    const state = () => {
        if (failures < threshold || openedAt === null)
            return "CLOSED";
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
            if (failures >= threshold)
                openedAt = opts.clock.now();
        },
        snapshot: () => ({ failures, openedAt }),
    };
}
/**
 * RF-24: the next timeout = clamp(p50×1.5, floor=100ms, cap=120000ms).
 * The heuristic documented in plan §3-M8b (no EWMA/ML).
 */
export function adaptiveTimeout(durationsMs) {
    const FLOOR = 100;
    const CAP = 120_000;
    if (durationsMs.length === 0)
        return FLOOR;
    const sorted = [...durationsMs].sort((a, b) => a - b);
    const p50 = sorted[Math.floor(sorted.length / 2)];
    return Math.min(CAP, Math.max(FLOOR, Math.round(p50 * 1.5)));
}
