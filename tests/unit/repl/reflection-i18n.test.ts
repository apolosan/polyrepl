// tests/unit/repl/reflection-i18n.test.ts
//
// RF-IO-15 / RF-329: the [REFLECTION] block speaks the ACTIVE UI locale.
// The 2026-11-11 transcript showed a pt-br envelope publishing
// "1. [reinforcement] …" (English marker) and an English degradation notice
// ("(analysis unavailable — sub-LLM generation failed: budget)") inside
// [REFLEXÃO]. Both are produced by this module, not by the model.
import { describe, expect, it } from "vitest";
import {
  buildStageBPrompt,
  generateReflectionStageA,
  generateReflectionStageB,
  mergeReflectionStages,
} from "../../../src/repl/reflection-stages.js";
import { CATALOGS } from "../../../src/i18n/index.js";
import { clampReinforcementScore, type ReflectionInput } from "../../../src/repl/reflection.js";

const PT = "pt-br" as const;
const EN = "en-us" as const;

function reflInput(over: Partial<ReflectionInput> = {}): ReflectionInput {
  return {
    input: 'print("hello")',
    output: "hello",
    ok: true,
    stateKeys: [],
    durationMs: 12,
    scriptBytes: 14,
    outputBytes: 5,
    dumpOk: true,
    ...over,
  };
}

describe("RF-IO-15: the [reinforcement] marker follows the UI locale", () => {
  it("RF-IO-15: the ar-B stage prompt orders the LOCALIZED marker, never the English one", () => {
    const prompt = buildStageBPrompt(reflInput(), "lua", PT);
    expect(prompt).toContain("[reforco]");
    expect(prompt).not.toContain("[reinforcement]");
  });

  it("RF-IO-15: a bare score is re-marked with the localized marker", async () => {
    const stageB = await generateReflectionStageB(
      reflInput(),
      async () => "a grounded verdict [score: +4]",
      "lua",
      PT,
    );
    expect(stageB.reinforcementLine).toContain("[reforco]");
    expect(stageB.reinforcementLine).not.toContain("[reinforcement]");
  });

  it("RF-IO-15: a localized marker from the model is kept verbatim", async () => {
    const stageB = await generateReflectionStageB(
      reflInput(),
      async () => "1. [reforco] o script imprimiu hello [score: +6]",
      "lua",
      PT,
    );
    expect(stageB.reinforcementLine).toContain("[reforco]");
  });

  it("RF-IO-15: en-US keeps the canonical marker (regression guard)", async () => {
    const prompt = buildStageBPrompt(reflInput(), "lua", EN);
    expect(prompt).toContain("[reinforcement]");
    const stageB = await generateReflectionStageB(
      reflInput(),
      async () => "1. script printed hello [score: +2]",
      "lua",
      EN,
    );
    expect(stageB.reinforcementLine).toContain("[reinforcement]");
  });

  it("RF-16:1 the [score: ±N] marker the prompt asks for is accepted and clamped", () => {
    expect(clampReinforcementScore("1. [reforço] ok [score: +42]")).toContain("[score: +10]");
    expect(clampReinforcementScore("1. [reforço] ok [score:-99]")).toContain("[score:-10]");
  });

  it("RF-IO-15: the pt-br catalogue carries the accented marker", () => {
    expect(CATALOGS["pt-br"]["subsection.marker.reinforcement"]).toBe("reforco");
  });

  it("RF-IO-15: stage A drops a localized [reforço] line the prose stage must not emit", async () => {
    const stageA = await generateReflectionStageA(
      reflInput(),
      async () => "1. [o que] o script imprime hello?\n1. [reforco] bom [score: +5]",
      "lua",
      PT,
    );
    expect(stageA.analysis).not.toContain("[reforco]");
    expect(stageA.analysis).toContain("o script imprime hello?");
  });
});

describe("RF-IO-15: the degradation notice speaks the UI locale", () => {
  it("RF-IO-15: a stage-B deadline notice is localized and names the deadline, not 'budget'", () => {
    const merged = mergeReflectionStages(
      { analysis: "1. [o que] por quê?", llmUsed: true },
      { llmUsed: false, cause: "budget" },
      reflInput(),
      PT,
    );
    expect(merged.analysis).toContain("prazo narrativo esgotado");
    expect(merged.analysis).not.toContain("narrative budget exceeded");
    expect(merged.analysis).not.toContain("budget");
  });

  it("RF-IO-15: a degraded stage A publishes a localized analysis-unavailable line", () => {
    const merged = mergeReflectionStages(
      { analysis: "", llmUsed: false, cause: "budget" },
      { llmUsed: false, cause: "budget" },
      reflInput(),
      PT,
    );
    // RF-3116 (2026-11-16, exception d: owner-approved D6 — the deterministic body reads as a 5W2H reading, not an error)
    expect(merged.analysis).toContain("leitura 5W2H determinística");
    expect(merged.analysis).toContain("prazo narrativo esgotado");
    expect(merged.analysis).not.toContain("deterministic 5W2H reading");
  });

  it("RF-IO-15: the reasoning-only verdict notice is localized", () => {
    const merged = mergeReflectionStages(
      { analysis: "1. [o que] por quê?", llmUsed: true },
      { llmUsed: false, cause: "reasoning-only" },
      reflInput(),
      PT,
    );
    expect(merged.analysis).toContain("apenas raciocínio");
  });

  it("RF-IO-15: en-US keeps the canonical notices (regression guard)", () => {
    const merged = mergeReflectionStages(
      { analysis: "", llmUsed: false, cause: "budget" },
      { llmUsed: false, cause: "budget" },
      reflInput(),
      EN,
    );
    // RF-3116 (2026-11-16, exception d: owner-approved D6 — the deterministic body reads as a 5W2H reading, not an error)
    expect(merged.analysis).toContain("deterministic 5W2H reading");
    expect(merged.analysis).toContain("narrative deadline exceeded");
  });

  it("RF-IO-15: no locale falls back to en-US (the default product locale)", () => {
    const merged = mergeReflectionStages(
      { analysis: "1. [what] why?", llmUsed: true },
      { llmUsed: false, cause: "provider" },
      reflInput(),
    );
    expect(merged.analysis).toContain("the sub-LLM failed");
  });
});
