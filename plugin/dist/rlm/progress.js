export function createProgressThrottle(opts) {
    const startDelayMs = opts.startDelayMs ?? 2000;
    const minIntervalMs = opts.minIntervalMs ?? 1000;
    const startedAt = opts.clock.now();
    let lastEmitAt = null;
    return {
        tick(phase) {
            const now = opts.clock.now();
            if (now - startedAt < startDelayMs)
                return;
            if (lastEmitAt !== null && now - lastEmitAt < minIntervalMs)
                return;
            lastEmitAt = now;
            opts.onUpdate(`${phase} (${Math.round((now - startedAt) / 1000)}s)`);
        },
        finish() {
            /* ends silently — the final payload is the caller's responsibility */
        },
    };
}
