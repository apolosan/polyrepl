// RF-UX-MENU-03..06: the /polyrepl menu UX and the minimal REPL-selection message.
//
// RED-first (AGENTS.md Restriction 2): written before the implementation.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { buildMenu, registerPolyreplCommand } from "../../src/tools/builtin-toggle.js";
import { recallLanguage, resetLiveLanguageForTests } from "../../src/tools/polyrepl.js";
import { resetLiveLocaleForTests } from "../../src/i18n/index.js";

function makeFakePi() {
  const active = ['read', 'bash', 'polyrepl'];
  const all = [...active, 'edit'].map((name) => ({ name, sourceInfo: { source: 'builtin' } }));
  return {
    getActiveTools: () => [...active],
    getAllTools: () => all,
    setActiveTools: (names: string[]) => { active.splice(0, active.length, ...names); },
  };
}

// The command handler persists the language hint under the project root, so the
// suite runs in a throwaway cwd: the repository's own .agent state must stay
// untouched by a menu test.
let tmpDir: string;
let originalCwd: string;

async function runCommand(args: string): Promise<string[]> {
  const pi = makeFakePi();
  const notifications: string[] = [];
  let handler: (a: string | undefined, c: unknown) => Promise<void> = async () => {};
  const api = {
    registerCommand: (_n: string, def: { handler: (a: string | undefined, c: unknown) => Promise<void> }) => { handler = def.handler; },
    getActiveTools: pi.getActiveTools,
    getAllTools: pi.getAllTools,
    setActiveTools: pi.setActiveTools,
  };
  registerPolyreplCommand(api as never);
  await handler(args, { ui: { notify: (m: string) => notifications.push(m) }, cwd: tmpDir });
  return notifications;
}

describe('RF-UX-MENU: the /polyrepl menu', () => {
  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'polyrepl-menu-ux-'));
    originalCwd = process.cwd();
    process.chdir(tmpDir);
  });
  afterEach(() => {
    process.chdir(originalCwd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
    resetLiveLanguageForTests();
    resetLiveLocaleForTests();
  });


  it('RF-UX-MENU-03: the subtitle names every backend (no stale count)', () => {
    const menu = buildMenu(makeFakePi() as never);
    expect(menu).toContain('lua|python|js|julia|lisp|shell');
  });

  it('RF-UX-MENU-04: the REPL selection message is minimal (LUAREPL)', async () => {
    const notes = await runCommand('lua on');
    expect(notes[0]).toBe('LUAREPL selected');
  });

  it('RF-UX-MENU-05: the REPL selection message is minimal (PYREPL / SHREPL)', async () => {
    expect((await runCommand('python on'))[0]).toBe('PYREPL selected');
    expect((await runCommand('shell on'))[0]).toBe('SHREPL selected');
  });

  it('RF-UX-MENU-06: re-selecting the active REPL says the SAME minimal message', async () => {
    const notes = await runCommand('lua on');
    expect(notes[0]).toBe('LUAREPL selected');
  });

  it('RF-UX-MENU-07: the minimal message is locale-aware; the backend label is never translated', async () => {
    resetLiveLocaleForTests();
    try {
      const notes = await runCommand('language pt-br');
      expect(notes[0]).toMatch(/pt-br/i);
      const after = await runCommand('python on');
      expect(after[0]).toBe('PYREPL selecionado');
    } finally {
      resetLiveLocaleForTests();
    }
  });

  it('RF-UX-MENU-08: the complement switch stays observable in the persisted hint, not in the message', async () => {
    const notes = await runCommand('lua off');
    expect(notes[0]).toBe('PYREPL selected');
    expect(notes[0]).not.toContain('python');
    expect(recallLanguage(tmpDir)).toBe('python');
  });
});
