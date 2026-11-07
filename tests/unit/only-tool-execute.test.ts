// RF-1103 / RF-1104: the `onlyTool` branch of the consolidated `polyrepl` tool.
//
// RED-first (AGENTS.md Restriction 2): written before the implementation.
//
// These cases cover the FAIL-CLOSED paths only: they must never execute a tool.
//
// AMENDED 2026-10-26 (Restriction 15, exception (a) — documented RF/RNF amendment):
// RF-1104 was amended by docs/ONLY_TOOL_MODE_BUILTIN.md §6 P3 (user instruction:
// "Inicie o desenvolvimento/implementação do plano em docs/ONLY_TOOL_MODE_BUILTIN.md").
// The pre-flight errors are no longer THROWN — they surface as in-envelope failed
// turns (RF-ONLYTOOL-ANY-06/07/09/11: never-throw, bounded, actionable). The
// original intent of each case is preserved: no tool executes, and the message
// still identifies the problem (the callable set / the self-recursion / the host).
// The happy path lives in tests/integration/only-tool-turn.test.ts.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { polyreplTool } from "../../src/tools/polyrepl.js";
import { rememberOnlyToolRoot } from "../../src/repl/only-tool-flag.js";

interface FakeOutcome {
  result: { content: Array<{ type: "text"; text: string }>; details: Record<string, unknown> };
  isError: boolean;
}

function makeCtx(over: Partial<Record<string, unknown>> = {}) {
  const calls: Array<{ name: string; args: unknown }> = [];
  const ctx = {
    cwd: "",
    tools: [{ name: "fake_tool" }, { name: "other_tool" }],
    executeTool: async (name: string, args: unknown): Promise<FakeOutcome> => {
      calls.push({ name, args });
      return {
        result: { content: [{ type: "text", text: "TOOL-OUTPUT" }], details: {} },
        isError: false,
      };
    },
    ...over,
  };
  return { ctx, calls };
}

describe("RF-1104: onlyTool mode rejects unusable payloads before any tool runs", () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-onlytool-exec-"));
    fs.mkdirSync(path.join(root, ".agent"), { recursive: true });
    fs.writeFileSync(
      path.join(root, ".agent", "polyrepl-state.json"),
      JSON.stringify({ __polyrepl_only_tool__: true }),
    );
  });
  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("RF-1103b: with the mode explicitly ON a tool call is executed", async () => {
    // RF-NARR-REG (§5.5): the shipped default is SCRIPT mode; the tool-call
    // behaviour is the explicit opt-in, resolved from the SESSION root.
    const { ctx, calls } = makeCtx({ cwd: root });
    fs.rmSync(path.join(root, ".agent", "polyrepl-state.json"), { force: true });
    rememberOnlyToolRoot(root);
    fs.mkdirSync(path.join(root, ".agent"), { recursive: true });
    fs.writeFileSync(
      path.join(root, ".agent", "polyrepl-state.json"),
      JSON.stringify({ __polyrepl_only_tool__: true }),
    );
    const result = await polyreplTool
      .execute("call-1", { code: '@tool fake_tool {"k":1}' }, undefined, undefined, ctx as never)
      .catch((err: unknown) => err);
    expect(calls).toEqual([{ name: "fake_tool", args: { k: 1 } }]);
    expect(result).toBeDefined();
  });

  it("RF-1104b/RF-ANY-06: an unknown tool is rejected as an in-envelope failed turn naming the callable tools", async () => {
    const { ctx, calls } = makeCtx({ cwd: root });
    const result = await polyreplTool.execute(
      "call-1", { code: "@tool nope_tool {}" }, undefined, undefined, ctx as never,
    );
    const text = result.content.map((c) => c.text).join("\n");
    expect(calls).toEqual([]);
    expect(text).toContain("fake_tool"); // the callable set is still identified
    expect(text).not.toContain("Callable tools:"); // but bounded — no registry dump
  });

  it("RF-1104c/RF-ANY-09: 'polyrepl' cannot be its own target (self-recursion) — envelope, not throw", async () => {
    const { ctx, calls } = makeCtx({ cwd: root, tools: [{ name: "polyrepl" }] });
    const result = await polyreplTool.execute(
      "call-1", { code: "@tool polyrepl {}" }, undefined, undefined, ctx as never,
    );
    const text = result.content.map((c) => c.text).join("\n");
    expect(calls).toEqual([]);
    expect(text).toMatch(/cannot be its own target/);
  });

  it("RF-1104d/RF-ANY-07: a host without nested tool support fails with the version hint, not a TypeError", async () => {
    const { ctx, calls } = makeCtx({ cwd: root, executeTool: undefined });
    const result = await polyreplTool.execute(
      "call-1", { code: "@tool fake_tool {}" }, undefined, undefined, ctx as never,
    );
    const text = result.content.map((c) => c.text).join("\n");
    expect(calls).toEqual([]);
    expect(text).toMatch(/0\.99/);
    expect(text).toMatch(/Upgrade pi/);
  });
});
