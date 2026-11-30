// RF-330-PANEL-CMD-01..03: commands page legibility — command and description on separate,
// distinctly styled lines instead of one long `/polyrepl <spec> — <detail>` row.
//
// Chrome parity with the `/clm` panel: `╭─╮ │ ├┤ ╰╯`, accent-bold centered title,
// numbered tab bar, dim footer with the page help + scroll position.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { visibleWidth } from "@earendil-works/pi-tui";
import { PolyreplPanel, buildPolyreplPanelModel } from "../../src/tools/polyrepl-panel.js";
import { POLYREPL_VERSION } from "../../src/tools/polyrepl.js";
import { rememberLocale } from "../../src/i18n/index.js";

let tmpDir: string;
let originalCwd: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-panel-render-"));
  originalCwd = process.cwd();
  process.chdir(tmpDir);
});

afterEach(() => {
  process.chdir(originalCwd);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

type ThemeLike = {
  fg(color: string, text: string): string;
  bg(color: string, text: string): string;
  bold(text: string): string;
  italic(text: string): string;
  underline(text: string): string;
  inverse(text: string): string;
  strikethrough(text: string): string;
};

function recordingTheme(used?: string[]): ThemeLike {
  return {
    fg: (color: string, text: string) => {
      used?.push(color);
      return text;
    },
    bg: (_color: string, text: string) => text,
    bold: (text: string) => text,
    italic: (text: string) => text,
    underline: (text: string) => text,
    inverse: (text: string) => text,
    strikethrough: (text: string) => text,
  };
}

function stubTui(rows = 40) {
  return { terminal: { rows, columns: 100 }, requestRender: vi.fn() };
}

function makeApi(active?: string[]) {
  const list = active ?? ["read", "bash", "edit", "polyrepl", "mcp_outro", "ext_other"];
  const all = list.map((name) => ({
    name,
    sourceInfo: {
      source:
        name === "polyrepl" || name === "ext_other" || name.startsWith("ext_")
          ? "extension"
          : name.startsWith("mcp")
            ? "mcp"
            : "builtin",
    },
  }));
  return { getActiveTools: () => [...list], getAllTools: () => all, setActiveTools: vi.fn() };
}

function makePanel(opts?: { rows?: number; tab?: string; used?: string[]; api?: ReturnType<typeof makeApi> }) {
  const api = opts?.api ?? makeApi();
  const model = buildPolyreplPanelModel(api);
  const done = vi.fn();
  const controller = { apply: vi.fn() };
  const panel = new PolyreplPanel(
    stubTui(opts?.rows ?? 40) as never,
    recordingTheme(opts?.used) as never,
    model,
    opts?.tab ?? "status",
    done,
    controller as never,
    () => buildPolyreplPanelModel(api),
  );
  return { panel, done, controller, model };
}

const strip = (l: string) => l.replace(/^│/, "").replace(/│$/, "");

describe("RF-330-PANEL-CMD: commands page legibility", () => {
  it("RF-330-PANEL-CMD-01: every command renders its spec line, then its description on its own indented line", () => {
    const { panel, model } = makePanel({ rows: 80, tab: "commands" });
    const lines = panel.render(200).map(strip);
    const rows = model.pages.find((p) => p.id === "commands")!.rows;
    const visible = rows.filter((row) => {
      const i = lines.findIndex((l) => l.includes(`/polyrepl ${row.spec}`));
      return i > -1 && !/^[├╰]/.test(panel.render(200)[i + 1] ?? "╰");
    });
    expect(visible.length).toBeGreaterThan(5); // the viewport (8..26 lines) shows several commands
    for (const row of visible) {
      const i = lines.findIndex((l) => l.includes(`/polyrepl ${row.spec}`));
      expect(lines[i], row.id).not.toContain(row.detail!);
      expect(lines[i + 1]?.trim(), row.id).toBe(row.detail);
      expect(lines[i + 1], row.id).toMatch(/^\s{4,}\S/);
    }
  });

  it("RF-330-PANEL-CMD-02: specs are drawn in the accent color and descriptions in the muted color", () => {
    const used: string[] = [];
    makePanel({ rows: 80, tab: "commands", used }).panel.render(200);
    const rows = buildPolyreplPanelModel(makeApi()).pages.find((p) => p.id === "commands")!.rows.length;
    expect(used.filter((c) => c === "muted").length).toBeGreaterThanOrEqual(rows);
    expect(used.filter((c) => c === "accent").length).toBeGreaterThanOrEqual(rows);
  });

  it("RF-330-PANEL-CMD-03: the selection marker sits on the spec line, never on a description line", () => {
    const { panel, model } = makePanel({ rows: 80, tab: "commands" });
    const first = model.pages.find((p) => p.id === "commands")!.rows[0]!;
    const marked = panel.render(200).map(strip).filter((l) => l.includes("›"));
    expect(marked).toHaveLength(1);
    expect(marked[0]).toContain(`/polyrepl ${first.spec}`);
  });
});
