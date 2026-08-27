// tests/integration/context.test.ts — [CONTEXT] end-to-end against a real Lua
// subprocess with a FAKE host modelRegistry (RNF-14: zero network in tests).
//
// RF-74: the envelope carries [CONTEXT] with the current context_general only.
// RF-75: contexts persist in AGENT_STATE.context across turns (Memento).
// RF-76: without a modelRegistry the section degrades to an explicit notice.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { luareplTool, resetSessionsForTests } from "../../src/tools/luarepl.js";

let root: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "luarepl-context-"));
});
afterEach(() => {
  resetSessionsForTests();
});

/** Fake host registry: routes context prompts vs reflection prompts by marker. */
function fakeRegistry(captured: string[]) {
  return {
    async complete(_model: unknown, context: { messages: Array<{ content: string }> }) {
      const prompt = String(context.messages[0]!.content);
      captured.push(prompt);
      const isContext = prompt.includes("session-context narrator");
      const body = isContext
        ? prompt.includes("PREVIOUS GENERAL CONTEXT")
          ? "CTX-MERGED: agent is continuing its exploration across turns."
          : "CTX-SPECIFIC: agent ran a Lua turn in the project."
        : "1. [what] reflection note";
      return { content: [{ type: "text", text: body }] };
    },
  };
}

describe("luareplTool [CONTEXT] section (RF-74..RF-76)", () => {
  // @slow: real Lua subprocess
  it("RF-74: envelope [CONTEXT] shows the generated context_general", async () => {
    const captured: string[] = [];
    const ctx = { cwd: root, modelRegistry: fakeRegistry(captured), model: {} };
    const res = await luareplTool.execute("c1", { code: "print('ctx-turn-1')" }, undefined, undefined, ctx);
    const text = res.content[0]!.text;
    expect(text).toContain("## [CONTEXT]");
    expect(text).toContain("CTX-SPECIFIC");
    const m = text.match(/## \[CONTEXT\]\n\x60\x60\x60text\n([\s\S]*?)\n\x60\x60\x60/);
    expect(m?.[1]).toBe("CTX-SPECIFIC: agent ran a Lua turn in the project.");
  }, 15_000);

  // @slow: real Lua subprocess, two turns
  it("RF-75: second turn merges with the persisted previous general from AGENT_STATE", async () => {
    const captured: string[] = [];
    const ctx = { cwd: root, modelRegistry: fakeRegistry(captured), model: {} };
    await luareplTool.execute("c2a", { code: "print('turn A')" }, undefined, undefined, ctx);
    const res = await luareplTool.execute("c2b", { code: "print('turn B')" }, undefined, undefined, ctx);
    expect(res.content[0]!.text).toContain("CTX-MERGED");
    // the merge prompt received the previous general persisted in AGENT_STATE
    const mergePrompt = captured.find((p) => p.includes("PREVIOUS GENERAL CONTEXT"));
    expect(mergePrompt).toBeDefined();
    expect(mergePrompt).toContain("CTX-SPECIFIC");
    // and AGENT_STATE.context is queryable inside the REPL (turn counter = 2)
    const res3 = await luareplTool.execute(
      "c2c",
      { code: "return AGENT_STATE.context.turn" },
      undefined,
      undefined,
      { cwd: root }, // no registry: context pipeline degrades, state stays readable
    );
    expect(res3.content[0]!.text).toContain("=> 2");
  }, 30_000);

  // @slow: real Lua subprocess
  it("RF-76: without modelRegistry the section shows an explicit notice and the turn succeeds", async () => {
    const res = await luareplTool.execute("c3", { code: "print('plain')" }, undefined, undefined, { cwd: root });
    const text = res.content[0]!.text;
    expect(text).toContain("## [CONTEXT]");
    expect(text).toMatch(/context unavailable/i);
    expect(res.details.status).toBe("ok");
  }, 15_000);
});
