/** Shipped queue depth (plan §1: at most three jobs per project). */
export declare const DEFAULT_MAX_JOBS = 3;
/** Shipped test-lane depth (plan §1: exactly one test per queue). */
export declare const DEFAULT_MAX_TESTS = 1;
/** A job's whole budget may not exceed 30 minutes (plan §5.2). */
export declare const DEFAULT_MAX_JOB_TIMEOUT_MS = 1800000;
/** SIGTERM→SIGKILL window (plan §5.2: 2 s). */
export declare const DEFAULT_KILL_GRACE_MS = 2000;
export type JobKind = "test" | "task";
export type JobStatus = "running" | "done" | "failed" | "killed" | "evicted";
export type JobReason = "completed" | "exit" | "ttl" | "evicted" | "shutdown" | "orphan" | "signal";
export type JobMergeState = "pending" | "merged" | "discarded";
/** The process identity a lane is bound to; `pgid` is what gets the signal. */
export interface JobProcess {
    pid: number;
    pgid?: number | null;
    /** `/proc/<pid>/stat` field 22 — the ownership proof against pid reuse. */
    startTime?: string | null;
}
export interface JobRecord {
    id: string;
    kind: JobKind;
    status: JobStatus;
    /** Monotonic per-record transition counter; every rewrite advances it by one. */
    seq: number;
    createdAt: string;
    deadlineAt: string;
    timeoutMs: number;
    finishedAt: string | null;
    exitCode: number | null;
    reason: JobReason | null;
    pid: number | null;
    pgid: number | null;
    pidStartTime: string | null;
    mergeState: JobMergeState;
    outputBytes: number;
    /** Test-lane identity: command + revision make an admission idempotent. */
    command: string | null;
    revision: string | null;
    /** RF-3270: agent has consumed this job's outcome (idempotent ack). */
    acked: boolean;
    /** RF-3280: a push notification has been attempted for this job. */
    notified: boolean;
}
export interface AdmitRequest {
    kind: JobKind;
    timeoutMs?: number;
    command?: string | null;
    revision?: string | null;
    process?: JobProcess | null;
}
export interface AdmitSuccess {
    accepted: true;
    job: JobRecord;
    /** True when an identical test was already running and this admission joined it. */
    deduped: boolean;
    evicted: JobRecord[];
}
export interface AdmitRefusal {
    accepted: false;
    reason: "test-slot-busy" | "queue-full";
    running: JobRecord | null;
}
export type AdmitResult = AdmitSuccess | AdmitRefusal;
export interface JobTransitionResult {
    applied: boolean;
    job: JobRecord | null;
}
/** Signal seam: tests inject a recorder; production reads /proc for ownership. */
export interface JobSignals {
    signal(pid: number, sig: NodeJS.Signals): void;
    isAlive(pid: number): boolean;
    startTime?(pid: number): string | null;
    groupOf?(pid: number): number | null;
}
export interface JobManagerOptions {
    root: string;
    /** Default `<root>/.agent/jobs`. */
    ledgerDir?: string;
    maxJobs?: number;
    maxTests?: number;
    maxJobTimeoutMs?: number;
    killGraceMs?: number;
    now?: () => number;
    signals?: JobSignals;
    sleep?: (ms: number) => Promise<void>;
    logger?: {
        warn(message: string): void;
    };
}
/** Production signals: group kill plus `/proc` ownership evidence. */
export declare function defaultJobSignals(): JobSignals;
/**
 * RF-3262: merge a lane's dumped state into the parent, touching ONLY
 * `jobs[id]`, last-writer-wins per key. A job that is no longer running never
 * merges; prototype-polluting keys are dropped.
 */
export declare function mergeJobNamespace(parent: Record<string, unknown>, jobId: string, laneState: Record<string, unknown>, opts: {
    status: JobStatus;
    acked?: boolean;
}): {
    state: Record<string, unknown>;
    merged: boolean;
    reason?: "not-running" | "no-namespace";
};
export interface JobHandoffOptions {
    /** Ledger id, `J<n>`; validated because it is interpolated into a program. */
    jobId: string;
    ledgerDir: string;
}
/**
 * RF-3261: the program a promoted lane appends after its turn so the lane itself
 * records the terminal outcome. Reads the turn rc from the language's own
 * convention (`__polyrepl_rc` / `globalThis.__POLYREPL_TURN_RC`) and writes
 * `status.json` (and, for JS, `state.json` limited to `jobs[id]`) atomically.
 */
export declare function buildJobHandoff(language: string, opts: JobHandoffOptions): string;
export declare class JobManager {
    private readonly ledgerDir;
    private readonly maxJobs;
    private readonly maxTests;
    private readonly maxJobTimeoutMs;
    private readonly killGraceMs;
    private readonly now;
    private readonly signals;
    private readonly sleep;
    private readonly logger;
    private readonly records;
    private nextIdNumber;
    private chain;
    private tmpCounter;
    constructor(opts: JobManagerOptions);
    get(id: string): JobRecord | null;
    list(): JobRecord[];
    running(): JobRecord[];
    ledgerPath(id: string): string;
    admit(req: AdmitRequest): Promise<AdmitResult>;
    attachProcess(id: string, proc: JobProcess): Promise<JobRecord | null>;
    complete(id: string, opts?: {
        exitCode?: number;
        output?: string;
    }): Promise<JobTransitionResult>;
    fail(id: string, opts: {
        message: string;
        exitCode?: number | null;
    }): Promise<JobTransitionResult>;
    appendOutput(id: string, chunk: string): Promise<JobTransitionResult>;
    kill(id: string, reason?: JobReason): Promise<JobTransitionResult>;
    markMerged(id: string): Promise<JobRecord | null>;
    /** RF-3271: mark a job as acked — idempotent, only for terminal jobs. */
    ack(id: string): Promise<JobRecord | null>;
    /** RF-ASYNC-08: persist `notified` once for a terminal job; null when not applicable or already set. */
    markNotified(id: string): Promise<JobRecord | null>;
    /** RF-3272: return the record plus accumulated out.log content. */
    output(id: string): Promise<{
        record: JobRecord;
        output: string;
    } | null>;
    /** RF-3273: wait until the job reaches a terminal state. */
    wait(id: string): Promise<JobRecord>;
    sweepExpired(): Promise<JobRecord[]>;
    /**
     * RF-3260 / RNF-3251: teardown of EVERY running job inside one grace window.
     * Groups are signalled together, one grace wait, then survivors get SIGKILL.
     */
    dispose(): Promise<void>;
    /** Exit-handler path: no event loop, no awaits — SIGKILL then rewrite meta. */
    sweepOnExitSync(): void;
    private locked;
    private clampTimeout;
    private allocateId;
    private oldestNonTest;
    private groupTarget;
    private trySignal;
    /** RF-3259: never signal a process whose identity stopped matching the record. */
    private ownsProcess;
    private terminateLocked;
    private reapExpiredLocked;
    private appendOutputBytes;
    /**
     * Applies one terminal (or keep-alive) phase to a record and persists it.
     * Every accepted transition advances `seq` by exactly one (RF-3256).
     */
    private transition;
    private discardDump;
    /** RF-3256: temp file + rename; a reader never sees a half-written record. */
    private writeMeta;
    private loadLedger;
    /** RF-3258: a running record whose process is gone is never left running. */
    private reconcile;
}
