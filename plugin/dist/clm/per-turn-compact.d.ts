import type { ContextDocumentSnapshot } from "./types.js";
/** RNF-CLM-01: turn with more than this many blocks triggers auto-compact. */
export declare const MAX_BLOCKS_PER_TURN = 20;
export interface CompactTurnOpts {
    clmEnabled: boolean;
}
export interface CompactedSnapshot extends ContextDocumentSnapshot {
    /** RF-24, RF-34: true when the compacted result still has overflow (caller must continue monitoring). */
    pendingOverflow: boolean;
}
/**
 * RF-24: should the current snapshot be compacted?
 * Triggers when:
 *  - CLM is enabled
 *  - snapshot has at least one turn exceeding MAX_BLOCKS_PER_TURN
 */
export declare function shouldCompactTurn(snap: ContextDocumentSnapshot, opts: CompactTurnOpts): boolean;
/**
 * RF-34: detect overflow by checking each turn (user..user) for > MAX_BLOCKS_PER_TURN.
 * Reused by both auto (RF-24) and manual (Commit 3) compact paths.
 */
export declare function getPendingOverflow(snap: ContextDocumentSnapshot): boolean;
/**
 * RF-24: compact the current turn by:
 *  - keeping the protected first block (index 0)
 *  - keeping the protected last block (last index)
 *  - dropping every other block in between
 *  - emitting pendingOverflow=true when overflow persists
 */
export declare function compactTurn(snap: ContextDocumentSnapshot, opts: CompactTurnOpts): CompactedSnapshot;
