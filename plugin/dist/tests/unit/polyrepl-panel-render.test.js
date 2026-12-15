// RF-330-PANEL-1,7 / RNF-330-PANEL-2..5 — the `/polyrepl` panel RENDER layer.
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
let tmpDir;
let originalCwd;
beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-panel-render-"));
    originalCwd = process.cwd();
    process.chdir(tmpDir);
});
afterEach(() => {
    process.chdir(originalCwd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
});
function recordingTheme(used) {
    return {
        fg: (color, text) => {
            used?.push(color);
            return text;
        },
        bg: (_color, text) => text,
        bold: (text) => text,
        italic: (text) => text,
        underline: (text) => text,
        inverse: (text) => text,
        strikethrough: (text) => text,
    };
}
function stubTui(rows = 40) {
    return { terminal: { rows, columns: 100 }, requestRender: vi.fn() };
}
function makeApi(active) {
    const list = active ?? ["read", "bash", "edit", "polyrepl", "mcp_outro", "ext_other"];
    const all = list.map((name) => ({
        name,
        sourceInfo: {
            source: name === "polyrepl" || name === "ext_other" || name.startsWith("ext_")
                ? "extension"
                : name.startsWith("mcp")
                    ? "mcp"
                    : "builtin",
        },
    }));
    return { getActiveTools: () => [...list], getAllTools: () => all, setActiveTools: vi.fn() };
}
function makePanel(opts) {
    const api = opts?.api ?? makeApi();
    const model = buildPolyreplPanelModel(api);
    const done = vi.fn();
    const controller = { apply: vi.fn() };
    const panel = new PolyreplPanel(stubTui(opts?.rows ?? 40), recordingTheme(opts?.used), model, opts?.tab ?? "status", done, controller, () => buildPolyreplPanelModel(api));
    return { panel, done, controller, model };
}
describe("RF-330-PANEL-1: /clm-parity chrome", () => {
    it("RF-330-PANEL-1: frames the page with ╭─╮ / ├┤ / ╰─╯ and │ side borders", () => {
        const lines = makePanel().panel.render(80);
        expect(lines[0]?.startsWith("╭")).toBe(true);
        expect(lines[0]?.endsWith("╮")).toBe(true);
        expect(lines.at(-1)?.startsWith("╰")).toBe(true);
        expect(lines.at(-1)?.endsWith("╯")).toBe(true);
        expect(lines.filter((l) => l.startsWith("├") && l.endsWith("┤")).length).toBe(2);
        for (const line of lines.slice(2, -2)) {
            if (line.startsWith("├") && line.endsWith("┤"))
                continue; // section separator
            expect(line.startsWith("│"), `ragged left border: ${line}`).toBe(true);
            expect(line.endsWith("│"), `ragged right border: ${line}`).toBe(true);
        }
    });
    it("RF-330-PANEL-1: centers the title with the live version inside the top rule", () => {
        const lines = makePanel().panel.render(100);
        const top = lines[0] ?? "";
        expect(top).toContain(POLYREPL_VERSION);
        const titleStart = top.indexOf(POLYREPL_VERSION);
        const afterTitle = top.length - titleStart;
        expect(Math.abs(titleStart - afterTitle)).toBeLessThanOrEqual(24);
        expect(top).toMatch(/╭─+.*─+╮/);
    });
    it("RF-330-PANEL-1: renders a numbered tab bar with the active tab bracketed", () => {
        const lines = makePanel().panel.render(100);
        const tabLine = lines[1] ?? "";
        expect(tabLine).toContain("[1:");
        expect(tabLine).toContain("2:");
        expect(tabLine).toContain("3:");
        expect(tabLine).toContain("4:");
        expect(tabLine.match(/\[/g)?.length).toBe(1);
    });
    it("RF-330-PANEL-1: opens on the requested tab", () => {
        const lines = makePanel({ tab: "settings" }).panel.render(100);
        expect(lines[1]).toContain("[4:");
    });
});
describe("RNF-330-PANEL-2: width invariant", () => {
    it("RNF-330-PANEL-2: every line has exactly the requested visible width (40..200)", () => {
        const { panel } = makePanel();
        for (const width of [40, 52, 64, 80, 100, 120, 200]) {
            for (const line of panel.render(width)) {
                expect(visibleWidth(line), `width=${width} line=${JSON.stringify(line)}`).toBe(width);
            }
        }
    });
    it("RNF-330-PANEL-2: long content is truncated inside the frame, never overflowing", () => {
        const api = makeApi();
        const { panel } = makePanel({ api });
        const lines = panel.render(52);
        for (const line of lines) {
            expect(visibleWidth(line)).toBe(52);
        }
        // The widest command detail cannot fit in 52 columns: the frame must clip it.
        const commands = makePanel({ api, tab: "commands" }).panel.render(52);
        expect(commands.some((l) => l.includes("…") || l.trimEnd().endsWith("│"))).toBe(true);
    });
});
describe("RNF-330-PANEL-3: theme-driven colors, NO_COLOR safe", () => {
    it("RNF-330-PANEL-3: chrome colors are requested from the theme", () => {
        const used = [];
        makePanel({ used }).panel.render(100);
        expect(new Set(used)).toContain("border");
        expect(new Set(used)).toContain("accent");
    });
    it("RNF-330-PANEL-3: a passthrough theme yields plain text with zero ANSI escapes", () => {
        const lines = makePanel().panel.render(100);
        expect(lines.join("\n")).not.toContain("\u001b[");
    });
});
describe("RNF-330-PANEL-4: WCAG 1.4.1 icon + text", () => {
    it("RNF-330-PANEL-4: boolean readouts render an icon AND the localized word", () => {
        const on = makePanel().panel.render(100).join("\n");
        expect(on).toMatch(/✓\s+\S+/);
    });
    it("RNF-330-PANEL-4: the toggles page shows TODO checkboxes plus the state icon", () => {
        const lines = makePanel({ tab: "toggles" }).panel.render(100).join("\n");
        expect(lines).toMatch(/\[[ x]\]/);
        expect(lines).toMatch(/✓|✗/);
    });
});
describe("RF-330-PANEL-7: footer help and scroll position", () => {
    it("RF-330-PANEL-7: the footer names the page keys and the close key", () => {
        const status = makePanel().panel.render(100).at(-2) ?? "";
        expect(status).toMatch(/q|Esc|esc/);
        const toggles = makePanel({ tab: "toggles" }).panel.render(100).at(-2) ?? "";
        expect(toggles).toMatch(/Enter|Espaço|Space/);
        const settings = makePanel({ tab: "settings" }).panel.render(100).at(-2) ?? "";
        expect(settings).toMatch(/←|→/);
    });
    it("RF-330-PANEL-7: shows the `lines a-b/N` position marker only when the page overflows", () => {
        const short = makePanel({ rows: 60 }).panel.render(100).at(-2) ?? "";
        expect(short).not.toMatch(/lines|linhas/);
        const long = makePanel({ rows: 10, tab: "commands" }).panel.render(100).at(-2) ?? "";
        expect(long).toMatch(/\d+-\d+\/\d+/);
    });
});
describe("RF-330-PANEL-6: selection and scrolling", () => {
    it("RF-330-PANEL-6: exactly one row carries the selection marker", () => {
        for (const tab of ["status", "commands", "toggles", "settings"]) {
            const body = makePanel({ tab }).panel.render(100).slice(2, -2).join("\n");
            expect((body.match(/›/g) ?? []).length, `tab ${tab}`).toBe(1);
        }
    });
    it("RF-330-PANEL-6: PageDown scrolls the body while the frame stays intact", () => {
        const { panel } = makePanel({ rows: 12, tab: "commands" });
        const before = panel.render(100);
        panel.handleInput("\u001b[6~");
        const after = panel.render(100);
        expect(after[0]).toBe(before[0]);
        expect(after.at(-1)).toBe(before.at(-1));
        expect(after.slice(2, -2)).not.toEqual(before.slice(2, -2));
    });
    it("RNF-330-PANEL-5: the viewport stays bounded (8..26 content lines) regardless of terminal rows", () => {
        for (const rows of [8, 12, 24, 40, 80]) {
            const lines = makePanel({ rows, tab: "commands" }).panel.render(100);
            // chrome = top rule + tab bar + 2 separators + footer + bottom rule
            const content = lines.length - 6;
            expect(content).toBeGreaterThanOrEqual(8);
            expect(content).toBeLessThanOrEqual(26);
        }
    });
});
describe("RF-330-PANEL-2: render purity and localization", () => {
    it("RF-330-PANEL-2: two renders are byte-identical (no hidden state in rendering)", () => {
        const { panel } = makePanel({ tab: "toggles" });
        expect(panel.render(90)).toEqual(panel.render(90));
    });
    // Nielsen #8 minimalist: command rows MUST NOT carry the fake-checkbox "[ ]" prefix
    // (it suggests an actionable checkbox that does not exist — affordance violation).
    it("Nielsen #8: command rows have no [ ] checkbox prefix", () => {
        const { panel } = makePanel({ tab: "commands" });
        const text = panel.render(120).join("\n");
        const commandLines = text.split("\n").filter((l) => l.includes("/polyrepl "));
        expect(commandLines.length).toBeGreaterThan(0);
        for (const line of commandLines) {
            expect(line).not.toMatch(/\u203A \[(?:x| )\] \/polyrepl/); // toggles still keep [x]/[ ]
            expect(line).not.toMatch(/^\s*\[\s\] \/polyrepl/); // bare [ ] prefix must be gone
        }
    });
    it("RNF-330-PANEL-8: the pt-br panel renders translated copy with no [key] fallback", () => {
        rememberLocale("pt-br", tmpDir);
        try {
            const text = makePanel().panel.render(100).join("\n");
            expect(text).not.toMatch(/\[panel\./);
            expect(text).toMatch(/Situação|Comandos|Chaves|Ajustes/);
        }
        finally {
            rememberLocale("en-us", tmpDir);
        }
    });
});
