// tests/unit/repl-toggle-shell.test.ts
// RF-SH-023/025: `/polyrepl shell on|off` and the `bash`/`sh` aliases route
// through the SAME auto-exclusive toggle as the other five backends, and the
// persisted opt-in flag `__polyrepl_shell_active__` tracks the routing hint.
import { afterEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { COMPLEMENT_REPL, handleReplSubcommand } from "../../src/tools/repl-toggle.js";
import { recallLanguage, recallShellActive, resetLiveLanguageForTests } from "../../src/tools/polyrepl.js";
import { buildMenu } from "../../src/tools/builtin-toggle.js";
import { t } from "../../src/i18n/index.js";

interface FakePi {
  active: string[];
  getActiveTools: ReturnType<typeof vi.fn>;
  getAllTools: ReturnType<typeof vi.fn>;
  setActiveTools: ReturnType<typeof vi.fn>;
}

function makeFakePi(active: string[] = ["read", "bash"]): FakePi {
  const all = active.map((name) => ({
    name,
    sourceInfo: { source: name === "polyrepl" ? "extension" : "builtin" },
  }));
  return {
    active,
    getActiveTools: vi.fn(() => [...active]),
    getAllTools: vi.fn(() => all),
    setActiveTools: vi.fn((names: string[]) => {
      active.splice(0, active.length, ...names);
    }),
  };
}

describe("RF-SH-023/025: /polyrepl shell subcommand + aliases", () => {
  let dir: string;

  function state(): Record<string, unknown> {
    return JSON.parse(fs.readFileSync(path.join(dir, ".agent", "polyrepl-state.json"), "utf8")) as Record<string, unknown>;
  }

  afterEach(() => {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
    resetLiveLanguageForTests();
    vi.restoreAllMocks();
  });

  it("RF-SH-023a: 'shell on' activates the shell hint and sets __polyrepl_shell_active__=true", () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "shrepl-toggle-"));
    const pi = makeFakePi();
    const r = handleReplSubcommand(["shell", "on"], pi as never, dir);
    expect(r?.activeRepl).toBe("shell");
    expect(recallLanguage(dir)).toBe("shell");
    expect(recallShellActive(dir)).toBe(true);
    expect(state()["__polyrepl_last_used_language__"]).toBe("shell");
    expect(state()["__polyrepl_shell_active__"]).toBe(true);
  });

  it("RF-SH-025a: 'bash on' and 'sh on' are aliases for the shell backend", () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "shrepl-toggle-"));
    const pi = makeFakePi();
    expect(handleReplSubcommand(["bash", "on"], pi as never, dir)?.activeRepl).toBe("shell");
    expect(handleReplSubcommand(["sh", "on"], pi as never, dir)?.activeRepl).toBe("shell");
  });

  it("RF-SH-023b: 'shell off' switches to the complement (lua) and clears the flag", () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "shrepl-toggle-"));
    const pi = makeFakePi(["read", "polyrepl"]);
    handleReplSubcommand(["shell", "on"], pi as never, dir);
    const r = handleReplSubcommand(["shell", "off"], pi as never, dir);
    expect(r?.activeRepl).toBe(COMPLEMENT_REPL.shell);
    expect(r?.activeRepl).toBe("lua");
    expect(recallShellActive(dir)).toBe(false);
    expect(recallLanguage(dir)).toBe("lua");
  });

  it("RF-SH-005b: the persisted shell flag is OFF by default (no state file)", () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "shrepl-toggle-"));
    expect(recallShellActive(dir)).toBe(false);
  });

  it("RF-SH-025b: switching to another backend flips the shell flag back to false", () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "shrepl-toggle-"));
    const pi = makeFakePi();
    handleReplSubcommand(["shell", "on"], pi as never, dir);
    handleReplSubcommand(["python", "on"], pi as never, dir);
    expect(state()["__polyrepl_shell_active__"]).toBe(false);
    expect(recallShellActive(dir)).toBe(false);
  });

  it("RF-SH-025c: 'shell' without an action throws the localized usage error", () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "shrepl-toggle-"));
    const pi = makeFakePi();
    expect(() => handleReplSubcommand(["shell"], pi as never, dir)).toThrow(/usage|uso/i);
  });

  it("RF-SH-025d: the /polyrepl menu lists the shell command row", () => {
    const pi = makeFakePi();
    const menu = buildMenu(pi as never);
    expect(menu).toContain(t("menu.cmd.shell"));
    const tokens = [...menu.matchAll(/^\s*\[ \]\s*\/polyrepl ([a-z0-9.-]+)/gm)].map((m) => m[1]);
    expect(tokens).toContain("shell");
  });

  it("RF-SH-024: turning shell off NEVER removes the polyrepl tool (lockout prevention)", () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "shrepl-toggle-"));
    const pi = makeFakePi(["read", "polyrepl"]);
    const r = handleReplSubcommand(["shell", "off"], pi as never, dir);
    expect(r).not.toBeNull();
    expect(pi.active).toContain("polyrepl");
  });
});
