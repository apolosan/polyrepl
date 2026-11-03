// TOOLSURF-F06: every routed subdomain is advertised or explicitly hidden.
//
// The router handles caps/learn/panel but the menu COMMANDS list did not
// advertise them (reachable but undiscoverable). Contract pinned here:
// caps + learn are RF-510 read-only diagnostics, explicitly declared hidden;
// panel is a first-class advertised command.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { buildMenu, registerPolyreplCommand } from "../../src/tools/builtin-toggle.js";
import { t } from "../../src/i18n/index.js";
import { resetLiveLanguageForTests } from "../../src/tools/polyrepl.js";
import { resetLiveLocaleForTests } from "../../src/i18n/index.js";

let tmpDir = "";
let savedCwd = "";

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "toolsurf-f06-"));
  savedCwd = process.cwd();
  process.chdir(tmpDir);
  resetLiveLanguageForTests();
  resetLiveLocaleForTests();
});

afterEach(() => {
  process.chdir(savedCwd);
  fs.rmSync(tmpDir, { recursive: true, force: true });
  resetLiveLanguageForTests();
  resetLiveLocaleForTests();
});

function makeFakePi() {
  const active = ["read", "polyrepl"];
  const all = [
    { name: "read", sourceInfo: { source: "builtin" } },
    { name: "polyrepl", sourceInfo: { source: "extension" } },
  ];
  return {
    getActiveTools: vi.fn(() => [...active]),
    getAllTools: vi.fn(() => all),
    setActiveTools: vi.fn((names: string[]) => {
      active.splice(0, active.length, ...names);
    }),
    notify: vi.fn(),
  };
}

function menuTokens(menu: string): Set<string> {
  return new Set(
    [...menu.matchAll(/^\s*\[ \] \/polyrepl ([A-Za-z0-9.-]+)/gm)].map((m) => m[1] as string),
  );
}

async function routedMessage(token: string): Promise<string> {
  const pi = makeFakePi();
  let handler: (args: string | undefined, ctx: unknown) => Promise<void> = async () => {};
  const api = {
    registerCommand: (_n: string, def: { handler: typeof handler }) => {
      handler = def.handler;
    },
    getActiveTools: pi.getActiveTools,
    getAllTools: pi.getAllTools,
    setActiveTools: pi.setActiveTools,
  };
  registerPolyreplCommand(api as never);
  await handler(token, { ui: { notify: pi.notify }, cwd: tmpDir });
  return pi.notify.mock.calls.map((c) => String(c[0])).join("\n");
}

describe("TOOLSURF-F06 routed vs advertised subdomains", () => {
  it("TOOLSURF-F06: panel is routed and advertised; caps/learn are routed and explicitly hidden", async () => {
    const mod = (await import("../../src/tools/builtin-toggle.js")) as Record<string, unknown>;
    const hidden = mod.HIDDEN_POLYREPL_SUBDOMAINS;
    expect(Array.isArray(hidden), "router must explicitly declare hidden subdomains").toBe(true);
    const hiddenList = hidden as string[];
    expect(hiddenList).toContain("caps");
    expect(hiddenList).toContain("learn");

    const tokens = menuTokens(buildMenu(makeFakePi() as never));
    for (const primary of [
      "builtin", "extension", "lua", "python", "js", "julia", "lisp", "shell",
      "unsafe", "language", "learning", "typesafeai", "clm", "onlyTool",
      "libraries", "binaries", "on", "panel",
    ]) {
      expect(tokens.has(primary) || hiddenList.includes(primary), `routed but undiscoverable: ${primary}`).toBe(true);
    }
    expect(tokens.has("panel"), "panel must be advertised").toBe(true);
    expect(tokens.has("caps"), "caps is a hidden diagnostic").toBe(false);
    expect(tokens.has("learn"), "learn is a hidden diagnostic").toBe(false);

    const unknown = t("usage.unknown");
    // NOTE: `learn` requires a sub-action (status|scan|skills|config|purge|promote);
    // bare `learn` correctly falls through to usage.unknown.
    for (const diag of ["caps", "learn status", "panel"]) {
      const msg = await routedMessage(diag);
      expect(msg.length).toBeGreaterThan(0);
      expect(msg.includes(unknown), `${diag} must be routed, not unknown`).toBe(false);
    }
  });
});
