// tests/unit/polyrepl-hint-priority.test.ts
//
// RF-99.override: polyreplTool.execute() routes BOTH backends by state only.
// The persisted language hint set by `/polyrepl <lang> on` (via
// rememberLanguage → .agent/polyrepl-state.json → recallLanguage) is the
// SOLE source of truth, with an explicit `params.language` overriding and
// DEFAULT_REPL ("python") as the no-hint fallback. The historical
// a content-based heuristic that regex-guessed Lua vs Python from syntax
// markers was REMOVED: routing is now strict, and sending Lua syntax to a
// Python-active REPL is the agent's mistake (the Python kernel returns a
// syntax error, by design).
//
// The contract under test: explicit > hint > DEFAULT_REPL. Nothing else.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
describe("RF-99.override: persisted hint takes precedence over strong signals", () => {
  let tmpDir: string;
  let originalCwd: string;
  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-hint-"));
    originalCwd = process.cwd();
    process.chdir(tmpDir);
  });
  afterEach(() => {
    process.chdir(originalCwd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });
  it("RF-99.override.1: when hint=python and the script is plain Lua, polyrepl routes to python", async () => {
    // Seed the persisted hint as python.
    fs.mkdirSync(path.join(tmpDir, ".agent"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, ".agent", "polyrepl-state.json"),
      JSON.stringify({ __polyrepl_last_used_language__: "python" }),
    );
    // Spy on both underlying tools to see which one gets called. The
    // polyrepl tool is expected to call the python backend because the
    // hint says python, even though the script is a plain Lua snippet.
    const { luareplTool } = await import("../../src/tools/luarepl.js");
    const { pyreplTool } = await import("../../src/tools/pyrepl.js");
    const luaSpy = vi.spyOn(luareplTool, "execute");
    const pySpy = vi.spyOn(pyreplTool, "execute");
    // Fake the underlying tool's response so we don't actually launch a kernel.
    luaSpy.mockResolvedValue({
      content: [{ type: "text", text: "lua-output" }],
      details: {},
    } as never);
    pySpy.mockResolvedValue({
      content: [{ type: "text", text: "py-output" }],
      details: {},
    } as never);
    // The polyreplTool needs an ExtensionContext; build a minimal stand-in
    // matching its contract. The cwd drives recallLanguage().
    const { polyreplTool } = await import("../../src/tools/polyrepl.js");
    const ctx = { cwd: tmpDir };
    // A plain Lua script: this used to win via the "local" strong signal.
    const code = 'local x = 1; print(x)';
    await polyreplTool.execute("call-1", { code }, undefined, undefined, ctx);
    // The hint says python, so the python backend must run.
    expect(pySpy, "python backend should have been invoked").toHaveBeenCalledTimes(1);
    expect(luaSpy, "lua backend should NOT have been invoked when hint=python").not.toHaveBeenCalled();
  });
  it("RF-99.override.2: when hint=lua and the script is plain Python, polyrepl routes to lua", async () => {
    fs.mkdirSync(path.join(tmpDir, ".agent"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, ".agent", "polyrepl-state.json"),
      JSON.stringify({ __polyrepl_last_used_language__: "lua" }),
    );
    const { luareplTool } = await import("../../src/tools/luarepl.js");
    const { pyreplTool } = await import("../../src/tools/pyrepl.js");
    const luaSpy = vi.spyOn(luareplTool, "execute");
    const pySpy = vi.spyOn(pyreplTool, "execute");
    luaSpy.mockResolvedValue({ content: [{ type: "text", text: "lua" }], details: {} } as never);
    pySpy.mockResolvedValue({ content: [{ type: "text", text: "py" }], details: {} } as never);
    const { polyreplTool } = await import("../../src/tools/polyrepl.js");
    const ctx = { cwd: tmpDir };
    // A plain Python script: this used to win via the "import" strong signal.
    const code = "import os; print(os.getcwd())";
    await polyreplTool.execute("call-2", { code }, undefined, undefined, ctx);
    expect(luaSpy, "lua backend should have been invoked when hint=lua").toHaveBeenCalledTimes(1);
    expect(pySpy, "python backend should NOT have been invoked when hint=lua").not.toHaveBeenCalled();
  });
  it("RF-99.override.3: explicit `language: 'lua'` STILL wins over hint=python", async () => {
    fs.mkdirSync(path.join(tmpDir, ".agent"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, ".agent", "polyrepl-state.json"),
      JSON.stringify({ __polyrepl_last_used_language__: "python" }),
    );
    const { luareplTool } = await import("../../src/tools/luarepl.js");
    const { pyreplTool } = await import("../../src/tools/pyrepl.js");
    const luaSpy = vi.spyOn(luareplTool, "execute");
    const pySpy = vi.spyOn(pyreplTool, "execute");
    luaSpy.mockResolvedValue({ content: [{ type: "text", text: "lua" }], details: {} } as never);
    pySpy.mockResolvedValue({ content: [{ type: "text", text: "py" }], details: {} } as never);
    const { polyreplTool } = await import("../../src/tools/polyrepl.js");
    const ctx = { cwd: tmpDir };
    await polyreplTool.execute(
      "call-3",
      { code: "local x = 1", language: "lua" },
      undefined,
      undefined,
      ctx,
    );
    expect(luaSpy, "explicit language=lua must win over hint").toHaveBeenCalledTimes(1);
    expect(pySpy, "explicit language=lua must NOT route to python").not.toHaveBeenCalled();
  });
  it("RF-99.override.4: with NO hint, polyrepl defaults to python (DEFAULT_REPL) — no content-based detection", async () => {
    // No .agent/polyrepl-state.json file -> hint is null.
    const { luareplTool } = await import("../../src/tools/luarepl.js");
    const { pyreplTool } = await import("../../src/tools/pyrepl.js");
    const luaSpy = vi.spyOn(luareplTool, "execute");
    const pySpy = vi.spyOn(pyreplTool, "execute");
    luaSpy.mockResolvedValue({ content: [{ type: "text", text: "lua" }], details: {} } as never);
    pySpy.mockResolvedValue({ content: [{ type: "text", text: "py" }], details: {} } as never);
    const { polyreplTool } = await import("../../src/tools/polyrepl.js");
    const ctx = { cwd: tmpDir };
    // A script with STRONG LUA SIGNALS (local, function) — under the
    // A Lua-syntax script (`local x = 1; print(x)`) sent with no
    // persisted hint must NOT route to Lua — routing is state-only, so
    // DEFAULT_REPL ("python") is the target. The Lua REPL never sees this.
    // (Sending Lua syntax to a Python-active REPL is the agent's mistake;
    // the Python kernel returns a syntax error — which is correct.)
    await polyreplTool.execute(
      "call-4",
      { code: 'local x = 1; print(x)' },
      undefined,
      undefined,
      ctx,
    );
    // No hint + ANY script -> DEFAULT_REPL (python).
    expect(pySpy, "no hint + lua-syntax script -> python (default, no detection)").toHaveBeenCalledTimes(1);
    expect(luaSpy, "no hint + lua-syntax script must NOT auto-route to lua (no detection)").not.toHaveBeenCalled();
  });
  it("RF-99.override.5: with NO hint and an ambiguous script (print only), polyrepl defaults to python (no detection)", async () => {
    // Pure-prose script: no strong Python or Lua signal. Under the old
    // Pure-prose script with no Python or Lua signal: with no persisted
    // hint, routing is state-only, so DEFAULT_REPL ("python") is the target.
    // The Lua REPL never sees this — no fallback to syntax sniffing.
    const { luareplTool } = await import("../../src/tools/luarepl.js");
    const { pyreplTool } = await import("../../src/tools/pyrepl.js");
    const luaSpy = vi.spyOn(luareplTool, "execute");
    const pySpy = vi.spyOn(pyreplTool, "execute");
    luaSpy.mockResolvedValue({ content: [{ type: "text", text: "lua" }], details: {} } as never);
    pySpy.mockResolvedValue({ content: [{ type: "text", text: "py" }], details: {} } as never);
    const { polyreplTool } = await import("../../src/tools/polyrepl.js");
    const ctx = { cwd: tmpDir };
    await polyreplTool.execute(
      "call-5",
      { code: 'print("hi")' },
      undefined,
      undefined,
      ctx,
    );
    expect(pySpy, "no hint + ambiguous script -> python (DEFAULT_REPL)").toHaveBeenCalledTimes(1);
    expect(luaSpy).not.toHaveBeenCalled();
  });
});
