// RF-LEARN-COOLDOWN-01: `auto_min_interval_s` was a DEAD knob — declared in
// `learning/config.py:78` as "cooldown for the detached background run" and read nowhere, while the
// TS trigger (`learning-telemetry.ts`) spawned `python3 -m learning.consolidate` DETACHED ON EVERY
// TURN (8 182 journaled turns), competing with the turn for CPU/IO.
//
// Contract locked here:
//   * the interval is read from `.agent/learning/config.json` (`auto_min_interval_s`, default 300);
//   * "last run" is the consolidation card's own `ts` (`.agent/learning/status.json`) — no new state
//     file, and the Python side already writes it on every run;
//   * a value <= 0 disables the throttle (never a silent permanent block);
//   * a future `ts` (clock skew) must not block forever;
//   * an unreadable/invalid config falls back to the documented default;
//   * the RF-631 learning gate is unchanged: learner OFF never spawns anything.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_CONSOLIDATE_INTERVAL_S,
  readConsolidationIntervalSeconds,
  readLastConsolidationMs,
  triggerConsolidation,
  triggerConsolidationIfLearning,
} from "../../src/repl/learning-telemetry.js";
import { rememberLearningActive } from "../../src/repl/learning-flag.js";

const EXTENSION_ROOT = path.resolve(import.meta.dirname ?? __dirname, "../..");
const NOW = Date.UTC(2026, 9, 21, 12, 0, 0);

let root: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-cooldown-"));
  fs.mkdirSync(path.join(root, ".agent", "learning"), { recursive: true });
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

function writeConfig(intervalSeconds?: number): void {
  const cfg: Record<string, unknown> = { config_version: 2, auto_consolidate: false };
  if (intervalSeconds !== undefined) cfg.auto_min_interval_s = intervalSeconds;
  fs.writeFileSync(path.join(root, ".agent", "learning", "config.json"), JSON.stringify(cfg));
}

function writeCard(secondsAgo: number | "future"): void {
  const ts = new Date(typeof secondsAgo === "number" ? NOW - secondsAgo * 1000 : NOW + 900_000).toISOString();
  fs.writeFileSync(
    path.join(root, ".agent", "learning", "status.json"),
    JSON.stringify({ v: 1, ts, turns: 40, clusters: 2 }),
  );
}

interface Spawn {
  command: string;
  argv: string[];
  cwd: string;
  detached: boolean;
}

function recorder(): { spawns: Spawn[]; unrefs: () => number; spawner: (command: string, argv: string[], options: { cwd: string; detached: boolean; env: NodeJS.ProcessEnv }) => { unref: () => void } } {
  const spawns: Spawn[] = [];
  let unrefs = 0;
  return {
    spawns,
    unrefs: () => unrefs,
    spawner: (command, argv, options) => {
      spawns.push({ command, argv, cwd: options.cwd, detached: options.detached });
      return {
        unref: () => {
          unrefs += 1;
        },
      };
    },
  };
}

describe("RF-LEARN-COOLDOWN-01: config/card readers", () => {
  it("RF-LEARN-COOLDOWN-01.1: interval comes from config, default 300 when absent or invalid", () => {
    writeConfig(120);
    expect(readConsolidationIntervalSeconds(root)).toBe(120);

    writeConfig();
    expect(readConsolidationIntervalSeconds(root)).toBe(DEFAULT_CONSOLIDATE_INTERVAL_S);
    expect(DEFAULT_CONSOLIDATE_INTERVAL_S).toBe(300);

    fs.writeFileSync(path.join(root, ".agent", "learning", "config.json"), "{ not json");
    expect(readConsolidationIntervalSeconds(root)).toBe(DEFAULT_CONSOLIDATE_INTERVAL_S);
  });

  it("RF-LEARN-COOLDOWN-01.2: the last run is the card ts; a missing/corrupt card means never run", () => {
    expect(readLastConsolidationMs(root)).toBeNull();
    writeCard(60);
    expect(readLastConsolidationMs(root)).toBe(NOW - 60_000);
    fs.writeFileSync(path.join(root, ".agent", "learning", "status.json"), '{"ts":"not-a-date"}');
    expect(readLastConsolidationMs(root)).toBeNull();
  });
});

describe("RF-LEARN-COOLDOWN-01: the trigger honors the cooldown", () => {
  it("RF-LEARN-COOLDOWN-01.3: first run spawns detached and unref'd with the documented argv", () => {
    writeConfig(300);
    const rec = recorder();
    const ran = triggerConsolidation({
      projectRoot: root,
      extensionRoot: EXTENSION_ROOT,
      now: () => NOW,
      spawner: rec.spawner as never,
    });
    expect(ran).toBe(true);
    expect(rec.spawns).toHaveLength(1);
    expect(rec.spawns[0]!.argv).toEqual(["-m", "learning.consolidate", "--project-root", root]);
    expect(rec.spawns[0]!.detached).toBe(true);
    expect(rec.unrefs()).toBe(1);
  });

  it("RF-LEARN-COOLDOWN-01.4: a run inside the window does not spawn again", () => {
    writeConfig(300);
    writeCard(60);
    const rec = recorder();
    const ran = triggerConsolidation({
      projectRoot: root,
      extensionRoot: EXTENSION_ROOT,
      now: () => NOW,
      spawner: rec.spawner as never,
    });
    expect(ran).toBe(false);
    expect(rec.spawns).toHaveLength(0);
  });

  it("RF-LEARN-COOLDOWN-01.5: once the window has elapsed the next turn spawns", () => {
    writeConfig(300);
    writeCard(301);
    const rec = recorder();
    expect(
      triggerConsolidation({ projectRoot: root, extensionRoot: EXTENSION_ROOT, now: () => NOW, spawner: rec.spawner as never }),
    ).toBe(true);
    expect(rec.spawns).toHaveLength(1);
  });

  it("RF-LEARN-COOLDOWN-01.6: interval 0 disables the throttle (never a permanent block)", () => {
    writeConfig(0);
    writeCard(1);
    const rec = recorder();
    expect(
      triggerConsolidation({ projectRoot: root, extensionRoot: EXTENSION_ROOT, now: () => NOW, spawner: rec.spawner as never }),
    ).toBe(true);
    expect(rec.spawns).toHaveLength(1);
  });

  it("RF-LEARN-COOLDOWN-01.7: a future card timestamp does not block forever", () => {
    writeConfig(300);
    writeCard("future");
    const rec = recorder();
    expect(
      triggerConsolidation({ projectRoot: root, extensionRoot: EXTENSION_ROOT, now: () => NOW, spawner: rec.spawner as never }),
    ).toBe(true);
    expect(rec.spawns).toHaveLength(1);
  });

  it("RF-LEARN-COOLDOWN-01.8: learner OFF still short-circuits before any filesystem work", () => {
    writeConfig(300);
    // RF-NARR-REG §5.5: the learner ships ON, so the OFF state is explicit here.
    rememberLearningActive(false, root);
    const rec = recorder();
    const ran = triggerConsolidationIfLearning({
      projectRoot: root,
      extensionRoot: EXTENSION_ROOT,
      spawner: rec.spawner as never,
    });
    expect(ran).toBe(false);
    expect(rec.spawns).toHaveLength(0);
  });
});
