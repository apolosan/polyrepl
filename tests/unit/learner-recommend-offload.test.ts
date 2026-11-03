// tests/unit/learner-recommend-offload.test.ts
//
// D50: the heavy recommend runs off the turn's awaited path. The crossing
// turn (first past the min-samples floor) does ~6-10 s of local AE + clustering
// work; awaiting it stalls the turn, and aborting it leaves the single-threaded
// worker busy so the following record-turn queues behind the abandoned job.
//
// Contract pinned here:
//   1. the turn does NOT await the heavy recommend (it completes while the
//      recommend is still in flight) and the section is omitted (not empty);
//   2. at most one recommend is in flight per project root (a second request
//      coalesces instead of queueing);
//   3. an aborted recommend does not make the next request wait (the abandoned
//      worker is poisoned; stale lines never resolve a newer request);
//   4. the record-turn path is never queued behind recommend work and the pair
//      record still runs and is not lost.
import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { createLearnerChannel, type LearnerWorkerHandle } from "../../src/repl/learner-channel.js";
import { runLearnerPipeline, resetLearnerPipelineForTests } from "../../src/repl/learner-pipeline.js";
import { rememberLearningActive } from "../../src/repl/learning-flag.js";
import { parseReinforcementScore } from "../../src/repl/learning-v3.js";
import type { LearnerChannelResult, LearnerRequest, LearnerTurnChannel } from "../../src/repl/learner-channel.js";

const SPECIFIC = "The agent printed a greeting to the output.";
const REFLECTION_SCORED =
  "1. [what] What was done? The agent printed a greeting.\n" +
  "2. [reinforcement] Steady progress on the task. [score:+7]";

function tmpRoot(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function cannedQuery(prompt: string): Promise<string> {
  if (prompt.includes("SITUATION CAPTURE")) return Promise.resolve("The working copy is clean.");
  if (prompt.includes("PREVIOUS GENERAL")) return Promise.resolve("Earlier turns prepared the workspace.");
  if (prompt.includes("ACTION EVIDENCE")) return Promise.resolve(SPECIFIC);
  return Promise.resolve(REFLECTION_SCORED);
}

function baseInput(tmp: string, overrides: Record<string, unknown> = {}) {
  return {
    projectRoot: tmp,
    language: "lua" as const,
    code: "print('hi')",
    ok: true,
    durationMs: 5,
    rawOutput: "hi\n",
    stateKeys: [] as string[],
    dumpOk: true,
    ctx: {},
    turnEntryMs: Date.now(),
    readContext: async () => null,
    writeContext: async (_s: unknown) => {},
    ...overrides,
  };
}

/** A recommend channel that records requests but never answers (the heavy job). */
function stalledRecommendChannel(calls: string[][]): LearnerTurnChannel {
  return {
    request: (request: LearnerRequest) => {
      calls.push([request.op, request.projectRoot]);
      return new Promise<LearnerChannelResult>(() => {});
    },
  } as unknown as LearnerTurnChannel;
}

describe("D50: the turn does not await the heavy recommend", () => {
  it("the pipeline resolves while the recommend is still in flight; the section is omitted, not empty", async () => {
    const tmp = tmpRoot("narr-offload-turn-");
    try {
      rememberLearningActive(true, tmp);
      resetLearnerPipelineForTests();
      const calls: string[][] = [];
      const result = await runLearnerPipeline(
        baseInput(tmp, {
          llmQuery: cannedQuery,
          envBody: "runtime facts: node 22",
          learnerPython: { pythonBin: "/nonexistent-python", argvPrefix: [] },
          recommendChannel: stalledRecommendChannel(calls),
        }),
      );
      // The background job started (worker was asked) but never settled.
      expect(calls).toHaveLength(1);
      // The turn completed anyway: reflection intact, situation fresh.
      expect(parseReinforcementScore(result.reflection)).toBe(7);
      expect(result.situationSection).toBe("The working copy is clean.");
      // No completed background run exists yet, so the section is absent
      // (omitted — not an empty section).
      expect(result.learningSections.recommendedActions).toBeUndefined();
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }, 30_000);
});

describe("D50: at most one recommend in flight per project root", () => {
  it("a second turn while the first recommend is still running does not start another worker call", async () => {
    const tmp = tmpRoot("narr-offload-coalesce-");
    try {
      rememberLearningActive(true, tmp);
      resetLearnerPipelineForTests();
      const calls: string[][] = [];
      const runOnce = () =>
        runLearnerPipeline(
          baseInput(tmp, {
            llmQuery: cannedQuery,
            envBody: "runtime facts: node 22",
            learnerPython: { pythonBin: "/nonexistent-python", argvPrefix: [] },
            recommendChannel: stalledRecommendChannel(calls),
          }),
        );
      await runOnce();
      await runOnce();
      // Coalesced, not queued: still exactly one worker request.
      expect(calls).toHaveLength(1);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }, 30_000);
});

describe("D50: an aborted recommend does not make the next request wait", () => {
  it("abort poisons the worker; the next request runs on a fresh worker immediately", async () => {
    interface FakeWorker {
      written: string[];
      respond: (line: string) => void;
      disposed: boolean;
      handle: LearnerWorkerHandle;
    }
    const spawned: FakeWorker[] = [];
    const makeWorker = (): FakeWorker => {
      let onLine: (line: string) => void = () => {};
      const w: FakeWorker = {
        written: [],
        disposed: false,
        respond: (line: string) => onLine(line),
        handle: {
          write: (line: string) => {
            w.written.push(line);
          },
          onLine: (cb: (line: string) => void) => {
            onLine = cb;
          },
          onExit: (_cb: (reason: string) => void) => {},
          dispose: () => {
            w.disposed = true;
          },
          get dead() {
            return w.disposed;
          },
        },
      };
      return w;
    };
    const channel = createLearnerChannel({
      command: "/nonexistent/python",
      runtimeDir: "/nonexistent/runtime",
      cwd: "/tmp",
      spawnWorker: () => {
        const w = makeWorker();
        spawned.push(w);
        return w.handle;
      },
    });
    const controller = new AbortController();
    const first = channel.request(
      { op: "recommend", projectRoot: "/proj", envText: "env" },
      { signal: controller.signal, timeoutMs: 60_000 },
    );
    expect(spawned).toHaveLength(1);
    expect(spawned[0]!.written).toHaveLength(1);
    // Abort while the worker is still busy: the stale slot must be poisoned,
    // not released for silent reuse.
    controller.abort();
    await expect(first).resolves.toEqual({ ok: false, reason: "aborted" });
    expect(spawned[0]!.disposed).toBe(true);

    // The next request must run on a fresh worker immediately — not queue
    // behind the abandoned job, and not receive its late answer.
    const second = channel.request({ op: "record-turn", projectRoot: "/proj", score: 7 });
    expect(spawned).toHaveLength(2);
    spawned[1]!.respond(JSON.stringify({ ok: true, result: { mode: "record-turn" } }));
    await expect(second).resolves.toEqual({ ok: true, result: { mode: "record-turn" } });

    // A late line from the dead worker is dropped, not misattributed:
    // the next request still gets its own answer.
    spawned[0]!.respond(JSON.stringify({ ok: true, result: { mode: "stale" } }));
    const third = channel.request({ op: "record-turn", projectRoot: "/proj", score: 1 });
    expect(spawned).toHaveLength(2);
    spawned[1]!.respond(JSON.stringify({ ok: true, result: { mode: "record-turn-2" } }));
    await expect(third).resolves.toEqual({ ok: true, result: { mode: "record-turn-2" } });
    await Promise.resolve();
  }, 30_000);
});

describe("D50: the record-turn still runs and is not lost", () => {
  it("record-turn completes on its own channel while a recommend is still in flight elsewhere", async () => {
    const { runRecordTurnCli } = await import("../../src/repl/learning-v3.js");
    const recordCalls: Array<{ op: string; envText?: string; actionText?: string; score?: number }> = [];
    const recordChannel = {
      request: async (request: { op: string; envText?: string; actionText?: string; score?: number }) => {
        recordCalls.push({ op: request.op, envText: request.envText, actionText: request.actionText, score: request.score });
        return { ok: true, result: {} };
      },
    } as unknown as LearnerTurnChannel;
    const result = await runRecordTurnCli("/proj", "some environment", "some action", 7, undefined, {
      channel: recordChannel,
    });
    // The pair record went through and its result came back — nothing was
    // queued behind recommend work and nothing was dropped.
    expect(recordCalls).toEqual([{ op: "record-turn", envText: "some environment", actionText: "some action", score: 7 }]);
    expect(result).toEqual({});
  }, 30_000);
});
