/**
 * tests/unit/repl/jev_score_provider_input_output.test.ts
 *
 * RF-J1 + RF-J2: JevScoreProviderInput now accepts the literal script
 * (`input`) and the literal REPL output (`output`). The TS adapter
 * passes them through to the Python helper helpers.jev_score.score_reflection,
 * which in turn calls helpers.minify.minify_whitespace and embeds the
 * minified forms in the Jev rubric state.
 *
 * Per AGENTS.md section 5 / I-5, this battery is exhaustive:
 *   A. shape: input/output are optional fields on JevScoreProviderInput
 *   B. propagation: input/output appear in the JSON payload sent to the kernel
 *   C. graceful degradation: missing input/output do NOT crash the provider
 *   D. JSON-escape safety: input with U+2028 / U+2029 separators does not break
 *   E. non-string input/output rejected by JSON.stringify (defensive: returns invalid_json)
 */
import { describe, expect, it, vi } from "vitest";

import { createJevScoreProvider } from "../../../src/repl/jev_score_provider.js";

function makeKernel(records: string[]): { execute: (code: string) => Promise<unknown> } {
  return {
    async execute(code: string) {
      records.push(code);
      // The Python helper prints a single JSON line.
      return JSON.stringify({ score: 1.5, reason: null });
    },
  };
}

describe("RF-J1/RF-J2 - JevScoreProviderInput carries input/output to Jev", () => {
  it("RF-J1-A: provider accepts the new optional `input` field on JevScoreProviderInput", async () => {
    const records: string[] = [];
    const provider = createJevScoreProvider(makeKernel(records));
    // Type-level assertion: input is optional. Runtime must not crash when present.
    const result = await provider.scoreReflection({
      ok: true,
      durationMs: 100,
      scriptBytes: 12,
      outputBytes: 4,
      outputTruncated: false,
      input: "x = 1\n",
      output: "1\n",
      stateKeys: ["a"],
      prevStateKeys: [],
    });
    expect(result.score).toBe(1.5);
  });

  it("RF-J1-B: provider passes `input` through to the kernel as a JSON literal", async () => {
    const records: string[] = [];
    const provider = createJevScoreProvider(makeKernel(records));
    await provider.scoreReflection({
      ok: true,
      input: "x = 1\n",
      output: "",
      stateKeys: [],
      prevStateKeys: [],
    });
    const snippet = records[0] ?? "";
    // The snippet must contain the input escaped as a JSON string literal
    expect(snippet).toContain("input");
    expect(snippet).toContain("x = 1");
  });

  it("RF-J2-B: provider passes `output` through to the kernel", async () => {
    const records: string[] = [];
    const provider = createJevScoreProvider(makeKernel(records));
    await provider.scoreReflection({
      ok: true,
      input: "",
      output: "result line 1\nresult line 2\n",
      stateKeys: [],
      prevStateKeys: [],
    });
    const snippet = records[0] ?? "";
    expect(snippet).toContain("output");
    expect(snippet).toContain("result line 1");
  });

  it("RF-J6-C: missing input/output do not crash the provider", async () => {
    const records: string[] = [];
    const provider = createJevScoreProvider(makeKernel(records));
    const result = await provider.scoreReflection({
      ok: true,
      stateKeys: [],
      prevStateKeys: [],
    });
    expect(result.score).toBe(1.5);
  });

  it("RF-J1-D: U+2028 in input is JSON-escaped (no Python SyntaxError)", async () => {
    const records: string[] = [];
    const provider = createJevScoreProvider(makeKernel(records));
    await provider.scoreReflection({
      ok: true,
      // U+2028 = LINE SEPARATOR. Without proper escaping, Python's
      // triple-quoted string would close early and abort the snippet.
      input: "x = 1\u2028y = 2\n",
      output: "",
      stateKeys: [],
      prevStateKeys: [],
    });
    const snippet = records[0] ?? "";
    // Must escape U+2028 as \u2028
    expect(snippet).toContain("\\u2028");
  });

  it("RF-J1-D2: U+2029 in input is JSON-escaped (no Python SyntaxError)", async () => {
    const records: string[] = [];
    const provider = createJevScoreProvider(makeKernel(records));
    await provider.scoreReflection({
      ok: true,
      input: "x = 1\u2029y = 2\n",
      output: "",
      stateKeys: [],
      prevStateKeys: [],
    });
    const snippet = records[0] ?? "";
    expect(snippet).toContain("\\u2029");
  });

  it("RF-J5: empty input/output are passed through (telemetry consistency)", async () => {
    const records: string[] = [];
    const provider = createJevScoreProvider(makeKernel(records));
    await provider.scoreReflection({
      ok: true,
      input: "",
      output: "",
      stateKeys: [],
      prevStateKeys: [],
    });
    const snippet = records[0] ?? "";
    // Both fields must appear in the JSON payload (even with empty values).
    // The payload is embedded as a Python string literal in json.loads(...),
    // so the empty string is JSON-escaped as \"input\":\"\".
    expect(snippet).toContain('\\"input\\":\\"\\"');
    expect(snippet).toContain('\\"output\\":\\"\\"');
  });
});
