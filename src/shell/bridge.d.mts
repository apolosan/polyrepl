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
}

export interface ShellSessionOptions {
  bin?: string;
  cwd?: string;
  statePath?: string | null;
  helpersDirs?: string[];
  defaultTimeoutMs?: number;
  maxOutputBytes?: number;
  env?: Record<string, unknown>;
}

export declare class ShellSession {
  constructor(opts?: ShellSessionOptions);
  readonly alive: boolean;
  start(): Promise<void>;
  execute(
    code: string,
    opts?: { timeoutMs?: number; signal?: AbortSignal; allowUnsafe?: boolean },
  ): Promise<ShellExecuteResult>;
  persistSync(): void;
  kill(signal?: NodeJS.Signals): void;
}
