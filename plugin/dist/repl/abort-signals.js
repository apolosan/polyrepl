// src/repl/abort-signals.ts
//
// RF-NARR-CAP-01: signal composition shared by the narrative seams (own module so the
// narrative pipeline does not depend on rlm-wiring for a pure helper).
/** Abort as soon as ANY of the given signals aborts (undefined entries ignored). */
export function anySignal(signals) {
    const live = signals.filter((s) => s !== undefined);
    if (live.length <= 1)
        return live[0];
    const AS = AbortSignal;
    if (typeof AS.any === "function")
        return AS.any(live);
    const c = new AbortController();
    const abort = () => c.abort();
    if (live.some((s) => s.aborted))
        c.abort();
    else
        for (const s of live)
            s.addEventListener("abort", abort, { once: true });
    return c.signal;
}
