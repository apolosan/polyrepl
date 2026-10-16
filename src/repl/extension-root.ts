/**
 * RF-660..RF-664 (S16) — the SHARED SPAWN RESOLVER.
 *
 * Before this module the tool resolved `{projectRoot, extensionRoot, runtimeDir}` inside its own
 * handler. Session hooks receive no ctx, so any detached work started from a hook (bundle sync,
 * deferred consolidation, proactive-surface marking) could not reach the same context and would fail
 * SILENTLY inside the child process (failsafe audit finding F-03 / patch P-05).
 *
 * Invariants this module guarantees, so both the tool and the hooks behave identically:
 *   - the extension root is derived from the MODULE location (`import.meta.url`), never from
 *     `process.cwd()` — a hook may run in a different working directory than the tool;
 *   - the runtime directory prefers `dist/python` (production) and falls back to `src/python` (dev),
 *     reported as an explicit degraded state (with an ASCII notice) when neither exists, so a caller
 *     can refuse to spawn instead of launching a broken command;
 *   - the interpreter honours `PYREPL_PYTHON` and otherwise stays `undefined`, leaving the historical
 *     `python3` default to the spawner (never invent a path that may not exist).
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

/** ASCII, printed by callers when detached work is skipped because the runtime is missing. */
export const SPAWN_DEGRADED_NOTICE =
  "polyrepl: python runtime dir not found (dist/python or src/python); detached work skipped";

/** Root of the installed extension (`dist/` in production, repo root in dev). */
export function resolveExtensionRoot(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
}

/** Project root the tool operates on: the caller's cwd when given, the process cwd otherwise. */
export function resolveProjectRoot(cwd?: string): string {
  return typeof cwd === "string" && cwd.trim() !== "" ? cwd : process.cwd();
}

/** `dist/python` when it carries the learning runtime, else `src/python`, else "" (degraded). */
export function resolveRuntimeDir(extensionRoot: string = resolveExtensionRoot()): string {
  const candidates = [path.join(extensionRoot, "dist", "python"), path.join(extensionRoot, "src", "python")];
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, "learning", "consolidate.py"))) return candidate;
  }
  return "";
}

/** Explicit interpreter override; `undefined` keeps the spawner's default (`python3`). */
export function resolvePythonBin(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const raw = env?.PYREPL_PYTHON;
  const value = typeof raw === "string" ? raw.trim() : "";
  return value === "" ? undefined : value;
}

/**
 * RF-SH-002 / SHREPL_PLAN: explicit bash interpreter override for the SHELL REPL.
 * Returns the absolute path passed via SHREPL_BASH, or `undefined` so the bridge
 * can fall back to its PATH-aware candidate chain (bash5.1 -> bash5 -> bash).
 */
export function resolveShellBin(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const raw = env?.SHREPL_BASH;
  const value = typeof raw === "string" ? raw.trim() : "";
  return value === "" ? undefined : value;
}

export interface SpawnContext {
  projectRoot: string;
  extensionRoot: string;
  runtimeDir: string;
  pythonBin: string | undefined;
  degraded: boolean;
  notice: string;
}

/**
 * The single object the tool AND the hooks consume. `degraded` is the caller's contract: when true,
 * spawned work MUST be skipped and `notice` surfaced — silence is the failure mode this module exists
 * to prevent.
 */
export function describeSpawnContext(
  opts: { cwd?: string; extensionRoot?: string; env?: NodeJS.ProcessEnv } = {},
): SpawnContext {
  const extensionRoot = opts.extensionRoot ?? resolveExtensionRoot();
  const runtimeDir = resolveRuntimeDir(extensionRoot);
  const degraded = runtimeDir === "";
  return {
    projectRoot: resolveProjectRoot(opts.cwd),
    extensionRoot,
    runtimeDir,
    pythonBin: resolvePythonBin(opts.env ?? process.env),
    degraded,
    notice: degraded ? SPAWN_DEGRADED_NOTICE : "",
  };
}
