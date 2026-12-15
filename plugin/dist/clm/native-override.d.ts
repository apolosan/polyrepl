import type { ContextDocumentSnapshot } from "./types.js";
export interface CompactOverride {
    cancel: boolean;
    useClm: boolean;
}
export interface NativeOverrideOpts {
    clmEnabled: boolean;
    snapshot?: ContextDocumentSnapshot;
    strictSteering: boolean;
}
/**
 * RF-26: should Pi's native session_before_compact be cancelled in favor of CLM?
 * Returns true when:
 *  - CLM is enabled AND (overflow is pending OR strictSteering is on)
 */
export declare function shouldCancelNativeCompaction(opts: NativeOverrideOpts): boolean;
/**
 * RF-40: return the compact override decision consumed by the session_before_compact
 * hook. {cancel:true, useClm:true} routes compaction through CLM.
 */
export declare function getCompactOverride(opts: NativeOverrideOpts): CompactOverride;
