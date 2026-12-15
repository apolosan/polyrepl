import { JobManager, type JobRecord } from "./jobs.js";
import { ASYNC_MODE_KEY, recallAsyncMode } from "./state-file.js";
export { ASYNC_MODE_KEY };
/** RF-ASYNC-02: wall-clock synchronous window per turn (plan §1). */
export declare const SYNC_WINDOW_MS = 40000;
export { recallAsyncMode };
export declare function rememberAsyncMode(on: boolean, projectRoot?: string): void;
export type AsyncToggle = {
    kind: "none";
} | {
    kind: "async";
    state: "on" | "off" | "status" | "invalid";
};
export declare function parseAsyncToggle(raw: string | undefined): AsyncToggle;
export declare function jobManagerFor(projectRoot: string): JobManager;
export declare function resetJobManagersForTests(): Promise<void>;
type PromotionHook = () => void | (() => void);
/** RF-ASYNC-04: true only inside a turn that crossed its window. */
export declare function isTurnPromoted(): boolean;
/**
 * RF-ASYNC-12: a backend holding a per-root singleton session registers here to
 * detach it at promotion, so the next turn spawns a fresh one instead of queueing
 * behind the job. A returned function runs once the promoted turn settles (e.g. to
 * kill the detached session). Outside a window context this is a no-op.
 */
export declare function onTurnPromoted(hook: PromotionHook): void;
interface TurnLike {
    content?: ReadonlyArray<{
        type?: string;
        text?: string;
    }>;
    details?: Record<string, unknown>;
}
export type WindowOutcome<R> = {
    promoted: false;
    value: R;
} | {
    promoted: true;
    job: JobRecord;
};
/**
 * RF-ASYNC-02/03: run the turn; if it is still running after `windowMs`, admit it as
 * a task job and keep its promise as the job lane. The promise is never dropped: its
 * result (or error) becomes the job's out.log and terminal state.
 */
export declare function raceSyncWindow<R extends TurnLike>(jm: JobManager, run: () => Promise<R>, opts?: {
    windowMs?: number;
    timeoutMs?: number;
}): Promise<WindowOutcome<R>>;
/** RF-ASYNC-06: apply and delete every complete request file; returns one note per request. */
export declare function drainJobRequests(jm: JobManager, projectRoot: string): Promise<string[]>;
export interface QueueView {
    running: string[];
    test: string | null;
    completed: Array<{
        id: string;
        status: string;
        acked: boolean;
    }>;
}
/** RF-ASYNC-07: ledger snapshot for [QUEUE]; folds helper ack sentinels into the ledger first. */
export declare function queueView(jm: JobManager): Promise<QueueView>;
export interface JobPushHost {
    sendMessage(message: {
        customType: string;
        content: string;
        display: boolean;
    }, options: {
        deliverAs: "followUp" | "nextTurn";
        triggerTurn: boolean;
    }): unknown;
    /** null = unknown (no tool context seen yet): treated as pending, so no push. */
    hasPendingMessages(): boolean | null;
}
/** RF-ASYNC-08: wired once by the extension entry; null disables the push. */
export declare function setJobPushHost(host: JobPushHost | null): void;
/** The tool context's hasPendingMessages, refreshed on every polyrepl turn. */
export declare function notePendingProbe(probe: unknown): void;
/** Push host backed by pi's ExtensionAPI.sendMessage and the last seen tool context. */
export declare function piJobPushHost(pi: {
    sendMessage: (message: never, options: never) => unknown;
}): JobPushHost;
/**
 * RF-ASYNC-08: at most one push per finished job (`notified` is persisted BEFORE the
 * send); tests wake the agent (followUp + triggerTurn), tasks ride the next turn. The
 * ledger stays the source of truth, so a lost push only costs latency.
 */
export declare function pushFinishedJobs(jm: JobManager, host: JobPushHost): Promise<void>;
