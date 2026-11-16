// tests/unit/repl/reflection-outcome-journal.test.ts
//
// RF-3111 (I0 of docs/5W2H_SUBSECTION_OPTIMIZATION.html): every turn that publishes a [REFLECTION]
// journals ONE `reflection_outcome` event describing BOTH halves — the stage A prose and the stage B
// [reinforcement] verdict — with the typed cause of each degraded half. `narrative_publish` carries one
// cause for the whole section, so it cannot tell a lost verdict from a lost prose.
import { afterEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import { runLearnerPipeline, resetLearnerPipelineForTests } from "../../../src/repl/learner-pipeline.js";
import type { PreScriptNarrative } from "../../../src/repl/learner-pipeline.js";
import { createNarrativeDeadline } from "../../../src/repl/narrative-deadline.js";
import { journalPathFor } from "../../../src/repl/journal.js";
import { generateReflectionStageA } from "../../../src/repl/reflection-stages.js";
import { rememberReflectionActive } from "../../../src/repl/reflection-flag.js";
import { baseInput, makeClock, makeTimers, tmpRoot } from "../narrative-harness.js";

const PROSE = "1. [what] Which greeting does the script print?\n2. [why] Why is stdout the target?";
const VERDICT = "1. [reinforcement] The greeting printed as intended. [score:+6]";
const EVIDENCE = { input: "print('hi')", output: "hi", ok: true, stateKeys: [], durationMs: 5, scriptBytes: 11, outputBytes: 3, dumpOk: true };

const roots: string[] = [];
afterEach(() => {
  resetLearnerPipelineForTests();
  for (const r of roots.splice(0)) fs.rmSync(r, { recursive: true, force: true });
});

type Reply = string | Error;
async function runTurn(stageA: Reply, stageB: Reply, opts: { reflection?: boolean } = {}) {
  const root = tmpRoot("polyrepl-refl-outcome-");
  roots.push(root);
  rememberReflectionActive(opts.reflection ?? true, root);
  const clock = makeClock();
  const timers = makeTimers();
  const answer = (r: Reply) => (r instanceof Error ? Promise.reject(r) : Promise.resolve(r));
  const pre = {
    deadline: createNarrativeDeadline({ totalMs: 60_000, now: clock.now, setTimeoutFn: timers.setTimeoutFn, clearTimeoutFn: timers.clearTimeoutFn }),
    learningActive: false,
    reflectionActive: opts.reflection ?? true,
    effectiveBudgetMs: 60_000,
    turnEntryMs: 0,
    narrativeStartMs: 0,
    preScriptMaxCapMs: 26_000,
    turnId: "t-outcome",
    configuredMs: 60_000,
    ceilingMs: 60_000,
    journalPath: journalPathFor(root),
    stageATask: generateReflectionStageA(EVIDENCE, () => answer(stageA), "lua"),
  } as PreScriptNarrative;
  const llmQuery = (prompt: string) =>
    prompt.includes("REINFORCEMENT VERDICT") ? answer(stageB) : Promise.resolve("The agent printed a greeting.");
  const result = await runLearnerPipeline(baseInput(root, clock.clock, timers, { llmQuery, preNarrative: pre }));
  const events = fs.readFileSync(journalPathFor(root), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  return { result, outcomes: events.filter((e) => e.event === "reflection_outcome"), events };
}

describe("RF-3111 reflection_outcome: one journal record per turn, both halves", () => {
  it("RF-3111: a fully model-backed turn records prose=model and verdict=model with no cause", async () => {
    const { outcomes } = await runTurn(PROSE, VERDICT);
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]).toMatchObject({ prose: "model", verdict: "model", turnId: "t-outcome" });
    expect(outcomes[0]).not.toHaveProperty("proseCause");
    expect(outcomes[0]).not.toHaveProperty("verdictCause");
  });

  it("RF-3111: a lost verdict is attributed to the verdict half, not to the prose", async () => {
    const { outcomes, events } = await runTurn(PROSE, "no score anywhere in this answer");
    expect(outcomes[0]).toMatchObject({ prose: "model", verdict: "missing", verdictCause: "provider" });
    // The legacy event says "degraded" with the SAME cause a prose failure would carry: it cannot
    // tell which half failed — the gap this record closes.
    expect(events.find((e) => e.event === "narrative_publish" && e.phase === "reflection.query")).toMatchObject({ decision: "degraded", cause: "provider" });
  });

  it("RF-3111: a failed prose stage records prose=deterministic with its typed cause, verdict kept", async () => {
    const { outcomes } = await runTurn(new Error("upstream 503"), VERDICT);
    expect(outcomes[0]).toMatchObject({ prose: "deterministic", proseCause: "provider", verdict: "model" });
  });

  it("RF-3111: both halves failing records both causes", async () => {
    const { outcomes } = await runTurn(new Error("boom"), new Error("boom"));
    expect(outcomes[0]).toMatchObject({ prose: "deterministic", verdict: "missing", proseCause: "provider", verdictCause: "provider" });
  });

  it("RF-NARR-REG (regression): a disabled reflection journals no outcome", async () => {
    const { outcomes, result } = await runTurn(PROSE, VERDICT, { reflection: false });
    expect(outcomes).toHaveLength(0);
    expect(result.reflection).toBeUndefined();
  });
});
