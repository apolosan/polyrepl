// tests/unit/polyrepl-immediate-toggle.test.ts
// RF-TOGGLE-IMMEDIATE (hard): `/polyrepl on` MUST activate and `/polyrepl off`
// MUST deactivate the tool for the agent immediately — in the command frame,
// on the next hook pass, and mid-turn via the tool_call gate. These are the
// regression guards for the user report (2026-10-15): "/polyrepl off continua
// não desativando a ferramenta imediatamente".
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  applyToolActivationGuard,
  getBuiltinGuard,
  polyreplToolCallGate,
  registerPolyreplCommand,
  runBuiltinGuard,
  setBuiltinGuard,
  type BuiltinToggleApi,
} from "../../src/tools/builtin-toggle.js";
import { rememberToolActive, recallToolActive } from "../../src/tools/polyrepl.js";
import { resetLiveLanguageForTests } from "../../src/tools/polyrepl.js";
import polyreplExtension from "../../src/index.js";

interface FakePi extends BuiltinToggleApi {
  active: string[];
  notify: ReturnType<typeof vi.fn>;
}

function makeFakePi(active: string[]): FakePi {
  const all = [
    { name: "polyrepl", sourceInfo: { source: "extension" } },
    { name: "read", sourceInfo: { source: "builtin" } },
    { name: "bash", sourceInfo: { source: "builtin" } },
    { name: "mcp_a", sourceInfo: { source: "mcp" } },
  ];
  const list = [...active];
  return {
    active: list,
    getAllTools: vi.fn(() => all),
    getActiveTools: vi.fn(() => [...list]),
    setActiveTools: vi.fn((names: string[]) => {
      list.splice(0, list.length, ...names);
    }),
    notify: vi.fn(),
  };
}

function commandHandler(pi: FakePi): (args: string | undefined, ctx: unknown) => Promise<void> {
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
  return handler;
}

let tmpDir: string;
let originalCwd: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-immediate-"));
  originalCwd = process.cwd();
  process.chdir(tmpDir);
  resetLiveLanguageForTests();
});

afterEach(() => {
  process.chdir(originalCwd);
  fs.rmSync(tmpDir, { recursive: true, force: true });
  resetLiveLanguageForTests();
  vi.restoreAllMocks();
});

describe("RF-TOGGLE-IMMEDIATE: per-turn guard is root-aware", () => {
  it("runBuiltinGuard forwards the session root to the registered guard", () => {
    const previous = getBuiltinGuard();
    const seen: Array<string | undefined> = [];
    try {
      setBuiltinGuard((root) => seen.push(root));
      runBuiltinGuard(tmpDir);
      expect(seen).toEqual([tmpDir]);
    } finally {
      if (previous) setBuiltinGuard(previous);
    }
  });
});

describe("RF-TOGGLE-IMMEDIATE: guard hard-enforces the persisted flag", () => {
  it("flag ON + host dropped polyrepl → guard re-adds it in the same frame", () => {
    rememberToolActive(true, tmpDir);
    const pi = makeFakePi(["read"]); // host rebuilt the set without polyrepl
    applyToolActivationGuard(pi, tmpDir);
    expect(pi.active).toContain("polyrepl");
  });

  it("flag OFF + host re-added polyrepl → guard removes it in the same frame", () => {
    rememberToolActive(false, tmpDir);
    const pi = makeFakePi(["polyrepl", "read"]);
    applyToolActivationGuard(pi, tmpDir);
    expect(pi.active).not.toContain("polyrepl");
    expect(pi.active).toContain("read");
  });

  it("guard enforcement is idempotent (repeated passes keep the invariant)", () => {
    rememberToolActive(false, tmpDir);
    const pi = makeFakePi(["polyrepl"]);
    applyToolActivationGuard(pi, tmpDir);
    applyToolActivationGuard(pi, tmpDir);
    expect(pi.active).not.toContain("polyrepl");
    rememberToolActive(true, tmpDir);
    applyToolActivationGuard(pi, tmpDir);
    applyToolActivationGuard(pi, tmpDir);
    expect(pi.active).toContain("polyrepl");
  });
});

describe("RF-TOGGLE-IMMEDIATE: tool_call gate (same-turn enforcement)", () => {
  it("blocks a polyrepl call while the persisted flag is OFF", () => {
    rememberToolActive(false, tmpDir);
    const gate = polyreplToolCallGate("polyrepl", tmpDir);
    expect(gate?.block).toBe(true);
    expect(gate?.reason).toMatch(/OFF|off/i);
  });

  it("allows a polyrepl call while the persisted flag is ON", () => {
    rememberToolActive(true, tmpDir);
    expect(polyreplToolCallGate("polyrepl", tmpDir)).toBeUndefined();
  });

  it("never blocks other tools", () => {
    rememberToolActive(false, tmpDir);
    expect(polyreplToolCallGate("read", tmpDir)).toBeUndefined();
    expect(polyreplToolCallGate(undefined, tmpDir)).toBeUndefined();
  });
});

describe("RF-TOGGLE-IMMEDIATE: slash command applies in the same frame", () => {
  it("/polyrepl off removes the tool and persists OFF; /polyrepl on restores immediately", async () => {
    rememberToolActive(true, tmpDir);
    const pi = makeFakePi(["polyrepl", "read", "bash"]);
    const handler = commandHandler(pi);

    await handler("off", { cwd: tmpDir, ui: { notify: pi.notify } });
    expect(pi.active).not.toContain("polyrepl");
    expect(recallToolActive(tmpDir)).toBe(false);

    await handler("on", { cwd: tmpDir, ui: { notify: pi.notify } });
    expect(pi.active).toContain("polyrepl");
    expect(recallToolActive(tmpDir)).toBe(true);
  });

  it("/polyrepl off is idempotent and keeps the tool absent", async () => {
    rememberToolActive(true, tmpDir);
    const pi = makeFakePi(["polyrepl"]);
    const handler = commandHandler(pi);
    await handler("off", { cwd: tmpDir, ui: { notify: pi.notify } });
    await handler("off", { cwd: tmpDir, ui: { notify: pi.notify } });
    expect(pi.active).not.toContain("polyrepl");
    expect(recallToolActive(tmpDir)).toBe(false);
  });
});

describe("RF-TOGGLE-IMMEDIATE: extension wiring registers the tool_call gate", () => {
  it("the extension's tool_call handler blocks polyrepl while OFF and releases it when ON", async () => {
    const handlers: Record<string, Array<(event: unknown, ctx: unknown) => unknown>> = {};
    const pi = makeFakePi(["polyrepl"]);
    const extensionApi = {
      registerTool: vi.fn(),
      registerCommand: vi.fn(),
      getActiveTools: pi.getActiveTools,
      getAllTools: pi.getAllTools,
      setActiveTools: pi.setActiveTools,
      on: vi.fn((event: string, cb: (event: unknown, ctx: unknown) => unknown) => {
        (handlers[event] ??= []).push(cb);
      }),
    };
    polyreplExtension(extensionApi as never);
    const gate = (handlers["tool_call"] ?? [])[0];
    expect(gate, "tool_call hook must be registered").toBeTruthy();
    if (!gate) throw new Error("tool_call hook missing");

    rememberToolActive(false, tmpDir);
    const blocked = (await gate(
      { type: "tool_call", toolCallId: "t1", toolName: "polyrepl", input: { code: "echo hi" } },
      { cwd: tmpDir },
    )) as { block?: boolean } | undefined;
    expect(blocked?.block).toBe(true);

    rememberToolActive(true, tmpDir);
    const allowed = await gate(
      { type: "tool_call", toolCallId: "t2", toolName: "polyrepl", input: { code: "echo hi" } },
      { cwd: tmpDir },
    );
    expect(allowed).toBeUndefined();
  });
});
