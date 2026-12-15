import type { ContextDocumentSnapshot } from './types.js';
import type { ClmMode } from './config.js';
export interface ClmStatusInput {
    mode: ClmMode;
    sessionId: string;
    snapshot?: ContextDocumentSnapshot;
    pendingBufferOps?: number;
    liveContextPath?: string;
    debugLogPath?: string;
    locale?: 'en-us' | 'pt-br';
}
export interface ClmStatusSummary {
    text: string;
    details: {
        mode: ClmMode;
        sessionId: string;
        revision?: number;
        documentId?: string;
        blockCount?: number;
        pendingBufferOps?: number;
        liveContextPath?: string;
        debugLogPath?: string;
        /** RF-CLM-STATUS-METRICS: total bytes the CLM is managing across every block body. */
        managedBytes?: number;
        /** RF-CLM-STATUS-METRICS: bytes of `snapshot.text` actually injected into the LLM. */
        injectedBytes?: number;
        /** RNF-CLM-TOKENS: estimated tokens the CLM manages across every block body. */
        managedTokens?: number;
        /** RNF-CLM-TOKENS: estimated tokens of `snapshot.text` injected into the LLM. */
        injectedTokens?: number;
        /** RF-CLM-STATUS-METRICS: count of `protected === true` blocks. */
        protectedBlocks?: number;
        /** RF-CLM-STATUS-METRICS: compact role histogram. */
        rolesBreakdown?: Record<string, number>;
    };
}
/**
 * Pure renderer. No I/O. Returns {text, details} where text is the user-facing
 * multi-line summary and details is a machine-readable DTO. R7: bodies never
 * appear in text; only header-level metadata (revision, documentId, blockCount,
 * managed/injected bytes, protected count, roles breakdown).
 */
export declare function summarizeClmState(input: ClmStatusInput): ClmStatusSummary;
