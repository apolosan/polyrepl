import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { BuiltinToggleApi } from "../../src/tools/builtin-toggle.js";
import { ensureDefaultRepl, DEFAULT_REPL, activateRepl } from "../../src/tools/repl-toggle.js";
import { recallLanguage } from "../../src/tools/polyrepl.js";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

// RF-140: session_start boot helper. Idempotent. Python is the default REPL.
// RF-99 consolidation: there is only ONE tool (`polyrepl`), so the boot helper
// just ensures `polyrepl` is in the active set when nothing is active.
function makePi(active: string[]) {
  return {
    getActiveTools: vi.fn(() => [...active]),
    getAllTools: vi.fn(() =>
      active.map((name) => ({
        name,
        sourceInfo: {
          source:
            name === "polyrepl"
              ? "extension"
              : name === "mcp_outro"
                ? "mcp"
                : "builtin",
        },
      })),
    ),
    setActiveTools: vi.fn((names: string[]) => {
      active.splice(0, active.length, ...names);
    }) as unknown as BuiltinToggleApi["setActiveTools"],
  };
}

function setCalls(pi: ReturnType<typeof makePi>): string[][] {
  return (pi.setActiveTools as unknown as Mock).mock.calls.map((c: unknown[]) => c[0] as string[]);
}

describe("ensureDefaultRepl (RF-140 + RF-99 + RF-186)", () => {
  // RF-186: the no-op branch reads the persisted hint via recallLanguage(cwd) —
  // run inside a tmpDir so tests never touch the real repo state file.
  let tmpDir: string;
  let originalCwd: string;
  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-rf140-"));
    originalCwd = process.cwd();
    process.chdir(tmpDir);
  });
  afterEach(() => {
    process.chdir(originalCwd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("RF-140: DEFAULT_REPL is SHREPL (shell) on Linux, python elsewhere", () => {
    expect(DEFAULT_REPL).toBe(process.platform === "linux" ? "shell" : "python");
  });

  it("RF-140 (RF-99): neither polyrepl active -> activates polyrepl (the default)", () => {
    const pi = makePi(["read", "bash"]);
    const r = ensureDefaultRepl(pi);
    expect(r.changed).toBe(true);
    expect(r.activeRepl).toBe(DEFAULT_REPL);
    const last = setCalls(pi).at(-1)!;
    expect(last).toContain("polyrepl");
  });

  it("RF-140 (RF-99): only polyrepl active -> no-op (default already in effect)", () => {
    const pi = makePi(["read", "bash", "polyrepl"]);
    const r = ensureDefaultRepl(pi);
    expect(r.changed).toBe(false);
    expect((pi.setActiveTools as unknown as Mock).mock.calls.length).toBe(0);
    expect(r.activeRepl).toBe(DEFAULT_REPL);
  });

  it("RF-140 (RF-99): idempotent -> calling twice in a row produces no further mutations", () => {
    const pi = makePi(["read", "bash"]);
    ensureDefaultRepl(pi); // first call activates
    ensureDefaultRepl(pi); // second call should be no-op
    expect((pi.setActiveTools as unknown as Mock).mock.calls.length).toBe(1);
    const last = setCalls(pi).at(-1)!;
    expect(last).toContain("polyrepl");
  });
});

// ---------------------------------------------------------------------------
// RF-99.activate: activateRepl persists the language hint so /polyrepl python on
// (or lua on) actually changes the next call's auto-detect default. Before this
// fix the early-return path "already active — nothing to do" silently skipped
// rememberLanguage, leaving a stale hint in .agent/polyrepl-state.json.
//
// These tests pin the bug fix: regardless of whether the tool is already active,
// activateRepl MUST call rememberLanguage(lang) so the hint reflects the user's
// intent.
// ---------------------------------------------------------------------------
describe("activateRepl (RF-99.activate): /polyrepl <lang> on persists the hint", () => {
  let tmpDir: string;
  let originalCwd: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-activate-"));
    originalCwd = process.cwd();
    process.chdir(tmpDir);
  });

  afterEach(() => {
    process.chdir(originalCwd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("RF-99.activate.1: activating 'python' (tool already active) persists hint=python", () => {
    const pi = makePi(["read", "bash", "polyrepl"]);
    const r = activateRepl(pi, "python");
    expect(r.changed).toBe(false);
    expect(r.activeRepl).toBe("python");
    // The bug: this file was NOT being written. After the fix it MUST be.
    expect(recallLanguage(tmpDir)).toBe("python");
  });

  it("RF-99.activate.2: activating 'lua' (tool already active) persists hint=lua", () => {
    const pi = makePi(["read", "bash", "polyrepl"]);
    const r = activateRepl(pi, "lua");
    expect(r.changed).toBe(false);
    expect(r.activeRepl).toBe("lua");
    expect(recallLanguage(tmpDir)).toBe("lua");
  });

  it("RF-99.activate.3: activating when tool was NOT in active set still persists hint", () => {
    const pi = makePi(["read", "bash"]);
    const r = activateRepl(pi, "python");
    expect(r.changed).toBe(true);
    expect(r.activeRepl).toBe("python");
    expect(recallLanguage(tmpDir)).toBe("python");
  });

  it("RF-99.activate.4: switching from python to lua flips the hint even if tool stays active", () => {
    const pi = makePi(["read", "bash", "polyrepl"]);
    activateRepl(pi, "python");
    expect(recallLanguage(tmpDir)).toBe("python");
    activateRepl(pi, "lua");
    expect(recallLanguage(tmpDir)).toBe("lua");
  });

  it("RF-99.activate.5: switching from lua to python flips the hint", () => {
    const pi = makePi(["read", "bash", "polyrepl"]);
    activateRepl(pi, "lua");
    expect(recallLanguage(tmpDir)).toBe("lua");
    activateRepl(pi, "python");
    expect(recallLanguage(tmpDir)).toBe("python");
  });
});
