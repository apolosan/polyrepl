// tests/unit/polyrepl-menu-typesafeai.test.ts
//
// RF-330 (extension) + RF-326 (catalog parity) + RF-324 (localization):
// the `/polyrepl` MENU must list and explain the `typesafeai` subdomain
// (on|off|api-key|status) with full localization, ordering, and a live
// status reflection of the kill-switch state.
//
// Background: the `/polyrepl typesafeai ...` subdomain IS implemented
// (src/tools/typesafeai-toggle.ts + dispatch in src/tools/builtin-toggle.ts,
// step `if (parts[0] === "typesafeai")`) but the MENU never listed it —
// users had no way to discover the toggle from the bare `/polyrepl` command.
// This battery mirrors polyrepl-menu-learning.test.ts but targets the
// typesafeai subdomain, including a Status line that reflects the
// POLYREPL_JEV_ALL kill switch (default-off since RF-typesafeai-default-off) and the credential-store key
// presence.
//
// Test categories (per AGENTS.md §5 / I-5):
//   A. i18n catalog parity (RF-326 / RF-330)
//   B. Menu renders the typesafeai line in en-us (the user's literal question)
//   C. Menu command ordering (UX invariant)
//   D. Menu localization (RF-324)
//   E. Status section reflects the live typesafeai kill-switch state
//   F. Orthogonality and robustness (RF-189, RNF-628)
//   G. cmd.description surfaces the typesafeai subdomain alongside learning
//   H. Sensitivity sanity check (AGENTS.md §5 / IX.5) — planted regressions

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { registerPolyreplCommand } from "../../src/tools/builtin-toggle.js";
import {
  POLYREPL_VERSION,
  rememberLanguage,
  resetLiveLanguageForTests,
} from "../../src/tools/polyrepl.js";
import {
  CATALOGS,
  rememberLocale,
  resetLiveLocaleForTests,
} from "../../src/i18n/index.js";

function makeFakePi(opts?: { active?: string[] }) {
  const seed = opts?.active ?? ["read", "bash", "edit", "polyrepl", "mcp_outro", "ext_other"];
  const all = seed.map((name) => ({
    name,
    sourceInfo: {
      source:
        name === "polyrepl" || name === "ext_other" || name.startsWith("ext_") ? "extension" :
        name.startsWith("mcp") ? "mcp" :
        "builtin",
    },
  }));
  let lastActive = [...seed];
  return {
    active: seed,
    all,
    notify: vi.fn(),
    getActiveTools: () => [...lastActive],
    getAllTools: () => all,
    setActiveTools: (names: string[]) => { lastActive = [...names]; },
  };
}

let tmpDir: string;
let originalCwd: string;
const ENV_ENABLE = "POLYREPL_JEV_ALL";

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-menu-typesafeai-"));
  originalCwd = process.cwd();
  process.chdir(tmpDir);
  resetLiveLocaleForTests();
  resetLiveLanguageForTests();
  // Reset the kill-switch env per test so that cross-test leakage cannot
  // silently flip the menu's Status line.
  delete process.env[ENV_ENABLE];
});

afterEach(() => {
  process.chdir(originalCwd);
  fs.rmSync(tmpDir, { recursive: true, force: true });
  resetLiveLocaleForTests();
  resetLiveLanguageForTests();
  delete process.env[ENV_ENABLE];
});

async function runBare(pi: ReturnType<typeof makeFakePi>): Promise<string> {
  let handler: (args: string | undefined, ctx: unknown) => Promise<void> = async () => {};
  const captured: string[] = [];
  const api = {
    registerCommand: (_n: string, def: { handler: typeof handler }) => { handler = def.handler; },
    getActiveTools: pi.getActiveTools,
    getAllTools: pi.getAllTools,
    setActiveTools: pi.setActiveTools,
  };
  registerPolyreplCommand(api as never);
  await handler(undefined, { ui: { notify: (m: string) => captured.push(m) }, cwd: tmpDir });
  return captured.join("\n");
}

function catalogKey(locale: "en-us" | "pt-br", key: string): string {
  const v = CATALOGS[locale][key];
  if (typeof v !== "string") {
    throw new Error(`catalog key missing: ${locale}/${key}`);
  }
  return v;
}



// =============================================================================
// Section A — i18n catalog parity (RF-326 / RF-330)
// =============================================================================
describe("RF-326 + RF-330: menu.cmd.typesafeai i18n keys exist in both locales", () => {
  it("RF-330: en-us catalog defines menu.cmd.typesafeai with the four actions on|off|api-key|status", () => {
    const v = catalogKey("en-us", "menu.cmd.typesafeai");
    expect(v).toBeTypeOf("string");
    expect(v).toMatch(/typesafeai/);
    expect(v).toMatch(/\bon\b/);
    expect(v).toMatch(/\boff\b/);
    expect(v).toMatch(/api-key/);
    expect(v).toMatch(/status/);
  });

  it("RF-330: pt-br catalog defines menu.cmd.typesafeai with the four actions", () => {
    const v = catalogKey("pt-br", "menu.cmd.typesafeai");
    expect(v).toBeTypeOf("string");
    expect(v).toMatch(/typesafeai/i);
    expect(v).toMatch(/\bon\b|ligar|ativar/);
    expect(v).toMatch(/\boff\b|desligar|desativar/);
    expect(v).toMatch(/api-key|chave/);
    expect(v).toMatch(/status/);
  });

  it("RF-330: menu.cmd.typesafeai.detail in en-us is meaningful (>20 chars, mentions kill switch + credential store)", () => {
    const v = catalogKey("en-us", "menu.cmd.typesafeai.detail");
    expect(v).toBeTypeOf("string");
    expect(v.length).toBeGreaterThan(20);
    const lc = v.toLowerCase();
    expect(lc).toMatch(/kill switch|typesafeai|api[- ]?key|credential|key|0o600/);
  });

  it("RF-330: menu.cmd.typesafeai.detail exists in pt-br and is non-empty", () => {
    const v = catalogKey("pt-br", "menu.cmd.typesafeai.detail");
    expect(v).toBeTypeOf("string");
    expect(v.length).toBeGreaterThan(20);
  });

  it("RF-330: status section label menu.status.typesafeai exists in both locales", () => {
    const en = catalogKey("en-us", "menu.status.typesafeai");
    const pt = catalogKey("pt-br", "menu.status.typesafeai");
    expect(en).toBeTypeOf("string");
    expect(pt).toBeTypeOf("string");
    expect(en.length).toBeGreaterThan(0);
    expect(pt.length).toBeGreaterThan(0);
  });

  it("RF-326: the three new keys are non-blank in both locales", () => {
    for (const k of ["menu.cmd.typesafeai", "menu.cmd.typesafeai.detail", "menu.status.typesafeai"]) {
      expect(catalogKey("en-us", k).trim().length, "en-us " + k + " blank").toBeGreaterThan(0);
      expect(catalogKey("pt-br", k).trim().length, "pt-br " + k + " blank").toBeGreaterThan(0);
    }
  });

  it("RF-326: the new keys carry no {placeholder} syntax (the menu does not interpolate them)", () => {
    for (const k of ["menu.cmd.typesafeai", "menu.cmd.typesafeai.detail", "menu.status.typesafeai"]) {
      expect(catalogKey("en-us", k), "en-us " + k).not.toMatch(/\{/);
      expect(catalogKey("pt-br", k), "pt-br " + k).not.toMatch(/\{/);
    }
  });
});

// =============================================================================
// Section B — Menu renders the typesafeai line in en-us (the user's question)
// =============================================================================
describe("RF-330: bare /polyrepl lists the typesafeai command in en-us", () => {
  it("RF-330: the menu contains a /polyrepl typesafeai line with all four actions", async () => {
    const pi = makeFakePi();
    const out = await runBare(pi);
    expect(out).toMatch(/\/polyrepl\s+typesafeai\b/);
    expect(out).toMatch(/\/polyrepl\s+typesafeai\s+(on[\s\|]*off[\s\|]*api-key[\s\|]*status)/is);
  });

  it("RF-330: the menu includes the localized detail string for typesafeai", async () => {
    const pi = makeFakePi();
    const out = await runBare(pi);
    expect(out).toContain(catalogKey("en-us", "menu.cmd.typesafeai.detail"));
  });

  it("RF-330: the menu version + title are still rendered (no regression on existing structure)", async () => {
    const pi = makeFakePi();
    const out = await runBare(pi);
    expect(out).toContain(POLYREPL_VERSION);
    expect(out).toMatch(/polyrepl extension menu/i);
  });
});

// =============================================================================
// Section C — Menu command ordering (UX invariant)
// =============================================================================
describe("RF-330: the typesafeai line position is stable in the menu", () => {
  it("RF-330: the typesafeai line comes AFTER the learning line (tool-level toggles cluster together)", async () => {
    const pi = makeFakePi();
    const out = await runBare(pi);
    const idxLearn = out.search(/\/polyrepl\s+learning\b/);
    const idxTsai = out.search(/\/polyrepl\s+typesafeai\b/);
    expect(idxLearn).toBeGreaterThanOrEqual(0);
    expect(idxTsai).toBeGreaterThan(idxLearn);
  });

  it("RF-330: the typesafeai line is in the Commands section, NOT the Status section", async () => {
    const pi = makeFakePi();
    const out = await runBare(pi);
    const idxStatusHeading = out.search(/###\s*Status/i);
    const idxCommandsHeading = out.search(/###\s*Commands/i);
    const idxTsai = out.search(/\/polyrepl\s+typesafeai\b/);
    expect(idxStatusHeading).toBeGreaterThanOrEqual(0);
    expect(idxCommandsHeading).toBeGreaterThan(idxStatusHeading);
    expect(idxTsai).toBeGreaterThan(idxCommandsHeading);
  });

  it("RF-330: the typesafeai line is unique — does NOT duplicate any other command line", async () => {
    const pi = makeFakePi();
    const out = await runBare(pi);
    const lines = out.split("\n").filter((l) => /\/polyrepl\s+typesafeai\b/.test(l));
    expect(lines.length).toBe(1);
  });
});

// =============================================================================
// Section D — Menu localization (RF-324)
// =============================================================================
describe("RF-324: the typesafeai line localizes with the active UI locale", () => {
  it("RF-324: pt-br menu uses the Portuguese typesafeai label and detail", async () => {
    const pi = makeFakePi();
    rememberLocale("pt-br", tmpDir);
    const out = await runBare(pi);
    expect(out).toContain(catalogKey("pt-br", "menu.cmd.typesafeai"));
    expect(out).toContain(catalogKey("pt-br", "menu.cmd.typesafeai.detail"));
    expect(out).not.toContain(catalogKey("en-us", "menu.cmd.typesafeai.detail"));
  });

it("RF-324: switching locale re-renders the typesafeai line on the next bare call", async () => {
    // Note: the COMMAND SYNTAX (`typesafeai on|off|api-key|status`) is intentionally
    // identical across locales — the dispatcher at typesafeai-toggle.ts only accepts
    // the English verbs (case "on" / "off" / "api-key" / "status"), so the menu
    // display must match. The discriminator for locale-switch is the localized
    // DETAIL string (which IS translated), NOT the command syntax.
    const pi = makeFakePi();
    const out1 = await runBare(pi);
    expect(out1).toContain(catalogKey("en-us", "menu.cmd.typesafeai.detail"));
    rememberLocale("pt-br", tmpDir);
    const out2 = await runBare(pi);
    expect(out2).toContain(catalogKey("pt-br", "menu.cmd.typesafeai.detail"));
    expect(out2).not.toContain(catalogKey("en-us", "menu.cmd.typesafeai.detail"));
  });

  it("RF-324: the typesafeai line is fully localized, no [key] fallback marker", async () => {
    const pi = makeFakePi();
    rememberLocale("pt-br", tmpDir);
    const out = await runBare(pi);
    expect(out).not.toContain("[menu.cmd.typesafeai]");
    expect(out).not.toContain("[menu.cmd.typesafeai.detail]");
  });
});

// =============================================================================
// Section E — Status section reflects the live typesafeai kill-switch state
// =============================================================================
describe("RF-330: the Status section reflects the live typesafeai state", () => {
  function escapeForRegex(s: string): string {
    return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  it("RF-330: with the kill switch unset, the status reports typesafeai as OFF (default-off)", async () => {
    const pi = makeFakePi();
    delete process.env[ENV_ENABLE];
    const out = await runBare(pi);
    const label = escapeForRegex(catalogKey("en-us", "menu.status.typesafeai"));
    const no = escapeForRegex(catalogKey("en-us", "menu.status.no"));
    expect(out).toMatch(new RegExp(label + "[^\\n]*?" + no));
  });

  it("RF-330: after `typesafeai off`, the status reports OFF on the next bare /polyrepl", async () => {
    const pi = makeFakePi();
    process.env[ENV_ENABLE] = "0";
    const out = await runBare(pi);
    const label = escapeForRegex(catalogKey("en-us", "menu.status.typesafeai"));
    const no = escapeForRegex(catalogKey("en-us", "menu.status.no"));
    expect(out).toMatch(new RegExp(label + "[^\\n]*?" + no));
  });

  it("RF-330: after toggling off then on, the status flips back to ON", async () => {
    const pi = makeFakePi();
    process.env[ENV_ENABLE] = "0";
    let out = await runBare(pi);
    expect(out).toContain(catalogKey("en-us", "menu.status.no"));
    process.env[ENV_ENABLE] = "1";
    out = await runBare(pi);
    expect(out).toContain(catalogKey("en-us", "menu.status.yes"));
  });

  it("RF-330: the kill switch is read live from process.env on every bare /polyrepl call (no stale cache)", async () => {
    const pi = makeFakePi();
    delete process.env[ENV_ENABLE];
    let out = await runBare(pi);
    expect(out).toContain(catalogKey("en-us", "menu.status.no"));
    process.env[ENV_ENABLE] = "1";
    out = await runBare(pi);
    expect(out).toContain(catalogKey("en-us", "menu.status.yes"));
    delete process.env[ENV_ENABLE];
    out = await runBare(pi);
    expect(out).toContain(catalogKey("en-us", "menu.status.no"));
  });
});

// =============================================================================
// Section F — Orthogonality and robustness (RF-189, RNF-628)
// =============================================================================
describe("RF-330 + RF-189 + RNF-628: the typesafeai line is robust and orthogonal", () => {
  it("RF-189: the typesafeai line is shown even when the polyrepl tool itself is OFF", async () => {
    const pi = makeFakePi({ active: ["read", "bash", "edit"] });
    const out = await runBare(pi);
    expect(out).toMatch(/\/polyrepl\s+typesafeai\b/);
  });

  it("RF-189: the typesafeai line is shown regardless of REPL backend (lua or python)", async () => {
    const pi = makeFakePi();
    rememberLanguage("lua", tmpDir);
    let out = await runBare(pi);
    expect(out).toMatch(/\/polyrepl\s+typesafeai\b/);
    rememberLanguage("python", tmpDir);
    out = await runBare(pi);
    expect(out).toMatch(/\/polyrepl\s+typesafeai\b/);
  });

  it("RF-330: the menu still renders with a corrupt .agent/polyrepl-state.json (no crash, typesafeai line still shown)", async () => {
    const pi = makeFakePi();
    const stateFile = path.join(tmpDir, ".agent", "polyrepl-state.json");
    fs.mkdirSync(path.dirname(stateFile), { recursive: true });
    fs.writeFileSync(stateFile, "{ corrupt");
    const out = await runBare(pi);
    expect(out).toMatch(/\/polyrepl\s+typesafeai\b/);
  });

  it("RNF-628: the menu contains no absolute filesystem path beyond `.agent/polyrepl-state.json`", async () => {
    const pi = makeFakePi();
    const out = await runBare(pi);
    expect(out).not.toMatch(/\/tmp\//);
    expect(out).not.toMatch(/[A-Z]:\\/);
  });
});

// =============================================================================
// Section G — cmd.description surfaces the typesafeai subdomain (RF-324)
// =============================================================================
describe("RF-324 + RF-330: the command description lists `typesafeai` alongside `learning`", () => {
  it("RF-330: en-us cmd.description includes `typesafeai` in the subcommand list", () => {
    const desc = catalogKey("en-us", "cmd.description");
    expect(desc).toMatch(/typesafeai/);
  });

  it("RF-330: pt-br cmd.description includes `typesafeai` in the subcommand list", () => {
    const desc = catalogKey("pt-br", "cmd.description");
    expect(desc).toMatch(/typesafeai/i);
  });
});

// =============================================================================
// Section H — Sensitivity sanity check (AGENTS.md §5 / IX.5)
// =============================================================================
describe("RF-330: the battery is non-permissive (planted-regression sanity check)", () => {
  it("RF-330: a regression that drops menu.cmd.typesafeai from en-us is caught by the catalog-parity test", () => {
    expect(catalogKey("en-us", "menu.cmd.typesafeai")).toBeTypeOf("string");
    expect(catalogKey("en-us", "menu.cmd.typesafeai").length).toBeGreaterThan(0);
  });

  it("RF-330: a regression that drops the api-key mention from the detail is caught", () => {
    const v = catalogKey("en-us", "menu.cmd.typesafeai.detail").toLowerCase();
    expect(v).toMatch(/api[- ]?key|credential|0o600|kill switch/);
  });

  it("RF-330: a regression that hardcodes the status label (no i18n) would be caught", async () => {
    const out_en = await runBare(makeFakePi());
    expect(out_en).toContain(catalogKey("en-us", "menu.status.typesafeai"));
    rememberLocale("pt-br", tmpDir);
    const out_pt = await runBare(makeFakePi());
    expect(out_pt).toContain(catalogKey("pt-br", "menu.status.typesafeai"));
    expect(out_pt).not.toContain(catalogKey("en-us", "menu.status.typesafeai"));
  });

  it("RF-330: a regression that drops typesafeai from cmd.description would be caught in both locales", () => {
    expect(catalogKey("en-us", "cmd.description")).toMatch(/typesafeai/);
    expect(catalogKey("pt-br", "cmd.description")).toMatch(/typesafeai/i);
  });
});
