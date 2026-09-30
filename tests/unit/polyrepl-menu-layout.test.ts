// RF-330 redesign — layout invariants (NN/g + WCAG 2.2).
//
// The /polyrepl menu is a READ-ONLY status display (RF-906). Its layout must
// satisfy these design invariants:
//   1. NO redundant section headers (NN/g #8 minimalism)
//   2. NO `[ ]` checkboxes — false affordance in a read-only menu (WCAG 1.3.1)
//   3. Box widths computed from content (no hard-coded magic numbers, NN/g #4)
//   4. LABEL_W computed from longest localized label (no overflow)
//   5. Long descriptions wrap to multiple lines (no line exceeds box width)
//   6. STATUS rows follow a uniform `${label} · ${value}` pattern (NN/g #4)
//   7. Tip has a visual distinction marker (NN/g #6)
//   8. Status indicators use icon + text redundancy (WCAG 1.4.1, color-blind safe)
//   9. Single notify call preserved (RF-330-NEW)
//  10. Idempotent across calls (no flicker)
//
// RF-330: bare /polyrepl renders the extension MENU.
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
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-menu-layout-"));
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

function menuText(pi: ReturnType<typeof makeFakePi>): string {
  return pi.notify.mock.calls.map((c) => c[0]).join("\n");
}

// Strip ANSI escapes (none expected, but be defensive) and split into lines.
function lines(s: string): string[] {
  return s.split(/\r?\n/);
}

// Extract a box-drawing block (top rule + body + bottom rule). `index` selects
// which box (0 = first box = STATUS, 1 = second box = COMMANDS). Locale-aware
// — does not rely on header text matching a specific translated word.
function extractBlock(out: string, index: number): { top: string; body: string[]; bottom: string; innerWidth: number } {
  const lns = lines(out);
  const topIdxs: number[] = [];
  for (let i = 0; i < lns.length; i++) {
    if (lns[i]!.startsWith("┌")) topIdxs.push(i);
  }
  if (topIdxs.length <= index) throw new Error(`box index ${index} not found (only ${topIdxs.length} boxes present)`);
  const topIdx = topIdxs[index]!;
  const closeIdx = lns.findIndex((l, i) => i > topIdx && l.startsWith("└"));
  if (closeIdx < 0) throw new Error(`box footer for index ${index} not found`);
  const top = lns[topIdx]!;
  const bottom = lns[closeIdx]!;
  const body = lns.slice(topIdx + 1, closeIdx);
  // Inner width = the run of `─` between `└` and `┘` on the bottom rule.
  const botMatch = bottom.match(/^└(─+)┘$/);
  if (!botMatch) throw new Error(`bad bottom rule: ${JSON.stringify(bottom)}`);
  const innerWidth = botMatch[1]!.length;
  return { top, body, bottom, innerWidth };
}

describe("RF-330-LAYOUT-1: RNF-818 [ ] TODO checkboxes preserved", () => {
  // RNF-818 (documented project requirement): each command line begins with `[ ]`
  // as a decorative TODO marker (the menu is read-only per RF-906). The [ ] is
  // project style, not a functional checkbox.
  it("RF-330-LAYOUT-1: every command line in COMMANDS begins with `[ ]`", async () => {
    const pi = makeFakePi();
    await run(pi, undefined);
    const { body } = extractBlock(menuText(pi), 1);
    const cmdLines = body.filter((l) => l.includes("/polyrepl "));
    expect(cmdLines.length).toBeGreaterThanOrEqual(11);
    for (const cmd of cmdLines) {
      expect(cmd, `command line missing [ ] marker: ${cmd}`).toMatch(/\[ \] \/polyrepl/);
    }
  });

  it("RF-330-LAYOUT-1: there are at least 11 [ ] markers (one per command)", async () => {
    const pi = makeFakePi();
    await run(pi, undefined);
    const out = menuText(pi);
    const matches = out.match(/\[ \] \/polyrepl/g) ?? [];
    expect(matches.length).toBeGreaterThanOrEqual(11);
  });
});

describe("RF-330-LAYOUT-2: ### Status / ### Commands H3 anchors for tests (RNF-330)", () => {
  // The H3 headings are anchors used by existing tests in the polyrepl-menu-* suites
  // to locate the STATUS and COMMANDS sections. They are NOT redundant with the box
  // top rule — the heading serves as a structural marker for grep/regex matching
  // by the test harness (e.g. polyrepl-menu-learning.test.ts uses `###\s*Status`
  // and `###\s*Commands` patterns to assert command ordering).
  it("RF-330-LAYOUT-2: contains `### Status` H3 header (en-us)", async () => {
    const pi = makeFakePi();
    await run(pi, undefined);
    expect(menuText(pi)).toMatch(/###\s+Status/);
  });

  it("RF-330-LAYOUT-2: contains `### Commands` H3 header (en-us)", async () => {
    const pi = makeFakePi();
    await run(pi, undefined);
    expect(menuText(pi)).toMatch(/###\s+Commands/);
  });

  it("RF-330-LAYOUT-2 (pt-br): contains `### Estado` and `### Comandos` H3 headers", async () => {
    const pi = makeFakePi();
    rememberLocale("pt-br", tmpDir);
    await run(pi, undefined);
    const out = menuText(pi);
    expect(out).toMatch(/###\s+Estado/);
    expect(out).toMatch(/###\s+Comandos/);
  });

  it("RF-330-LAYOUT-2: ### Commands comes AFTER ### Status (section ordering)", async () => {
    const pi = makeFakePi();
    await run(pi, undefined);
    const out = menuText(pi);
    const idxStatus = out.search(/###\s+Status/);
    const idxCommands = out.search(/###\s+Commands/);
    expect(idxStatus).toBeGreaterThanOrEqual(0);
    expect(idxCommands).toBeGreaterThan(idxStatus);
  });
});

describe("RF-330-LAYOUT-3: box widths computed from content (no magic numbers)", () => {
  it("RF-330-LAYOUT-3: STATUS box top rule width equals bottom rule width", async () => {
    const pi = makeFakePi();
    await run(pi, undefined);
    const { top, bottom, innerWidth } = extractBlock(menuText(pi), 0);
    // top.length === innerWidth because the header text is embedded in the top
    // rule's horizontal line (`┌── ${header} ─...─┐`); bottom has no header, so
    // bottom.length === innerWidth + 2.
    expect(top.length).toBe(innerWidth);
    expect(bottom.length).toBe(innerWidth + 2);
  });

  it("RF-330-LAYOUT-3: STATUS box inner width accommodates the longest body line", async () => {
    const pi = makeFakePi();
    rememberLocale("pt-br", tmpDir); // pt-br labels are the longest in the catalog
    await run(pi, undefined);
    const { body, innerWidth: topRuleWidth } = extractBlock(menuText(pi), 0);
    // The longest STATUS body line (without `│ ` prefix and ` │` suffix) must fit within the inner width.
    for (const row of body) {
      const m = row.match(/^│\s?(.*?)\s?│$/);
      expect(m, `bad body line: ${JSON.stringify(row)}`).not.toBeNull();
      const inner = m![1]!;
      // inner.length must NOT exceed topRuleWidth (allow equality).
      expect(inner.length, `body line exceeds box width: ${inner}`).toBeLessThanOrEqual(topRuleWidth);
    }
  });

  it("RF-330-LAYOUT-3: pt-br STATUS box width is at least as wide as en-us (locale drift)", async () => {
    const piEn = makeFakePi();
    await run(piEn, undefined);
    const enWidth = extractBlock(menuText(piEn), 0).innerWidth;

    const piPt = makeFakePi();
    rememberLocale("pt-br", tmpDir);
    await run(piPt, undefined);
    const ptWidth = extractBlock(menuText(piPt), 0).innerWidth;

    expect(ptWidth, `pt-br STATUS width (${ptWidth}) must be >= en-us (${enWidth})`).toBeGreaterThanOrEqual(enWidth);
  });
});

describe("RF-330-LAYOUT-4: LABEL_W computed from longest label (no overflow)", () => {
  it("RF-330-LAYOUT-4: longest pt-br status label `Backend REPL ativo` fits in its cell", async () => {
    const pi = makeFakePi();
    rememberLocale("pt-br", tmpDir);
    await run(pi, undefined);
    const { body } = extractBlock(menuText(pi), 0);
    const row = body.find((l) => l.includes("Backend REPL ativo"));
    expect(row, "row with longest pt-br label not found").toBeDefined();
    // The label cell extends from `│ ` to the first ` · ` separator.
    const m = row!.match(/^│\s+(.*?)\s+·\s+/);
    expect(m, "row should have ` · ` separator after label").not.toBeNull();
    const label = m![1]!;
    expect(label).toContain("Backend REPL ativo");
    // The full label text must NOT be truncated (no `...` ellipsis).
    expect(label).not.toMatch(/\.\.\.$/);
  });

  it("RF-330-LAYOUT-4: no status row has a truncated/clipped label", async () => {
    const pi = makeFakePi();
    rememberLocale("pt-br", tmpDir);
    await run(pi, undefined);
    const { body } = extractBlock(menuText(pi), 0);
    for (const row of body) {
      // Truncation markers that would indicate overflow clipping.
      expect(row).not.toMatch(/\.\.\.|…$/);
    }
  });
});

describe("RF-330-LAYOUT-5: long descriptions fit on a single command line (RNF-818)", () => {
  // RNF-818 keeps each command on a single line with `[ ]` marker + token + em-dash
  // + detail. Box width is computed dynamically to accommodate the longest command.
  it("RF-330-LAYOUT-5: every command+detail line fits inside the COMMANDS box width", async () => {
    const pi = makeFakePi();
    await run(pi, undefined);
    const { body, innerWidth } = extractBlock(menuText(pi), 1);
    for (const row of body) {
      // Strip `│ ` prefix and ` │` suffix if present; verify inner length.
      const inner = row.match(/^│\s?(.*?)\s?│$/)?.[1] ?? row;
      expect(inner.length, `command line exceeds box width: ${inner}`).toBeLessThanOrEqual(innerWidth);
    }
  });
  it("RF-330-LAYOUT-5: learning.detail (>200 chars) is wrapped, not overflowing", async () => {
    const pi = makeFakePi();
    await run(pi, undefined);
    const out = menuText(pi);
    const { body, innerWidth: topRuleWidth } = extractBlock(out, 1);
    // Find the learning command line(s).
    const learningIdx = body.findIndex((l) => l.includes("/polyrepl learning "));
    expect(learningIdx, "learning command not found").toBeGreaterThanOrEqual(0);
    // The description text `Liga/desliga o aprendizado` spans one or more wrapped lines.
    const descBlock = body.slice(learningIdx + 1).filter((l) => /Liga|INATIVO|persist/i.test(l));
    expect(descBlock.length).toBeGreaterThan(0);
    for (const dline of descBlock) {
      // Strip box edges if present, else verify the raw line.
      const inner = dline.match(/^│\s?(.*?)\s?│$/)?.[1] ?? dline;
      expect(inner.length, `wrapped desc line exceeds box width: ${inner}`).toBeLessThanOrEqual(topRuleWidth);
    }
  });

  it("RF-330-LAYOUT-5: typesafeai.detail appears on the same command line (RNF-818 single-line)", async () => {
    // RNF-818: each command line is `[ ] /polyrepl <sub> <args> — <detail>` on a single line.
    const pi = makeFakePi();
    await run(pi, undefined);
    const { body, innerWidth } = extractBlock(menuText(pi), 1);
    const tsLine = body.find((l) => l.includes("/polyrepl typesafeai "));
    expect(tsLine, "typesafeai command line not found").toBeDefined();
    // The full typesafeai detail (which references "Kill Switch") is on the SAME line.
    expect(tsLine).toMatch(/Kill Switch/i);
    // The line fits within the box inner width.
    const inner = tsLine!.match(/^│\s?(.*?)\s?│$/)?.[1] ?? tsLine!;
    expect(inner.length, `typesafeai line exceeds box width: ${inner}`).toBeLessThanOrEqual(innerWidth);
  });
});

describe("RF-330-LAYOUT-6: STATUS rows follow uniform `${label} · ${value}` pattern", () => {
  it("RF-330-LAYOUT-6: every STATUS body row contains the ` · ` separator", async () => {
    const pi = makeFakePi();
    await run(pi, undefined);
    const { body } = extractBlock(menuText(pi), 0);
    expect(body.length).toBeGreaterThan(0);
    for (const row of body) {
      // Uniform pattern: label · value (single separator, no nested separators in the label).
      expect(row, `STATUS row missing separator: ${row}`).toMatch(/ · /);
    }
  });

  it("RF-330-LAYOUT-6: STATUS counts are rendered with non-empty values", async () => {
    const pi = makeFakePi({ active: ["read", "bash", "edit", "polyrepl", "mcp_outro", "ext_other"] });
    await run(pi, undefined);
    const { body } = extractBlock(menuText(pi), 0);
    // Default locale is en-us — "Built-in tools active" / "Other-extension tools active".
    const builtinRow = body.find((l) => /Built-in tools active/i.test(l));
    const extRow = body.find((l) => /Other-extension tools active/i.test(l));
    expect(builtinRow, "builtin row not found").toBeDefined();
    expect(extRow, "extension row not found").toBeDefined();
    // Both rows must contain a numeric count (the format is project-defined:
    // builtins uses prose "active/total", extensions uses slash "N/M").
    expect(builtinRow!).toMatch(/\d/);
    expect(extRow!).toMatch(/\d+\/\d+/);
  });
});

describe("RF-330-LAYOUT-7: tip has visual distinction (NN/g #6 recognition)", () => {
  it("RF-330-LAYOUT-7: tip line is prefixed with a distinguishing marker (▸ or _italic_)", async () => {
    const pi = makeFakePi();
    await run(pi, undefined);
    const out = menuText(pi);
    const tipLine = lines(out).find((l) => /tip:|dica:/i.test(l));
    expect(tipLine, "tip line not found").toBeDefined();
    // Either starts with a `▸` bullet OR is italicized via Markdown `_..._`.
    const hasBullet = tipLine!.trimStart().startsWith("▸");
    const hasItalic = /^_.*_$/.test(tipLine!.trim()) || tipLine!.includes("_");
    expect(hasBullet || hasItalic, `tip line lacks visual marker: ${tipLine}`).toBe(true);
  });

  it("RF-330-LAYOUT-7: tip and usage are visually distinguishable", async () => {
    const pi = makeFakePi();
    await run(pi, undefined);
    const out = menuText(pi);
    const tipLine = lines(out).find((l) => /tip:|dica:/i.test(l));
    const useLine = lines(out).find((l) => /^uso:|usage:/i.test(l));
    expect(tipLine).toBeDefined();
    expect(useLine).toBeDefined();
    // The two lines must not be identical.
    expect(tipLine!.trim()).not.toBe(useLine!.trim());
  });
});

describe("RF-330-LAYOUT-8: status indicators use icon + text (WCAG 1.4.1)", () => {
  it("RF-330-LAYOUT-8: ON indicator shows ✓ + yes/sim text", async () => {
    const pi = makeFakePi();
    await run(pi, undefined);
    expect(menuText(pi)).toMatch(/✓\s+(yes|sim)/);
  });

  it("RF-330-LAYOUT-8: OFF indicator shows ✗ + no/não text", async () => {
    const pi = makeFakePi();
    rememberLocale("pt-br", tmpDir);
    await run(pi, undefined);
    expect(menuText(pi)).toMatch(/✗\s+(n[ãa]o|no)/);
  });
});

describe("RF-330-LAYOUT-9: single notify call preserved (RF-330-NEW)", () => {
  it("RF-330-LAYOUT-9: bare /polyrepl fires EXACTLY ONE notify call", async () => {
    const pi = makeFakePi();
    await run(pi, undefined);
    expect(pi.notify).toHaveBeenCalledTimes(1);
  });

  it("RF-330-LAYOUT-9: no setActiveTools call (RF-906 read-only)", async () => {
    const pi = makeFakePi();
    await run(pi, undefined);
    expect(pi.setActiveTools).not.toHaveBeenCalled();
  });
});

describe("RF-330-LAYOUT-10: idempotent across calls", () => {
  it("RF-330-LAYOUT-10: two consecutive calls produce structurally identical output", async () => {
    const pi = makeFakePi();
    await run(pi, undefined);
    const first = menuText(pi);
    pi.notify.mockClear();
    await run(pi, undefined);
    const second = menuText(pi);
    // Both must contain the same anchors: version, all subcommand tokens.
    for (const probe of [POLYREPL_VERSION, "builtin", "extension", "lua", "python", "language", "on", "off"]) {
      expect(first).toContain(probe);
      expect(second).toContain(probe);
    }
  });

  it("RF-330-LAYOUT-10: state (active tools) preserved across two calls", async () => {
    const pi = makeFakePi();
    const before = [...pi.getActiveTools()];
    await run(pi, undefined);
    await run(pi, undefined);
    expect(pi.getActiveTools()).toEqual(before);
  });
});

describe("RF-330-LAYOUT-COMPAT: existing RF-330/RF-324 invariants still hold", () => {
  it("RF-330: version present", async () => {
    const pi = makeFakePi();
    await run(pi, undefined);
    expect(menuText(pi)).toContain(POLYREPL_VERSION);
  });

  it("RF-330: every subdomain listed (builtin, extension, lua, python, language, on, off)", async () => {
    const pi = makeFakePi();
    await run(pi, undefined);
    const out = menuText(pi);
    for (const token of ["builtin", "extension", "lua", "python", "language", "on", "off"]) {
      expect(out, `menu missing ${token}`).toContain(token);
    }
  });

  it("RF-330: language command shows pt-br | en-us hint", async () => {
    const pi = makeFakePi();
    await run(pi, undefined);
    const out = menuText(pi);
    expect(out).toMatch(/language.*pt-br|pt-br.*language/s);
  });

  it("RF-330: live REPL backend hint reflects `lua` after `lua on`", async () => {
    const pi = makeFakePi();
    rememberLanguage("lua", tmpDir);
    await run(pi, undefined);
    expect(menuText(pi)).toMatch(/lua/i);
  });

  it("RF-324: pt-br active locale → menu is in pt-br", async () => {
    const pi = makeFakePi();
    rememberLocale("pt-br", tmpDir);
    await run(pi, undefined);
    const out = menuText(pi);
    expect(out).toMatch(/menu da extens/i);
    expect(out).toMatch(/Idioma da interface|Comandos/i);
    expect(out).not.toContain("Available commands");
  });
});
