import type { LiveContextMessage } from "./types.js";
export interface LiveContextStateLike {
    version: number;
    enabled: boolean;
    revision: number;
    sourceDigest?: string;
    messages?: LiveContextMessage[];
}
export declare function saveSessionState(sessionId: string, state: LiveContextStateLike, baseDir?: string): string;
export declare function loadSessionState(sessionId: string, baseDir?: string): LiveContextStateLike | null;
export declare function listSessions(baseDir?: string): string[];
export declare function deleteSessionState(sessionId: string, baseDir?: string): boolean;
