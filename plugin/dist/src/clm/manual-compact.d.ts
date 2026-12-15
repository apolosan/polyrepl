import type { ContextDocumentSnapshot } from "./types.js";
export interface ManualCompactOpts {
    clmEnabled: boolean;
}
export interface ManualCompactResult {
    ok: boolean;
    reason?: string;
    beforeBlocks: number;
    afterBlocks: number;
    snapshot?: ContextDocumentSnapshot & {
        pendingOverflow: boolean;
    };
}
/**
 * RF-CLM-022: run a manual compact on the current snapshot.
 * Rejects (ok=false) when CLM is disabled or the snapshot is empty.
 * Otherwise applies compactTurn and reports before/after block counts.
 */
export declare function runManualCompact(snap: ContextDocumentSnapshot, opts: ManualCompactOpts): ManualCompactResult;
