import type { ContextDocumentSnapshot, LiveContextMessage } from './types.js';
export interface TurnBaseline {
    readonly sessionId: string;
    readonly revision: number;
    readonly rawMessages: LiveContextMessage[];
    readonly snapshot: ContextDocumentSnapshot;
}
/**
 * Capture a fresh TurnBaseline from the current message stream. The snapshot is
 * rendered through `renderContextDocument` (with a per-turn documentSeed so block ids
 * stay stable across re-renders within the same turn).
 */
export declare function newTurnBaseline(rawMessages: LiveContextMessage[], opts: {
    sessionId: string;
    revision: number;
}): TurnBaseline;
export declare function groupByTurn(messages: LiveContextMessage[]): Map<string, LiveContextMessage[]>;
export declare function turnIdForIndex(messages: LiveContextMessage[], index: number): string;
