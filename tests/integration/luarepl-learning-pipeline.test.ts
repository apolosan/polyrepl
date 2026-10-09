/**
 * tests/integration/luarepl-learning-pipeline.test.ts
 *
 * LUAREPL must drive the unsupervised-learning pipeline (RF-2006..RF-2010,
 * RF-2015/RNF-2011 parity with PYREPL and JSREPL) so the autoencoder +
 * X-Means/k-NN clustering pass runs on every Lua turn when the learner is ON.
 *
 * Root cause under test: src/tools/luarepl.ts never imported the
 * learning-status / learning-flag / learning-proactive / learning-v3 /
 * situation / learning-telemetry / learner-python modules and never called
 * runRecommendCli, generateSituation, or writeSituation from its execute
 * path. The corresponding pyrepl.ts hooks are the reference pattern; the
 * luarepl fix mirrors them and substitutes `learnerCliOptionsFor` for the
 * Python interpreter discovery (LUAREPL does not own a Python session).
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { resetLearnerPythonCacheForTests } from "../../src/repl/learner-python.js";
import { resetSessionsForTests, luareplTool } from "../../src/tools/luarepl.js";

interface JournalEvent { event: string; [k: string]: unknown }

function readEvents(projectRoot: string): JournalEvent[] {
  const p = path.join(projectRoot, ".agent/events.log");
  if (!fs.existsSync(p)) return [];
  return fs
    .readFileSync(p, "utf8")
    .split("\n")
    .filter((l) => l.trim().length > 0)
    .map((l) => JSON.parse(l) as JournalEvent);
}

function writeStateFile(projectRoot: string, learningActive: boolean): void {
  fs.mkdirSync(path.join(projectRoot, ".agent"), { recursive: true });
  fs.writeFileSync(
    path.join(projectRoot, ".agent/polyrepl-state.json"),
    JSON.stringify({ __polyrepl_learning_active__: learningActive }, null, 2),
  );
}

describe("LUAREPL learning pipeline parity (RF-2006..RF-2010, RNF-2011, RNF-LUA-LEARN-01/02)", () => {
  let projectRoot: string;

  beforeEach(() => {
    resetLearnerPythonCacheForTests();
    resetSessionsForTests();
    projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-luarepl-learn-"));
    writeStateFile(projectRoot, true);
  });

  afterEach(() => {
    resetSessionsForTests();
    fs.rmSync(projectRoot, { recursive: true, force: true });
  });

  it("RF-LUA-LEARN-01: a luarepl turn with learning=ON appends a `situation` journal event (drives the v3 learner pipeline)", async () => {
    await luareplTool.execute(
      "test-id",
      { code: 'print(1)' },
      undefined,
      undefined,
      { cwd: projectRoot },
    );
    const events = readEvents(projectRoot);
    const situation = events.find((e) => e.event === "situation");
    expect(
      situation,
      "expected a `situation` event in events.log when learning=ON; the luarepl execute path must drive the same v3 learner pipeline that pyrepl.ts and jsrepl.ts already drive (RF-2003/RF-2006/RF-2008)",
    ).toBeDefined();
  });

  it("RF-LUA-LEARN-02: a luarepl turn with learning=OFF does NOT append a `situation` journal event (suppression guard parity with pyrepl)", async () => {
    writeStateFile(projectRoot, false);
    await luareplTool.execute(
      "test-id",
      { code: 'print(1)' },
      undefined,
      undefined,
      { cwd: projectRoot },
    );
    const events = readEvents(projectRoot);
    const situation = events.find((e) => e.event === "situation");
    expect(
      situation,
      "expected NO `situation` event in events.log when learning=OFF (RF-2012: v3 learner surfaces ONLY while the learner flag is ON)",
    ).toBeUndefined();
  });
});
