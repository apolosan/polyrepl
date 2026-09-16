/**
 * RF-701..RF-707 (S5 + S6 + S7) — the session hooks that keep the learner alive between turns.
 *
 * Two hard facts shape this module:
 *
 *   1. **Hooks receive no ctx.** `pi.on("session_start", async () => …)` — so the spawn context comes
 *      from the shared resolver (S16) and the project root from the process cwd. Deriving the runtime
 *      from cwd would make every hook a silent no-op (failsafe finding F-03).
 *   2. **Portability is not telemetry.** `/polyrepl learning off` stops telemetry and consolidation; it
 *      must NOT stop the bundle, otherwise a `cp -r` install stalls forever (pendency P3). The learner
 *      flag therefore gates consolidation only.
 *
 * Everything decidable is pure (`planSessionStart`, `planSessionShutdown`, `buildBundleArgs`,
 * `shouldSyncNow`) and the runner accepts an INJECTED spawner, so the battery never starts a process.
 */
import { spawn } from "node:child_process";
import { SPAWN_DEGRADED_NOTICE, describeSpawnContext } from "./extension-root.js";
import { appendLearningEvent } from "./journal.js";

export type BundleMode = "sync" | "export";

export interface SessionPlan {
  bundleSync: boolean;
  bundleMode: BundleMode;
  consolidation: boolean;
  reason: string;
}

/** A session start may not sync more often than this per project root. */
export const BUNDLE_SYNC_WINDOW_MS = 60 * 60 * 1000;

const lastSyncByRoot = new Map<string, number>();

/** Test isolation helper: forget the throttle state. */
export function resetBundleSyncThrottleForTests(): void {
  lastSyncByRoot.clear();
}

/** True when this root may sync now (and records the attempt). Injectable clock: no sleeping in tests. */
export function shouldSyncNow(projectRoot: string, nowMs: number, windowMs: number = BUNDLE_SYNC_WINDOW_MS): boolean {
  const last = lastSyncByRoot.get(projectRoot);
  if (last !== undefined && nowMs - last < windowMs) return false;
  lastSyncByRoot.set(projectRoot, nowMs);
  return true;
}

/** Start: install what was shipped; never consolidate (a start is not the moment to spend compute). */
export function planSessionStart(_ctx: { learningActive: boolean }): SessionPlan {
  return {
    bundleSync: true,
    bundleMode: "sync",
    consolidation: false,
    reason: "portability is independent of the telemetry/consolidation toggle",
  };
}

/** Shutdown: ship what the session learned, and attempt the final consolidation only if the learner runs. */
export function planSessionShutdown(ctx: { learningActive: boolean }): SessionPlan {
  return {
    bundleSync: true,
    bundleMode: "export",
    consolidation: Boolean(ctx.learningActive),
    reason: ctx.learningActive
      ? "learner active: final export plus one consolidation attempt"
      : "learner off: export only (telemetry and consolidation stay disabled)",
  };
}

/** argv array — the project root is ONE element, never interpolated into a shell string. */
export function buildBundleArgs(projectRoot: string, mode: BundleMode): string[] {
  const args = ["-m", "learning.bundle", "--project-root", projectRoot];
  if (mode === "export") args.push("--export");
  return args;
}

export type HookOutcome = "requested" | "unavailable" | "throttled";

export interface HookRunResult {
  spawned: boolean;
  outcome: HookOutcome;
  notice: string;
  plan: SessionPlan;
}

export interface HookOptions {
  projectRoot?: string;
  extensionRoot?: string;
  pythonBin?: string;
  learningActive?: boolean;
  nowMs?: number;
  /** Injected in tests; the default spawns detached with `stdio: ignore` and never awaits. */
  spawner?: (args: string[], cwd: string, pythonBin?: string) => boolean;
}

function defaultSpawner(args: string[], cwd: string, pythonBin?: string): boolean {
  try {
    const child = spawn(pythonBin ?? "python3", args, {
      cwd,
      detached: true,
      stdio: "ignore",
      env: { ...process.env },
    });
    child.unref();
    return true;
  } catch {
    return false;
  }
}

/**
 * Run the learner work for a session hook. Never throws: a hook that fails must not break the session
 * (the degraded case is journaled and reported instead).
 */
export function runLearningHook(kind: "start" | "shutdown", opts: HookOptions = {}): HookRunResult {
  const projectRoot = opts.projectRoot ?? process.cwd();
  const learningActive = Boolean(opts.learningActive);
  const nowMs = opts.nowMs ?? Date.now();
  const plan = kind === "start" ? planSessionStart({ learningActive }) : planSessionShutdown({ learningActive });
  try {
    if (kind === "start" && !shouldSyncNow(projectRoot, nowMs)) {
      appendLearningEvent(projectRoot, { event: "bundle_sync", outcome: "throttled", source: "ts" });
      return { spawned: false, outcome: "throttled", notice: "", plan };
    }
    const context = describeSpawnContext({ cwd: projectRoot, extensionRoot: opts.extensionRoot });
    if (context.degraded) {
      appendLearningEvent(projectRoot, { event: "bundle_sync", outcome: "unavailable", source: "ts" });
      return { spawned: false, outcome: "unavailable", notice: context.notice, plan };
    }
    const spawner = opts.spawner ?? defaultSpawner;
    const pythonBin = context.pythonBin ?? opts.pythonBin;
    const synced = plan.bundleSync
      ? spawner(buildBundleArgs(projectRoot, plan.bundleMode), context.runtimeDir, pythonBin)
      : false;
    appendLearningEvent(projectRoot, {
      event: "bundle_sync",
      outcome: synced ? "requested" : "unavailable",
      source: "ts",
    });
    if (plan.consolidation) {
      // The consolidation attempt is opportunistic: a failure here is already covered by its own
      // trigger path, so it does not change the hook outcome.
      spawner(["-m", "learning.consolidate", "--project-root", projectRoot], context.runtimeDir, pythonBin);
    }
    return {
      spawned: synced,
      outcome: synced ? "requested" : "unavailable",
      notice: synced ? "" : SPAWN_DEGRADED_NOTICE,
      plan,
    };
  } catch {
    return { spawned: false, outcome: "unavailable", notice: SPAWN_DEGRADED_NOTICE, plan };
  }
}
