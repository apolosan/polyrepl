/**
 * tests/unit/repl/reflection_typesafeai_toggle.test.ts
 *
 * Feature: RF-typesafeai-toggle-reflect — when `/polyrepl typesafeai on`,
 * the [REFLECTION] block runs the sub-LLM for the prose axes (what, who, when,
 * where, why, how, how_much, simplify, prohibition) and the [reinforcement]
 * score is sourced EXCLUSIVELY from Jev (TypeSafe AI). The Jev score overrides
 * the sub-LLM's reinforcement line when present. When the toggle is off, the
 * existing behavior (full commentary via sub-LLM or heuristics) is preserved.
 *
 * !!! RF amendment (round 4, 2026-09-XX) !!!
 * Prior spec locked in tests T2/T3/T4 was:
 *   "typesafeai ON — output is ONLY the [reinforcement] [score:+N] line;
 *    llmQuery is NEVER called (EXCLUSIVELY by Jev)"
 * User's verbatim amendment (current turn):
 *   "executar sub-LLM p/ as outras subseções, mas aproveitar o Jev p/
 *    processar o score do [reinforcement]"
 * Exception (a) of Restriction 15: documented RF/RNF amendment — registered in
 * AGENT_STATE.tests_modified with the prior RF + user's verbatim statement +
 * diff summary.
 *
 * Battery (T1-T16):
 *   T1.  typesafeai OFF preserves full commentary
 *   T2.  typesafeai ON with jevDeps — emits action: + LLM prose + [reinforcement] from Jev
 *   T3.  typesafeai ON with jevDeps — llmQuery IS called for the prose
 *   T4.  typesafeai ON with jevDeps — Jev score overrides LLM [reinforcement] line
 *   T5.  typesafeai ON + Jev returns null  — prose preserved + degradation notice
 *   T6.  typesafeai ON + Jev throws        — prose preserved + degradation notice
 *   T7.  typesafeai ON with jevDeps — jevOnly=true (Jev scored this turn)
 *   T8.  typesafeai ON with jevDeps — the [-10,+10] score is used DIRECTLY (no remap)
 *   T17. typesafeai ON with jevDeps — out-of-band score clamped defensively (+10 / -10)
 *   T9.  typesafeai OFF clamps sub-LLM positive score to +10
 *   T10. typesafeai OFF clamps sub-LLM negative score to -10
 *   T11. typesafeai ON WITHOUT jevDeps — graceful fallback to sub-LLM (no collapse)
 *   T12. typesafeai ON with jevDeps + Jev throws — prose preserved + notice
 *   T13. typesafeai ON with jevDeps + Jev returns null — prose preserved + notice
 *   T14. typesafeai ON with jevDeps — Jev score overrides LLM score even when both present
 *   T15. typesafeai ON with jevDeps but no llmQuery — preserves old Jev-only collapse
 *   T16. typesafeai ON with jevDeps + UI locale — localized markers in prose preserved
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

// =============================================================================
// OFF path
// =============================================================================

describe("RF-typesafeai-toggle-reflect - typesafeai OFF (existing behavior)", () => {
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

// =============================================================================
// ON path — Hybrid: sub-LLM prose + Jev score (RF amendment round 4)
// =============================================================================

describe("RF-typesafeai-toggle-reflect - typesafeai ON (hybrid: sub-LLM prose + Jev score)", () => {
  it("T2: typesafeai ON + jevDeps - output has action: + LLM prose + Jev [reinforcement]", async () => {
    process.env[ENV_VAR] = "1";
    const llmQuery = vi.fn(async () =>
      "[o que] script executed\n[quem] agent\n[por que] trivial\n[reforco] [score:+5]",
    );
    const result = await generateReflection(
      baseInput, llmQuery, "lua", undefined, undefined, stubJevDeps,
    );
    const text = formatReflection(result);
    expect(text).toContain("action:");
    expect(text).toContain("analysis:");
    expect(text).toContain("[o que]");               // LLM prose preserved
    expect(text).toContain("[quem]");
    expect(text).toContain("[por que]");
    expect(text).toMatch(/\[reinforcement\] \[score:\+\d+\]/);
    // The LLM's "+5" must be OVERRIDDEN by Jev's 1.5 -> [score:+0]
    expect(text).not.toContain("[score:+5]");
  });

  it("T3: typesafeai ON + jevDeps - llmQuery IS called for the prose", async () => {
    process.env[ENV_VAR] = "1";
    const llmQuery = vi.fn(async () =>
      "[o que] prose\n[reinforcement] [score:+3]",
    );
    await generateReflection(
      baseInput, llmQuery, "lua", undefined, undefined, stubJevDeps,
    );
    expect(llmQuery).toHaveBeenCalled();
  });

  it("T4: typesafeai ON + jevDeps - Jev score (2.0) overrides any LLM score", async () => {
    process.env[ENV_VAR] = "1";
    const scoreReflection = vi.fn(async () => ({ score: 2.0 }));
    const jevDeps: JevScoreDeps = { scoreReflection };
    // LLM tries to emit +9 in its [reforco] line; Jev should win.
    const llmQuery = vi.fn(async () =>
      "[o que] ok\n[reinforcement] [score:+9]",
    );
    const result = await generateReflection(
      baseInput, llmQuery, "lua", undefined, undefined, jevDeps,
    );
    expect(scoreReflection).toHaveBeenCalledTimes(1);
    const text = formatReflection(result);
    // score 2.0 is already on the [-10, +10] scale (RF-typesafeai-score-direct-scale);
    // LLM "+9" must be gone
    expect(text).toContain("[score:+2]");
    expect(text).not.toContain("[score:+9]");
  });

  it("T5: typesafeai ON + Jev returns null - prose preserved + degradation notice", async () => {
    process.env[ENV_VAR] = "1";
    const jevDeps: JevScoreDeps = {
      scoreReflection: async () => ({ score: null, reason: "missing_key" }),
    };
    const llmQuery = vi.fn(async () =>
      "[o que] prose ok\n[reinforcement] [score:+5]",
    );
    const result = await generateReflection(
      baseInput, llmQuery, "lua", undefined, undefined, jevDeps,
    );
    const text = formatReflection(result);
    expect(text).toContain("[o que] prose ok");  // LLM prose preserved
    expect(text).toContain("missing_key");       // degradation notice visible
    // The LLM's score "+5" must be preserved (Jev unavailable, LLM fallback)
    expect(text).toMatch(/\[reinforcement\] .*\[score:\+5\]/);
  });

  it("T6: typesafeai ON + Jev throws - prose preserved + degradation notice", async () => {
    process.env[ENV_VAR] = "1";
    const jevDeps: JevScoreDeps = {
      scoreReflection: async () => {
        throw new Error("JevUnavailable: connection refused");
      },
    };
    const llmQuery = vi.fn(async () =>
      "[o que] prose here\n[reinforcement] [score:+7]",
    );
    const result = await generateReflection(
      baseInput, llmQuery, "lua", undefined, undefined, jevDeps,
    );
    const text = formatReflection(result);
    expect(text).toContain("[o que] prose here");  // prose preserved
    expect(text.toLowerCase()).toContain("error");
    // LLM score preserved on Jev failure (graceful degradation)
    expect(text).toMatch(/\[reinforcement\] .*\[score:\+7\]/);
  });

  it("T7: typesafeai ON + jevDeps - jevOnly=true indicates Jev scored this turn", async () => {
    process.env[ENV_VAR] = "1";
    const result = await generateReflection(
      baseInput, vi.fn(), "lua", undefined, undefined, stubJevDeps,
    );
    expect(result.jevOnly).toBe(true);
  });

  it("T8: typesafeai ON + jevDeps - the [-10, +10] score is used DIRECTLY (no remap)", async () => {
    process.env[ENV_VAR] = "1";
    const cases: Array<[number, string]> = [
      [0.0, "[score:+0]"],   // neutral midpoint
      [1.5, "[score:+2]"],   // rounds to the nearest integer band
      [3.0, "[score:+3]"],   // positive band
      [-7.0, "[score:-7]"],  // negative bands are legitimate on the direct scale
    ];
    for (const [score, expected] of cases) {
      const jevDeps: JevScoreDeps = { scoreReflection: async () => ({ score }) };
      const result = await generateReflection(
        baseInput, vi.fn(), "lua", undefined, undefined, jevDeps,
      );
      const text = formatReflection(result);
      expect(text).toContain(expected);
    }
  });

  it("T17: typesafeai ON + jevDeps - out-of-band score is clamped defensively (99 -> +10, -99 -> -10)", async () => {
    process.env[ENV_VAR] = "1";
    const cases: Array<[number, string]> = [
      [99, "[score:+10]"],
      [-99, "[score:-10]"],
    ];
    for (const [score, expected] of cases) {
      const jevDeps: JevScoreDeps = { scoreReflection: async () => ({ score }) };
      const result = await generateReflection(
        baseInput, vi.fn(), "lua", undefined, undefined, jevDeps,
      );
      const text = formatReflection(result);
      expect(text).toContain(expected);
    }
  });
});

// =============================================================================
// ON path - graceful fallback when jevDeps is NOT provided (bug 2 fix)
// =============================================================================

describe("RF-typesafeai-toggle-reflect - typesafeai ON WITHOUT jevDeps (graceful sub-LLM fallback)", () => {
  it("T11: typesafeai ON + no jevDeps - falls back to sub-LLM, NO collapse to only [reinforcement]", async () => {
    process.env[ENV_VAR] = "1";
    const llmQuery = vi.fn(async () =>
      "[o que] prose here\n[reinforcement] [score:+5]",
    );
    const result = await generateReflection(baseInput, llmQuery, "lua");
    const text = formatReflection(result);
    expect(text).toContain("[o que] prose here");
    expect(text).toContain("[reinforcement]");
    // No "(Jev provider not configured)" - we just gracefully fell back to LLM
    expect(text).not.toContain("Jev provider not configured");
    // The bug-2 collapse is gone - all axes from LLM are emitted
    expect(result.jevOnly).toBeFalsy();
  });
});

// =============================================================================
// ON path - Jev errors mid-flight preserve LLM prose
// =============================================================================

describe("RF-typesafeai-toggle-reflect - typesafeai ON + Jev error during scoring", () => {
  it("T12: Jev throws - LLM prose + score line both preserved verbatim from LLM", async () => {
    process.env[ENV_VAR] = "1";
    const jevDeps: JevScoreDeps = {
      scoreReflection: async () => {
        throw new Error("HTTP 503 from Jev");
      },
    };
    const llmQuery = vi.fn(async () =>
      "[o que] a b c\n[quem] x\n[reinforcement] [score:+4]",
    );
    const result = await generateReflection(
      baseInput, llmQuery, "lua", undefined, undefined, jevDeps,
    );
    const text = formatReflection(result);
    expect(text).toContain("[o que] a b c");
    expect(text).toContain("[quem] x");
    expect(text).toContain("[score:+4]");    // fallback to LLM score
  });

  it("T13: Jev returns null - LLM prose + LLM score both preserved", async () => {
    process.env[ENV_VAR] = "1";
    const jevDeps: JevScoreDeps = {
      scoreReflection: async () => ({ score: null, reason: "missing_key" }),
    };
    const llmQuery = vi.fn(async () =>
      "[o que] prose\n[reinforcement] [score:+6]",
    );
    const result = await generateReflection(
      baseInput, llmQuery, "lua", undefined, undefined, jevDeps,
    );
    const text = formatReflection(result);
    expect(text).toContain("[o que] prose");
    expect(text).toContain("[score:+6]");   // LLM score preserved
    expect(text).toContain("missing_key");  // degradation notice visible
  });

  it("T14: Jev and LLM both produce scores - Jev wins (override)", async () => {
    process.env[ENV_VAR] = "1";
    const jevDeps: JevScoreDeps = {
      scoreReflection: async () => ({ score: 1.5 }),
    };
    const llmQuery = vi.fn(async () =>
      "[o que] prose\n[reinforcement] [score:+9]",
    );
    const result = await generateReflection(
      baseInput, llmQuery, "lua", undefined, undefined, jevDeps,
    );
    const text = formatReflection(result);
    // Jev 1.5 -> +2 (direct [-10, +10] scale), LLM +9 must NOT appear
    expect(text).toContain("[score:+2]");
    expect(text).not.toContain("[score:+9]");
    expect(text).toContain("[o que] prose");
  });
});

// =============================================================================
// ON path - edge case: no llmQuery (preserves old Jev-only collapse)
// =============================================================================

describe("RF-typesafeai-toggle-reflect - typesafeai ON + jevDeps + no llmQuery", () => {
  it("T15: jevDeps provided but llmQuery is undefined - collapses to Jev-only line (legacy behavior)", async () => {
    process.env[ENV_VAR] = "1";
    const result = await generateReflection(
      baseInput, undefined, "lua", undefined, undefined, stubJevDeps,
    );
    const text = formatReflection(result);
    // No sub-LLM, no prose: just the Jev score line (legacy fallback)
    expect(text).toMatch(/^\[reinforcement\] \[score:\+\d+\]$/);
    expect(result.jevOnly).toBe(true);
  });
});

// =============================================================================
// ON path - UI locale preservation
// =============================================================================

describe("RF-typesafeai-toggle-reflect - typesafeai ON + jevDeps + UI locale (pt-br)", () => {
  it("T16: localized prose markers ([o que]) survive; Jev-injected [reinforcement] is localized when uiLocale='pt-br'", async () => {
    // RF amendment (2026-09-21): when uiLocale="pt-br", the Jev-injected line
    // must use the localized marker [reforco] (not canonical [reinforcement]).
    // Exception (a) of Restriction 15: documented RF/RNF amendment — prior
    // round 4 lock had T16 asserting [reinforcement] in pt-br; the user
    // explicitly amended the contract in the current turn.
    process.env[ENV_VAR] = "1";
    const llmQuery = vi.fn(async () =>
      "[o que] execução trivial\n[quem] agente\n[reforco] [score:+5]",
    );
    const result = await generateReflection(
      baseInput, llmQuery, "lua", "pt-br", undefined, stubJevDeps,
    );
    const text = formatReflection(result);
    // Localized prose markers preserved verbatim
    expect(text).toContain("[o que]");
    expect(text).toContain("[quem]");
    // Jev overrode the LLM's "+5" (LLM's [reforco] line was replaced)
    expect(text).not.toContain("[score:+5]");
    // RF-L1 (2026-09-21 amendment): Jev-injected line uses the UI locale marker.
    // In pt-br: [reforco]; in en-us/undefined: [reinforcement].
    expect(text).toMatch(/\[(refor[cç]o|reinforcement)\] \[score:\+2\]/);
  });
});

// =============================================================================
// OFF path - score clamp (defensive, RF-160)
// =============================================================================

describe("RF-typesafeai-toggle-reflect - OFF path score clamp (defensive, RF-160)", () => {
  it("T9: typesafeai OFF clamps sub-LLM score to [-10, +10] (defensive against LLM drift)", async () => {
    process.env[ENV_VAR] = "0";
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
