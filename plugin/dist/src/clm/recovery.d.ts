import type { LiveContextStateLike } from "./session-persistence.js";
export type RecoveryStatus = "ok" | "missing" | "corrupted";
export interface RecoveryReport {
    status: RecoveryStatus;
    state?: LiveContextStateLike;
    reason?: string;
}
export declare function recoverSessionState(sessionId: string, baseDir?: string): RecoveryReport;
export interface ContinuityMetric {
    status: RecoveryStatus;
    revision: number;
    lastSaved: number;
}
export declare function getContinuityMetric(sessionId: string, baseDir?: string): ContinuityMetric;
