// tests/unit/narrative-degradation-cause.test.ts
//
// RF-NARR-CAUSE-01 / RF-NARR-LADDER-01: an honest envelope is diagnosable in
// ONE read.
//
// The 2026-11-10 incident degraded on every turn and the envelope only said
// "situação degradada" — a reader could not tell a starved budget from a
// provider outage from a reasoning-only answer. The plan (docs/TIMEOUT_PLAN.md
// §5.4, invariant 7) requires every degraded section to name EXACTLY ONE typed
// cause, and the [LEARNING] section to list it.
//
// The same increment fixes the DUPLICATED action line: the degraded reflection
// body carries the deterministic `action:` line AND the section header renders
// it again, so the agent reads the same telemetry twice and can believe the
// turn ran twice.
//
// Contract pinned here:
//   RF-NARR-CAUSE-01  a missing sub-LLM names `no-model`;
//   RF-NARR-CAUSE-01  a reasoning-only answer names `reasoning-only`;
//   RF-NARR-CAUSE-01  a deadline exhaustion names `budget`;
//   RF-NARR-CAUSE-01  any other provider failure names `provider`;
//   RF-NARR-CAUSE-01  the degraded reflection and situation carry their cause;
//   RF-NARR-CAUSE-01  the [LEARNING] section lists the typed cause;
//   RF-NARR-LADDER-01  the quality ladder is model / stale-model /
//                      deterministic / omitted;
//   RF-NARR-LADDER-01  the reflection renders its `action:` line EXACTLY ONCE.
import { describe, expect, it } from "vitest";
import {
  classifyDegradation,
  isNarrativeDegradationCause,
  narrativeQuality,
  NARRATIVE_DEGRADATION_CAUSES,
  NARRATIVE_QUALITY_LADDER,
  type NarrativeDegradationCause,
} from "../../src/repl/degradation-cause.js";
import {
  formatReflection,
  generateReflection,
  type ReflectionInput,
} from "../../src/repl/reflection.js";
import { generateSituation } from "../../src/repl/situation.js";
import { learningSectionsFor } from "../../src/repl/learning-status.js";
import { NarrativeDeadlineExceededError } from "../../src/repl/narrative-deadline.js";

function turnInput(over: Partial<ReflectionInput> = {}): ReflectionInput {
  return {
    input: "print('hi')",
    output: "hi",
    ok: true,
    stateKeys: ["a"],
    prevStateKeys: ["a"],
    durationMs: 12,
    scriptBytes: 11,
    outputBytes: 2,
    dumpOk: true,
    ...over,
  };
}

/** Count the lines that ARE the deterministic action line. */
function actionLineCount(text: string): number {
  return text.split("\n").filter((line) => line.trim().startsWith("action: ")).length;
}

describe("RF-NARR-CAUSE-01: exactly one typed cause per degraded section", () => {
  it("RF-NARR-CAUSE-01: the cause taxonomy is closed", () => {
    expect([...NARRATIVE_DEGRADATION_CAUSES].sort()).toEqual([
      "budget",
      "cache-miss",
      "no-model",
      "provider",
      "reasoning-only",
    ]);
    expect(isNarrativeDegradationCause("budget")).toBe(true);
    expect(isNarrativeDegradationCause("whatever")).toBe(false);
  });

  it("RF-NARR-CAUSE-01: a missing sub-LLM names no-model", () => {
    expect(classifyDegradation({ hasModel: false })).toBe("no-model");
  });

  it("RF-NARR-CAUSE-01: a reasoning-only answer names reasoning-only", () => {
    expect(classifyDegradation({ hasModel: true, reasoningOnly: true })).toBe("reasoning-only");
  });

  it("RF-NARR-CAUSE-01: a deadline exhaustion names budget", () => {
    expect(
      classifyDegradation({
        hasModel: true,
        error: new NarrativeDeadlineExceededError("reflection.query"),
      }),
    ).toBe("budget");
  });

  it("RF-NARR-CAUSE-01: any other provider failure names provider", () => {
    expect(
      classifyDegradation({ hasModel: true, error: new Error("PROVIDER_ERROR: 429") }),
    ).toBe("provider");
  });

  it("RF-NARR-CAUSE-01: the degraded reflection carries its cause", async () => {
    const noModel = await generateReflection(turnInput(), undefined, "js");
    expect(noModel.cause).toBe("no-model");
    expect(noModel.quality).toBe("deterministic");

    const dead = await generateReflection(
      turnInput(),
      () => Promise.reject(new NarrativeDeadlineExceededError("reflection.query")),
      "js",
    );
    expect(dead.cause).toBe("budget");
  });

  it("RF-NARR-CAUSE-01: the degraded situation carries its cause", async () => {
    const noModel = await generateSituation(
      { envBody: "node 24", language: "js", ok: true },
      undefined,
    );
    expect(noModel.cause).toBe("no-model");
    expect(noModel.quality).toBe("deterministic");

    const reasoningOnly = await generateSituation(
      { envBody: "node 24", language: "js", ok: true },
      () => Promise.resolve("[non-text-fallback]\nWe need answer in plain prose"),
    );
    expect(reasoningOnly.cause).toBe("reasoning-only");
  });

  it("RF-NARR-CAUSE-01: the [LEARNING] section lists the typed cause", () => {
    const sections = learningSectionsFor({
      active: true,
      degradationCauses: [
        { section: "reflection", cause: "budget" satisfies NarrativeDegradationCause },
        { section: "situation", cause: "provider" satisfies NarrativeDegradationCause },
      ],
    });
    expect(sections.learning).toContain("degradation_cause:");
    expect(sections.learning).toContain("reflection=budget");
    expect(sections.learning).toContain("situation=provider");
  });
});

describe("RF-NARR-LADDER-01: the quality ladder and the single action line", () => {
  it("RF-NARR-LADDER-01: the quality ladder is model / stale-model / deterministic / omitted", () => {
    expect([...NARRATIVE_QUALITY_LADDER].sort()).toEqual([
      "deterministic",
      "model",
      "omitted",
      "stale-model",
    ]);
    expect(narrativeQuality({ present: true, llmUsed: true })).toBe("model");
    expect(narrativeQuality({ present: true, llmUsed: true, stale: true })).toBe("stale-model");
    expect(narrativeQuality({ present: true, llmUsed: false })).toBe("deterministic");
    expect(narrativeQuality({ present: false, llmUsed: false })).toBe("omitted");
  });

  it("RF-NARR-LADDER-01: a DEGRADED reflection renders the action line exactly once", async () => {
    const degraded = await generateReflection(turnInput(), undefined, "js");
    const rendered = formatReflection(degraded);
    expect(actionLineCount(rendered)).toBe(1);
    expect(rendered).toContain(degraded.actionSummary);
  });

  it("RF-NARR-LADDER-01: a HEALTHY reflection renders the action line exactly once", async () => {
    const healthy = await generateReflection(
      turnInput(),
      () => Promise.resolve("1. [what] Did the turn?\n2. [reinforcement] ok [score: +1]"),
      "js",
    );
    const rendered = formatReflection(healthy);
    expect(actionLineCount(rendered)).toBe(1);
    expect(healthy.quality).toBe("model");
    expect(healthy.cause).toBeUndefined();
  });

  it("RF-NARR-LADDER-01: a reasoning-only reflection renders the action line exactly once", async () => {
    const degraded = await generateReflection(
      turnInput(),
      () => Promise.resolve("[non-text-fallback]\nWe need answer in plain prose"),
      "js",
    );
    expect(degraded.cause).toBe("reasoning-only");
    expect(actionLineCount(formatReflection(degraded))).toBe(1);
  });
});
