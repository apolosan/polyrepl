/**
 * RF-580/581/582 — automatic per-turn telemetry and the automatic consolidation trigger.
 *
 * These functions run on EVERY polyrepl turn, regardless of what the model did: the record is a
 * capability fingerprint (packs/libs/verbs/classes + sizes + status) and never contains script
 * text, prompts or secrets (RNF-522). Consolidation is spawned DETACHED so it never blocks a turn.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { capabilityClass, extractCapabilities } from "./capabilities.js";
import { recallLearningActive } from "./learning-flag.js";
import { resolveRuntimeDir } from "./extension-root.js";
import { buildSurfaceMarkArgs } from "./learning-proactive.js";

export const TELEMETRY_ROTATE_BYTES = 5 * 1024 * 1024;

export interface CapsFingerprint {
  packs: string[];
  libs: string[];
  verbs: string[];
}

export interface TelemetryRecord {
  ts: string;
  session: string;
  /** RF-SESSION-ID provenance; absent on records written before the fix. */
  session_source?: SessionSource;
  turn_index: number;
  code_hash: string;
  status: string;
  duration_ms: number;
  script_bytes: number;
  output_bytes?: number;
  envelope_bytes?: number;
  index_rendered?: boolean;
  caps?: CapsFingerprint;
  classes?: string[];
}

export function telemetryPath(projectRoot: string): string {
  return path.join(projectRoot, ".agent", "learning", "telemetry.jsonl");
}

/** Stable, non-reversible script identity (dedup + structure, never the text itself). */
export function codeHash(script: string): string {
  return createHash("blake2b512").update(script, "utf8").digest("hex").slice(0, 16);
}

/**
 * RF-SESSION-ID — resolve the host session identity for a turn.
 *
 * pi's tool-execute context does NOT carry `sessionId`; it carries `sessionManager` (a
 * ReadonlySessionManager whose Pick includes `getSessionId`). Reading the phantom field made the
 * `proc-<pid>` fallback win on EVERY turn, and because the polyrepl kernel is persistent that
 * value changes only when the pi host restarts — silently turning the learner's `sessions` gate
 * into a restart counter. This resolver reads the real path, keeps the process-scoped fallback for
 * the degraded case, and makes that degradation machine-readable: a silent fallback is exactly
 * what hid the defect for 154 turns.
 */
export type SessionSource = "host" | "fallback";

/** Why the process-scoped fallback was used. Empty string means "the host answered". */
export type SessionDegradeReason =
  | ""
  | "no-context"
  | "no-session-manager"
  | "no-getter"
  | "getter-threw"
  | "empty"
  | "not-a-string";

/** The slice of pi's ExtensionContext this module needs (structurally typed on purpose). */
export interface HostSessionContext {
  sessionManager?: { getSessionId?: () => unknown } | null;
}

export interface SessionIdResolution {
  /** Identity to record for this turn. */
  session: string;
  source: SessionSource;
  /** Non-empty exactly when `source === "fallback"`. */
  reason: SessionDegradeReason;
}

function degraded(pid: number, reason: Exclude<SessionDegradeReason, "">): SessionIdResolution {
  return { session: `proc-${pid}`, source: "fallback", reason };
}

/** Pure: no I/O, no clock, no globals beyond the injected `pid`. Never throws. */
export function resolveSessionId(
  ctx: HostSessionContext | null | undefined,
  pid: number = process.pid,
): SessionIdResolution {
  if (ctx === null || ctx === undefined) return degraded(pid, "no-context");
  const manager = ctx.sessionManager;
  if (manager === null || manager === undefined) return degraded(pid, "no-session-manager");
  const getter = manager.getSessionId;
  if (typeof getter !== "function") return degraded(pid, "no-getter");
  let raw: unknown;
  try {
    raw = getter.call(manager);
  } catch {
    return degraded(pid, "getter-threw");
  }
  if (typeof raw !== "string") return degraded(pid, "not-a-string");
  const id = raw.trim();
  if (id === "") return degraded(pid, "empty");
  return { session: id, source: "host", reason: "" };
}

export function buildTelemetryRecord(input: {
  script: string;
  session: string;
  /** RF-SESSION-ID: "host" when pi supplied the real session, "fallback" when it degraded. */
  sessionSource?: SessionSource;
  turnIndex: number;
  status: string;
  durationMs: number;
  outputBytes?: number;
  envelopeBytes?: number;
  indexRendered?: boolean;
  now?: Date;
}): TelemetryRecord {
  const caps = extractCapabilities(input.script);
  return {
    ts: (input.now ?? new Date()).toISOString(),
    session: input.session,
    turn_index: input.turnIndex,
    code_hash: codeHash(input.script),
    status: input.status,
    duration_ms: input.durationMs,
    script_bytes: Buffer.byteLength(input.script, "utf8"),
    ...(input.outputBytes !== undefined ? { output_bytes: input.outputBytes } : {}),
    ...(input.envelopeBytes !== undefined ? { envelope_bytes: input.envelopeBytes } : {}),
    ...(input.indexRendered !== undefined ? { index_rendered: input.indexRendered } : {}),
    ...(input.sessionSource !== undefined ? { session_source: input.sessionSource } : {}),
    caps,
    classes: capabilityClass(input.script),
  };
}

/** Appends one JSON line; rotates by rename past the size ceiling. Never throws (RNF-522/570). */
export function appendTelemetry(
  projectRoot: string,
  record: TelemetryRecord,
  opts: { rotateBytes?: number } = {},
): boolean {
  try {
    const file = telemetryPath(projectRoot);
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const limit = opts.rotateBytes ?? TELEMETRY_ROTATE_BYTES;
    if (fs.existsSync(file) && fs.statSync(file).size > limit) {
      fs.renameSync(file, `${file}.1`);
    }
    fs.appendFileSync(file, `${JSON.stringify(record)}\n`, { encoding: "utf8", mode: 0o600 });
    return true;
  } catch {
    return false; // a telemetry failure must never break a turn
  }
}

/** Resolution of the in-REPL runtime that owns the learning package (src in dev, dist in prod). */
/** Delegates to the shared resolver (S16) so the tool and the hooks cannot diverge. */
function runtimeDir(extensionRoot: string): string {
  return resolveRuntimeDir(extensionRoot);
}

/**
 * Spawns `python3 -m learning.consolidate --project-root <root>` DETACHED.
 * Automatic and non-blocking: the clustering happens out of band, on every turn, without ever
 * delaying the agent (the cooldown/lock lives inside the Python side).
 */
export function triggerConsolidation(options: {
  projectRoot: string;
  extensionRoot: string;
  pythonBin?: string;
}): boolean {
  const cwd = runtimeDir(options.extensionRoot);
  if (!cwd) return false;
  try {
    const child = spawn(
      options.pythonBin ?? "python3",
      ["-m", "learning.consolidate", "--project-root", options.projectRoot],
      { cwd, detached: true, stdio: "ignore", env: { ...process.env, PYREPL_PROJECT_ROOT: options.projectRoot } },
    );
    child.unref();
    return true;
  } catch {
    return false;
  }
}


/**
 * RF-631/RF-632: the ONLY entry point the tool uses to record a turn. When the learner is off it
 * returns false without touching the filesystem — no JSONL is created, no byte is written — and it
 * answers from the state file on every call, so a toggle applies to the very next invocation.
 */
export function appendTelemetryIfLearning(
  projectRoot: string,
  record: TelemetryRecord,
  opts: { rotateBytes?: number } = {},
): boolean {
  if (!recallLearningActive(projectRoot)) return false;
  return appendTelemetry(projectRoot, record, opts);
}

/**
 * RF-631: gate for the detached consolidation. While the learner is off NOTHING is spawned — the
 * pipeline must not even wake up; while on, the call reaches the spawner exactly as before.
 */
export function triggerConsolidationIfLearning(options: {
  projectRoot: string;
  extensionRoot: string;
  pythonBin?: string;
}): boolean {
  if (!recallLearningActive(options.projectRoot)) return false;
  return triggerConsolidation(options);
}


/**
 * RF-685: ask the Python side to persist "this behavior was already proposed" (S3). Detached, argv
 * array, stdio ignored, never awaited — the same discipline as the consolidation trigger. Returns
 * false when the runtime is unavailable so the caller can surface the degradation instead of hanging.
 */
export function triggerSurfaceMark(options: {
  projectRoot: string;
  extensionRoot: string;
  signature: string;
  pythonBin?: string;
}): boolean {
  const cwd = runtimeDir(options.extensionRoot);
  if (!cwd) return false;
  try {
    const child = spawn(
      options.pythonBin ?? "python3",
      buildSurfaceMarkArgs(options.projectRoot, options.signature),
      { cwd, detached: true, stdio: "ignore", env: { ...process.env, PYREPL_PROJECT_ROOT: options.projectRoot } },
    );
    child.unref();
    return true;
  } catch {
    return false;
  }
}
