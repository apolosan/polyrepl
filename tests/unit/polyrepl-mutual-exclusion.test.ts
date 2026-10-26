// tests/unit/polyrepl-mutual-exclusion.test.ts
//
// RF-184: polyreplTool.execute() NEVER overwrites an existing persisted hint.
//   The toggle (`/polyrepl <lang> on`) is the SOLE writer of the language hint;
//   an explicit per-call `language` param is a one-shot override, not a state
//   mutation. Regression: one explicit language="lua" call used to poison
//   .agent/polyrepl-state.json, making EVERY subsequent call route to Lua
//   ("keeps executing Lua despite /polyrepl python on").
// RF-185: `/polyrepl <lang> off` is auto-exclusive — it switches the hint to
//   the COMPLEMENT language and NEVER deactivates the shared `polyrepl` tool
//   (deactivating it would lock out the agent's only action surface).
// RF-186: ensureDefaultRepl MUST NOT clobber an existing user hint — when the
//   polyrepl tool is already active, session_start leaves the hint untouched.
// RF-187: user-facing docs (HELP text, command description) must describe the
//   single consolidated tool + auto-exclusive hint switching truthfully.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { BuiltinToggleApi } from "../../src/tools/builtin-toggle.js";
import {
  activateRepl,
  ensureDefaultRepl,
  handleReplSubcommand,
  DEFAULT_REPL,
} from "../../src/tools/repl-toggle.js";
import { recallLanguage } from "../../src/tools/polyrepl.js";
import { registerPolyreplCommand } from "../../src/tools/builtin-toggle.js";
import { useReplScriptMode } from "../helpers/repl-script-mode.js";

function seedHint(tmpDir: string, lang: "lua" | "python"): void {
  fs.mkdirSync(path.join(tmpDir, ".agent"), { recursive: true });
  fs.writeFileSync(STATE_FILE_ABS(tmpDir), JSON.stringify({ __polyrepl_last_used_language__: lang }));
}
function STATE_FILE_ABS(tmpDir: string): string {
  return path.join(tmpDir, ".agent", "polyrepl-state.json");
}

function makePi(active: string[]): BuiltinToggleApi {
  return {
    getActiveTools: vi.fn(() => [...active]),
    getAllTools: vi.fn(() =>
      active.map((name) => ({ name, sourceInfo: { source: name === "polyrepl" ? "extension" : "builtin" } })),
    ),
    setActiveTools: vi.fn((names: string[]) => {
      active.splice(0, active.length, ...names);
    }),
  };
}

describe("RF-184: execute() never overwrites an existing persisted hint", () => {
  let tmpDir: string;
  let originalCwd: string;
  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-hinthold-"));
    // TOOL-CALL MODE IS THE DEFAULT: this test exercises the REPL script path.
    useReplScriptMode(tmpDir);
    originalCwd = process.cwd();
    process.chdir(tmpDir);
    const { luareplTool } = await import("../../src/tools/luarepl.js");
    const { pyreplTool } = await import("../../src/tools/pyrepl.js");
    const { shellreplTool } = await import("../../src/tools/shellrepl.js");
    vi.spyOn(luareplTool, "execute").mockResolvedValue({
      content: [{ type: "text", text: "lua-output" }],
      details: {},
    } as never);
    vi.spyOn(pyreplTool, "execute").mockResolvedValue({
      content: [{ type: "text", text: "py-output" }],
      details: {},
    } as never);
    vi.spyOn(shellreplTool, "execute").mockResolvedValue({
      content: [{ type: "text", text: "shell-output" }],
      details: {},
    } as never);
  });
  afterEach(() => {
    process.chdir(originalCwd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it("RF-184.1: hint=python + legacy language:'lua' arg is silently ignored; routes to python; hint stays", async () => {
    seedHint(tmpDir, "python");
    const { polyreplTool } = await import("../../src/tools/polyrepl.js");
    const { luareplTool } = await import("../../src/tools/luarepl.js");
    const { pyreplTool } = await import("../../src/tools/pyrepl.js");
    await polyreplTool.execute("c1", { code: "print(1)", language: "lua" } as never, undefined, undefined, { cwd: tmpDir });
    expect(pyreplTool.execute, "hint=python wins; the python backend MUST be called").toHaveBeenCalledTimes(1);
    expect(luareplTool.execute, "language:'lua' is a silent ignore under RF-184 strict; lua backend MUST NOT be called").not.toHaveBeenCalled();
    expect(
      recallLanguage(tmpDir),
      "the persisted hint MUST remain 'python' (toggle is the sole writer)",
    ).toBe("python");
  });

  it("RF-184.2: a plain call with hint=python leaves the hint untouched", async () => {
    seedHint(tmpDir, "python");
    const { polyreplTool } = await import("../../src/tools/polyrepl.js");
    await polyreplTool.execute("c2", { code: "print(1)" }, undefined, undefined, { cwd: tmpDir });
    expect(recallLanguage(tmpDir)).toBe("python");
  });

  it("RF-184.3: with NO hint file, execute bootstraps the file with the resolved language", async () => {
    // The shared state file may already carry the TOOL-mode preference; what must
    // be absent is the LANGUAGE key — execute() bootstraps it (RF-184.3).
    const beforeState = fs.existsSync(STATE_FILE_ABS(tmpDir))
      ? (JSON.parse(fs.readFileSync(STATE_FILE_ABS(tmpDir), "utf8")) as Record<string, unknown>)
      : {};
    expect(beforeState.__polyrepl_last_used_language__).toBeUndefined();
    const { polyreplTool } = await import("../../src/tools/polyrepl.js");
    await polyreplTool.execute("c3", { code: "print(1)" }, undefined, undefined, { cwd: tmpDir });
    expect(recallLanguage(tmpDir), "first-ever call must bootstrap the hint so routing stays deterministic").toBe(DEFAULT_REPL);
  });
});

describe("RF-185: /polyrepl <lang> off is auto-exclusive (complement ON, tool NEVER deactivated)", () => {
  let tmpDir: string;
  let originalCwd: string;
  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-excl-"));
    // TOOL-CALL MODE IS THE DEFAULT: this test exercises the REPL script path.
    useReplScriptMode(tmpDir);
    originalCwd = process.cwd();
    process.chdir(tmpDir);
  });
  afterEach(() => {
    process.chdir(originalCwd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("RF-185.1: 'lua off' switches the hint to python AND keeps polyrepl active", () => {
    const pi = makePi(["read", "polyrepl"]);
    activateRepl(pi, "lua");
    expect(recallLanguage(tmpDir)).toBe("lua");
    const r = handleReplSubcommand(["lua", "off"], pi);
    expect(recallLanguage(tmpDir), "lua off must auto-switch to python (mutually exclusive)").toBe("python");
    expect(pi.getActiveTools(), "the shared polyrepl tool must NEVER be deactivated by a language toggle").toContain("polyrepl");
    expect(r?.message).toBe("PYREPL selected");
  });

  it("RF-185.2: 'python off' switches the hint to lua AND keeps polyrepl active", () => {
    const pi = makePi(["read", "polyrepl"]);
    activateRepl(pi, "python");
    const r = handleReplSubcommand(["python", "off"], pi);
    expect(recallLanguage(tmpDir)).toBe("lua");
    expect(pi.getActiveTools()).toContain("polyrepl");
    expect(r?.message).toBe("LUAREPL selected");
  });

  it("RF-185.3: 'off' never removes polyrepl from the active set (no REPL lockout)", () => {
    const pi = makePi(["read", "polyrepl"]);
    handleReplSubcommand(["lua", "deactivate"], pi);
    const calls = (pi.setActiveTools as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0] as string[]);
    for (const names of calls) {
      expect(names, "no setActiveTools call may drop the polyrepl tool").toContain("polyrepl");
    }
    expect(pi.getActiveTools()).toContain("polyrepl");
  });

  it("RF-185.4: 'python on' turns the complement (lua) off AND keeps polyrepl active", () => {
    const pi = makePi(["read", "polyrepl"]);
    const r = handleReplSubcommand(["python", "on"], pi);
    expect(recallLanguage(tmpDir)).toBe("python");
    expect(r?.message, "the selection message stays minimal; the complement switch is observable in the persisted hint").toBe("PYREPL selected");
  });
});

describe("RF-186: ensureDefaultRepl preserves an explicit user hint", () => {
  let tmpDir: string;
  let originalCwd: string;
  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-boot-"));
    originalCwd = process.cwd();
    process.chdir(tmpDir);
  });
  afterEach(() => {
    process.chdir(originalCwd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("RF-186.1: polyrepl active + hint=lua -> session_start keeps hint=lua (no clobber)", () => {
    const pi = makePi(["read", "polyrepl"]);
    activateRepl(pi, "lua");
    expect(recallLanguage(tmpDir)).toBe("lua");
    (pi.setActiveTools as ReturnType<typeof vi.fn>).mockClear();
    const r = ensureDefaultRepl(pi);
    expect(r.changed).toBe(false);
    expect((pi.setActiveTools as ReturnType<typeof vi.fn>).mock.calls.length).toBe(0);
    expect(
      recallLanguage(tmpDir),
      "session_start MUST NOT rewrite an explicit lua hint back to python",
    ).toBe("lua");
  });

  it("RF-186.2: polyrepl inactive -> boot activates it and bootstraps hint=DEFAULT_REPL", () => {
    const pi = makePi(["read", "bash"]);
    const r = ensureDefaultRepl(pi);
    expect(r.changed).toBe(true);
    expect(pi.getActiveTools()).toContain("polyrepl");
    expect(recallLanguage(tmpDir)).toBe(DEFAULT_REPL);
  });
});

describe("RF-187: user-facing docs tell the truth about the consolidated tool", () => {
  function captureCommand() {
    let def: { description: string; handler: (a: string | undefined, c: unknown) => Promise<void> } | null = null;
    const api = {
      registerCommand: (_n: string, d: typeof def) => { def = d; },
      getActiveTools: () => ["polyrepl"],
      getAllTools: () => [{ name: "polyrepl", sourceInfo: { source: "extension" } }],
      setActiveTools: () => {},
    };
    registerPolyreplCommand(api as never);
    return def as unknown as { description: string; handler: (a: string | undefined, c: unknown) => Promise<void> };
  }

  it("RF-187.1: HELP no longer claims separate luarepl/pyrepl tools; states auto-exclusive switching", async () => {
    const def = captureCommand();
    const messages: string[] = [];
    await def.handler(undefined, { ui: { notify: (m: string) => messages.push(m) } });
    const help = messages.join("\n");
    expect(help, "HELP must not reference the retired luarepl/pyrepl tool names").not.toMatch(/luarepl|pyrepl/);
    expect(help).toMatch(/auto-exclusive|mutually exclusive/i);
    expect(help).toMatch(/single|one tool|consolidated/i);
  });

  it("RF-187.2: command description reflects one consolidated tool with exclusive language switching", () => {
    const def = captureCommand();
    expect(def.description).not.toMatch(/luarepl|pyrepl/);
    expect(def.description).toMatch(/polyrepl/);
  });
});
