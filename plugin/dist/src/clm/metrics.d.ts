import type { ContextDocumentSnapshot } from './types.js';
export interface ClmMetrics {
    /** Sum of `Buffer.byteLength(b.body)` across every block in the snapshot. */
    managedBytes: number;
    /** `Buffer.byteLength(snapshot.text)` — the rendered document bytes that go into the LLM. */
    injectedBytes: number;
    /**
     * RNF-CLM-TOKENS: estimated tokens across every block body (chars/4 —
     * the same heuristic used by `src/rlm/llm-query.ts`). Context management
     * is a TOKEN budget, not a byte budget; the status surface therefore
     * reports tokens (the byte counters remain available in the DTO for
     * machine-readable consumers).
     */
    managedTokens: number;
    /** RNF-CLM-TOKENS: estimated tokens of `snapshot.text` (what the LLM receives). */
    injectedTokens: number;
    /** Count of blocks where `protected === true`. */
    protectedBlocks: number;
    /** Compact role histogram, e.g. `{user: 1, assistant: 3, tool: 1}`. */
    rolesBreakdown: Record<string, number>;
}
/**
 * RNF-CLM-TOKENS: cross-backend token estimate. Same heuristic as
 * `src/rlm/llm-query.ts` (4 characters per token). This is a display
 * estimate for the status surface — never used for budget enforcement.
 */
export declare function estimateTokens(text: string | undefined | null): number;
/** Defensive default when the snapshot is absent (e.g. CLM is off or no turn has run). */
export declare function computeClmMetrics(snapshot: ContextDocumentSnapshot | undefined): ClmMetrics;
/**
 * RNF-CLM-TOKENS: compact token count for the panel / status renderer.
 * Returns `"<n> tok"` below 1K, `"<n>.<d>k tok"` for 1K..1M, `"<n>.<d>M tok"` above.
 * Never returns a precision above 1 decimal place (status surface, not telemetry).
 */
export declare function formatTokens(tokens: number): string;
/**
 * Compact byte-fraction string for the panel / status renderer.
 * Returns `"<n> B"` below 1 KB, `"<n>.<d> KB"` for 1 KB..1 MB, `"<n>.<d> MB"` above.
 * Never returns a precision above 1 decimal place (status surface, not telemetry).
 */
/**
 * Render the roles breakdown into a compact `role:count, role:count` string.
 * Caps at 6 entries (the panel / text fit in 220 chars) and adds an `…` marker
 * when the cap is exceeded.
 */
export declare function formatRolesBreakdown(roles: Record<string, number>): string;
