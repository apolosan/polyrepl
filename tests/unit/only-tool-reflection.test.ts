// RF-1115: the reflection and the learner action text follow the ACTION, not the script.
//
// RED-first (AGENTS.md Restriction 2): the mode-neutral wording did not exist.
//
// In TOOL mode the analyzed action is a tool call, so the reflection must not announce
// "lua script" and the learner must not record "executed script: …" — otherwise the
// action universe is mislabeled and distinct tool calls can collapse into one row.
// The script path is the regression sentinel: it must stay byte-identical.
import { describe, expect, it } from "vitest";
import { generateReflection, reflectionScriptLabel } from "../../src/repl/reflection.js";
import { actionTextForTurn } from "../../src/repl/learning-v3.js";

const baseInput = (over: Record<string, unknown> = {}) => ({
  input: "print(1)",
  output: "1",
  ok: true,
  stateKeys: [],
  durationMs: 1,
  scriptBytes: 8,
  outputBytes: 1,
  truncated: false,
  dumpOk: true,
  ...over,
});

describe("RF-1115a: the action label follows the action kind", () => {
  it("keeps the script label by default (regression sentinel)", () => {
    expect(reflectionScriptLabel("lua")).toBe("lua script");
  });

  it("labels a tool call as a tool call", () => {
    expect(reflectionScriptLabel("lua", "tool")).toBe("lua tool call");
  });
});

describe("RF-1115b: the reflection prompt names the action it analyzed", () => {
  it("uses SCRIPT for a script turn", async () => {
    let prompt = "";
    const result = await generateReflection(
      baseInput(),
      async (p: string) => {
        prompt = p;
        return "analysis body";
      },
      "lua",
    );
    expect(prompt).toContain("SCRIPT (lua script");
    expect(result.actionSummary).toContain("action: lua script →");
  });

  it("uses TOOL CALL for a tool turn and never claims a script", async () => {
    let prompt = "";
    const result = await generateReflection(
      baseInput({ input: "fake_tool(n=42)", actionKind: "tool" }),
      async (p: string) => {
        prompt = p;
        return "analysis body";
      },
      "lua",
    );
    expect(prompt).toContain("TOOL CALL (lua tool call");
    expect(prompt).not.toContain("SCRIPT (");
    expect(result.actionSummary).toContain("action: lua tool call →");
  });
});

describe("RF-1115c: the learner action text records the tool call", () => {
  it("keeps the script form by default (regression sentinel)", () => {
    expect(actionTextForTurn(null, "print(1)")).toBe("executed script: print(1)");
  });

  it("records a tool call distinctly", () => {
    expect(actionTextForTurn(null, "fake_tool(n=42)", "tool")).toBe("tool call: fake_tool(n=42)");
  });

  it("keeps two distinct tool calls as two distinct actions", () => {
    expect(actionTextForTurn(null, "a()", "tool")).not.toBe(actionTextForTurn(null, "b()", "tool"));
  });
});
