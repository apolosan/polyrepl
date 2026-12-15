import type { LiveContextMessage } from './types.js';
export declare const LIVE_CONTEXT_STATE = "live-context-state";
export interface LiveContextState {
    version: 1;
    enabled: boolean;
    revision: number;
    sourceDigest?: string;
    messages?: LiveContextMessage[];
}
export declare function initialLiveContextState(): LiveContextState;
export interface SessionEntryLike {
    type?: string;
    customType?: string;
    data?: unknown;
}
/** Extract the latest live-context-state entry from a session entries list. */
export declare function findLatestLiveContextState(entries: SessionEntryLike[]): LiveContextState | undefined;
