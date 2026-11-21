// RF-ASYNC-MENU-01..05: the /polyrepl text menu AND panel show whether async mode is on or off.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { registerPolyreplCommand } from "../../src/tools/builtin-toggle.js";
import { buildPolyreplPanelModel, findPanelRow } from "../../src/tools/polyrepl-panel.js";
import { rememberAsyncMode } from "../../src/repl/async-mode.js";
import { CATALOGS, rememberLocale, resetLiveLocaleForTests } from "../../src/i18n/index.js";
import { resetLiveLanguageForTests } from "../../src/tools/polyrepl.js";

const tools = ["read", "polyrepl"];
const api = () => ({
  getActiveTools: () => [...tools],
  getAllTools: () => tools.map((name) => ({ name, sourceInfo: { source: name === "polyrepl" ? "extension" : "builtin" } })),
  setActiveTools: () => undefined,
  notify: () => undefined,
});

let dir: string;
let cwd: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "menu-async-"));
  cwd = process.cwd();
  process.chdir(dir);
  resetLiveLocaleForTests();
  resetLiveLanguageForTests();
});
afterEach(() => {
  process.chdir(cwd);
  fs.rmSync(dir, { recursive: true, force: true });
  resetLiveLocaleForTests();
  resetLiveLanguageForTests();
});

async function menu(): Promise<string> {
  let handler: (a: string | undefined, c: unknown) => Promise<void> = async () => {};
  const out: string[] = [];
  registerPolyreplCommand({ registerCommand: (_n: string, d: { handler: typeof handler }) => { handler = d.handler; }, ...api() } as never);
  await handler(undefined, { ui: { notify: (m: string) => out.push(m) }, cwd: dir });
  return out.join("\n");
}
const statusLine = (text: string, label: string): string =>
  text.split("\n").find((l) => l.includes(label)) ?? "";
const label = (loc: "en-us" | "pt-br") => CATALOGS[loc]["menu.status.async"] ?? "<missing>";

describe("RF-ASYNC-MENU-01 catalog", () => {
  it.each(["en-us", "pt-br"] as const)("%s defines menu.status.async", (loc) => {
    expect(CATALOGS[loc]["menu.status.async"]).toBeTruthy();
  });
});

describe("RF-ASYNC-MENU-02 text menu reflects live state", () => {
  it("default (born OFF) shows ✗ No", async () => {
    expect(statusLine(await menu(), label("en-us"))).toMatch(/✗/);
  });
  it("after `async on` shows ✓ Yes, after `off` flips back", async () => {
    rememberAsyncMode(true, dir);
    expect(statusLine(await menu(), label("en-us"))).toMatch(/✓/);
    rememberAsyncMode(false, dir);
    expect(statusLine(await menu(), label("en-us"))).toMatch(/✗/);
  });
  it("RF-ASYNC-MENU-04 pt-br menu uses the localized label", async () => {
    rememberLocale("pt-br", dir);
    rememberAsyncMode(true, dir);
    const l = statusLine(await menu(), label("pt-br"));
    expect(l).toMatch(/✓/);
    expect(l).toContain("sim");
  });
});

describe("RF-ASYNC-MENU-03 panel readout reflects live state", () => {
  it.each([[true, "✓"], [false, "✗"]])("async=%s → %s", (on, mark) => {
    rememberAsyncMode(on, dir);
    const model = buildPolyreplPanelModel(api() as never, { projectRoot: dir });
    const row = findPanelRow(model, "status.async");
    expect(row?.kind).toBe("readout");
    expect(row?.value).toContain(mark);
  });
});

describe("RF-ASYNC-MENU-05 orthogonality", () => {
  it("toggling async does not change the learning readout", async () => {
    const before = statusLine(await menu(), CATALOGS["en-us"]["menu.status.learning"] ?? "");
    rememberAsyncMode(true, dir);
    expect(statusLine(await menu(), CATALOGS["en-us"]["menu.status.learning"] ?? "")).toBe(before);
  });
});
