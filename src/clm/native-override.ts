// src/clm/native-override.ts
// RF-26, RF-31, RF-40: native-compaction override.
// When CLM is active and an overflow is pending, cancel Pi's native
// session_before_compact and route compaction through CLM instead. strictSteering
// forces the override regardless of overflow state.
import type { ContextDocumentSnapshot } from "./types.js";
import { getPendingOverflow } from "./per-turn-compact.js";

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
export function shouldCancelNativeCompaction(opts: NativeOverrideOpts): boolean {
  if (!opts.clmEnabled) return false;
  if (opts.strictSteering) return true;
  if (!opts.snapshot) return false;
  return getPendingOverflow(opts.snapshot);
}

/**
 * RF-40: return the compact override decision consumed by the session_before_compact
 * hook. {cancel:true, useClm:true} routes compaction through CLM.
 */
export function getCompactOverride(opts: NativeOverrideOpts): CompactOverride {
  const cancel = shouldCancelNativeCompaction(opts);
  return { cancel, useClm: cancel };
}
