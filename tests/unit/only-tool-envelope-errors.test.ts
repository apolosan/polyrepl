// RF-ONLYTOOL-ANY-06/07/09/11/15/18/19 (docs/ONLY_TOOL_MODE_BUILTIN.md §6 P3/P4/P7):
// every pre-flight failure of an onlyTool dispatch surfaces as an IN-ENVELOPE failed
// turn — the call resolves (never throws), nothing executes, the message is actionable
// and rendered exactly once.
//
// RED-first (AGENTS.md Restriction 2): written before the implementation. Mirrors the
// fixture style of tests/unit/only-tool-execute.test.ts (tmp root + flag file + fake ctx).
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
    tools: [{ name: "fake_tool" }],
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

async function run(
  ctx: unknown,
  code: string,
): Promise<{ text: string; error?: unknown }> {
  try {
    const result = await polyreplTool.execute("call-1", { code }, undefined, undefined, ctx as never);
    return { text: result.content.map((c) => c.text).join("\n") };
  } catch (error) {
    return { text: "", error };
  }
}

describe("RF-ONLYTOOL-ANY: dispatch failures are actionable envelope turns, never throws", () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-onlytool-any-"));
    fs.mkdirSync(path.join(root, ".agent"), { recursive: true });
    fs.writeFileSync(
      path.join(root, ".agent", "polyrepl-state.json"),
      JSON.stringify({ __polyrepl_only_tool__: true, __polyrepl_last_used_language__: "shell" }),
    );
  });
  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("RF-ANY-06e: an inactive known built-in resolves with the activation hint — no throw, no execution", async () => {
    const { ctx, calls } = makeCtx({
      cwd: root,
      getAllTools: () => [{ name: "write", sourceInfo: { source: "builtin" } }],
    });
    const { text, error } = await run(ctx, '@tool write {"path":"x","content":"y"}');
    expect(error).toBeUndefined();
    expect(calls).toEqual([]);
    expect(text).toContain("/polyrepl builtin on");
    expect(text).not.toContain("Callable tools:");
  });

  it("RF-ANY-07b: a host without executeTool yields the version hint inside the envelope, no TypeError", async () => {
    const { ctx, calls } = makeCtx({ cwd: root, executeTool: undefined });
    const { text, error } = await run(ctx, "@tool fake_tool {}");
    expect(error).toBeUndefined();
    expect(calls).toEqual([]);
    expect(text).toMatch(/0\.99/);
    expect(text).toMatch(/Upgrade pi/);
  });

  it("RF-ANY-09b: '@tool polyrepl' resolves with the self-recursion hint, nothing executes", async () => {
    const { ctx, calls } = makeCtx({ cwd: root, tools: [{ name: "polyrepl" }] });
    const { text, error } = await run(ctx, "@tool polyrepl {}");
    expect(error).toBeUndefined();
    expect(calls).toEqual([]);
    expect(text).toMatch(/cannot be its own target/);
  });

  it("RF-ANY-11b: the unknown-tool error is bounded — first names only, no registry dump", async () => {
    const callable = Array.from({ length: 30 }, (_, i) => `t${i}_${"n".repeat(40)}`);
    const { ctx, calls } = makeCtx({ cwd: root, tools: callable.map((name) => ({ name })) });
    const { text, error } = await run(ctx, "@tool nope_tool {}");
    expect(error).toBeUndefined();
    expect(calls).toEqual([]);
    // The bound wins over "10 names": the clamp shows as many as fit and the tail
    // counts what was actually omitted (asserted exactly in the classifier test).
    expect(text).toMatch(/\(\+\d+ more\)/);
    expect(text).not.toContain("Callable tools:");
  });

  it("RF-ANY-18: a rejected script's grammar notice appears EXACTLY once and no shell-failure noise leaks", async () => {
    const { ctx, calls } = makeCtx({ cwd: root });
    const { text, error } = await run(ctx, "echo this-must-not-run");
    expect(error).toBeUndefined();
    expect(calls).toEqual([]);
    expect((text.match(/must be a tool call/g) ?? []).length).toBe(1);
    expect(text).not.toContain("shell turn failed");
    expect(text).not.toContain("turn failed before snapshot");
  });

  it("RF-ANY-15: the onlyTool description carries the three contract clauses (recovery, native fallback, doctor)", async () => {
    // RF-NARR-REG (§5.5): the shipped default is SCRIPT mode; the tool-call
    // description is the explicit opt-in, resolved from the SESSION root.
    rememberOnlyToolRoot(root);
    const raw = (polyreplTool as unknown as { description: unknown }).description;
    const description = typeof raw === "function" ? String((raw as () => unknown)()) : String(raw);
    expect(description).toContain("/polyrepl extension on");
    expect(description).toMatch(/natively/);
    expect(description).toContain("@doctor");
  });

  it("RF-ANY-19: '@doctor' reports session health without executing any target tool", async () => {
    const { ctx, calls } = makeCtx({
      cwd: root,
      getAllTools: () => [
        { name: "fake_tool", sourceInfo: { source: "builtin" } },
        { name: "polyrepl", sourceInfo: { source: "extension" } },
      ],
    });
    const { text, error } = await run(ctx, "@doctor");
    expect(error).toBeUndefined();
    expect(calls).toEqual([]);
    expect(text).toContain("ONLYTOOL DOCTOR");
    expect(text).toMatch(/nested executor:\s*present/);
    expect(text).toMatch(/verdict:\s*PASS/);
  });
});
