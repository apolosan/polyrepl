// RF-1101: the `/polyrepl onlyTool on|off` subdomain.
//
// RED-first (AGENTS.md Restriction 2): the parser and the command did not exist.
//
// The toggle is a persisted preference (`__polyrepl_only_tool__` in
// `.agent/polyrepl-state.json`), OFF by default, effective on the very next
// polyrepl invocation. It is INDEPENDENT from the language toggles: switching the
// backend does not change the mode, and switching the mode does not change the backend.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerPolyreplCommand } from "../../src/tools/builtin-toggle.js";
import { parseOnlyToolToggle, recallOnlyTool } from "../../src/repl/only-tool-flag.js";

describe("RF-1101a: the onlyTool toggle parser", () => {
  it("parses 'on'", () => {
    expect(parseOnlyToolToggle("onlyTool on")).toEqual({ kind: "onlyTool", state: "on" });
  });

  it("parses 'off'", () => {
    expect(parseOnlyToolToggle("onlyTool off")).toEqual({ kind: "onlyTool", state: "off" });
  });

  it("treats a bare 'onlyTool' as a status request", () => {
    expect(parseOnlyToolToggle("onlyTool")).toEqual({ kind: "onlyTool", state: "status" });
  });

  it("accepts the 'only-tool' spelling and any casing", () => {
    expect(parseOnlyToolToggle("ONLY-TOOL ON")).toEqual({ kind: "onlyTool", state: "on" });
  });

  it("reports an unknown verb as invalid instead of toggling silently", () => {
    expect(parseOnlyToolToggle("onlyTool maybe")).toEqual({ kind: "onlyTool", state: "invalid" });
  });

  it("leaves other subdomains untouched", () => {
    expect(parseOnlyToolToggle("learning on").kind).toBe("none");
    expect(parseOnlyToolToggle("lua on").kind).toBe("none");
    expect(parseOnlyToolToggle(undefined).kind).toBe("none");
  });
});

function makeFakePi() {
  const active = ["polyrepl"];
  const all = active.map((name) => ({ name, sourceInfo: { source: "extension" } }));
  return {
    active,
    all,
    getActiveTools: vi.fn(() => [...active]),
    getAllTools: vi.fn(() => all),
    setActiveTools: vi.fn((names: string[]) => {
      active.splice(0, active.length, ...names);
    }),
    notify: vi.fn(),
  };
}

function run(pi: ReturnType<typeof makeFakePi>, args?: string) {
  let handler: (args: string | undefined, ctx: unknown) => Promise<void> = async () => {};
  const api = {
    registerCommand: (_name: string, def: { handler: typeof handler }) => {
      handler = def.handler;
    },
    getActiveTools: pi.getActiveTools,
    getAllTools: pi.getAllTools,
    setActiveTools: pi.setActiveTools,
  };
  registerPolyreplCommand(api as never);
  return handler(args, { ui: { notify: pi.notify } });
}

describe("RF-1101b: the /polyrepl onlyTool command", () => {
  let tmpDir: string;
  let originalCwd: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-onlytool-cmd-"));
    originalCwd = process.cwd();
    process.chdir(tmpDir);
  });
  afterEach(() => {
    process.chdir(originalCwd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("RF-1101c: 'onlyTool on' persists the mode and notifies the user", async () => {
    const pi = makeFakePi();
    await run(pi, "onlyTool on");
    expect(recallOnlyTool(tmpDir)).toBe(true);
    expect(pi.notify.mock.calls.at(-1)![0]).toMatch(/onlyTool/i);
  });

  it("RF-1101d: 'onlyTool off' turns the mode back off", async () => {
    const pi = makeFakePi();
    await run(pi, "onlyTool on");
    await run(pi, "onlyTool off");
    expect(recallOnlyTool(tmpDir)).toBe(false);
  });

  it("RF-1101e: a bare 'onlyTool' reports the current state without changing it", async () => {
    const pi = makeFakePi();
    await run(pi, "onlyTool on");
    await run(pi, "onlyTool");
    expect(recallOnlyTool(tmpDir)).toBe(true);
    expect(pi.notify.mock.calls.at(-1)![0]).toMatch(/on/i);
  });

  it("RF-1101f: an invalid verb changes nothing and the default mode is kept", async () => {
    const pi = makeFakePi();
    await run(pi, "onlyTool maybe");
    // RF-NARR-REG (§5.5): SCRIPT mode is the shipped default; an invalid verb
    // must not persist any preference.
    expect(recallOnlyTool(tmpDir)).toBe(false);
    const statePath = path.join(tmpDir, ".agent", "polyrepl-state.json");
    const state = fs.existsSync(statePath)
      ? (JSON.parse(fs.readFileSync(statePath, "utf8")) as Record<string, unknown>)
      : {};
    expect(state.__polyrepl_only_tool__).toBeUndefined();
  });

  it("RF-1101g: the toggle does not touch the active tool set", async () => {
    const pi = makeFakePi();
    await run(pi, "onlyTool on");
    expect(pi.setActiveTools).not.toHaveBeenCalled();
  });

  it("RF-1101h: the mode survives a language switch (the keys are independent)", async () => {
    const pi = makeFakePi();
    await run(pi, "onlyTool on");
    await run(pi, "lua on");
    expect(recallOnlyTool(tmpDir)).toBe(true);
  });
});
