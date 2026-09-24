/**
 * tests/unit/repl/reflection_jev_reinforcement_localized.test.ts
 *
 * RF-L1..RF-L4: when uiLocale="pt-br", the [reinforcement] line injected
 * by the Jev path is rendered with the localized marker [reforco]. The
 * canonical English marker [reinforcement] is the default when uiLocale
 * is undefined or "en-us".
 *
 * Per AGENTS.md section 5 / I-5, this battery is exhaustive:
 *   A. legacy collapse path (no llmQuery) emits localized marker
 *   B. hybrid path (with llmQuery) replaces LLM [reinforcement] with Jev-derived
 *      localized marker
 *   C. graceful fallback when Jev returns null preserves LLM prose (locale-aware)
 *   D. en-us locale stays canonical
 *   E. undefined locale falls back to canonical
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  formatReflection,
  generateReflection,
  type JevScoreDeps,
  type ReflectionInput,
} from "../../../src/repl/reflection.js";

const ENV_VAR = "POLYREPL_JEV_ALL";

const baseInput: ReflectionInput = {
  ok: true,
  input: "x = 1",
  output: "1",
  stateKeys: ["a"],
  durationMs: 10,
  scriptBytes: 5,
  outputBytes: 1,
  dumpOk: true,
};

const stubJev: JevScoreDeps = {
  scoreReflection: async () => ({ score: 1.5 }),  // maps to [score:+2] (direct [-10, +10] scale)
};

beforeEach(() => { process.env[ENV_VAR] = "1"; });
afterEach(() => { delete process.env[ENV_VAR]; vi.restoreAllMocks(); });

describe("RF-L1 - Jev-injected [reinforcement] line uses the UI locale marker", () => {
  it("RF-L1-A: legacy collapse path (no llmQuery) emits [reforco] in pt-br", async () => {
    const result = await generateReflection(
      baseInput, undefined, "python", "pt-br", undefined, stubJev,
    );
    const text = formatReflection(result);
    expect(text).toMatch(/\[reforco\] \[score:\+2\]/);
    expect(text).not.toContain("[reinforcement]");
  });

  it("RF-L1-B: hybrid path with llmQuery emits [reforco] in pt-br (replaces LLM [reinforcement])", async () => {
    const llmQuery = vi.fn(async () => "[o que] prosa\n[reforco] [score:+5]");
    const result = await generateReflection(
      baseInput, llmQuery, "python", "pt-br", undefined, stubJev,
    );
    const text = formatReflection(result);
    // Jev overrode the LLM [reforco]: must show [score:+2] (Jev 1.5 -> +2)
    expect(text).toMatch(/\[reforco\] \[score:\+2\]/);
    expect(text).not.toContain("[score:+5]");
    expect(text).toContain("[o que] prosa");  // LLM prose preserved
  });

  it("RF-L2-D: en-us locale stays canonical [reinforcement]", async () => {
    const result = await generateReflection(
      baseInput, undefined, "python", "en-us", undefined, stubJev,
    );
    const text = formatReflection(result);
    expect(text).toMatch(/\[reinforcement\] \[score:\+2\]/);
    expect(text).not.toContain("[reforco]");
  });

  it("RF-L2-E: undefined locale falls back to canonical [reinforcement]", async () => {
    const result = await generateReflection(
      baseInput, undefined, "python", undefined, undefined, stubJev,
    );
    const text = formatReflection(result);
    expect(text).toMatch(/\[reinforcement\] \[score:\+2\]/);
    expect(text).not.toContain("[reforco]");
  });

  it("RF-L1-C: graceful fallback when Jev returns null in pt-br preserves LLM [reforco]", async () => {
    const failingJev: JevScoreDeps = {
      scoreReflection: async () => ({ score: null, reason: "missing_key" }),
    };
    const llmQuery = vi.fn(async () => "[o que] ok\n[reforco] [score:+7]");
    const result = await generateReflection(
      baseInput, llmQuery, "python", "pt-br", undefined, failingJev,
    );
    const text = formatReflection(result);
    // LLM prose + score preserved; Jev unavailable notice visible
    expect(text).toContain("[o que] ok");
    expect(text).toContain("[reforco] [score:+7]");
    expect(text).toContain("missing_key");
  });

  it("RF-L3: i18n applied in both legacy collapse and hybrid paths (pt-br)", async () => {
    // Legacy collapse
    const legacy = await generateReflection(
      baseInput, undefined, "python", "pt-br", undefined, stubJev,
    );
    expect(formatReflection(legacy)).toMatch(/\[reforco\]/);

    // Hybrid
    const llmQuery = vi.fn(async () => "[o que] prosa");
    const hybrid = await generateReflection(
      baseInput, llmQuery, "python", "pt-br", undefined, stubJev,
    );
    expect(formatReflection(hybrid)).toMatch(/\[reforco\]/);
  });
});
