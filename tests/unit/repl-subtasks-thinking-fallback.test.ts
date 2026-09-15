// RF-220: Subtasks pipeline — graceful degradation when sub-LLM returns
// thinking-only (no JSON). With the fix in extractAssistantText, the thinking
// content reaches the subtasks parser as input; the parser then fails JSON
// validation and the pipeline falls through to the existing fallback path
// (NOT the EmptyResponseError path).

import { describe, expect, it } from "vitest";
import {
  buildSubtasksPrompt,
  generateSubtasks,
  parseSubtasksResponse,
  SUBTASKS_CAP,
} from "../../src/repl/subtasks.js";

describe("subtasks pipeline (RF-220) — thinking-fallback degradation", () => {
  it("RF-220.S1: parser continua rejeitando thinking-only com notice 'invalid subtasks json'", () => {
    // Simulate the result of extractAssistantText with thinking-fallback:
    // the body has the marker + thinking content but no JSON array.
    const thinkingOnlyBody =
      "[thinking-only-fallback]\nLet me think about this... I should output a JSON array but I can\u2019t.";
    expect(() => parseSubtasksResponse(thinkingOnlyBody)).toThrow(/invalid subtasks json/);
  });

  it("RF-220.S2: pipeline degrada via fallback path (não via EMPTY_RESPONSE)", async () => {
    // generateSubtasks with a fake llmQuery that returns a thinking-only body.
    const fakeLlm = async () =>
      "[thinking-only-fallback]\nThe model thought but did not produce JSON.";
    const result = await generateSubtasks(
      { input: "x = 1", language: "python" },
      fakeLlm,
    );
    // llmUsed=false: the LLM was called but the output was unparseable (JSON parse failed).
    // The implementation reports llmUsed=false whenever the response cannot be used,
    // regardless of whether the call itself succeeded.
    expect(result.llmUsed).toBe(false);
    // notice is set because parsing failed.
    expect(result.notice).toBeDefined();
    expect(result.notice).toContain("subtasks unavailable");
    // Synthetic trunk is always present.
    expect(result.state.subtasks).toHaveLength(1);
    expect(result.state.subtasks[0]!.kind).toBe("trunk");
    expect(result.state.subtasks[0]!.title).toBe("execute input");
  });

  it("RF-220.S3: parser rejeita corpo com thinking-fallback marker mas JSON inválido", () => {
    const body = "[thinking-only-fallback]\nnot a valid json {oops}";
    expect(() => parseSubtasksResponse(body)).toThrow(/invalid subtasks json/);
  });

  it("RF-220.S4: prompt continua sendo construído normalmente (regression)", () => {
    const prompt = buildSubtasksPrompt("x = 1", "python");
    expect(prompt).toContain("Python script");
    expect(prompt).toContain(SUBTASKS_CAP.toString());
    expect(prompt).toContain("trunk");
  });
});
