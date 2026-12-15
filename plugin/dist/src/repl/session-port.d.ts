import type { InterpreterBackend } from "./backend.js";
/** The port's language identity — the same union the backend seam uses. */
export type SessionPortLanguage = InterpreterBackend["language"];
/** Per-turn execution budget and cancellation surface. */
export interface SessionExecOptions {
    /** Total budget for this turn, in milliseconds. */
    timeoutMs: number;
    /** RF-09: aborts the turn and kills the underlying process. */
    signal?: AbortSignal;
    /** RF-XLANG-02: a pipeline housekeeping turn (context read/write) — no shared-state merge churn. */
    plumbing?: boolean;
}
/**
 * The one shape a turn result has on the far side of the port.
 * The successful branch carries no `error` key at all: consumers distinguish
 * "succeeded" from "failed with an empty message" by `ok`, never by presence.
 */
export type SessionExecResult = {
    ok: true;
    value: string;
} | {
    ok: false;
    value: string;
    error: string;
};
/**
 * The port. Five members, deliberately: everything the turn pipeline and the
 * job lane need to boot a session, run one turn, and stop it.
 */
export interface SessionPort {
    readonly [SESSION_PORT_MARKER]: true;
    readonly language: SessionPortLanguage;
    readonly projectRoot: string;
    /**
     * PLAN_ASYNC_MODE §3.3 / phase 2: the live interpreter pid, undefined before
     * the spawn and after `kill()`. The job lane promotes this process to a job
     * lane and SIGTERM/SIGKILLs its process GROUP, so the ledger records the pid
     * of the leader — a fabricated or stale pid would kill an unrelated process.
     */
    readonly pid: number | undefined;
    /** Idempotent: a started session is not restarted. */
    start(): void | Promise<void>;
    execute(code: string, opts: SessionExecOptions): Promise<SessionExecResult>;
    /** Idempotent: a dead session stays dead until the next turn re-spawns it. */
    kill(): void;
}
/**
 * Marker set by `asSessionPort`. Exported so tests and the job lane can assert
 * the capability without guessing from the arity of `execute`.
 */
export declare const SESSION_PORT_MARKER: unique symbol;
/** Identity a session cannot always report about itself (stubs, mocks). */
export interface SessionIdentity {
    language: SessionPortLanguage;
    projectRoot: string;
}
/**
 * The positional surface every existing session already exposes. `start` is
 * optional because `ReplSession` starts in `start(opts)` and Julia/SBCL spawn
 * lazily inside `execute`.
 */
export interface PositionalSession {
    /** Live interpreter pid; absent on stubs and before the spawn. */
    readonly pid?: number;
    start?(): void | Promise<void>;
    execute(code: string, timeoutMs?: number, signal?: AbortSignal): Promise<{
        ok: boolean;
        value?: string;
        error?: string;
        output?: string;
    }>;
    /** Optional in practice: the existing batteries mock sessions without it. */
    kill?(): void;
}
/**
 * Adapt a positional session to the port.
 *
 * `identity` is required on purpose: a mocked or lazily-spawned session may not
 * expose its own language/root, and guessing them is how a turn silently runs
 * under the wrong language.
 */
export declare function asSessionPort(session: PositionalSession, identity: SessionIdentity): SessionPort;
/**
 * RF-SEAM-06: the OPTIONS-OBJECT session shape (`ReplSession.execute(code, opts)`).
 * Lua/Python/JS sessions take `ExecuteOptions` directly, so they need no
 * translation — only a `TurnResult` → `SessionExecResult` mapping. Kept separate
 * from `asSessionPort` (positional) because guessing which form a session uses
 * from the arity of `execute` is exactly the kind of guess that mis-routes a
 * language.
 */
export interface OptionsSession {
    readonly pid?: number;
    start?(): void | Promise<void>;
    execute(code: string, opts: SessionExecOptions): Promise<{
        ok: boolean;
        output?: string;
        value?: string;
        error?: string;
    }>;
    kill?(): void;
}
/** Adapt an options-object session (Lua/Python/JS `ReplSession`) to the port. */
export declare function asOptionsSessionPort(session: OptionsSession, identity: SessionIdentity): SessionPort;
/** RF-SEAM-01: runtime capability check — implements the options-object port. */
export declare function isSessionPort(value: unknown): value is SessionPort;
/**
 * RF-SEAM-06: the six languages the port resolves. Order is the product order
 * (the same order the `/polyrepl` language subdomains document).
 */
export declare const SESSION_LANGUAGES: readonly ["lua", "python", "js", "julia", "lisp", "shell"];
/**
 * RF-SEAM-06: resolve a port for ANY language — the one entry point the job lane
 * uses to respawn a promoted session.
 *
 * Backend modules are imported dynamically: a static import here would pull the
 * whole REPL world into the extension-load graph (RF-WASM-01 measured 1,265 ms →
 * 330 ms for exactly this reason).
 *
 * An unknown language THROWS instead of defaulting: a silent Lua fallback would
 * run the user's Julia code in the wrong interpreter.
 */
export declare function sessionPortFor(language: SessionPortLanguage, projectRoot: string): Promise<SessionPort>;
