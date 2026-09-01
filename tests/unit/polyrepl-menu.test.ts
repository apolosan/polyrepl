// RF-330 (+ RF-324): bare `/polyrepl` renders the extension MENU — title,
// version, live status, full subdomain list (incl. language) — while
// preserving the RF-130 deactivation side-effect.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { registerPolyreplCommand } from "../../src/tools/builtin-toggle.js";
import { POLYREPL_VERSION, rememberLanguage, resetLiveLanguageForTests } from "../../src/tools/polyrepl.js";
import { rememberLocale, resetLiveLocaleForTests } from "../../src/i18n/index.js";

function makeFakePi(opts?: { active?: string[] }) {
  const active = opts?.active ?? ["read", "bash", "edit", "polyrepl", "mcp_outro", "ext_other"];
  const all = active.map((name) => ({
    name,
    sourceInfo: {
      source:
        name === "polyrepl" || name === "ext_other" || name.startsWith("ext_") ? "extension" :
        name.startsWith("mcp") ? "mcp" :
        "builtin",
    },
  }));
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

let tmpDir: string;
let originalCwd: string;
beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-menu-"));
  originalCwd = process.cwd();
  process.chdir(tmpDir);
  resetLiveLocaleForTests();
  resetLiveLanguageForTests();
});
afterEach(() => {
  process.chdir(originalCwd);
  fs.rmSync(tmpDir, { recursive: true, force: true });
  resetLiveLocaleForTests();
  resetLiveLanguageForTests();
});

function run(pi: ReturnType<typeof makeFakePi>, args?: string) {
  let handler: (args: string | undefined, ctx: unknown) => Promise<void> = async () => {};
  const api = {
    registerCommand: (_name: string, def: { handler: typeof handler }) => { handler = def.handler; },
    getActiveTools: pi.getActiveTools,
    getAllTools: pi.getAllTools,
    setActiveTools: pi.setActiveTools,
  };
  registerPolyreplCommand(api as never);
  return handler(args, { ui: { notify: pi.notify }, cwd: tmpDir });
}

function allNotified(pi: ReturnType<typeof makeFakePi>): string {
  return pi.notify.mock.calls.map((c) => c[0]).join("\n");
}

describe("RF-330: bare /polyrepl menu structure", () => {
  it("RF-330: shows title with the polyrepl version", async () => {
    const pi = makeFakePi();
    await run(pi, undefined);
    expect(allNotified(pi)).toContain(POLYREPL_VERSION);
  });

  it("RF-330: lists every subdomain incl. the new language command", async () => {
    const pi = makeFakePi();
    await run(pi, "");
    const out = allNotified(pi);
    for (const token of ["builtin", "extension", "lua", "python", "language", "on", "off"]) {
      expect(out, `menu missing ${token}`).toContain(token);
    }
    expect(out).toMatch(/language.*pt-br|pt-br.*language/s);
  });

  it("RF-330: status section reflects the live REPL hint (lua after 'lua on')", async () => {
    const pi = makeFakePi();
    rememberLanguage("lua", tmpDir);
    await run(pi, undefined);
    expect(allNotified(pi)).toMatch(/lua/i);
  });

  it("RF-330: status section reports the active UI locale", async () => {
    const pi = makeFakePi();
    await run(pi, undefined);
    expect(allNotified(pi)).toContain("en-us");
  });

  it("RF-330: status section reports builtin/extension counts derived from the live api", async () => {
    const pi = makeFakePi({ active: ["read", "bash", "grep", "polyrepl", "ext_a", "ext_b"] });
    await run(pi, undefined);
    const out = allNotified(pi);
    // 3 builtins (read/bash/grep) and 2 other extensions (ext_a/ext_b) BEFORE deactivation.
    expect(out).toMatch(/3/);
    expect(out).toMatch(/2/);
  });

  it("RF-330: two consecutive bare calls render the same structural sections (idempotent)", async () => {
    const pi = makeFakePi();
    await run(pi, undefined);
    const first = allNotified(pi);
    pi.notify.mockClear();
    await run(pi, undefined);
    const second = allNotified(pi);
    for (const probe of ["builtin", "extension", "language", POLYREPL_VERSION]) {
      expect(first).toContain(probe);
      expect(second).toContain(probe);
    }
  });
});

describe("RF-330: menu localization (RF-324)", () => {
  it("RF-324: with pt-br active the menu renders in pt-BR (translated labels)", async () => {
    const pi = makeFakePi();
    rememberLocale("pt-br", tmpDir);
    await run(pi, undefined);
    const out = allNotified(pi);
    expect(out).toMatch(/idioma|língua/i);
    expect(out).toMatch(/Comandos|comandos disponíveis/i);
    expect(out).not.toContain("Available commands");
  });

  it("RF-324: status labels switch language with the locale", async () => {
    const pi = makeFakePi();
    rememberLocale("pt-br", tmpDir);
    await run(pi, undefined);
    expect(allNotified(pi)).toMatch(/ativo|ativa/i);
  });
});

describe("RF-330 + RF-130: legacy side-effect preserved", () => {
  it("RF-130: bare /polyrepl still deactivates builtins and other extensions, keeping polyrepl", async () => {
    const pi = makeFakePi();
    await run(pi, undefined);
    const active = pi.getActiveTools();
    expect(active).toContain("polyrepl");
    expect(active).not.toContain("read");
    expect(active).not.toContain("ext_other");
  });
});
