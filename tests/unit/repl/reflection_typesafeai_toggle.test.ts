/**
 * tests/unit/repl/reflection_typesafeai_toggle.test.ts
 *
 * Feature: RF-typesafeai-toggle-reflect — when `/polyrepl typesafeai on`,
 * the [REFLECTION] block must contain ONLY the [reinforcement] score (no
 * action: line, no analysis: commentary) and the score must be sourced
 * EXCLUSIVELY from Jev (TypeSafe AI). When the toggle is off, the existing
 * behavior (full commentary via sub-LLM or heuristics) is preserved.
 *
 * References:
 *   - Plan: docs/TYPESAFE_USE_CASES_DEV_PLAN.md §11.5 (B.5) + §6 Passo 4.7 (UX)
 *   - Skill: typesafe-ai — Score primitive; reinforcement band from RF-160
 *
 * Battery (T1-T_n):
 *   T1. typesafeai OFF preserves existing commentary behavior
 *   T2. typesafeai ON — output is ONLY the [reinforcement] [score:+N] line
 *   T3. typesafeai ON — llmQuery is NEVER called (EXCLUSIVELY by Jev)
 *   T4. typesafeai ON — score comes from injected Jev provider
 *   T5. typesafeai ON + Jev unavailable — graceful degradation, no exception
 *   T6. typesafeai ON + Jev throws — graceful degradation, no exception
 *   T7. typesafeai ON — result has jevOnly=true flag
 *   T8. typesafeai ON — score mapping: Jev [0, 3] -> reinforcement integer
 *
 * Runs via vitest:
 *   bun run test tests/unit/repl/reflection_typesafeai_toggle.test.ts
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  formatReflection,
  generateReflection,
  type JevScoreDeps,
} from "../../../src/repl/reflection.js";
import type { ReflectionInput } from "../../../src/repl/reflection.js";

const ENV_VAR = "POLYREPL_JEV_ALL";

const baseInput: ReflectionInput = {
  ok: true,
  input: "local x = 1 + 1",
  output: "2\n",
  stateKeys: ["foo"],
  durationMs: 567,
  scriptBytes: 89,
  outputBytes: 8,
  dumpOk: true,
};

const stubJevDeps: JevScoreDeps = {
  scoreReflection: async () => ({ score: 1.5 }),
};

beforeEach(() => {
  process.env[ENV_VAR] = "0"; // default OFF
});

afterEach(() => {
  delete process.env[ENV_VAR];
  vi.restoreAllMocks();
});

describe("RF-typesafeai-toggle-reflect — typesafeai OFF (existing behavior)", () => {
  it("T1: typesafeai OFF preserves full commentary (action: + analysis: + [reforco])", async () => {
    process.env[ENV_VAR] = "0";
    const llmQuery = vi.fn(async () => "[o que] ok\n[reinforcement] [score:+9]");
    const result = await generateReflection(baseInput, llmQuery, "lua");
    expect(llmQuery).toHaveBeenCalled();
    const text = formatReflection(result);
    expect(text).toContain("action:");
    expect(text).toContain("analysis:");
    expect(text).toContain("[reinforcement]");
  });
});

describe("RF-typesafeai-toggle-reflect — typesafeai ON (Jev-only path)", () => {
  it("T2: typesafeai ON — output is ONLY the [reinforcement] [score:+N] line", async () => {
    process.env[ENV_VAR] = "1";
    const llmQuery = vi.fn(async () => "should NOT be called");
    const result = await generateReflection(baseInput, llmQuery, "lua", undefined, undefined, stubJevDeps);
    const text = formatReflection(result);
    expect(text).toMatch(/^\[reinforcement\] \[score:\+\d+\]$/);
    expect(text).not.toContain("action:");
    expect(text).not.toContain("analysis:");
    expect(text).not.toContain("should NOT be called");
  });

  it("T3: typesafeai ON — llmQuery is NEVER called (EXCLUSIVELY by Jev)", async () => {
    process.env[ENV_VAR] = "1";
    const llmQuery = vi.fn(async () => "ignored");
    await generateReflection(baseInput, llmQuery, "lua", undefined, undefined, stubJevDeps);
    expect(llmQuery).not.toHaveBeenCalled();
  });

  it("T4: typesafeai ON — score is sourced EXCLUSIVELY from injected Jev provider", async () => {
    process.env[ENV_VAR] = "1";
    const scoreReflection = vi.fn(async () => ({ score: 2.0 }));
    const jevDeps: JevScoreDeps = { scoreReflection };
    const result = await generateReflection(baseInput, vi.fn(), "lua", undefined, undefined, jevDeps);
    expect(scoreReflection).toHaveBeenCalledTimes(1);
    const text = formatReflection(result);
    // score 2.0 -> (2.0 - 1.5) * 6 = +3
    expect(text).toContain("[score:+3]");
  });

  it("T5: typesafeai ON + Jev returns null — graceful degradation, no exception", async () => {
    process.env[ENV_VAR] = "1";
    const jevDeps: JevScoreDeps = {
      scoreReflection: async () => ({ score: null, reason: "missing_key" }),
    };
    const result = await generateReflection(baseInput, vi.fn(), "lua", undefined, undefined, jevDeps);
    const text = formatReflection(result);
    expect(text).toContain("[reinforcement]");
    expect(text).toContain("missing_key");
  });

  it("T6: typesafeai ON + Jev throws — graceful degradation, no exception propagates", async () => {
    process.env[ENV_VAR] = "1";
    const jevDeps: JevScoreDeps = {
      scoreReflection: async () => { throw new Error("JevUnavailable: connection refused"); },
    };
    const result = await generateReflection(baseInput, vi.fn(), "lua", undefined, undefined, jevDeps);
    const text = formatReflection(result);
    expect(text).toContain("[reinforcement]");
    expect(text.toLowerCase()).toContain("error");
  });

  it("T7: typesafeai ON — result carries jevOnly=true flag for callers", async () => {
    process.env[ENV_VAR] = "1";
    const result = await generateReflection(baseInput, vi.fn(), "lua", undefined, undefined, stubJevDeps);
    expect(result.jevOnly).toBe(true);
    expect(result.llmUsed).toBe(false);
  });

  it("T8: typesafeai ON — score mapping covers the [0, 3] band into integer reinforcement", async () => {
    process.env[ENV_VAR] = "1";
    // Probe each mapping boundary (RF-160: [-10, +10] band)
    const cases: Array<[number, string]> = [
      [0.0, "[score:-10]"],  // far-left
      [1.5, "[score:+0]"],   // midpoint
      [3.0, "[score:+10]"],  // far-right
    ];
    for (const [score, expected] of cases) {
      const jevDeps: JevScoreDeps = { scoreReflection: async () => ({ score }) };
      const result = await generateReflection(baseInput, vi.fn(), "lua", undefined, undefined, jevDeps);
      const text = formatReflection(result);
      expect(text).toContain(expected);
    }
  });
describe("RF-typesafeai-toggle-reflect — OFF path score clamp (defensive, RF-160)", () => {
  it("T9: typesafeai OFF clamps sub-LLM score to [-10, +10] (defensive against LLM drift)", async () => {
    process.env[ENV_VAR] = "0";
    // LLM returns out-of-range score (+15)
    const llmQuery = vi.fn(async () => "[o que] ok\n[reinforcement] [score:+15]");
    const result = await generateReflection(baseInput, llmQuery, "lua");
    expect(result.llmUsed).toBe(true);
    expect(result.analysis).toContain("[score:+10]");  // clamped from +15
    expect(result.analysis).not.toContain("[score:+15]");
  });

  it("T10: typesafeai OFF clamps negative sub-LLM score to -10", async () => {
    process.env[ENV_VAR] = "0";
    const llmQuery = vi.fn(async () => "[o que] err\n[reinforcement] [score:-25]");
    const result = await generateReflection(baseInput, llmQuery, "lua");
    expect(result.analysis).toContain("[score:-10]");  // clamped from -25
    expect(result.analysis).not.toContain("[score:-25]");
  });
});

});
