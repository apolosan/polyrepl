// tests/unit/repl/narrative-section-isolation.test.ts
//
// RF-NARR-ISO-01: the narrative sections are INDEPENDENT consumers of the
// sub-LLM. The [CONTEXT] chain (specific -> merge) and the post-script
// [REFLECTION] verdict (stage B) run CONCURRENTLY — the verdict is KICKED
// BEFORE the context chain is awaited, so a pending context can never delay
// the [reinforcement] score that feeds the learning tuples, and the published
// [REFLECTION] carries BOTH halves (stage A prose + stage B verdict).
import { afterEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import {
  runLearnerPipeline,
  resetLearnerPipelineForTests,
} from "../../../src/repl/learner-pipeline.js";
import type { PreScriptNarrative } from "../../../src/repl/learner-pipeline.js";
import { createNarrativeDeadline } from "../../../src/repl/narrative-deadline.js";
import { journalPathFor } from "../../../src/repl/journal.js";
import { generateReflectionStageA } from "../../../src/repl/reflection-stages.js";
import { rememberReflectionActive } from "../../../src/repl/reflection-flag.js";
import {
  baseInput,
  makeClock,
  makeFakeQuery,
  makeTimers,
  tmpRoot,
  flush,
  SPECIFIC,
  MERGE,
  REFLECTION_SCORED,
} from "../narrative-harness.js";

const STAGE_INPUT = {
  input: "x",
  output: "",
  ok: true,
  stateKeys: [],
  durationMs: 0,
  scriptBytes: 1,
  outputBytes: 0,
  dumpOk: true,
};

const roots: string[] = [];
afterEach(() => {
  resetLearnerPipelineForTests();
  for (const r of roots.splice(0)) fs.rmSync(r, { recursive: true, force: true });
});

function preHandle(
  root: string,
  clock: ReturnType<typeof makeClock>,
  timers: ReturnType<typeof makeTimers>,
): PreScriptNarrative {
  return {
    deadline: createNarrativeDeadline({
      totalMs: 60_000,
      now: clock.now,
      setTimeoutFn: timers.setTimeoutFn,
      clearTimeoutFn: timers.clearTimeoutFn,
    }),
    learningActive: false,
    reflectionActive: true,
    effectiveBudgetMs: 60_000,
    turnEntryMs: 0,
    narrativeStartMs: 0,
    preScriptMaxCapMs: 26_000,
    turnId: "t-iso",
    configuredMs: 60_000,
    ceilingMs: 60_000,
    journalPath: journalPathFor(root),
    stageATask: generateReflectionStageA(
      STAGE_INPUT,
      () => Promise.resolve(REFLECTION_SCORED),
      "lua",
    ),
  } as PreScriptNarrative;
}

describe("RF-NARR-ISO-01: the context chain never gates the reflection verdict", () => {
  it("the stage B verdict is kicked while the [CONTEXT] chain is still pending", async () => {
    const root = tmpRoot("polyrepl-narr-iso-");
    roots.push(root);
    rememberReflectionActive(true, root);
    const clock = makeClock();
    const timers = makeTimers();
    const fake = makeFakeQuery(clock.clock);
    // specific / merge / reflection stay PENDING: the test controls the release order.
    const runP = runLearnerPipeline(
      baseInput(root, clock.clock, timers, {
        llmQuery: fake.query,
        preNarrative: preHandle(root, clock, timers),
        // D29: the merge call only starts when a previous general exists —
        // seed one so the full specific -> merge chain runs.
        readContext: async () => ({
          general: "prev general body",
          specific: "prev specific body",
          turn: 1,
          updated_at: "2026-01-01T00:00:00.000Z",
        }),
      }),
    );
    await flush();
    // The context chain started (specific query in flight)...
    expect(fake.starts).toContain("specific@0");
    // ...and it is STILL pending...
    expect(fake.ends).not.toContain("specific@0");
    // ...while the reflection verdict was ALREADY kicked (concurrency, D7).
    expect(fake.kinds()).toContain("reflection");
    // The learner is off: no situation call exists at all (section isolation).
    expect(fake.kinds()).not.toContain("situation");

    fake.release("specific", SPECIFIC);
    await flush();
    fake.release("merge", MERGE);
    await flush();
    fake.release("reflection", REFLECTION_SCORED);
    await flush();
    const result = await runP;
    // The published [REFLECTION] carries BOTH halves: the stage A prose...
    expect(result.reflection).toContain("greeting");
    // ...and the stage B [reinforcement] verdict.
    expect(result.reflection).toContain("[score:+7]");
    // All three sections were served by the ONE seam (isolation, not duplication).
    expect(fake.ends.map((e) => e.split("@")[0])).toEqual(
      expect.arrayContaining(["specific", "merge", "reflection"]),
    );
  });
});
