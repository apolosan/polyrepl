// src/repl/session-port.ts
//
// RF-SEAM-01 (PLAN_ASYNC_MODE §3.3, §6 item 1): the SESSION PORT.
//
// Six REPL sessions exist, and they do not share an ancestry:
//   * `ReplSession` (src/repl/session.ts) drives the four languages whose
//     interpreter is fed by injected source (Lua, Python, JS, shell);
//   * `JuliaReplSession` and `SbclReplSession` own their wire protocol inside
//     the language bridge and re-implement spawn / nonce / kill themselves.
//
// Unifying them by inheritance was rejected (§3.2 option A/B): it would rewrite
// two bridges and break the immutable frame-fidelity suites. What the async job
// lane actually needs is narrower — the ability to spawn a NEW session of any
// language and drive it the same way. That is this port.
//
// Design (design-patterns MCP consultation 2026-11-20; the MCP returned only
// weak candidates — Exclusive Choice 47.1%, Abstract Server 45.8% — so the
// recorded decision rests on PLAN_ASYNC_MODE §6, which already names Adapter):
//   * Adapter — `asSessionPort` converts a positional `execute(code, timeoutMs,
//     signal)` session into the options-object port WITHOUT touching the session
//     class, so the nine Julia/SBCL suites keep the exact signature they pin.
//   * Gateway / narrow port — consumers depend on five members only, so the job
//     lane never branches on language.
//   * Explicit capability — the marker makes "this is a port" a runtime fact
//     instead of a structural guess; a raw session is deliberately NOT a port.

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
export type SessionExecResult =
  | { ok: true; value: string }
  | { ok: false; value: string; error: string };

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
export const SESSION_PORT_MARKER: unique symbol = Symbol.for("polyrepl.sessionPort");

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
  execute(
    code: string,
    timeoutMs?: number,
    signal?: AbortSignal,
  ): Promise<{ ok: boolean; value?: string; error?: string; output?: string }>;
  /** Optional in practice: the existing batteries mock sessions without it. */
  kill?(): void;
}

/** RF-SEAM-01: a failed turn always carries a non-empty reason. */
const FALLBACK_ERROR = "turn failed without a reason";

/**
 * Adapt a positional session to the port.
 *
 * `identity` is required on purpose: a mocked or lazily-spawned session may not
 * expose its own language/root, and guessing them is how a turn silently runs
 * under the wrong language.
 */
export function asSessionPort(session: PositionalSession, identity: SessionIdentity): SessionPort {
  const port: SessionPort = {
    [SESSION_PORT_MARKER]: true,
    language: identity.language,
    projectRoot: identity.projectRoot,
    // A getter, not a snapshot: the job lane reads the pid of the CURRENT child.
    get pid(): number | undefined {
      return session.pid;
    },
    start: () => session.start?.(),
    async execute(code, opts) {
      const result = await session.execute(code, opts.timeoutMs, opts.signal);
      if (result.ok) {
        // `value` is the port's name for a turn's model-facing result. A
        // `ReplSession` reports it as `output`; Julia/SBCL report `value`.
        return { ok: true, value: result.value ?? result.output ?? "" };
      }
      return { ok: false, value: result.value ?? "", error: result.error || FALLBACK_ERROR };
    },
    kill: () => session.kill?.(),
  };
  return port;
}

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
  execute(
    code: string,
    opts: SessionExecOptions,
  ): Promise<{ ok: boolean; output?: string; value?: string; error?: string }>;
  kill?(): void;
}

/** Adapt an options-object session (Lua/Python/JS `ReplSession`) to the port. */
export function asOptionsSessionPort(session: OptionsSession, identity: SessionIdentity): SessionPort {
  return {
    [SESSION_PORT_MARKER]: true,
    language: identity.language,
    projectRoot: identity.projectRoot,
    get pid(): number | undefined {
      return session.pid;
    },
    start: () => session.start?.(),
    async execute(code, opts) {
      const result = await session.execute(code, opts);
      const value = result.output ?? result.value ?? "";
      if (result.ok) return { ok: true, value };
      return { ok: false, value, error: result.error || FALLBACK_ERROR };
    },
    kill: () => session.kill?.(),
  };
}

/** RF-SEAM-01: runtime capability check — implements the options-object port. */
export function isSessionPort(value: unknown): value is SessionPort {
  return typeof value === "object"
    && value !== null
    && (value as Record<symbol, unknown>)[SESSION_PORT_MARKER] === true;
}

/**
 * RF-SEAM-06: the six languages the port resolves. Order is the product order
 * (the same order the `/polyrepl` language subdomains document).
 */
export const SESSION_LANGUAGES = ["lua", "python", "js", "julia", "lisp", "shell"] as const;

/** The subset of `ShellSession` the port needs (the bridge is a .mjs module). */
interface ShellSessionLike {
  readonly pid: number;
  start(): void | Promise<void>;
  execute(
    code: string,
    opts: { timeoutMs: number; signal?: AbortSignal },
  ): Promise<{ ok: boolean; output?: string; error?: string }>;
  kill(signal?: string): void;
}

/**
 * The shell adapter. Two differences from the positional adapter:
 *   * `ShellSession.pid` is a counter that is 0 before the first spawn, so a
 *     non-positive value must surface as `undefined`, never as pid 0.
 *   * `kill()` takes a signal; the port kills hard, like the turn timeout does.
 * The UNSAFE gate is deliberately NOT reachable through the port: the tool
 * consumes `consumeUnsafeConfirm()` per turn, and a job lane has no user in front
 * of it to confirm anything.
 */
function shellSessionPort(session: ShellSessionLike, projectRoot: string): SessionPort {
  return {
    [SESSION_PORT_MARKER]: true,
    language: "shell",
    projectRoot,
    get pid(): number | undefined {
      return session.pid > 0 ? session.pid : undefined;
    },
    start: () => session.start(),
    async execute(code, opts) {
      const result = await session.execute(code, {
        timeoutMs: opts.timeoutMs,
        ...(opts.signal ? { signal: opts.signal } : {}),
        ...(opts.plumbing ? { sharedState: false } : {}),
      });
      const value = result.output ?? "";
      if (result.ok) return { ok: true, value };
      return { ok: false, value, error: result.error || FALLBACK_ERROR };
    },
    kill: () => session.kill("SIGKILL"),
  };
}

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
export async function sessionPortFor(
  language: SessionPortLanguage,
  projectRoot: string,
): Promise<SessionPort> {
  switch (language) {
    case "lua": {
      const { ReplSession } = await import("./session.js");
      return asOptionsSessionPort(new ReplSession(projectRoot), { language, projectRoot });
    }
    case "python": {
      const [{ ReplSession }, { PythonBackend }] = await Promise.all([
        import("./session.js"),
        import("./backend-python.js"),
      ]);
      return asOptionsSessionPort(new ReplSession(projectRoot, new PythonBackend()), { language, projectRoot });
    }
    case "js": {
      const [{ ReplSession }, { JsBackend }] = await Promise.all([
        import("./session.js"),
        import("./backend-js.js"),
      ]);
      return asOptionsSessionPort(new ReplSession(projectRoot, new JsBackend()), { language, projectRoot });
    }
    case "julia": {
      const { getJuliaSession } = await import("./julia-session.js");
      return asSessionPort(getJuliaSession(projectRoot), { language, projectRoot });
    }
    case "lisp": {
      const { getSbclSession } = await import("./sbcl-session.js");
      return asSessionPort(getSbclSession(projectRoot), { language, projectRoot });
    }
    case "shell": {
      const { getShellSession } = await import("./shell-session-registry.js");
      return shellSessionPort((await getShellSession(projectRoot)) as unknown as ShellSessionLike, projectRoot);
    }
    default:
      throw new Error(
        `unknown session language "${String(language)}"; expected one of ${SESSION_LANGUAGES.join(", ")}`,
      );
  }
}
