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
import { NARRATIVE_RUNG_SAFETY_MARGIN_MS } from "./narrative-budget.js";
export const NARRATIVE_TOTAL_DEFAULT_MS = 60_000;
export const NARRATIVE_TOTAL_MIN_MS = 1_000;
export const NARRATIVE_TOTAL_MAX_MS = 60_000;
export const TURN_CEILING_MS = 60_000;
export const NARRATIVE_FINALIZATION_RESERVE_MS = 500;
export const HOST_CALL_CEILING_MS = TURN_CEILING_MS - NARRATIVE_FINALIZATION_RESERVE_MS;
/** POLYREPL_NARRATIVE_TOTAL_MS, clamped to [1000, 20000]; junk/absent -> 20_000 (RF-NARR-LAT, RNF-SF-01). */
export function narrativeTotalMs(env = process.env) {
    const raw = env.POLYREPL_NARRATIVE_TOTAL_MS;
    if (raw === undefined || String(raw).trim() === "")
        return NARRATIVE_TOTAL_DEFAULT_MS;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed))
        return NARRATIVE_TOTAL_DEFAULT_MS;
    const asInt = Math.trunc(parsed);
    return Math.min(NARRATIVE_TOTAL_MAX_MS, Math.max(NARRATIVE_TOTAL_MIN_MS, asInt));
}
/**
 * PRE-2: the finalization reserve = 500 + min(5 000, remaining) — the snapshot
 * dump and the context write behind the narrative share this bound, so the
 * turn cannot overrun its ceiling from below.
 */
export function turnReserveMs(remainingMs) {
    return NARRATIVE_FINALIZATION_RESERVE_MS + Math.min(5_000, Math.max(0, remainingMs));
}
/**
 * effective = min(configuredMs, max(0, ceilingMs - elapsedMs - reserve)) where
 * the reserve is the PRE-2 dynamic one. `ceilingMs` defaults to the 60 s turn
 * ceiling; a labelled turn passes its grant so a small grant binds the pool.
 */
export function narrativeEffectiveBudgetMs(configuredMs, elapsedMs, ceilingMs = TURN_CEILING_MS) {
    const left = Math.max(0, ceilingMs - elapsedMs);
    const remaining = left - turnReserveMs(left);
    const effective = Math.min(configuredMs, Math.max(0, remaining));
    return effective < 0 ? 0 : effective;
}
/** effective = max(0, HOST_CALL_CEILING_MS - elapsedMs) */
export function hostCallBudgetMs(elapsedMs) {
    const v = HOST_CALL_CEILING_MS - elapsedMs;
    return Math.min(HOST_CALL_CEILING_MS, Math.max(0, v));
}
export class NarrativeDeadlineExceededError extends Error {
    phase;
    abortedBy;
    /** RF-NARR-CAUSE-02: the FIRST substantive failure's cause, when carried. */
    firstCause;
    constructor(phase, abortedBy = "pre-start", firstCause) {
        super(`NARRATIVE_DEADLINE_EXCEEDED: ${phase}`);
        this.name = "NarrativeDeadlineExceededError";
        this.phase = phase;
        this.abortedBy = abortedBy;
        if (firstCause !== undefined)
            this.firstCause = firstCause;
    }
}
export function createNarrativeDeadline(opts) {
    const totalMs = opts?.totalMs ?? narrativeTotalMs();
    const now = opts?.now ?? (() => Date.now());
    const setTimeoutFn = opts?.setTimeoutFn ?? ((fn, ms) => setTimeout(fn, ms));
    const clearTimeoutFn = opts?.clearTimeoutFn ?? ((handle) => clearTimeout(handle));
    const startedAt = now();
    const controller = new AbortController();
    const remainingMs = () => {
        const left = totalMs - (now() - startedAt);
        return left > 0 ? left : 0;
    };
    const abortIfExpired = () => {
        if (remainingMs() <= 0) {
            if (!controller.signal.aborted) {
                try {
                    controller.abort();
                }
                catch {
                    /* ignore */
                }
            }
            return true;
        }
        return false;
    };
    const expired = () => abortIfExpired();
    const rejection = (phase, abortedBy, phaseRemainingMs) => {
        try {
            opts?.onReject?.({
                phase,
                abortedBy,
                // M5: a PHASE-cap rejection reports the remaining of the PHASE (the cap),
                // not of the pool; the elapsed stays pool-relative.
                remainingMs: phaseRemainingMs ?? remainingMs(),
                elapsedMs: now() - startedAt,
            });
        }
        catch {
            /* observability never breaks the turn */
        }
        return new NarrativeDeadlineExceededError(phase, abortedBy);
    };
    // Total-expiry timer (uses injectable scheduler).
    const totalHandle = setTimeoutFn(() => {
        if (!controller.signal.aborted) {
            try {
                controller.abort();
            }
            catch {
                /* ignore */
            }
        }
    }, totalMs);
    const run = (phase, fn, capMs) => {
        const cap = Math.min(capMs === undefined ? Infinity : capMs, remainingMs());
        if (expired() || !Number.isFinite(cap) || cap <= 0) {
            return Promise.reject(rejection(phase, "pre-start"));
        }
        // RF-NARR-CAP-01: a per-call controller chained to the pool. The cap aborts THIS
        // call's provider request (no ghost request) while the pool stays alive; pool expiry
        // aborts every in-flight call. A settled call is detached from the pool.
        const call = new AbortController();
        const capStart = now();
        let settled = false;
        let timerHandle = null;
        return new Promise((resolve, reject) => {
            const detach = () => {
                settled = true;
                if (timerHandle !== null)
                    clearTimeoutFn(timerHandle);
                controller.signal.removeEventListener("abort", onAbort);
            };
            const finishReject = (abortedBy, phaseRemainingMs) => {
                if (settled)
                    return;
                detach();
                const err = rejection(phase, abortedBy, phaseRemainingMs);
                call.abort();
                reject(err);
            };
            const onAbort = () => finishReject("deadline");
            controller.signal.addEventListener("abort", onAbort, { once: true });
            timerHandle = setTimeoutFn(() => {
                // M5: a cap that leaves the pool room is a "phase-cap"; a cap the pool
                // can no longer afford IS the deadline.
                const phaseLeft = Math.max(0, cap - (now() - capStart));
                finishReject(remainingMs() <= NARRATIVE_RUNG_SAFETY_MARGIN_MS ? "deadline" : "phase-cap", phaseLeft);
            }, cap);
            // Kick off fn on a microtask so synchronous throws are captured.
            Promise.resolve()
                .then(() => fn(call.signal))
                .then((value) => {
                if (settled) {
                    // M5 (refused-late): the answer existed but the phase was over.
                    try {
                        opts?.onLate?.({ phase, elapsedMs: now() - startedAt });
                    }
                    catch {
                        /* observability never breaks the turn */
                    }
                    return;
                }
                detach();
                resolve(value);
            }, (err) => {
                if (settled)
                    return;
                detach();
                reject(err);
            });
        });
    };
    const guard = (phase, p) => {
        if (expired()) {
            return Promise.reject(rejection(phase, "pre-start"));
        }
        let settled = false;
        let timerHandle = null;
        return new Promise((resolve, reject) => {
            const detach = () => {
                settled = true;
                if (timerHandle !== null)
                    clearTimeoutFn(timerHandle);
                controller.signal.removeEventListener("abort", onAbort);
            };
            const finishReject = () => {
                if (settled)
                    return;
                detach();
                reject(rejection(phase, "deadline"));
            };
            const onAbort = () => finishReject();
            controller.signal.addEventListener("abort", onAbort, { once: true });
            const cap = remainingMs();
            timerHandle = setTimeoutFn(finishReject, cap > 0 ? cap : 0);
            p.then((value) => {
                if (settled)
                    return;
                detach();
                resolve(value);
            }, (err) => {
                if (settled)
                    return;
                detach();
                reject(err);
            });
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
