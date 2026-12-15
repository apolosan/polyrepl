import type { JobRecord } from "./jobs.js";
/** Minimal surface of the pi extension host we need for push. */
export interface PiPushHost {
    /** Send a message to the agent. */
    sendMessage(msg: {
        deliverAs: "followUp" | "nextTurn";
        triggerTurn: boolean;
    }): Promise<void>;
    /** True when the agent has no in-flight turn and no queued auto-continuations. */
    isIdle(): boolean;
    /** True when the agent has a message queued that will produce a turn. */
    hasPendingMessages(): boolean;
}
/**
 * RF-3280..RF-3285: notify all completed jobs that haven't been notified yet.
 * - writes `notified=true` on each record BEFORE any sendMessage
 * - test jobs → followUp + triggerTurn
 * - others → nextTurn (triggerTurn false by definition)
 * - skips if hasPendingMessages() is true
 * - never calls waitForIdle()
 * - sendMessage errors are caught, notified stays true, loop continues
 */
export declare function notifyCompletedJobs(records: Map<string, JobRecord>, host: PiPushHost, projectRoot: string): Promise<void>;
