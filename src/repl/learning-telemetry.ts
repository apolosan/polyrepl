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
 * RF-LEARN-COOLDOWN-01: `auto_min_interval_s` — the cooldown the Python config documents
 * ("cooldown for the detached background run") and that nothing used to read. Default 300 s.
 */
export const DEFAULT_CONSOLIDATE_INTERVAL_S = 300;

const LEARNING_DIR = path.join(".agent", "learning");
/** Python-side consolidation card; its `ts` is the authoritative "last run". */
const CONSOLIDATION_CARD = "status.json";
const LEARNING_CONFIG = "config.json";

/**
 * RF-LEARN-COOLDOWN-01: interval from `.agent/learning/config.json`, in seconds.
 * `<= 0` disables the throttle; absent/invalid/unreadable falls back to the documented default
 * (never a silent permanent block, never an accidental spawn storm).
 */
export function readConsolidationIntervalSeconds(projectRoot: string): number {
  try {
    const raw = fs.readFileSync(path.join(projectRoot, LEARNING_DIR, LEARNING_CONFIG), "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      const value = (parsed as Record<string, unknown>).auto_min_interval_s;
      const seconds = typeof value === "number" ? value : Number.parseInt(String(value ?? ""), 10);
      if (Number.isFinite(seconds)) return seconds;
    }
  } catch {
    /* missing/corrupt config: documented default */
  }
  return DEFAULT_CONSOLIDATE_INTERVAL_S;
}

/**
 * RF-LEARN-COOLDOWN-01: epoch ms of the last consolidation run, read from the card the Python side
 * already writes on every run (`status.json` → `ts`). `null` means "never ran" or unreadable.
 */
export function readLastConsolidationMs(projectRoot: string): number | null {
  try {
    const raw = fs.readFileSync(path.join(projectRoot, LEARNING_DIR, CONSOLIDATION_CARD), "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      const ts = (parsed as Record<string, unknown>).ts;
      if (typeof ts === "string" && ts !== "") {
        const ms = Date.parse(ts);
        if (Number.isFinite(ms)) return ms;
      }
    }
  } catch {
    /* absent/corrupt card: treat as never run */
  }
  return null;
}

export interface ConsolidationTriggerOptions {
  projectRoot: string;
  extensionRoot: string;
  pythonBin?: string;
  /** DI seams (tests): clock, readers and the detached spawner. */
  now?: () => number;
  intervalSeconds?: (projectRoot: string) => number;
  lastRunMs?: (projectRoot: string) => number | null;
  spawner?: (
    command: string,
    argv: string[],
    options: { cwd: string; detached: boolean; stdio: "ignore"; env: NodeJS.ProcessEnv },
  ) => { unref?: () => void };
}

/**
 * Spawns `python3 -m learning.consolidate --project-root <root>` DETACHED, at most once per
 * `auto_min_interval_s` window (RF-LEARN-COOLDOWN-01). Before 2026-10-21 the throttle existed only
 * as a config key nobody read, so every turn of 8 182 journaled turns spawned a full consolidation
 * process competing with the turn for CPU/IO. Automatic and non-blocking as before: the run itself
 * still happens out of band; only its frequency is now bounded.
 */
/**
 * The DETACHED consolidation child per project root. A test reset must be able
 * to stop it: the consolidation writes into the project root .agent/learning
 * directory and raced the tmpdir teardown (ENOTEMPTY).
 */
const consolidationChildren = new Set<{ kill?: (signal?: NodeJS.Signals) => boolean }>();

/** Test isolation: kill every detached consolidation child. */
export function stopConsolidationsForTests(): void {
  for (const child of consolidationChildren.values()) {
    try {
      child.kill?.("SIGKILL");
    } catch {
      /* already gone */
    }
  }
  consolidationChildren.clear();
}

export function triggerConsolidation(options: ConsolidationTriggerOptions): boolean {
  const cwd = runtimeDir(options.extensionRoot);
  if (!cwd) return false;
  const now = options.now?.() ?? Date.now();
  const intervalSeconds = (options.intervalSeconds ?? readConsolidationIntervalSeconds)(options.projectRoot);
  if (intervalSeconds > 0) {
    const lastRun = (options.lastRunMs ?? readLastConsolidationMs)(options.projectRoot);
    // A future timestamp (clock skew) must not block the pipeline forever: only a real, past run
    // inside the window throttles.
    if (lastRun !== null && lastRun <= now && now - lastRun < intervalSeconds * 1000) return false;
  }
  const command = options.pythonBin ?? "python3";
  const argv = ["-m", "learning.consolidate", "--project-root", options.projectRoot];
  try {
    if (options.spawner) {
      options.spawner(command, argv, {
        cwd,
        detached: true,
        stdio: "ignore",
        env: { ...process.env, PYREPL_PROJECT_ROOT: options.projectRoot },
      }).unref?.();
      return true;
    }
    const child = spawn(command, argv, {
      cwd,
      detached: true,
      stdio: "ignore",
      env: { ...process.env, PYREPL_PROJECT_ROOT: options.projectRoot },
    });
    child.unref();
    // RNF: a missing interpreter (ENOENT) emits 'error' on the child. With no listener Node
    // rethrows it as an uncaught exception and takes the whole agent session down, so a
    // machine without python3 must fail silently here instead.
    child.once("error", () => {
      consolidationChildren.delete(child);
    });
    // A SET, not a map keyed by root: the cooldown can allow more than one
    // consolidation per root, and every one of them writes into that root.
    consolidationChildren.add(child);
    child.once("exit", () => {
      consolidationChildren.delete(child);
    });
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
  now?: () => number;
  intervalSeconds?: (projectRoot: string) => number;
  lastRunMs?: (projectRoot: string) => number | null;
  spawner?: ConsolidationTriggerOptions["spawner"];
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
