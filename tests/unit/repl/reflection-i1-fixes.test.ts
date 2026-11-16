// tests/unit/repl/reflection-i1-fixes.test.ts
//
// I1 of docs/5W2H_SUBSECTION_OPTIMIZATION.html:
//   RF-3112  the [REFLECTION] action line names the REAL backend (the split path hardcoded "lua");
//   RF-3113  the stage A prompt never orders "American English only" when a non-English UI locale is
//            active (Restriction 13 carve-out: reflection prose follows __polyrepl_ui_locale__);
//   RF-3114  the stage B verdict lease is 20 s (owner decision D1): the 8 s cap aborted real verdicts
//            (journal 2026-11-16: three aborts at 8 001 ms on hy4-flash-free).
import { afterEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import {
  STAGE_B_LEASE_MS,
  postChainBudgetMs,
  runLearnerPipeline,
  resetLearnerPipelineForTests,
} from "../../../src/repl/learner-pipeline.js";
import type { PreScriptNarrative } from "../../../src/repl/learner-pipeline.js";
import { createNarrativeDeadline } from "../../../src/repl/narrative-deadline.js";
import { journalPathFor } from "../../../src/repl/journal.js";
import { parseReinforcementScore } from "../../../src/repl/learning-v3.js";
import {
  buildStageAPrompt,
  generateReflectionStageA,
  mergeReflectionStages,
} from "../../../src/repl/reflection-stages.js";
import { formatReflection } from "../../../src/repl/reflection.js";
import { rememberReflectionActive } from "../../../src/repl/reflection-flag.js";
import { baseInput, flush, makeClock, makeTimers, tmpRoot } from "../narrative-harness.js";

const EVIDENCE = { input: "x = 1", output: "", ok: true, stateKeys: [], durationMs: 3, scriptBytes: 5, outputBytes: 0, dumpOk: true };
const PROSE = "1. [what] What value does x receive?";
const VERDICT = "1. [reinforcement] x was assigned as intended. [score:+5]";
const roots: string[] = [];
afterEach(() => {
  resetLearnerPipelineForTests();
  for (const r of roots.splice(0)) fs.rmSync(r, { recursive: true, force: true });
});

const LANGS = ["lua", "python", "js", "julia", "lisp", "shell"] as const;

describe("RF-3112 the action line names the real backend", () => {
  it.each(LANGS)("RF-3112: a %s turn renders `action: %s script`", (language) => {
    const merged = mergeReflectionStages(
      { analysis: PROSE, llmUsed: true },
      { reinforcementLine: VERDICT, llmUsed: true },
      EVIDENCE,
      undefined,
      language,
    );
    expect(formatReflection(merged)).toContain(`action: ${language} script → ok`);
  });

  it("RF-3112: the degraded path (stage A failed) names the real backend too", () => {
    const merged = mergeReflectionStages(
      { analysis: "", llmUsed: false, cause: "provider" },
      { llmUsed: false, cause: "provider" },
      EVIDENCE,
      undefined,
      "python",
    );
    expect(formatReflection(merged)).toContain("action: python script");
    expect(formatReflection(merged)).not.toContain("lua script");
  });

  it("RF-3112: the production pipeline passes its language through", async () => {
    const { result } = await pipelineTurn({ language: "python", stageB: Promise.resolve(VERDICT) });
    expect(result.reflection).toContain("action: python script");
  });
});

describe("RF-3113 the stage A prompt follows the UI locale", () => {
  it("RF-3113: pt-br never asks for American English and keeps the localized markers", () => {
    const prompt = buildStageAPrompt(EVIDENCE, "js", "pt-br");
    expect(prompt).not.toMatch(/American English only/);
    expect(prompt).toMatch(/\[o que\]/i);
  });

  it.each([[undefined], ["en-us" as const]])("RF-3113 (regression): locale %s keeps the American English instruction", (locale) => {
    expect(buildStageAPrompt(EVIDENCE, "js", locale)).toMatch(/American English only/);
  });
});

describe("RF-3114 the stage B verdict lease is 20 s", () => {
  it("RF-3114: the lease constant and the post-script chain reserve follow it", () => {
    expect(STAGE_B_LEASE_MS).toBe(20_000);
    expect(postChainBudgetMs(60_000)).toBe(40_000);
    expect(postChainBudgetMs(20_000)).toBe(0);
  });

  it("RF-3114: a verdict still running at 8 s is NOT aborted and is published when it lands", async () => {
    let release!: (v: string) => void;
    const stageB = new Promise<string>((r) => { release = r; });
    const { result, timers } = await pipelineTurn({ stageB, fireBeforeRelease: [8_000] });
    void timers;
    void release;
    expect(parseReinforcementScore(result.reflection ?? "")).toBe(5);
  });

  it("RF-3114: the 20 s lease still bounds a verdict that never lands (typed cause, no score)", async () => {
    const stageB = new Promise<string>(() => {});
    const { result, outcomes } = await pipelineTurn({ stageB, fireBeforeRelease: [20_000], neverRelease: true });
    expect(parseReinforcementScore(result.reflection ?? "")).toBeUndefined();
    expect(outcomes[0]).toMatchObject({ verdict: "missing", verdictCause: "budget" });
  });
});

async function pipelineTurn(opts: {
  language?: (typeof LANGS)[number];
  stageB: Promise<string>;
  fireBeforeRelease?: number[];
  neverRelease?: boolean;
}) {
  const root = tmpRoot("polyrepl-refl-i1-");
  roots.push(root);
  rememberReflectionActive(true, root);
  const clock = makeClock();
  const timers = makeTimers();
  let releaseB: ((v: string) => void) | undefined;
  const gatedB = new Promise<string>((resolve, reject) => {
    releaseB = resolve;
    opts.stageB.then(resolve, reject);
  });
  const pre = {
    deadline: createNarrativeDeadline({ totalMs: 60_000, now: clock.now, setTimeoutFn: timers.setTimeoutFn, clearTimeoutFn: timers.clearTimeoutFn }),
    learningActive: false,
    reflectionActive: true,
    effectiveBudgetMs: 60_000,
    turnEntryMs: 0,
    narrativeStartMs: 0,
    preScriptMaxCapMs: 26_000,
    turnId: "t-i1",
    configuredMs: 60_000,
    ceilingMs: 60_000,
    journalPath: journalPathFor(root),
    stageATask: generateReflectionStageA(EVIDENCE, () => Promise.resolve(PROSE), opts.language ?? "lua"),
  } as PreScriptNarrative;
  const llmQuery = (prompt: string) =>
    prompt.includes("REINFORCEMENT VERDICT") ? gatedB : Promise.resolve("The agent assigned x.");
  const running = runLearnerPipeline(
    baseInput(root, clock.clock, timers, { llmQuery, preNarrative: pre, ...(opts.language ? { language: opts.language } : {}) }),
  );
  await flush(20);
  for (const ms of opts.fireBeforeRelease ?? []) {
    timers.fireMs(ms);
    await flush(20);
  }
  if (!opts.neverRelease) releaseB?.(VERDICT);
  const result = await running;
  const events = fs.readFileSync(journalPathFor(root), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  return { result, timers, outcomes: events.filter((e) => e.event === "reflection_outcome") };
}
