// tests/unit/learner-pipeline-latency.test.ts
//
// RF-NARR-DEADLINE / RF-LP-93 / RF-72..RF-76 / RNF-22..RNF-23 + jev D25 / D29 /
// D30 / D33 / D44: narrative orchestration latency battery.
//
// The narrative phase used to make 3-4 SEQUENTIAL sub-LLM round trips
// ([CONTEXT] specific -> general -> [SITUATION] -> [REFLECTION], ~18-20 s per
// turn at p50 5.2 s / p90 20.2 s per call). The ruled graph is:
//
//   [CONTEXT] specific -> general -> ([SITUATION] -> [RECOMMENDED_ACTIONS])
//   IN PARALLEL WITH [REFLECTION] (+ Jev scoring inside the reflection branch)
//
// under ONE shared non-resetting deadline per turn with an adaptive budget.
// Every test uses a fake modelRegistry-free query (injectable), an injectable
// clock and injectable timers — no real sleeps, no real sub-LLM, no python.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  runLearnerPipeline,
  resetLearnerPipelineForTests,
  JEV_CAP_MS,
  type LearnerPipelineInput,
} from "../../src/repl/learner-pipeline.js";
import { rememberLearningActive } from "../../src/repl/learning-flag.js";
import { SITUATION_EMPTY_ENV_NOTICE } from "../../src/repl/situation.js";
import { parseReinforcementScore } from "../../src/repl/learning-v3.js";
import type { LearnerChannelResult } from "../../src/repl/learner-channel.js";

const SPECIFIC = "The agent printed a greeting to the output.";
const MERGE = "Earlier turns prepared the workspace. The agent printed a greeting.";
const SITUATION_TEXT = "The working copy is clean and the previous turn succeeded.";
const REFLECTION_SCORED =
  "1. [what] What was done? The agent printed a greeting.\n" +
  "2. [reinforcement] Steady progress on the task. [score:+7]";

const ENV_ENABLE = "POLYREPL_JEV_ALL";

function makeClock(start = 0) {
  const c = { t: start };
  return {
    clock: c,
    now: () => c.t,
    advance: (ms: number) => {
      c.t += ms;
    },
  };
}

function makeTimers() {
  const pending: Array<{ fn: () => void; ms: number; cleared: boolean }> = [];
  return {
    pending,
    setTimeoutFn: (fn: () => void, ms: number) => {
      const h = { fn, ms, cleared: false };
      pending.push(h);
      return h;
    },
    clearTimeoutFn: (h: unknown) => {
      (h as { cleared: boolean }).cleared = true;
    },
    /** Fire every pending timer with the given delay (manual clock — deterministic). */
    fireMs: (ms: number) => {
      for (const h of pending) {
        if (!h.cleared && h.ms === ms) {
          h.cleared = true;
          h.fn();
        }
      }
    },
  };
}

type Canned = string | Error | (() => string);

function kindOf(prompt: string): string {
  if (prompt.includes("SITUATION CAPTURE")) return "situation";
  if (prompt.includes("PREVIOUS GENERAL")) return "merge";
  if (prompt.includes("ACTION EVIDENCE")) return "specific";
  return "reflection";
}

/** Controllable fake sub-LLM: canned values resolve at once, "pend" waits for release. */
function makeFakeQuery(clock: { t: number }) {
  const starts: string[] = [];
  const ends: string[] = [];
  const canned = new Map<string, Canned | "pend">();
  const releasers = new Map<string, Array<(v: string) => void>>();
  const query = (prompt: string): Promise<string> => {
    const kind = kindOf(prompt);
    starts.push(`${kind}@${clock.t}`);
    const c = canned.get(kind);
    if (c instanceof Error) {
      ends.push(`${kind}@${clock.t}`);
      return Promise.reject(c);
    }
    if (typeof c === "function") {
      const v = c();
      ends.push(`${kind}@${clock.t}`);
      return Promise.resolve(v);
    }
    if (typeof c === "string") {
      ends.push(`${kind}@${clock.t}`);
      return Promise.resolve(c);
    }
    return new Promise<string>((resolve) => {
      const arr = releasers.get(kind) ?? [];
      arr.push((v: string) => {
        ends.push(`${kind}@${clock.t}`);
        resolve(v);
      });
      releasers.set(kind, arr);
    });
  };
  return {
    query,
    starts,
    ends,
    canned,
    kinds: () => starts.map((s) => s.split("@")[0] as string),
    release: (kind: string, v: string) => {
      const arr = releasers.get(kind) ?? [];
      releasers.set(kind, []);
      for (const r of arr) r(v);
    },
  };
}

function makeWrites() {
  const calls: unknown[] = [];
  return {
    calls,
    fn: async (s: unknown) => {
      calls.push(s);
    },
  };
}

function tmpRoot(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function baseInput(
  tmp: string,
  clock: { t: number },
  timers: ReturnType<typeof makeTimers>,
  overrides: Partial<LearnerPipelineInput> = {},
): LearnerPipelineInput {
  return {
    projectRoot: tmp,
    language: "lua",
    code: "print('hi')",
    ok: true,
    durationMs: 5,
    rawOutput: "hi\n",
    stateKeys: [],
    dumpOk: true,
    ctx: {},
    now: () => clock.t,
    setTimeoutFn: timers.setTimeoutFn,
    clearTimeoutFn: timers.clearTimeoutFn,
    turnEntryMs: clock.t,
    narrativeTotalMs: 12_000,
    jevKernel: null,
    readContext: async () => null,
    writeContext: async () => {},
    ...overrides,
  };
}

/** Drain microtasks without touching any timer (all deadline timers are fake). */
async function flush(rounds = 10): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await new Promise((r) => setImmediate(r));
  }
}

let savedJev: string | undefined;

beforeEach(() => {
  savedJev = process.env[ENV_ENABLE];
  delete process.env[ENV_ENABLE];
  resetLearnerPipelineForTests();
});

afterEach(() => {
  if (savedJev === undefined) delete process.env[ENV_ENABLE];
  else process.env[ENV_ENABLE] = savedJev;
});

describe("RF-NARR-DEADLINE D25: reflection runs in parallel with the context chain", () => {
  it("reflection starts before the context chain finishes", async () => {
    const tmp = tmpRoot("narr-par-");
    // RF-NARR-REG §5.5: the learner ships ON; this battery exercises the
    // narrative graph only, so the learner is turned OFF explicitly.
    rememberLearningActive(false, tmp);
    try {
      const c = makeClock();
      const timers = makeTimers();
      const fake = makeFakeQuery(c.clock);
      fake.canned.set("reflection", REFLECTION_SCORED);
      const writes = makeWrites();
      const p = runLearnerPipeline(
        baseInput(tmp, c.clock, timers, {
          llmQuery: fake.query,
          writeContext: writes.fn,
        }),
      );
      await flush();
      expect(fake.kinds()).toContain("specific");
      expect(fake.kinds()).toContain("reflection");
      expect(fake.ends.map((e) => e.split("@")[0])).not.toContain("specific");
      fake.release("specific", SPECIFIC);
      const result = await p;
      expect(result.contextGeneral).toBe(SPECIFIC);
      expect(result.reflection).toContain("[score:+7]");
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("dependent stages still wait: merge starts only after specific resolves", async () => {
    const tmp = tmpRoot("narr-seq-");
    rememberLearningActive(false, tmp);
    try {
      const c = makeClock();
      const timers = makeTimers();
      const fake = makeFakeQuery(c.clock);
      fake.canned.set("specific", SPECIFIC);
      fake.canned.set("merge", MERGE);
      fake.canned.set("reflection", REFLECTION_SCORED);
      const writes = makeWrites();
      const result = await runLearnerPipeline(
        baseInput(tmp, c.clock, timers, {
          llmQuery: fake.query,
          writeContext: writes.fn,
          readContext: async () => ({ general: "OLD GENERAL", turn: 2 }),
        }),
      );
      expect(fake.kinds()).toContain("specific");
      expect(fake.kinds()).toContain("merge");
      expect(fake.kinds()).toContain("reflection");
      const endSpecific = fake.ends.findIndex((s) => s.startsWith("specific"));
      const startMerge = fake.starts.findIndex((s) => s.startsWith("merge"));
      expect(endSpecific).toBeGreaterThanOrEqual(0);
      expect(startMerge).toBeGreaterThan(endSpecific);
      expect(result.contextGeneral).toBe(MERGE);
      expect((writes.calls[0] as { general: string; turn: number }).turn).toBe(3);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

/** Hermetic refresh channel: resolves at once so no real learner CLI ever spawns. */
function makeResolvingChannel(): { request: () => Promise<LearnerChannelResult> } {
  return {
    request: async () => ({ ok: true as const, result: {} }),
  };
}

describe("RF-NARR-DEADLINE D44: the situation call is skipped only when both env and context are empty", () => {
  it("env body empty AND rolling context empty: no situation call, documented notice reported", async () => {
    const tmp = tmpRoot("narr-env-both-empty-");
    try {
      rememberLearningActive(true, tmp);
      const c = makeClock();
      const timers = makeTimers();
      const fake = makeFakeQuery(c.clock);
      // The specific analysis fails and there is no previous general: no
      // rolling context exists, so with an empty env body the call is skipped.
      fake.canned.set("specific", new Error("boom"));
      fake.canned.set("reflection", REFLECTION_SCORED);
      fake.canned.set("situation", SITUATION_TEXT);
      const result = await runLearnerPipeline(
        baseInput(tmp, c.clock, timers, { llmQuery: fake.query }),
      );
      expect(fake.kinds()).not.toContain("situation");
      expect(result.situationSection).toBe(SITUATION_EMPTY_ENV_NOTICE);
      expect(result.learningSections.situation).toBe(SITUATION_EMPTY_ENV_NOTICE);
      expect(result.learningSections.recommendedActions).toBeUndefined();
      expect(result.situationFresh).toBeUndefined();
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("env body empty BUT rolling context present: the situation call runs with the rolling context", async () => {
    const tmp = tmpRoot("narr-env-empty-ctx-");
    try {
      rememberLearningActive(true, tmp);
      const c = makeClock();
      const timers = makeTimers();
      const fake = makeFakeQuery(c.clock);
      fake.canned.set("specific", SPECIFIC);
      fake.canned.set("reflection", REFLECTION_SCORED);
      fake.canned.set("situation", SITUATION_TEXT);
      const seen: string[] = [];
      const result = await runLearnerPipeline(
        baseInput(tmp, c.clock, timers, {
          llmQuery: (prompt: string) => {
            seen.push(prompt);
            return fake.query(prompt);
          },
          learnerPython: { pythonBin: "/nonexistent-python", argvPrefix: [] },
          recommendChannel: makeResolvingChannel(),
        }),
      );
      const situationPrompt = seen.find((p) => p.includes("SITUATION CAPTURE"));
      expect(situationPrompt).toBeDefined();
      expect(situationPrompt ?? "").toContain("Rolling context so far:");
      expect(situationPrompt ?? "").toContain(SPECIFIC);
      expect(fake.kinds()).toContain("situation");
      expect(result.situationSection).toBe(SITUATION_TEXT);
      expect(result.situationFresh).toBe(SITUATION_TEXT);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("env body present: the situation call runs", async () => {
    const tmp = tmpRoot("narr-env-present-");
    try {
      rememberLearningActive(true, tmp);
      const c = makeClock();
      const timers = makeTimers();
      const fake = makeFakeQuery(c.clock);
      fake.canned.set("specific", SPECIFIC);
      fake.canned.set("reflection", REFLECTION_SCORED);
      fake.canned.set("situation", SITUATION_TEXT);
      const result = await runLearnerPipeline(
        baseInput(tmp, c.clock, timers, {
          llmQuery: fake.query,
          envBody: "runtime facts: node 22",
          learnerPython: { pythonBin: "/nonexistent-python", argvPrefix: [] },
          recommendChannel: makeResolvingChannel(),
        }),
      );
      expect(fake.kinds()).toContain("situation");
      expect(result.situationSection).toBe(SITUATION_TEXT);
      expect(result.situationFresh).toBe(SITUATION_TEXT);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("RF-NARR-DEADLINE D29 + RNF-23: context call count follows previous-general presence", () => {
  it("no previous general: exactly one context call and the general equals the specific", async () => {
    const tmp = tmpRoot("narr-ctx1-");
    rememberLearningActive(false, tmp);
    try {
      const c = makeClock();
      const timers = makeTimers();
      const fake = makeFakeQuery(c.clock);
      fake.canned.set("specific", SPECIFIC);
      fake.canned.set("reflection", REFLECTION_SCORED);
      const writes = makeWrites();
      const result = await runLearnerPipeline(
        baseInput(tmp, c.clock, timers, {
          llmQuery: fake.query,
          writeContext: writes.fn,
          readContext: async () => null,
        }),
      );
      expect(fake.kinds().filter((k) => k === "specific" || k === "merge")).toEqual(["specific"]);
      expect(writes.calls).toHaveLength(1);
      expect((writes.calls[0] as { general: string; turn: number }).general).toBe(SPECIFIC);
      expect((writes.calls[0] as { general: string; turn: number }).turn).toBe(1);
      expect(result.contextGeneral).toBe(SPECIFIC);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("previous general present: exactly two context calls and the merge wins", async () => {
    const tmp = tmpRoot("narr-ctx2-");
    rememberLearningActive(false, tmp);
    try {
      const c = makeClock();
      const timers = makeTimers();
      const fake = makeFakeQuery(c.clock);
      fake.canned.set("specific", SPECIFIC);
      fake.canned.set("merge", MERGE);
      fake.canned.set("reflection", REFLECTION_SCORED);
      const writes = makeWrites();
      const result = await runLearnerPipeline(
        baseInput(tmp, c.clock, timers, {
          llmQuery: fake.query,
          writeContext: writes.fn,
          readContext: async () => ({ general: "OLD GENERAL", turn: 4 }),
        }),
      );
      expect(fake.kinds().filter((k) => k === "specific" || k === "merge")).toEqual(["specific", "merge"]);
      expect((writes.calls[0] as { general: string; turn: number }).general).toBe(MERGE);
      expect((writes.calls[0] as { general: string; turn: number }).turn).toBe(5);
      expect(result.contextGeneral).toBe(MERGE);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("a failed specific never becomes a valid general", async () => {
    const tmp = tmpRoot("narr-ctxf-");
    rememberLearningActive(false, tmp);
    try {
      const c = makeClock();
      const timers = makeTimers();
      const fake = makeFakeQuery(c.clock);
      fake.canned.set("specific", new Error("boom"));
      fake.canned.set("reflection", REFLECTION_SCORED);
      const writes = makeWrites();
      const result = await runLearnerPipeline(
        baseInput(tmp, c.clock, timers, {
          llmQuery: fake.query,
          writeContext: writes.fn,
          readContext: async () => ({ general: "OLD GENERAL", turn: 2 }),
        }),
      );
      expect(writes.calls).toHaveLength(0);
      expect(result.contextGeneral).toBe("OLD GENERAL");
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("RF-NARR-DEADLINE D30: the 1,000 ms caps for recommendations and Jev", () => {
  it("a stalled recommendations refresh does not block the turn and the section is omitted", async () => {
    const tmp = tmpRoot("narr-rec-");
    try {
      rememberLearningActive(true, tmp);
      const c = makeClock();
      const timers = makeTimers();
      const fake = makeFakeQuery(c.clock);
      fake.canned.set("specific", SPECIFIC);
      fake.canned.set("reflection", REFLECTION_SCORED);
      fake.canned.set("situation", SITUATION_TEXT);
      const stalledChannel = {
        request: (): Promise<LearnerChannelResult> => new Promise<LearnerChannelResult>(() => {}),
      };
      const result = await (async () => {
        const p = runLearnerPipeline(
          baseInput(tmp, c.clock, timers, {
            llmQuery: fake.query,
            envBody: "runtime facts: node 22",
            learnerPython: { pythonBin: "/nonexistent-python", argvPrefix: [] },
            recommendChannel: stalledChannel,
          }),
        );
        await flush();
        // D50 (RF-NARR-REG): the refresh runs in the BACKGROUND — the turn never
        // awaits it, so there is no awaited cap to fire. RECOMMEND_CAP_MS belonged
        // to the D30 design and is no longer produced by the pipeline.
        return p;
      })();
      expect(result.situationSection).toBe(SITUATION_TEXT);
      expect(result.learningSections.recommendedActions).toBeUndefined();
      expect(result.reflection).toContain("[score:+7]");
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("a stalled Jev score falls back to the LLM score; the late score never lands", async () => {
    const tmp = tmpRoot("narr-jev-");
    rememberLearningActive(false, tmp);
    const saved = process.env[ENV_ENABLE];
    process.env[ENV_ENABLE] = "1";
    try {
      const c = makeClock();
      const timers = makeTimers();
      const fake = makeFakeQuery(c.clock);
      fake.canned.set("specific", SPECIFIC);
      fake.canned.set("reflection", REFLECTION_SCORED);
      let resolveJev: ((v: { score: number | null; reason?: string }) => void) | undefined;
      const jevScoreProvider = {
        scoreReflection: () =>
          new Promise<{ score: number | null; reason?: string }>((resolve) => {
            resolveJev = resolve;
          }),
      };
      const p = runLearnerPipeline(
        baseInput(tmp, c.clock, timers, {
          llmQuery: fake.query,
          jevScoreProvider,
        }),
      );
      await flush();
      expect(timers.pending.some((h) => !h.cleared && h.ms === JEV_CAP_MS)).toBe(true);
      timers.fireMs(JEV_CAP_MS);
      resolveJev?.({ score: 9 });
      const result = await p;
      expect(parseReinforcementScore(result.reflection)).toBe(7);
    } finally {
      if (saved === undefined) delete process.env[ENV_ENABLE];
      else process.env[ENV_ENABLE] = saved;
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("RF-NARR-DEADLINE D33: expiry stops calls and writes, degradation never throws", () => {
  it("mid-flight expiry: merge never starts and no post-expiry write happens", async () => {
    const tmp = tmpRoot("narr-exp-");
    try {
      const c = makeClock();
      const timers = makeTimers();
      const fake = makeFakeQuery(c.clock);
      fake.canned.set("specific", () => {
        c.advance(20_000);
        return SPECIFIC;
      });
      fake.canned.set("merge", MERGE);
      fake.canned.set("reflection", REFLECTION_SCORED);
      const writes = makeWrites();
      const result = await runLearnerPipeline(
        baseInput(tmp, c.clock, timers, {
          llmQuery: fake.query,
          writeContext: writes.fn,
          readContext: async () => ({ general: "OLD GENERAL", turn: 2 }),
        }),
      );
      expect(fake.kinds()).not.toContain("merge");
      expect(writes.calls).toHaveLength(0);
      expect(result.contextGeneral).toBe(SPECIFIC);
      expect(result.contextSection).toBe(SPECIFIC);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("fully expired turn: no sub-LLM call starts, files stay untouched, result still resolves", async () => {
    const tmp = tmpRoot("narr-zero-");
    try {
      rememberLearningActive(true, tmp);
      const c = makeClock(60_000);
      const timers = makeTimers();
      const fake = makeFakeQuery(c.clock);
      fake.canned.set("specific", SPECIFIC);
      fake.canned.set("reflection", REFLECTION_SCORED);
      fake.canned.set("situation", SITUATION_TEXT);
      const writes = makeWrites();
      const result = await runLearnerPipeline(
        baseInput(tmp, c.clock, timers, {
          llmQuery: fake.query,
          writeContext: writes.fn,
          turnEntryMs: 0,
          envBody: "runtime facts: node 22",
        }),
      );
      expect(result.narrativeBudgetMs).toBe(0);
      expect(fake.starts).toHaveLength(0);
      expect(writes.calls).toHaveLength(0);
      expect(fs.existsSync(path.join(tmp, ".agent", "learning", "situation.json"))).toBe(false);
      expect((result.reflection ?? "").length).toBeGreaterThan(0);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("adaptive budget is min(configured, 60000 - elapsed - 500)", async () => {
    const mk = async (elapsed: number, configured: number): Promise<number> => {
      const tmp = tmpRoot("narr-bud-");
      rememberLearningActive(false, tmp);
      try {
        const c = makeClock(elapsed);
        const timers = makeTimers();
        const fake = makeFakeQuery(c.clock);
        fake.canned.set("specific", SPECIFIC);
        fake.canned.set("reflection", REFLECTION_SCORED);
        const result = await runLearnerPipeline(
          baseInput(tmp, c.clock, timers, {
            llmQuery: fake.query,
            turnEntryMs: 0,
            narrativeTotalMs: configured,
          }),
        );
        return result.narrativeBudgetMs;
      } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
      }
    };
    expect(await mk(0, 3_000)).toBe(3_000);
    expect(await mk(14_000, 12_000)).toBe(12_000);
    expect(await mk(55_000, 12_000)).toBe(4_500);
    expect(await mk(60_000, 12_000)).toBe(0);
  });
});
