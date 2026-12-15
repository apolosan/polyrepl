/** One request to `learning/worker.py`. Only defined fields travel on the wire. */
export interface LearnerRequest {
    op: "recommend" | "record-turn";
    projectRoot: string;
    envText?: string;
    actionText?: string;
    score?: number;
    topK?: number;
    turn?: string;
    /** RF-OS-04: B/s of the recorded turn. */
    throughput?: number;
}
export type LearnerChannelResult = {
    ok: true;
    result: Record<string, unknown>;
} | {
    ok: false;
    reason: string;
};
/** Interpreter + environment for the worker process (resolved by the caller). */
export interface LearnerWorkerOptions {
    command: string;
    argvPrefix?: string[];
    runtimeDir: string;
    cwd: string;
    env?: NodeJS.ProcessEnv;
    /**
     * Lane tag: workers are partitioned by lane so the background recommend
     * lane can never block (or be blocked by) the record-turn lane. Requests
     * without a lane share the default lane (the record-turn path).
     */
    lane?: string;
}
/** The pipe to the child. Policy-free on purpose. */
export interface LearnerWorkerHandle {
    write(line: string): void;
    onLine(cb: (line: string) => void): void;
    onExit(cb: (reason: string) => void): void;
    dispose(): void;
    readonly dead: boolean;
}
export type LearnerWorkerSpawn = (options: LearnerWorkerOptions) => LearnerWorkerHandle;
export interface LearnerChannelOptions extends Partial<LearnerWorkerOptions> {
    /** DI seam (tests). Defaults to `spawnLearnerWorker`. */
    spawnWorker?: LearnerWorkerSpawn;
    defaultTimeoutMs?: number;
}
export interface LearnerTurnChannel {
    request(request: LearnerRequest, opts?: {
        timeoutMs?: number;
        signal?: AbortSignal;
    }): Promise<LearnerChannelResult>;
    /** Lifecycle nicety for the module-level registry; injected channels may omit it. */
    dispose?: () => void;
}
/**
 * Create a channel. Policy: lazy spawn, strictly one request in flight (correlated line for line),
 * timeout poisons the worker, abort releases the slot without killing it, protocol noise fails that
 * request only. Stale lines from a superseded worker are dropped. Workers are partitioned by
 * `lane` so the background recommend lane can never block the record-turn lane.
 */
export declare function createLearnerChannel(opts?: LearnerChannelOptions): LearnerTurnChannel;
/** Resolve (or create) the session-wide channel for this interpreter/project pair. */
export declare function learnerChannelFor(options: LearnerWorkerOptions): LearnerTurnChannel;
/** Kill every warm worker (session teardown, tests). Idempotent. */
export declare function resetLearnerChannelForTests(): void;
/** Never leave an orphan interpreter behind when the host exits. */
export declare function installLearnerChannelExitHook(): void;
