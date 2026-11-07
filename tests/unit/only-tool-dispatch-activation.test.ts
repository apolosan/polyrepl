// ROUND 1 (RED) — RF-ONLYTOOL-ANY-22 / RF-ONLYTOOL-ANY-23: dispatch-time lazy activation.
//
// JEV ruling cited (jev, pane wM:p1B): activation happens LAZILY at dispatch time —
// the boundary guard is untouched (existing RF-12/RF-905 tests keep passing); the
// explicit `builtin off` / `extension off` veto means "not declared to the model",
// never "unreachable by polyrepl". Live probe that motivated this: shipped default
// answered `onlyTool: "read" is not exposed by this host. Callable now: polyrepl,
// rea_*(+355 more)` because target families were never activated and the context
// has no registry (no ctx.getAllTools on pi 1.5.0 — registry only via injected
// extension API pi.getAllTools()/pi.setActiveTools()).
//
// Contract pinned here (implementer: src/tools/polyrepl.ts, round 3):
// - registry from injected extension API (getToolRegistryApi().getAllTools()),
//   ctx.getAllTools?.() kept as harmless fallback;
// - REGISTERED-but-not-callable target -> activate its inactive family members
//   IN MEMORY ONLY (setActiveTools), then execute; NOTHING persisted;
// - already callable -> no activation; NOT registered -> existing in-envelope
//   error path (bounded, no throw, no execution); veto never blocks dispatch.
//
// RED-first (AGENTS.md Restrictions 2/4): no implementation in this round.
// Imports are limited to modules that exist today (polyrepl.js, builtin-guard.js),
// so failures are ASSERTION failures (meaningful RED), never module-resolution
// errors. The not-yet-existing seam (setToolRegistryApi/getToolRegistryApi, round 3
// adds it to src/repl/builtin-guard.ts) is reached via optional chaining.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { polyreplTool, resetLiveLanguageForTests } from "../../src/tools/polyrepl.js";
import { rememberOnlyToolRoot } from "../../src/repl/only-tool-flag.js";
import * as builtinGuard from "../../src/repl/builtin-guard.js";

interface RegistryEntry {
  name: string;
  sourceInfo?: { source?: string };
}

interface ToolRegistryApi {
  getAllTools(): RegistryEntry[];
  getActiveTools(): string[];
  setActiveTools(names: string[]): void;
}

type GuardWithSeam = {
  setToolRegistryApi?: (api: ToolRegistryApi | null) => void;
  getToolRegistryApi?: () => ToolRegistryApi | null;
};

function seam(): GuardWithSeam {
  return builtinGuard as unknown as GuardWithSeam;
}

function injectRegistry(api: ToolRegistryApi | null): void {
  const fn = seam().setToolRegistryApi;
  if (typeof fn === "function") fn(api);
}

function seamExists(): boolean {
  return (
    typeof seam().setToolRegistryApi === "function" &&
    typeof seam().getToolRegistryApi === "function"
  );
}

function writeState(root: string, data: Record<string, unknown>): void {
  fs.mkdirSync(path.join(root, ".agent"), { recursive: true });
  fs.writeFileSync(path.join(root, ".agent", "polyrepl-state.json"), JSON.stringify(data));
}

function readStateBytes(root: string): string | null {
  const p = path.join(root, ".agent", "polyrepl-state.json");
  return fs.existsSync(p) ? fs.readFileSync(p, "utf8") : null;
}

function makeRegistry(entries: RegistryEntry[], initialActive: string[]) {
  let active = [...initialActive];
  const setActiveTools = vi.fn((names: string[]) => {
    active = [...names];
  });
  const api: ToolRegistryApi = {
    getAllTools: () => entries.map((e) => ({ ...e, sourceInfo: e.sourceInfo ? { ...e.sourceInfo } : undefined })),
    getActiveTools: () => [...active],
    setActiveTools: ((names: string[]) => setActiveTools(names)) as ToolRegistryApi["setActiveTools"],
  };
  return { api, setActiveTools, getActive: () => [...active] };
}

interface FakeOutcome {
  result: { content: Array<{ type: "text"; text: string }>; details: Record<string, unknown> };
  isError: boolean;
}

function makeCtx(over: Record<string, unknown> = {}) {
  const calls: Array<{ name: string; args: unknown }> = [];
  const ctx: Record<string, unknown> = {
    cwd: "",
    tools: [{ name: "polyrepl" }],
    executeTool: async (name: string, args: unknown): Promise<FakeOutcome> => {
      calls.push({ name, args });
      return {
        result: { content: [{ type: "text", text: `OUTPUT:${String(name)}` }], details: {} },
        isError: false,
      };
    },
    ...over,
  };
  return { ctx, calls };
}

async function runDispatch(
  ctx: unknown,
  code: string,
): Promise<{ text: string; details: Record<string, unknown>; error?: unknown }> {
  try {
    const result = await (polyreplTool as unknown as {
      execute: (
        id: string,
        params: { code: string },
        signal: undefined,
        onUpdate: undefined,
        ctx: unknown,
      ) => Promise<{ content: Array<{ type: "text"; text: string }>; details: Record<string, unknown> }>;
    }).execute("call-1", { code }, undefined, undefined, ctx);
    return { text: result.content.map((c) => c.text).join("\n"), details: result.details };
  } catch (error) {
    return { text: "", details: {}, error };
  }
}

const SHELL_HINT = { __polyrepl_only_tool__: true, __polyrepl_last_used_language__: "shell" };

describe("RF-ONLYTOOL-ANY-22: dispatch-time lazy activation (injected registry, memory-only)", () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-ot22-"));
    resetLiveLanguageForTests();
  });

  afterEach(() => {
    injectRegistry(null);
    resetLiveLanguageForTests();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("RF-ONLYTOOL-ANY-22a: registered-but-inactive builtin is activated in memory then executed, state file byte-identical", async () => {
    expect(seamExists()).toBe(true);
    writeState(root, { ...SHELL_HINT });
    const before = readStateBytes(root);
    const reg = makeRegistry(
      [
        { name: "polyrepl", sourceInfo: { source: "extension" } },
        { name: "read", sourceInfo: { source: "builtin" } },
        { name: "edit", sourceInfo: { source: "builtin" } },
        { name: "bash", sourceInfo: { source: "builtin" } },
        { name: "some-ext-tool", sourceInfo: { source: "extension" } },
      ],
      ["polyrepl"],
    );
    injectRegistry(reg.api);
    const { ctx, calls } = makeCtx({ cwd: root });
    const { text, details, error } = await runDispatch(ctx, '@tool read {"path":"a.txt"}');
    expect(error).toBeUndefined();
    expect(calls).toEqual([{ name: "read", args: { path: "a.txt" } }]);
    expect(reg.setActiveTools.mock.calls.length).toBeGreaterThan(0);
    const last = reg.setActiveTools.mock.calls.at(-1)?.[0] ?? [];
    expect(last).toContain("read");
    expect(last).toContain("polyrepl");
    expect(text).toContain("OUTPUT:read");
    expect((details as { toolName?: string }).toolName).toBe("read");
    expect(readStateBytes(root)).toBe(before);
  });

  it("RF-ONLYTOOL-ANY-22b: extension target activates only its family, builtins stay untouched", async () => {
    expect(seamExists()).toBe(true);
    writeState(root, { ...SHELL_HINT });
    const before = readStateBytes(root);
    const reg = makeRegistry(
      [
        { name: "polyrepl", sourceInfo: { source: "extension" } },
        { name: "read", sourceInfo: { source: "builtin" } },
        { name: "edit", sourceInfo: { source: "builtin" } },
        { name: "ext-alpha", sourceInfo: { source: "extension" } },
        { name: "ext-beta", sourceInfo: { source: "extension" } },
      ],
      ["polyrepl"],
    );
    injectRegistry(reg.api);
    const { ctx, calls } = makeCtx({ cwd: root });
    const { text, error } = await runDispatch(ctx, '@tool ext-beta {"ticket_id":"T-7"}');
    expect(error).toBeUndefined();
    expect(calls).toEqual([{ name: "ext-beta", args: { ticket_id: "T-7" } }]);
    const last = reg.setActiveTools.mock.calls.at(-1)?.[0] ?? [];
    expect(last).toContain("ext-beta");
    expect(last).toContain("ext-alpha");
    expect(last).not.toContain("read");
    expect(last).not.toContain("edit");
    expect(text).toContain("OUTPUT:ext-beta");
    expect(readStateBytes(root)).toBe(before);
  });

  it("RF-ONLYTOOL-ANY-22c: injected registry wins over a disagreeing ctx.getAllTools fallback", async () => {
    expect(seamExists()).toBe(true);
    writeState(root, { ...SHELL_HINT });
    const reg = makeRegistry(
      [
        { name: "polyrepl", sourceInfo: { source: "extension" } },
        { name: "read", sourceInfo: { source: "builtin" } },
      ],
      ["polyrepl"],
    );
    injectRegistry(reg.api);
    // Fallback claims the world is empty; the injected registry knows "read".
    const { ctx, calls } = makeCtx({ cwd: root, getAllTools: () => [] });
    const { text, error } = await runDispatch(ctx, '@tool read {"path":"b.txt"}');
    expect(error).toBeUndefined();
    expect(calls).toEqual([{ name: "read", args: { path: "b.txt" } }]);
    expect(reg.setActiveTools.mock.calls.length).toBeGreaterThan(0);
    expect(text).toContain("OUTPUT:read");
  });

  it("RF-ONLYTOOL-ANY-22d: without injection the ctx.getAllTools fallback still yields the inactive hint (no execution)", async () => {
    injectRegistry(null);
    writeState(root, { ...SHELL_HINT });
    const { ctx, calls } = makeCtx({
      cwd: root,
      getAllTools: () => [{ name: "write", sourceInfo: { source: "builtin" } }],
    });
    const { text, error } = await runDispatch(ctx, '@tool write {"path":"x","content":"y"}');
    expect(error).toBeUndefined();
    expect(calls).toEqual([]);
    expect(text).toContain("/polyrepl builtin on");
    expect(text).toContain("write");
  });

  it("RF-ONLYTOOL-ANY-22e: already-callable target executes with zero activation", async () => {
    expect(seamExists()).toBe(true);
    writeState(root, { ...SHELL_HINT });
    const reg = makeRegistry(
      [
        { name: "polyrepl", sourceInfo: { source: "extension" } },
        { name: "read", sourceInfo: { source: "builtin" } },
      ],
      ["polyrepl", "read"],
    );
    injectRegistry(reg.api);
    const { ctx, calls } = makeCtx({ cwd: root, tools: [{ name: "polyrepl" }, { name: "read" }] });
    const { text, error } = await runDispatch(ctx, '@tool read {"path":"c.txt"}');
    expect(error).toBeUndefined();
    expect(calls).toEqual([{ name: "read", args: { path: "c.txt" } }]);
    expect(reg.setActiveTools).not.toHaveBeenCalled();
    expect(text).toContain("OUTPUT:read");
  });

  it("RF-ONLYTOOL-ANY-22f: unregistered target uses the bounded in-envelope error path (no throw, no execution, no activation)", async () => {
    expect(seamExists()).toBe(true);
    writeState(root, { ...SHELL_HINT });
    const reg = makeRegistry(
      [
        { name: "polyrepl", sourceInfo: { source: "extension" } },
        { name: "read", sourceInfo: { source: "builtin" } },
      ],
      ["polyrepl"],
    );
    injectRegistry(reg.api);
    const { ctx, calls } = makeCtx({ cwd: root });
    const { text, error } = await runDispatch(ctx, "@tool nope_tool_xyz {}");
    expect(error).toBeUndefined();
    expect(calls).toEqual([]);
    expect(reg.setActiveTools).not.toHaveBeenCalled();
    expect(text).toContain("nope_tool_xyz");
    expect(text).not.toContain("Callable tools:");
  });

  it("RF-ONLYTOOL-ANY-22g: empty registry reports unknown tool without executing or activating", async () => {
    expect(seamExists()).toBe(true);
    writeState(root, { ...SHELL_HINT });
    const reg = makeRegistry([{ name: "polyrepl", sourceInfo: { source: "extension" } }], ["polyrepl"]);
    injectRegistry(reg.api);
    const { ctx, calls } = makeCtx({ cwd: root });
    const { text, error } = await runDispatch(ctx, "@tool ghost_thing {}");
    expect(error).toBeUndefined();
    expect(calls).toEqual([]);
    expect(reg.setActiveTools).not.toHaveBeenCalled();
    expect(text).toContain("ghost_thing");
  });

  it("RF-ONLYTOOL-ANY-22h: family with many members activates the whole inactive family in one update", async () => {
    expect(seamExists()).toBe(true);
    writeState(root, { ...SHELL_HINT });
    const builtins = Array.from({ length: 8 }, (_, i) => ({
      name: `fam_read_${i}`,
      sourceInfo: { source: "builtin" },
    }));
    const exts = Array.from({ length: 5 }, (_, i) => ({
      name: `fam_ext_${i}`,
      sourceInfo: { source: "extension" },
    }));
    const reg = makeRegistry(
      [{ name: "polyrepl", sourceInfo: { source: "extension" } }, ...builtins, ...exts],
      ["polyrepl"],
    );
    injectRegistry(reg.api);
    const { ctx, calls } = makeCtx({ cwd: root });
    const { error } = await runDispatch(ctx, '@tool fam_read_5 {"k":5}');
    expect(error).toBeUndefined();
    expect(calls).toEqual([{ name: "fam_read_5", args: { k: 5 } }]);
    expect(reg.setActiveTools.mock.calls.length).toBeGreaterThan(0);
    const last = reg.setActiveTools.mock.calls.at(-1)?.[0] ?? [];
    for (const b of builtins) expect(last).toContain(b.name);
    for (const e of exts) expect(last).not.toContain(e.name);
  });

  it("RF-ONLYTOOL-ANY-22i: host without executeTool answers the version hint with no activation and no throw", async () => {
    expect(seamExists()).toBe(true);
    writeState(root, { ...SHELL_HINT });
    const reg = makeRegistry(
      [
        { name: "polyrepl", sourceInfo: { source: "extension" } },
        { name: "read", sourceInfo: { source: "builtin" } },
      ],
      ["polyrepl"],
    );
    injectRegistry(reg.api);
    const { ctx, calls } = makeCtx({ cwd: root, executeTool: undefined });
    const { text, error } = await runDispatch(ctx, '@tool read {"path":"d.txt"}');
    expect(error).toBeUndefined();
    expect(calls).toEqual([]);
    expect(reg.setActiveTools).not.toHaveBeenCalled();
    expect(text).toMatch(/0\.99/);
    expect(text).toMatch(/Upgrade pi/);
  });

  it("RF-ONLYTOOL-ANY-22j: isError from the target still surfaces after activation (no throw, output preserved)", async () => {
    expect(seamExists()).toBe(true);
    writeState(root, { ...SHELL_HINT });
    const reg = makeRegistry(
      [
        { name: "polyrepl", sourceInfo: { source: "extension" } },
        { name: "edit", sourceInfo: { source: "builtin" } },
      ],
      ["polyrepl"],
    );
    injectRegistry(reg.api);
    const { ctx, calls } = makeCtx({
      cwd: root,
      executeTool: async (name: string, args: unknown) => {
        calls.push({ name, args });
        return {
          result: { content: [{ type: "text", text: "TARGET-FAILED-EDIT" }], details: {} },
          isError: true,
        };
      },
    });
    const { text, details, error } = await runDispatch(ctx, '@tool edit {"path":"e.txt"}');
    expect(error).toBeUndefined();
    expect(calls).toEqual([{ name: "edit", args: { path: "e.txt" } }]);
    expect(reg.setActiveTools.mock.calls.length).toBeGreaterThan(0);
    expect(text).toContain("TARGET-FAILED-EDIT");
    expect((details as { toolName?: string }).toolName).toBe("edit");
  });

  it("RF-ONLYTOOL-ANY-22k: the explicit tool-call mode still dispatches with lazy activation", async () => {
    expect(seamExists()).toBe(true);
    fs.mkdirSync(path.join(root, ".agent"), { recursive: true });
    // RF-NARR-REG (§5.5): the shipped default is SCRIPT mode, so the tool-call
    // dispatch is the explicit opt-in (resolved from the SESSION root).
    fs.writeFileSync(
      path.join(root, ".agent", "polyrepl-state.json"),
      JSON.stringify({ __polyrepl_only_tool__: true }),
    );
    rememberOnlyToolRoot(root);
    const reg = makeRegistry(
      [
        { name: "polyrepl", sourceInfo: { source: "extension" } },
        { name: "bash", sourceInfo: { source: "builtin" } },
      ],
      ["polyrepl"],
    );
    injectRegistry(reg.api);
    const { ctx, calls } = makeCtx({ cwd: root });
    const { text, error } = await runDispatch(ctx, '@tool bash {"cmd":"echo hi"}');
    expect(error).toBeUndefined();
    expect(calls).toEqual([{ name: "bash", args: { cmd: "echo hi" } }]);
    expect(reg.setActiveTools.mock.calls.length).toBeGreaterThan(0);
    expect(text).toContain("OUTPUT:bash");
  });
});

describe("RF-ONLYTOOL-ANY-23: the builtin/extension veto never blocks a dispatch", () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-ot23-"));
    resetLiveLanguageForTests();
  });

  afterEach(() => {
    injectRegistry(null);
    resetLiveLanguageForTests();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("RF-ONLYTOOL-ANY-23a: builtin off veto still dispatches a builtin target, veto key preserved byte-identical", async () => {
    expect(seamExists()).toBe(true);
    writeState(root, {
      ...SHELL_HINT,
      __polyrepl_builtin_user_pref__: false,
    });
    const before = readStateBytes(root);
    const reg = makeRegistry(
      [
        { name: "polyrepl", sourceInfo: { source: "extension" } },
        { name: "read", sourceInfo: { source: "builtin" } },
        { name: "bash", sourceInfo: { source: "builtin" } },
      ],
      ["polyrepl"],
    );
    injectRegistry(reg.api);
    const { ctx, calls } = makeCtx({ cwd: root });
    const { text, error } = await runDispatch(ctx, '@tool bash {"cmd":"echo veto-builtin"}');
    expect(error).toBeUndefined();
    expect(calls).toEqual([{ name: "bash", args: { cmd: "echo veto-builtin" } }]);
    expect(reg.setActiveTools.mock.calls.length).toBeGreaterThan(0);
    expect(text).toContain("OUTPUT:bash");
    const after = readStateBytes(root);
    expect(after).toBe(before);
    expect((JSON.parse(after ?? "{}") as Record<string, unknown>).__polyrepl_builtin_user_pref__).toBe(false);
  });

  it("RF-ONLYTOOL-ANY-23b: extension off veto still dispatches an extension target, veto key preserved", async () => {
    expect(seamExists()).toBe(true);
    writeState(root, {
      ...SHELL_HINT,
      __polyrepl_extension_user_pref__: false,
    });
    const before = readStateBytes(root);
    const reg = makeRegistry(
      [
        { name: "polyrepl", sourceInfo: { source: "extension" } },
        { name: "ext-vetoed", sourceInfo: { source: "extension" } },
        { name: "read", sourceInfo: { source: "builtin" } },
      ],
      ["polyrepl"],
    );
    injectRegistry(reg.api);
    const { ctx, calls } = makeCtx({ cwd: root });
    const { text, error } = await runDispatch(ctx, '@tool ext-vetoed {"q":42}');
    expect(error).toBeUndefined();
    expect(calls).toEqual([{ name: "ext-vetoed", args: { q: 42 } }]);
    expect(text).toContain("OUTPUT:ext-vetoed");
    expect(readStateBytes(root)).toBe(before);
  });

  it("RF-ONLYTOOL-ANY-23c: both vetos off still dispatch (veto is declaration-only, not reachability)", async () => {
    expect(seamExists()).toBe(true);
    writeState(root, {
      ...SHELL_HINT,
      __polyrepl_builtin_user_pref__: false,
      __polyrepl_extension_user_pref__: false,
    });
    const before = readStateBytes(root);
    const reg = makeRegistry(
      [
        { name: "polyrepl", sourceInfo: { source: "extension" } },
        { name: "read", sourceInfo: { source: "builtin" } },
        { name: "ext-both", sourceInfo: { source: "extension" } },
      ],
      ["polyrepl"],
    );
    injectRegistry(reg.api);
    const { ctx, calls } = makeCtx({ cwd: root });
    const { text, error } = await runDispatch(ctx, '@tool read {"path":"veto-both.txt"}');
    expect(error).toBeUndefined();
    expect(calls).toEqual([{ name: "read", args: { path: "veto-both.txt" } }]);
    expect(text).toContain("OUTPUT:read");
    expect(readStateBytes(root)).toBe(before);
  });
});
