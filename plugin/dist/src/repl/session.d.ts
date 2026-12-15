import { type ChildProcess } from "node:child_process";
import type { InterpreterBackend } from "./backend.js";
import { type BootInfo } from "./jupyter-wire.js";
import { MirrorStore } from "../clm/mirror-store.js";
export interface SessionOptions {
    projectRoot: string;
    luaBin?: string;
    /** RF-78: injected interpreter backend (defaults to LuaBackend). */
    backend?: InterpreterBackend;
}
export interface SnapshotInfo {
    path: string;
    bytes: number;
    keyCount: number;
    keys: string[];
}
export interface ExecuteOptions {
    timeoutMs: number;
    /** RF-09: abort interrupts the turn immediately (kills the subprocess). */
    signal?: AbortSignal;
}
export type TurnResult = {
    ok: true;
    output: string;
    returns: string[];
    /** presente quando o turno pausou em yield aguardando o host (RF-13) */
    hostReq?: {
        kind: string;
        prompt: string;
    };
} | {
    ok: false;
    error: string;
    output: string;
    /** RF-FIX-LIB-05: policy discriminator for timeout responses. */
    details?: {
        policy: "graceful" | "hard";
    };
};
export declare class ReplSession {
    readonly projectRoot: string;
    /** RF-78: backend seam — the default is the pure Lua interpreter. */
    readonly backend: InterpreterBackend;
    private child;
    /** Spawn failure (missing interpreter / uv not on PATH) — surfaced, never uncaught. */
    private spawnError;
    private leftover;
    private firstReadDone;
    private killedByUser;
    private echoSkipped;
    private pendingEchoLine;
    /** M3b: cached discovery result — respawns reuse it (no re-probe cost). */
    private discovery;
    /** M3b: structured bridge lines of the ACTIVE python turn. */
    private pyBridgeLines;
    /** M3b: async bridge notices collected across turns (kernel lifecycle). */
    private pyNotices;
    /** M3b: set when the bridge reports a kernel restart — next turn restores state. */
    pythonKernelRestarted: boolean;
    /** M3b: notice prepended to the next ok turn output after a restart. */
    private pendingPythonNotice;
    private pythonSrcDir;
    kernelDir?: string;
    /** RF-W2: live mirror of the session's CLM context. Constructed on start() when
     *  POLYREPL_CLM is enabled; cleaned up on kill(). Always null when CLM is off. */
    mirrorStore: MirrorStore | null;
    /** M3b: set after the first python turn completes — guards the kernel-warm prewarm (RF-82). */
    private prewarmed;
    runtimeVersion: string;
    /** M3b: python boot info surfaced by the bridge (RF-80/[ENV]). */
    pyBoot: BootInfo | null;
    /** Binário do interpretador resolvido (rótulo [ENV] verídico). */
    interpreterBin: string;
    /** RF-2015: [bin, ...discoveryArgs] — the learner CLI must run under THIS interpreter. */
    get interpreterArgv(): string[];
    agentVersion: number;
    /**
     * RF-SEAM-03: the host-injected view of the backend. `ReplSession` pushes its
     * own preamble/restore/dump source, so a protocol-owning backend (Julia, SBCL)
     * is rejected here instead of receiving a Lua preamble and hanging on a
     * sentinel the bridge will never emit.
     */
    private readonly host;
    constructor(projectRoot: string, 
    /** RF-78: backend seam — the default is the pure Lua interpreter. */
    backend?: InterpreterBackend);
    /** Canonical factory (AGENTS.md §5 RF-03 pattern): session ready, snapshot restored.
     *  RF-FACTORY-01: the injected backend MUST reach the constructor — drop it and the
     *  factory silently hands every caller a Lua session (the historical defect). */
    static start(opts: Partial<SessionOptions> & {
        projectRoot: string;
    }): Promise<ReplSession>;
    /** RF-SEAM-01: live interpreter pid (process-group leader); undefined when dead. */
    get pid(): number | undefined;
    get snapshotPath(): string;
    /** RF-95: canonical JSON snapshot path — the cross-REPL bridge. Same file for both
     *  luarepl and pyrepl so a key written under one is readable from the other. */
    get jsonPath(): string;
    /** RF-08/RNF-04: resolves the interpreter, spawns it, installs the preamble.
     *  M3b: python spawns run detached (own process group), sanitized env (RNF-25),
     *  cwd = project root — the kernel the bridge launches inherits both. */
    start(opts?: Partial<SessionOptions>): Promise<void>;
    /** RF-02: executes code in the live process; globals persist across turns. */
    execute(code: string, opts: ExecuteOptions): Promise<TurnResult>;
    /**
     * RF-XLANG-03: merge canonical-map keys written by another REPL since this
     * (pooled) session booted. Uses the backend's optional sharedRefreshSnippet;
     * a backend without one (Lua/Python respawn per turn) is a no-op. Runner
     * failures propagate to the caller, which degrades without breaking the turn.
     */
    refreshSharedState(opts?: {
        timeoutMs?: number;
    }): Promise<void>;
    /** RNF-03/RF-03: serialises AGENT_STATE to disk; returns dump metadata. */
    persistSnapshot(opts: ExecuteOptions): Promise<SnapshotInfo>;
    /** RF-66: one-shot catalog text generated by the helper registry itself. */
    getHelpersCatalog(timeoutMs?: number): Promise<string>;
    /** Kills the process WITHOUT the normal flow — used in resilience tests (RNF-04). */
    simulateCrash(): void;
    /** M3b fix (orphan guard): track the active terminate Promise + a defensive
     *  process.on('exit') handler that SIGKILLs the recorded group pid on
     *  process shutdown — covers the case where the JS event loop exits with a
     *  child still running (e.g. an in-flight graceful shutdown timer). */
    private terminating;
    private pendingPids;
    /** M3b fix: process.on('exit') safety net (idempotent) — walks any pending
     *  python group pids recorded by kill() and SIGKILLs them synchronously on
     *  process exit. Also installs a SIGINT handler that triggers full cleanup.
     *  No-op when nothing is pending. */
    private static exitGuardInstalled;
    private static installExitGuard;
    /** Best-effort cleanup of the live mirror directory (shared by kill/terminate). */
    private releaseMirrorStore;
    kill(): void;
    /** D39: terminate the owned process tree and AWAIT its confirmed end.
     *  Graceful shutdown first (the bridge tears its kernel down itself),
     *  then group SIGKILL, then confirmation polling. Returns true when the
     *  tree is confirmed gone within the bound. Never throws. */
    terminate(opts?: TerminateTreeOptions): Promise<boolean>;
    /** M3b: raw protocol line into the bridge stdin (test hooks / control ops). */
    pythonCmdLine(line: string): void;
    /**
     * RF-13 (M1): runs a script with host sub-call support.
     * Lua yield => REQ sentinel => TS handler => resume with the result.
     * Python (M3e): the kernel-side llm_query blocks internally; the bridge
     * forwards the REQ marker and the resume chunk feeds the answer back.
     * A single deadline covers every stage; abort kills the subprocess.
     */
    execWithHostCalls(script: string, handler: (req: {
        kind: string;
        prompt: string;
    }) => Promise<string>, opts?: {
        timeoutMs?: number;
        signal?: AbortSignal;
    }): Promise<TurnResult>;
    private killGroup;
    private ensureAlive;
    private executeRaw;
    /**
     * RF-L55-01: Lua 5.5's interactive reader splits a physical line at 512 bytes, so the
     * one-line-per-chunk protocol silently truncates any chunk above that (preamble 1677 B,
     * dumps with many keys, user scripts). Write the chunk to a private file and send the
     * SHORT `dofile("...")` line instead — identical semantics, no line-length assumption,
     * and it works unchanged on 5.1-5.5.
     */
    private spoolChunk;
    private writeAndCollect;
    private collect;
}
/** RF-66h/RF-344: motivation preamble for [HELPERS] catalog — i18n-aware.
 *  Python branch: localized intro, mapping, AND import-contract guidance
 *  (helpers pre-loaded; `import helpers` safe; packs as direct globals).
 *  Lua branch: byte-identical to the pre-i18n text (regression guard). */
export declare function getHelpersPreamble(language?: "lua" | "python" | "js" | "julia" | "lisp" | "shell", locale?: "en-us" | "pt-br"): string;
/** D39: idle bound for an unconsumed pre-warmed session (no leak when turns stop). */
export declare const ROLLOVER_IDLE_MS = 120000;
/** Bound for awaiting in-flight pre-warm boots during shutdown (late arrivals self-terminate). */
export declare const ROLLOVER_SHUTDOWN_SETTLE_MS = 5000;
export interface TerminateTreeOptions {
    /** Graceful shutdown hook (e.g. bridge shutdown command). Best-effort. */
    graceful?: () => void;
    /** Wait for natural exit before SIGKILL. Default ROLLOVER_GRACE_MS. */
    graceMs?: number;
    /** Bound for confirmed termination. Default ROLLOVER_CONFIRM_MS. */
    confirmMs?: number;
    /** Confirmation poll interval. Default ROLLOVER_CONFIRM_POLL_MS. */
    pollMs?: number;
}
/**
 * Terminate one process tree and AWAIT its confirmed end: graceful hook,
 * bounded natural-exit wait, group SIGKILL, then leader + group-drain
 * polling. Returns true when the tree is confirmed gone within the bound.
 * Never throws; never hangs past grace + confirm.
 */
export declare function terminateProcessTree(child: ChildProcess | null | undefined, opts?: TerminateTreeOptions): Promise<boolean>;
/** Structural session surface the rollover pool manages (ReplSession satisfies it). */
export interface PooledSession {
    start(): Promise<void>;
    terminate(): Promise<boolean>;
}
/** Observable rollover lifecycle (audit + tests). Never thrown to callers. */
export type RolloverEvent = {
    type: "consumed";
    projectRoot: string;
    hit: "ready" | "prewarm" | "boot";
} | {
    type: "ready";
    projectRoot: string;
} | {
    type: "prewarm-failed";
    projectRoot: string;
    error: string;
} | {
    type: "retire-start";
    projectRoot: string;
} | {
    type: "retired";
    projectRoot: string;
    confirmed: boolean;
} | {
    type: "expired";
    projectRoot: string;
} | {
    type: "shutdown";
};
export interface TurnSessionPoolOptions {
    /** Backend-specific construction (lua: plain ReplSession; python: + PythonBackend). */
    createSession: (projectRoot: string) => PooledSession;
    setTimeoutFn?: (fn: () => void, ms: number) => unknown;
    clearTimeoutFn?: (handle: unknown) => void;
    /** Idle bound for an unconsumed pre-warm. Default ROLLOVER_IDLE_MS. */
    idleMs?: number;
    /** Observer for the rollover lifecycle (audit/tests). Must never throw. */
    onEvent?: (event: RolloverEvent) => void;
}
/**
 * Managed rollover pool (D38/D39): exactly one hand-out per turn, exactly one
 * tracked pre-warm between turns, confirmed termination before eviction.
 *
 * Identity rules (stale-cleanup protection by construction):
 * - eviction from the hand-out map compares identity (never evicts a newer session);
 * - termination operates on the captured session object and never re-reads the maps;
 * - a pre-warm installs only for its own epoch (reset/shutdown bump it; late
 *   arrivals self-terminate instead of leaking).
 */
export declare class TurnSessionPool {
    private readonly opts;
    private ready;
    private prewarm;
    private retiring;
    /** Handed-out sessions: tracked (never evicted/killed by others) until rollover. */
    private checkedOut;
    private epoch;
    private closed;
    private readonly setTimeout;
    private readonly clearTimeout;
    private readonly idleMs;
    constructor(opts: TurnSessionPoolOptions);
    /** Test/audit seam: is this exact session object still tracked (ready, retiring, or handed out)? */
    isTracked(projectRoot: string, session: PooledSession): boolean;
    private emit;
    private clearTimer;
    /**
     * Hand out a session for a turn: ready entry first (no boot wait), else an
     * in-flight pre-warm (single-flight: only the first waiter consumes it),
     * else a direct boot. A failed boot throws exactly as today and installs
     * nothing. Never hands out the same session twice.
     */
    getSession(projectRoot: string): Promise<PooledSession>;
    /**
     * End-of-turn rollover (D38): the snapshot is already written by the caller
     * (order kept). Takes the used session out of the hand-out path, awaits the
     * CONFIRMED termination of its process tree, then provisions exactly one
     * tracked replacement pre-warm. Never reuses the completed turn's session.
     */
    rollover(projectRoot: string, used: PooledSession): Promise<void>;
    /** Start one tracked pre-warm boot unless one is already in flight. Never throws. */
    private ensurePrewarm;
    /** Drop a superseded boot arrival (terminate immediately so it can never leak). */
    private dropArrival;
    /** Idle expiry (D39): an unconsumed pre-warm is terminated after the idle bound. */
    private expireIdle;
    /**
     * Best-effort reset (legacy test seam): tracking is cleared synchronously
     * (isolation is immediate even for non-awaiting callers), then the bounded
     * terminations are awaited. In-flight boots self-terminate on arrival
     * (epoch bump). The pool stays open.
     */
    reset(): Promise<void>;
    /**
     * Awaitable shutdown: terminates + awaits the ready sessions and the pending
     * pre-warms (in-flight boots are awaited within the settle bound; late
     * arrivals self-terminate via the closed flag). Bounded by the per-session
     * confirmation bound plus the settle bound — never hangs.
     */
    shutdown(): Promise<void>;
}
