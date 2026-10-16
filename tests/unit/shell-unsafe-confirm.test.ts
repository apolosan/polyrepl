// tests/unit/shell-unsafe-confirm.test.ts
// RF-SH-020: `/polyrepl unsafe` arms a ONE-SHOT explicit approval for the next
// destructive SHELL turn. The consolidated tool schema stays frozen (RF-184:
// only `code` + `timeout_ms`), so the approval rides the command surface.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  consumeUnsafeConfirm,
  recallUnsafeConfirm,
  rememberUnsafeConfirm,
  SHELL_UNSAFE_CONFIRM_KEY,
} from "../../src/repl/unsafe-confirm.js";
import { registerPolyreplCommand } from "../../src/tools/builtin-toggle.js";

let tmpDir: string;
let originalCwd: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "shrepl-unsafe-"));
  originalCwd = process.cwd();
  process.chdir(tmpDir);
});

afterEach(() => {
  process.chdir(originalCwd);
  fs.rmSync(tmpDir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

function stateFile(): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(path.join(tmpDir, ".agent", "polyrepl-state.json"), "utf8")) as Record<string, unknown>;
}

describe("unsafe-confirm one-shot flag (RF-SH-020)", () => {
  it("is OFF by default and arming/recalling round-trips", () => {
    expect(recallUnsafeConfirm(tmpDir)).toBe(false);
    rememberUnsafeConfirm(tmpDir);
    expect(recallUnsafeConfirm(tmpDir)).toBe(true);
    expect(stateFile()[SHELL_UNSAFE_CONFIRM_KEY]).toBe(true);
  });

  it("consume returns true once and clears the flag", () => {
    rememberUnsafeConfirm(tmpDir);
    expect(consumeUnsafeConfirm(tmpDir)).toBe(true);
    expect(consumeUnsafeConfirm(tmpDir)).toBe(false);
    expect(recallUnsafeConfirm(tmpDir)).toBe(false);
    expect(stateFile()[SHELL_UNSAFE_CONFIRM_KEY]).toBe(false);
  });

  it("preserves sibling keys in polyrepl-state.json", () => {
    fs.mkdirSync(path.join(tmpDir, ".agent"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, ".agent", "polyrepl-state.json"),
      JSON.stringify({ __polyrepl_last_used_language__: "shell" }),
    );
    rememberUnsafeConfirm(tmpDir);
    expect(stateFile()["__polyrepl_last_used_language__"]).toBe("shell");
    expect(stateFile()[SHELL_UNSAFE_CONFIRM_KEY]).toBe(true);
  });
});

describe("/polyrepl unsafe command (RF-SH-020)", () => {
  function run(args: string, cwd: string): { notify: ReturnType<typeof vi.fn> } {
    let handler: (a: string | undefined, ctx: unknown) => Promise<void> = async () => {};
    const notify = vi.fn();
    const api = {
      registerCommand: (_name: string, def: { handler: typeof handler }) => {
        handler = def.handler;
      },
      getActiveTools: () => ["polyrepl"],
      getAllTools: () => [{ name: "polyrepl", sourceInfo: { source: "extension" } }],
      setActiveTools: vi.fn(),
    };
    registerPolyreplCommand(api as never);
    void handler(args, { cwd, ui: { notify } });
    return { notify };
  }

  it("arms the next shell turn and notifies the user", async () => {
    const { notify } = run("unsafe", tmpDir);
    await new Promise((r) => setTimeout(r, 0));
    expect(recallUnsafeConfirm(tmpDir)).toBe(true);
    expect(notify).toHaveBeenCalled();
    expect(String(notify.mock.calls[0]?.[0])).toMatch(/SHREPL/i);
  });

  it("does not touch the active tool set or the language hint", async () => {
    run("unsafe", tmpDir);
    await new Promise((r) => setTimeout(r, 0));
    expect(stateFile()["__polyrepl_last_used_language__"]).toBeUndefined();
  });
});
