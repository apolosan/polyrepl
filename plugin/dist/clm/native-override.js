import { getPendingOverflow } from "./per-turn-compact.js";
/**
 * RF-26: should Pi's native session_before_compact be cancelled in favor of CLM?
 * Returns true when:
 *  - CLM is enabled AND (overflow is pending OR strictSteering is on)
 */
export function shouldCancelNativeCompaction(opts) {
    if (!opts.clmEnabled)
        return false;
    if (opts.strictSteering)
        return true;
    if (!opts.snapshot)
        return false;
    return getPendingOverflow(opts.snapshot);
}
/**
 * RF-40: return the compact override decision consumed by the session_before_compact
 * hook. {cancel:true, useClm:true} routes compaction through CLM.
 */
export function getCompactOverride(opts) {
    const cancel = shouldCancelNativeCompaction(opts);
    return { cancel, useClm: cancel };
}
