// Type declarations for src/shell/bridge.mjs (SHREPL Node bridge).
// The bridge is authored as .mjs so it is directly executable by Node without
// a build step; this declaration file gives TypeScript callers (tests and
// src/tools/shellrepl.ts) precise types for the exported surface.

export declare const SAFE_ENV_KEYS: readonly string[];
export declare const SECRET_REGEX: RegExp;

export declare function buildSanitizedEnv(input?: Record<string, unknown>): Record<string, string>;

/** RF-SH-020/021 + audit P-07: destructive-command classification. */
export declare function classifyShellRisk(code: string): { risky: boolean; reasons: string[] };
/** True when the per-turn confirmation flag is present in `env` (default process.env). */
export declare function shellUnsafeConfirmed(env?: Record<string, unknown>): boolean;
/** RF-SH-026: JEV DEGRADED classification for shell turn failures. */
export declare function classifyShellFailure(
  output: string,
  exitCode?: number,
): { degraded: boolean; reason?: string; exitCode: number };
/** Audit P-03/P-08: atomic snapshot script (AGENT_STATE + shopt/set + functions/aliases + cwd). */
export declare function buildStateDumpScript(pathExpr: string): string;

export declare function buildSentinelPrefix(nonce: string): string;
export declare function buildSentinelSuffix(nonce: string): string;
export declare function buildTurnPayload(code: string, nonce: string): string;
export declare function parseBridgeOutput(stdout: string, nonce: string): string;

export declare const SHELL_LOCK_STALE_MS: number;

// RF-XLANG-02: canonical cross-REPL AGENT_STATE JSON bridge.
export declare const SHARED_STATE_FILENAME: string;
export declare const SHARED_STATE_LOCK_STALE_MS: number;
export declare const SHARED_STATE_LOCK_TIMEOUT_MS: number;
/** Derive `<dir>/agent_state.json` from the native `<dir>/agent_state.sh` path. */
export declare function sharedStateJsonPath(statePath: string | null | undefined): string | null;
/** Single-quote a string for safe use as bash data (never executed). */
export declare function shellQuote(value: unknown): string;
/** Convert a JSON value to the string a bash associative array stores. */
export declare function jsonValueToShellString(value: unknown): string | undefined;
/** Convert a bash string to a JSON value (structured text is promoted). */
export declare function shellStringToJsonValue(text: string): unknown;
/** Decode the NUL-separated `<key>\0<value>\0` byte stream. */
export declare function decodeStateKvBuffer(buffer: Buffer | string): Record<string, string>;
/** Apply the promotion rule to every shell string in the map. */
export declare function agentStateKvToJson(rows: Record<string, string>): Record<string, unknown>;
/** Read the shared map (raw map or legacy typed envelope); corrupt => {}. */
export declare function readSharedState(jsonPath: string | null | undefined): Record<string, unknown>;
/** Merge own keys (winners) into the shared map under the sibling lock. */
export declare function mergeSharedStateJson(
  jsonPath: string,
  values: Record<string, unknown>,
  opts?: { timeoutMs?: number; removed?: string[] },
): boolean;
/** Existence-guarded assignment lines that inject shared keys into the shell. */
export declare function buildSharedStateInjections(
  sharedState: Record<string, unknown>,
  opts?: { tempVar?: string },
): string[];
/** Bash statement that dumps AGENT_STATE as NUL-separated raw bytes into kvPath. */
export declare function buildStateKvCall(kvPath: string): string;
export interface ShellFlockAcquire {
  (lockPath: string): number;
  /** Async exclusive acquire with bounded waiting; rejects on timeout. */
  asyncWithTimeout(lockPath: string, timeoutMs?: number): Promise<number>;
}
export declare const shellFlockAcquire: ShellFlockAcquire;
export declare function shellFlockRelease(fd: number): void;
export declare function shellStateAppend(statePath: string, chunk: string, fd?: number): void;
export declare function shellStateCommit(tmpPath: string, finalPath: string): void;

export declare function lastSpawnedPid(): number;

export interface ShellSpawnResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  pid: number;
}
export declare function spawnShellSync(
  code: string,
  opts?: {
    timeoutMs?: number;
    env?: Record<string, unknown>;
    extraEnv?: Record<string, unknown>;
    secrets?: Record<string, unknown>;
    statePath?: string | null;
    stateDir?: string | null;
  },
): ShellSpawnResult;
export declare function spawnShellAsync(code: string, opts?: Record<string, unknown>): Promise<ShellSpawnResult>;
export declare function probeBashVersion(): string;

export declare function onExit(cb: () => void): void;
export declare function runExitHooks(): void;

export interface ShellExecuteResult {
  ok: boolean;
  output: string;
  stderr: string;
  exitCode: number;
  keys: string[];
  error?: string;
  skipped?: boolean;
  timedOut?: boolean;
  shutdown?: boolean;
  outputTruncated?: boolean;
  /** RF-XLANG-04: canonical cross-REPL merge report (absent when unused/failed before dump). */
  sharedState?: { path: string; keys: number; removed?: number } | { path: string; error: string };
}

export interface ShellSessionOptions {
  bin?: string;
  cwd?: string;
  statePath?: string | null;
  /** RF-XLANG-02: canonical shared map; default `<statePath dir>/agent_state.json`, null disables. */
  stateJsonPath?: string | null;
  /** RF-XLANG-04: bounded wait for the shared-map lock (default 2000 ms). */
  sharedStateLockTimeoutMs?: number;
  helpersDirs?: string[];
  defaultTimeoutMs?: number;
  maxOutputBytes?: number;
  env?: Record<string, unknown>;
  /** RF-NMCP-020: per-turn MCP budget published to the `mcp_call` CLI shim. */
  mcpTurnProvider?: () => { id: string; dir: string } | null;
}

export declare class ShellSession {
  constructor(opts?: ShellSessionOptions);
  readonly alive: boolean;
  start(): Promise<void>;
  /**
   * RF-XLANG-04: internal plumbing turns may disable the shared bridge
   * (`sharedState: false`) to avoid pointless merges. When disabled the turn
   * neither receives shared keys nor publishes state.
   */
  execute(
    code: string,
    opts?: { timeoutMs?: number; signal?: AbortSignal; allowUnsafe?: boolean; sharedState?: boolean },
  ): Promise<ShellExecuteResult>;
  kill(signal?: NodeJS.Signals): void;
}
