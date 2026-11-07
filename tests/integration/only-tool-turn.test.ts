// RF-1107 / RF-1116: a real `polyrepl` turn in `onlyTool` mode.
//
// The happy path needs a real backend turn (the shell backend — bash, no interpreter
// provisioning), so it lives here and not in `tests/unit/`.
//
// Contract (RF-1107): the envelope's `[INPUT]` is the tool call, `[OUTPUT]` is the tool's
// output, and every other section is exactly what the SAME backend produces in REPL mode
// (parity per backend, RF-1116).
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { polyreplTool } from "../../src/tools/polyrepl.js";
import { consumeHelpersSection, resetHelpersGateForTests } from "../../src/repl/helpers-gate.js";

function fakeCtx(cwd: string) {
  const calls: Array<{ name: string; args: unknown }> = [];
  return {
    calls,
    ctx: {
      cwd,
      tools: [{ name: "fake_tool" }],
      executeTool: async (name: string, args: unknown) => {
        calls.push({ name, args });
        return {
          result: {
            content: [{ type: "text" as const, text: "TOOL-OUTPUT-42" }],
            details: {},
          },
          isError: false,
        };
      },
    },
  };
}

describe("RF-1107: onlyTool turn renders the tool call as [INPUT] and its output as [OUTPUT]", () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-onlytool-turn-"));
    fs.mkdirSync(path.join(root, ".agent"), { recursive: true });
  });
  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  it("RF-1107a: the envelope carries the call in [INPUT] and the tool output in [OUTPUT]", async () => {
    fs.writeFileSync(
      path.join(root, ".agent", "polyrepl-state.json"),
      JSON.stringify({ __polyrepl_only_tool__: true, __polyrepl_last_used_language__: "shell" }),
    );
    const { ctx, calls } = fakeCtx(root);
    const result = await polyreplTool.execute(
      "call-1",
      { code: '@tool fake_tool {"n":42}' },
      undefined,
      undefined,
      ctx as never,
    );
    const text = result.content.map((c) => c.text).join("\n");
    expect(calls).toEqual([{ name: "fake_tool", args: { n: 42 } }]);
    expect(text).toContain("[INPUT]");
    expect(text).toContain("fake_tool(n=42)");
    expect(text).toContain("[OUTPUT]");
    expect(text).toContain("TOOL-OUTPUT-42");
  }, 20000);

  it("RF-1104e: a failing tool surfaces its error text in [OUTPUT], never as empty success", async () => {
    fs.writeFileSync(
      path.join(root, ".agent", "polyrepl-state.json"),
      JSON.stringify({ __polyrepl_only_tool__: true, __polyrepl_last_used_language__: "shell" }),
    );
    const calls: Array<{ name: string; args: unknown }> = [];
    const ctx = {
      cwd: root,
      tools: [{ name: "fake_tool" }],
      executeTool: async (name: string, args: unknown) => {
        calls.push({ name, args });
        return {
          result: { content: [{ type: "text" as const, text: "tool exploded" }], details: {} },
          isError: true,
        };
      },
    };
    const result = await polyreplTool.execute(
      "call-3",
      { code: '@tool fake_tool {"k":1}' },
      undefined,
      undefined,
      ctx as never,
    );
    const text = result.content.map((c) => c.text).join("\n");
    expect(calls).toEqual([{ name: "fake_tool", args: { k: 1 } }]);
    expect(text).toContain("tool exploded");
  }, 20000);

  it("RF-1104a: a script is refused as a failed turn — the envelope explains the grammar and nothing runs", async () => {
    fs.writeFileSync(
      path.join(root, ".agent", "polyrepl-state.json"),
      JSON.stringify({ __polyrepl_only_tool__: true, __polyrepl_last_used_language__: "shell" }),
    );
    const { ctx, calls } = fakeCtx(root);
    const result = await polyreplTool.execute(
      "call-script",
      { code: "echo this-must-not-run" },
      undefined,
      undefined,
      ctx as never,
    );
    const text = result.content.map((c) => c.text).join("\n");
    // no tool was executed, and the script never reached the interpreter
    expect(calls).toEqual([]);
    expect(text).toContain("this-must-not-run");
    expect(text).toContain("@tool");
    expect(text).toContain("onlyTool off");
    // the script is echoed in [INPUT] only — it never reached the interpreter
    expect((text.match(/this-must-not-run/g) ?? []).length).toBe(1);
  }, 20000);

  it("RF-1114: a tool-mode turn does not consume the one-shot [HELPERS] gate", async () => {
    // The catalog describes REPL helpers and is re-armed only on session_start /
    // session_compact: consuming it in a tool turn would silently disarm it for
    // the whole session.
    fs.writeFileSync(
      path.join(root, ".agent", "polyrepl-state.json"),
      JSON.stringify({ __polyrepl_only_tool__: true, __polyrepl_last_used_language__: "shell" }),
    );
    resetHelpersGateForTests();
    const { ctx } = fakeCtx(root);
    await polyreplTool.execute(
      "call-helpers",
      { code: "@tool fake_tool {}" },
      undefined,
      undefined,
      ctx as never,
    );
    expect(consumeHelpersSection()).toBe(true);
  }, 20000);

  it("RF-1116: the same backend in REPL mode still renders its script envelope", async () => {
    fs.writeFileSync(
      path.join(root, ".agent", "polyrepl-state.json"),
      JSON.stringify({ __polyrepl_only_tool__: false, __polyrepl_last_used_language__: "shell" }),
    );
    const { ctx, calls } = fakeCtx(root);
    const result = await polyreplTool.execute(
      "call-2",
      { code: "echo hello-from-repl" },
      undefined,
      undefined,
      ctx as never,
    );
    const text = result.content.map((c) => c.text).join("\n");
    expect(calls).toEqual([]);
    expect(text).toContain("[INPUT]");
    expect(text).toContain("echo hello-from-repl");
    expect(text).toContain("hello-from-repl");
  }, 20000);
});
