
/**
 * RF-701..RF-707 (S5 + S6 + S7) — session hooks for the learner.
 *
 * Two facts drive this design:
 *   1. hooks receive NO ctx (`pi.on("session_start", async () => …)`), so the spawn context must come
 *      from the shared resolver (S16) and the project root from the process cwd;
 *   2. portability must NOT depend on the learning toggle: `/polyrepl learning off` stops telemetry and
 *      consolidation, never the bundle — otherwise a `cp -r` install stalls forever (pendency P3).
 *
 * The battery pins the PURE decisions (what to do, with which argv, when to skip) and the runner with an
 * INJECTED spawner, so nothing here starts a real process.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildBundleArgs,
  planSessionShutdown,
  planSessionStart,
  resetBundleSyncThrottleForTests,
  runLearningHook,
  shouldSyncNow,
} from "../../src/repl/session-hooks.js";
import { journalPathFor } from "../../src/repl/journal.js";

const tempDirs: string[] = [];
function tmp(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sess-hook-"));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => {
  while (tempDirs.length) fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
});
function journal(root: string): Array<Record<string, unknown>> {
  const file = journalPathFor(root);
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as Record<string, unknown>);
}

describe("session hooks (RF-701..RF-707)", () => {
  // RF-701 / S6: the bundle sync happens even with the learner OFF, and never consolidates at start.
  it("RF-701: session start always syncs the bundle and never consolidates", () => {
    const off = planSessionStart({ learningActive: false });
    expect(off.bundleSync).toBe(true);
    expect(off.bundleMode).toBe("sync");
    expect(off.consolidation).toBe(false);
    const on = planSessionStart({ learningActive: true });
    expect(on.bundleSync).toBe(true);
    expect(on.consolidation).toBe(false);
    expect(typeof off.reason).toBe("string");
  });

  // RF-702 / S6: the throttle is per project root and injectable (no sleeping in tests).
  it("RF-702: bundle sync is throttled per project root with an injectable clock", () => {
    resetBundleSyncThrottleForTests();
    const a = tmp();
    const b = tmp();
    const t0 = 1_000_000;
    expect(shouldSyncNow(a, t0)).toBe(true);
    expect(shouldSyncNow(a, t0 + 1_000)).toBe(false);
    expect(shouldSyncNow(b, t0 + 1_000)).toBe(true); // other root is independent
    expect(shouldSyncNow(a, t0 + 3_600_001)).toBe(true); // window elapsed
    resetBundleSyncThrottleForTests();
    expect(shouldSyncNow(a, t0 + 3_600_001)).toBe(true);
  });

  // RF-703 / S5+S7: shutdown exports the bundle and, only with the learner ON, tries a consolidation.
  it("RF-703: shutdown exports and consolidates only when the learner is active", () => {
    const on = planSessionShutdown({ learningActive: true });
    expect(on.bundleSync).toBe(true);
    expect(on.bundleMode).toBe("export");
    expect(on.consolidation).toBe(true);
    const off = planSessionShutdown({ learningActive: false });
    expect(off.bundleSync).toBe(true);
    expect(off.bundleMode).toBe("export");
    expect(off.consolidation).toBe(false);
  });

  // RF-704: argv arrays, one element per token — never a shell string (audit patch P-01 discipline).
  it("RF-704: builds argv arrays for both bundle modes", () => {
    expect(buildBundleArgs("/tmp/p", "sync")).toEqual(["-m", "learning.bundle", "--project-root", "/tmp/p"]);
    expect(buildBundleArgs("/tmp/p", "export")).toEqual([
      "-m",
      "learning.bundle",
      "--project-root",
      "/tmp/p",
      "--export",
    ]);
    for (const args of [buildBundleArgs("/tmp/p", "sync"), buildBundleArgs("/tmp/p", "export")]) {
      expect(args.some((a) => a.includes(" "))).toBe(false);
    }
  });

  // RF-705: the runner spawns through the injected spawner, journals the REQUEST, and throttles.
  it("RF-705: start hook spawns once, journals the request and throttles the second call", () => {
    resetBundleSyncThrottleForTests();
    const root = tmp();
    const calls: string[][] = [];
    const spawner = (args: string[], cwd: string): boolean => {
      calls.push(args);
      expect(fs.existsSync(path.join(cwd, "learning", "consolidate.py"))).toBe(true);
      return true;
    };
    const first = runLearningHook("start", {
      projectRoot: root,
      extensionRoot: path.resolve(__dirname, "..", ".."),
      learningActive: false,
      nowMs: 5_000_000,
      spawner,
    });
    expect(first.spawned).toBe(true);
    expect(first.outcome).toBe("requested");
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual(buildBundleArgs(root, "sync"));
    const second = runLearningHook("start", {
      projectRoot: root,
      extensionRoot: path.resolve(__dirname, "..", ".."),
      learningActive: false,
      nowMs: 5_000_100,
      spawner,
    });
    expect(second.spawned).toBe(false);
    expect(second.outcome).toBe("throttled");
    expect(calls).toHaveLength(1);
    const events = journal(root).filter((e) => e.event === "bundle_sync");
    expect(events).toHaveLength(2);
    expect(events[0]?.outcome).toBe("requested");
    expect(events[1]?.outcome).toBe("throttled");
  });

  // RF-706 / S5: shutdown spawns the export and (learner ON) the consolidation, both journaled.
  it("RF-706: shutdown runs export plus consolidation when the learner is on", () => {
    resetBundleSyncThrottleForTests();
    const root = tmp();
    const calls: string[][] = [];
    const spawner = (args: string[]): boolean => {
      calls.push(args);
      return true;
    };
    const result = runLearningHook("shutdown", {
      projectRoot: root,
      extensionRoot: path.resolve(__dirname, "..", ".."),
      learningActive: true,
      nowMs: 9_000_000,
      spawner,
    });
    expect(result.spawned).toBe(true);
    expect(result.outcome).toBe("requested");
    expect(calls[0]).toEqual(buildBundleArgs(root, "export"));
    expect(calls[1]?.slice(0, 3)).toEqual(["-m", "learning.consolidate", "--project-root"]);
  });

  // RF-707: a missing runtime is degraded, not fatal — no spawn, one journal line, no exception.
  it("RF-707: a degraded runtime spawns nothing and journals the unavailability", () => {
    resetBundleSyncThrottleForTests();
    const root = tmp();
    const calls: string[][] = [];
    const result = runLearningHook("start", {
      projectRoot: root,
      extensionRoot: tmp(), // no dist/python, no src/python -> degraded (S16)
      learningActive: false,
      nowMs: 7_000_000,
      spawner: (args) => {
        calls.push(args);
        return true;
      },
    });
    expect(result.spawned).toBe(false);
    expect(result.outcome).toBe("unavailable");
    expect(calls).toHaveLength(0);
    expect(result.notice.length).toBeGreaterThan(0);
    expect(/^[\x20-\x7e]*$/.test(result.notice)).toBe(true);
    const events = journal(root).filter((e) => e.event === "bundle_sync");
    expect(events).toHaveLength(1);
    expect(events[0]?.outcome).toBe("unavailable");
  });
});
