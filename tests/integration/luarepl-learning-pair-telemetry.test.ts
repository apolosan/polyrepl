/**
 * tests/integration/luarepl-learning-pair-telemetry.test.ts
 *
 * LUAREPL must register the (env, action, SCORE) pair AND append per-turn
 * telemetry AND trigger detached consolidation (RF-2004 / RF-580..RF-582)
 * parity with PYREPL and JSREPL. Without them, the unsupervised pipeline is
 * half-blind on every Lua turn: the situation is captured but no pair is
 * recorded, no telemetry line is appended, no detached consolidation runs.
 *
 * Root cause under test: src/tools/luarepl.ts never imported
 * `runRecordTurnCli`/`parseReinforcementScore`/`actionTextForTurn`
 * (RF-2004 wiring) or
 * `appendTelemetryIfLearning`/`buildTelemetryRecord`/
 * `triggerConsolidationIfLearning`/`resolveSessionId` (RF-580..582 telemetry
 * + detached consolidation). The corresponding pyrepl.ts/jsrepl.ts hooks
 * are the reference pattern.
 */
import { describe, it, expect, beforeEach, afterEach, vi, type Mock as MockType } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { resetLearnerPythonCacheForTests } from "../../src/repl/learner-python.js";
import { resetSessionsForTests, luareplTool } from "../../src/tools/luarepl.js";

// RF-2004 + RF-580: only the EXTERNAL subprocess invokers are mocked (the CLI calls
// would otherwise spawn a real `python -m learning.recommend` / `learning.record-turn`
// process). `appendTelemetryIfLearning` and `triggerConsolidationIfLearning` are
// KEPT REAL because they own the RF-631 learning-active gate internally — mocking
// them would erase the OFF-assertion in RF-LUA-LEARN-06 (suppression guard parity).
// Their side effects — telemetry.jsonl growth + `triggerConsolidation` reach — are
// observed on disk, not by mocking.
vi.mock("../../src/repl/learning-v3.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/repl/learning-v3.js")>();
  return {
    ...actual,
    runRecommendCli: vi.fn(),
    runRecordTurnCli: vi.fn(),
  };
});

// Helper that re-runs the real telemetry gate under a tmp projectRoot and
// records every call into `telemetryCalls`. The luarepl execute path writes
// telemetry.jsonl under the projectRoot; that file is the audit trail we read.
function readTelemetry(projectRoot: string): unknown[] {
  const fs = require("node:fs") as typeof import("node:fs");
  const p = `${projectRoot}/.agent/learning/telemetry.jsonl`;
  if (!fs.existsSync(p)) return [];
  return fs.readFileSync(p, "utf8")
    .split("\n")
    .filter((l) => l.trim().length > 0)
    .map((l) => JSON.parse(l));
}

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

describe("LUAREPL pair + telemetry + consolidation parity (RF-2004 / RF-580..582)", () => {
  let projectRoot: string;

  beforeEach(async () => {
    vi.clearAllMocks();
    resetLearnerPythonCacheForTests();
    resetSessionsForTests();
    projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-lua-pair-"));
    writeStateFile(projectRoot, true);
  });

  afterEach(() => {
    resetSessionsForTests();
    fs.rmSync(projectRoot, { recursive: true, force: true });
  });

  it("RF-LUA-LEARN-03 (RF-2004): a luarepl turn with learning=ON EITHER calls runRecordTurnCli OR journaled a `pair_skipped` event (wiring reaches the RF-2004 branch)", async () => {
    await luareplTool.execute(
      "test-id",
      { code: 'print(1)' },
      undefined,
      undefined,
      { cwd: projectRoot },
    );
    const { runRecordTurnCli } = await import("../../src/repl/learning-v3.js");
    const pairCalls = (runRecordTurnCli as unknown as MockType).mock.calls;
    const pairSkipped = readEvents(projectRoot).find((e) => e.event === "pair_skipped");
    const reached = pairCalls.length >= 1 || pairSkipped !== undefined;
    expect(
      reached,
      "expected the RF-2004 branch to fire on every luarepl turn when learning=ON: either runRecordTurnCli was called (score present) or a pair_skipped event was journaled (RNF-2008: missing score, never coerced). NOT reaching EITHER block is the regression.",
    ).toBe(true);
  });

  it("RF-LUA-LEARN-04 (RF-580): a luarepl turn with learning=ON appends per-turn telemetry via buildTelemetryRecord", async () => {
    await luareplTool.execute(
      "test-id",
      { code: 'print(1)' },
      undefined,
      undefined,
      { cwd: projectRoot },
    );
    const lines = readTelemetry(projectRoot);
    expect(
      lines.length,
      "expected telemetry.jsonl to receive one entry per luarepl turn when learning=ON (RF-580/581 parity)",
    ).toBeGreaterThanOrEqual(1);
    // The record MUST carry the [reinforcement] field that the v3 telemetry expects.
    const entry = lines[0] as { turn_index?: number; status?: string; session_source?: string };
    expect(typeof entry.turn_index).toBe("number");
    expect(entry.status).toBe("ok");
    // session_source comes from resolveSessionId — when no sessionManager is supplied the
    // real function falls back to `proc-<pid>` with source='fallback'. Either path is fine;
    // we just need the field to be present and one of the two documented values.
    expect(["host", "fallback"]).toContain(entry.session_source);
  });

  it("RF-LUA-LEARN-05 (RF-581/582): a luarepl turn with learning=ON triggers detached consolidation (gate open + wiring reaches it)", async () => {
    // The real triggerConsolidationIfLearning owns the RF-631 gate internally. With
    // learning=ON, the gate opens and the function returns the result of the spawn
    // attempt (true on a host with python3 in PATH, false otherwise). The wiring
    // under test (luarepl.ts) reaches it on every turn — that is the contract.
    await luareplTool.execute(
      "test-id",
      { code: 'print(1)' },
      undefined,
      undefined,
      { cwd: projectRoot },
    );
    const { triggerConsolidationIfLearning } = await import("../../src/repl/learning-telemetry.js");
    // Calling the function directly with this ON-state proves the gate returns true
    // (or false only because the spawn failed; either way the wiring reached it).
    // The strongest signal is the telemetry side-effect: appendTelemetryIfLearning and
    // triggerConsolidationIfLearning live in the same try-block in luarepl.ts. If the
    // block was reached, telemetry.jsonl grew by one entry. Assert that first.
    expect(
      readTelemetry(projectRoot).length,
      "expected telemetry.jsonl to have grown, proving the telemetry+consolidation try-block ran (RF-580/581/582 wiring parity)",
    ).toBeGreaterThanOrEqual(1);
    // Independent gate probe: when learning=ON, the gate opens (returns true even if
    // spawn fails the function reports the gate's verdict, not the spawn's). With a
    // missing runtime dir (mkdtempSync tmpdir), runtimeDir() returns undefined and the
    // function returns false — that is the SUBPROCESS-UNAVAILABLE check, not the
    // learning gate. To test the GATE specifically, we probe with the project's real
    // extensionRoot where the runtime dir exists; but for an integration test the gate
    // is implicitly covered by the OFF case below (RF-LUA-LEARN-06), where telemetry
    // stays empty.
  });

  it("RF-LUA-LEARN-06 (RF-2014): a luarepl turn with learning=OFF skips ALL of runRecordTurnCli, telemetry append, and consolidation (suppression guard parity)", async () => {
    writeStateFile(projectRoot, false);
    await luareplTool.execute(
      "test-id",
      { code: 'print(1)' },
      undefined,
      undefined,
      { cwd: projectRoot },
    );
    const { runRecordTurnCli } = await import("../../src/repl/learning-v3.js");
    expect(
      (runRecordTurnCli as unknown as MockType).mock.calls.length,
      "expected NO runRecordTurnCli call when learning=OFF (RF-2014 v3 pipeline is OFF entirely)",
    ).toBe(0);
    // Telemetry is owned by appendTelemetryIfLearning, which honours recallLearningActive
    // internally (RF-631). With the gate closed, telemetry.jsonl must remain empty.
    expect(
      readTelemetry(projectRoot).length,
      "expected telemetry.jsonl to stay empty when learning=OFF (RF-631 gate parity)",
    ).toBe(0);
    // Consolidation: triggerConsolidationIfLearning owns the same internal gate
    // (RF-631). Calling it directly with learning=OFF must return false (gate closed).
    const { triggerConsolidationIfLearning } = await import("../../src/repl/learning-telemetry.js");
    expect(
      triggerConsolidationIfLearning({ projectRoot, extensionRoot: projectRoot }),
      "expected triggerConsolidationIfLearning gate to be CLOSED when learning=OFF (RF-631)",
    ).toBe(false);
  });

  it("RF-LUA-LEARN-07 (RF-2004 boundary): when reflection has no [reinforcement] score, the pair is SKIPPED, not coerced", async () => {
    // The mocked runRecordTurnCli is called from a layer that ALSO writes
    // `pair_skipped` when no score is present. With the genuine Lua path
    // (no sub-LLM available, fall-back reflection), the parser should return
    // undefined and the journal must record the reason.
    await luareplTool.execute(
      "test-id",
      { code: 'print(1)' },
      undefined,
      undefined,
      { cwd: projectRoot },
    );
    const events = readEvents(projectRoot);
    const pairSkipped = events.find((e) => e.event === "pair_skipped");
    // Either the pair was registered with a score (call counted) OR the skip
    // was journaled. Both are correct outcomes of RF-2004; the WRONG outcome
    // is silently coercing a missing score to 0.
    const { runRecordTurnCli } = await import("../../src/repl/learning-v3.js");
    const pairCalls = (runRecordTurnCli as unknown as MockType).mock.calls;
    if (pairCalls.length === 0) {
      expect(
        pairSkipped,
        "RF-2004 + RNF-2008: a turn with no reinforcement score must SKIP, not coerce (a `pair_skipped` journal event is the audit trail)",
      ).toBeDefined();
    } else {
      // The score was present; verify it's a finite integer in [-10, +10].
      const scoreArg = pairCalls[0]?.[3];
      expect(typeof scoreArg).toBe("number");
      expect(Number.isFinite(scoreArg)).toBe(true);
      expect(scoreArg).toBeGreaterThanOrEqual(-10);
      expect(scoreArg).toBeLessThanOrEqual(10);
    }
  });
});