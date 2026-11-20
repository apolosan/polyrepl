// tests/integration/async-mode-auto-off.test.ts
// RF-ASYNC-16 — selecting shell, Julia or SBCL turns async mode OFF automatically:
// those backends write AGENT_STATE inside the turn, so a promoted job could not be
// fenced (docs/SYNC_TO_ASYNC_PLAN_SH_JULIA_LISP.html §1). Driven through the REAL
// /polyrepl command handler and the real state file.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { registerPolyreplCommand } from "../../src/tools/builtin-toggle.js";
import { recallLanguage, rememberLanguage, resetLiveLanguageForTests } from "../../src/tools/polyrepl.js";
import { ASYNC_MODE_KEY, recallAsyncMode, rememberAsyncMode } from "../../src/repl/async-mode.js";
import { rememberLocale } from "../../src/i18n/index.js";

let root = "";
const roots: string[] = [];

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-async-auto-off-"));
  roots.push(root);
  resetLiveLanguageForTests();
});
afterAll(() => {
  for (const r of roots) fs.rmSync(r, { recursive: true, force: true });
});

async function command(args: string): Promise<string> {
  const notify = vi.fn();
  let handler: (a: string | undefined, c: unknown) => Promise<void> = async () => {};
  registerPolyreplCommand({
    registerCommand: (_n: string, def: { handler: typeof handler }) => { handler = def.handler; },
    getActiveTools: () => ["polyrepl"],
    getAllTools: () => [{ name: "polyrepl", sourceInfo: { source: "builtin" } }],
    setActiveTools: vi.fn(),
  } as never);
  await handler(args, { ui: { notify }, cwd: root });
  return notify.mock.calls.map((c) => c[0]).join("\n");
}

function stateFile(): Record<string, unknown> {
  const p = path.join(root, ".agent", "polyrepl-state.json");
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : {};
}

describe("RF-ASYNC-16: in-turn-dump backends switch async mode off on selection", () => {
  it.each(["shell", "bash", "sh", "julia", "lisp"])(
    "RF-ASYNC-16: `/polyrepl %s on` with async ON persists async OFF and tells the user why",
    async (selector) => {
      rememberAsyncMode(true, root);
      const text = await command(`${selector} on`);
      expect(recallAsyncMode(root)).toBe(false);
      expect(stateFile()[ASYNC_MODE_KEY]).toBe(false);
      expect(text).toMatch(/async: off/);
      expect(text).toMatch(/AGENT_STATE/);
    },
  );

  it.each(["lua", "python", "js", "javascript"])(
    "RF-ASYNC-16: `/polyrepl %s on` keeps async ON and says nothing about it",
    async (selector) => {
      rememberAsyncMode(true, root);
      const text = await command(`${selector} on`);
      expect(recallAsyncMode(root)).toBe(true);
      expect(text).not.toMatch(/async/);
    },
  );

  it("RF-ASYNC-16: with async already OFF, selecting shell adds no async key and no notice", async () => {
    const text = await command("shell on");
    expect(recallLanguage(root)).toBe("shell");
    expect(ASYNC_MODE_KEY in stateFile()).toBe(false);
    expect(text).not.toMatch(/async/);
  });

  it("RF-ASYNC-16: the switch is one atomic patch — language, sibling keys and the async flag all land together", async () => {
    rememberLocale("pt-br", root);
    rememberAsyncMode(true, root);
    await command("julia on");
    const s = stateFile();
    expect(s.__polyrepl_last_used_language__).toBe("julia");
    expect(s[ASYNC_MODE_KEY]).toBe(false);
    expect(s.__polyrepl_ui_locale__).toBe("pt-br");
  });

  it("RF-ASYNC-16: the auto-off is not a hidden mode — leaving shell for js does NOT turn async back on", async () => {
    rememberAsyncMode(true, root);
    await command("shell on");
    await command("js on");
    expect(recallLanguage(root)).toBe("js");
    expect(recallAsyncMode(root)).toBe(false);
  });

  it("RF-ASYNC-16: every selection path is covered — a direct language hint write to lisp also turns async off", () => {
    rememberAsyncMode(true, root);
    rememberLanguage("lisp", root);
    expect(recallAsyncMode(root)).toBe(false);
    rememberAsyncMode(true, root);
    rememberLanguage("python", root);
    expect(recallAsyncMode(root)).toBe(true);
  });
});
