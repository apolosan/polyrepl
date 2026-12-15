// RF-330-PANEL-6 / RNF-330-PANEL-6 — the `/polyrepl` panel KEY layer.
//
// Keyboard parity with the `/clm` panel: digits + Tab switch pages, arrows/jk move
// the selection, g/G jump, PageUp/PageDown scroll, Enter/Space activate, q/Esc close.
import { describe, expect, it, vi } from "vitest";
import { PolyreplPanel, buildPolyreplPanelModel } from "../../src/tools/polyrepl-panel.js";
const DOWN = "\u001b[B";
const UP = "\u001b[A";
const RIGHT = "\u001b[C";
const LEFT = "\u001b[D";
const ENTER = "\r";
const ESC = "\u001b";
const TAB = "\t";
const SHIFT_TAB = "\u001b[Z";
const PAGE_DOWN = "\u001b[6~";
const PAGE_UP = "\u001b[5~";
const SPACE = " ";
function makeApi() {
    const list = ["read", "bash", "polyrepl", "ext_a"];
    const all = list.map((name) => ({
        name,
        sourceInfo: { source: name === "polyrepl" || name === "ext_a" ? "extension" : "builtin" },
    }));
    return { getActiveTools: () => [...list], getAllTools: () => all, setActiveTools: vi.fn() };
}
function makePanel(opts) {
    const api = makeApi();
    const done = vi.fn();
    const apply = vi.fn();
    const rebuild = opts?.rebuild ?? (() => buildPolyreplPanelModel(api));
    const panel = new PolyreplPanel({ terminal: { rows: opts?.rows ?? 40, columns: 100 }, requestRender: vi.fn() }, { fg: (_c, t) => t, bg: (_c, t) => t, bold: (t) => t, italic: (t) => t, underline: (t) => t, inverse: (t) => t, strikethrough: (t) => t }, buildPolyreplPanelModel(api), opts?.tab ?? "status", done, { apply }, rebuild);
    return { panel, done, apply, rebuild };
}
function press(panel, ...keys) {
    for (const key of keys)
        panel.handleInput(key);
}
function selectedIndex(panel, tab) {
    const rows = buildPolyreplPanelModel(makeApi()).pages.find((p) => p.id === (tab ?? panel.currentTab()))?.rows ?? [];
    const id = panel.selectedRowId();
    return rows.findIndex((r) => r.id === id);
}
describe("RF-330-PANEL-6: page switching", () => {
    it("RF-330-PANEL-6: digits 1..4 switch pages; out-of-range digits are ignored", () => {
        const { panel } = makePanel();
        press(panel, "1");
        expect(panel.currentTab()).toBe("status");
        press(panel, "2");
        expect(panel.currentTab()).toBe("commands");
        press(panel, "3");
        expect(panel.currentTab()).toBe("toggles");
        press(panel, "4");
        expect(panel.currentTab()).toBe("settings");
        press(panel, "9", "0");
        expect(panel.currentTab()).toBe("settings");
    });
    it("RF-330-PANEL-6: Tab cycles forward and Shift+Tab backward, wrapping around", () => {
        const { panel } = makePanel();
        press(panel, TAB);
        expect(panel.currentTab()).toBe("commands");
        press(panel, SHIFT_TAB);
        expect(panel.currentTab()).toBe("status");
        press(panel, SHIFT_TAB);
        expect(panel.currentTab()).toBe("settings");
        press(panel, TAB, TAB, TAB, TAB);
        expect(panel.currentTab()).toBe("settings");
    });
});
describe("RF-330-PANEL-6: selection movement", () => {
    it("RF-330-PANEL-6: ↓/j advance and ↑/k retreat the selection", () => {
        const { panel } = makePanel();
        expect(selectedIndex(panel)).toBe(0);
        press(panel, DOWN, "j");
        expect(selectedIndex(panel)).toBe(2);
        press(panel, UP, "k");
        expect(selectedIndex(panel)).toBe(0);
    });
    it("RF-330-PANEL-6: the selection clamps at both ends instead of wrapping", () => {
        const { panel } = makePanel({ tab: "toggles" });
        press(panel, ...Array(30).fill(DOWN));
        const last = buildPolyreplPanelModel(makeApi()).pages.find((p) => p.id === "toggles").rows.length - 1;
        expect(selectedIndex(panel, "toggles")).toBe(last);
        press(panel, ...Array(30).fill(UP));
        expect(selectedIndex(panel, "toggles")).toBe(0);
    });
    it("RF-330-PANEL-6: g jumps to the first row and G to the last", () => {
        const { panel } = makePanel({ tab: "commands" });
        press(panel, "G");
        const last = buildPolyreplPanelModel(makeApi()).pages.find((p) => p.id === "commands").rows.length - 1;
        expect(selectedIndex(panel, "commands")).toBe(last);
        press(panel, "g");
        expect(selectedIndex(panel, "commands")).toBe(0);
    });
    it("RF-330-PANEL-6: the selection is remembered per page", () => {
        const { panel } = makePanel({ tab: "commands" });
        press(panel, DOWN, DOWN);
        const commandsIndex = selectedIndex(panel, "commands");
        expect(commandsIndex).toBe(2);
        press(panel, "1");
        press(panel, "2");
        expect(selectedIndex(panel, "commands")).toBe(commandsIndex);
    });
});
describe("RF-330-PANEL-6: scrolling", () => {
    it("RF-330-PANEL-6: PageDown/PageUp scroll without pushing the selection out of range", () => {
        const { panel } = makePanel({ tab: "commands", rows: 10 });
        press(panel, PAGE_DOWN, PAGE_DOWN, PAGE_UP);
        const rows = buildPolyreplPanelModel(makeApi()).pages.find((p) => p.id === "commands").rows;
        expect(selectedIndex(panel, "commands")).toBeGreaterThanOrEqual(0);
        expect(selectedIndex(panel, "commands")).toBeLessThan(rows.length);
    });
    it("RF-330-PANEL-6: scrolling changes the rendered window without breaking the frame", () => {
        const { panel } = makePanel({ tab: "commands", rows: 10 });
        const before = panel.render(90);
        press(panel, PAGE_DOWN);
        const after = panel.render(90);
        expect(after[0]).toBe(before[0]);
        expect(after.slice(2, -2)).not.toEqual(before.slice(2, -2));
    });
});
describe("RF-330-PANEL-3: activation keys", () => {
    it("RF-330-PANEL-3: Enter on a toggle row applies it exactly once", () => {
        const { panel, apply } = makePanel({ tab: "toggles" });
        press(panel, ENTER);
        expect(apply).toHaveBeenCalledTimes(1);
        expect(apply).toHaveBeenCalledWith("toggle.builtin", 0);
    });
    it("RF-330-PANEL-3: Space behaves like Enter on a toggle row", () => {
        const { panel, apply } = makePanel({ tab: "toggles" });
        press(panel, SPACE);
        expect(apply).toHaveBeenCalledWith("toggle.builtin", 0);
    });
    it("RF-330-PANEL-3: Enter on a readout row is a no-op", () => {
        const { panel, apply } = makePanel({ tab: "status" });
        press(panel, ENTER, SPACE);
        expect(apply).not.toHaveBeenCalled();
    });
    it("RF-330-PANEL-3: the commands page is read-only — Enter never applies anything", () => {
        const { panel, apply } = makePanel({ tab: "commands" });
        press(panel, ENTER, SPACE, DOWN, ENTER);
        expect(apply).not.toHaveBeenCalled();
    });
    it("RF-330-PANEL-5: ←/→ adjust the knob under the selection", () => {
        const { panel, apply } = makePanel({ tab: "settings" });
        press(panel, RIGHT);
        expect(apply).toHaveBeenCalledWith("knob.learning.topk", 1);
        press(panel, LEFT);
        expect(apply).toHaveBeenCalledWith("knob.learning.topk", -1);
    });
    it("RF-330-PANEL-5: ←/→ on a non-knob row is a no-op", () => {
        const { panel, apply } = makePanel({ tab: "toggles" });
        press(panel, LEFT, RIGHT);
        expect(apply).not.toHaveBeenCalled();
    });
    it("RF-330-PANEL-3: the cycle rows are activated with Enter (not with arrows)", () => {
        const { panel, apply } = makePanel({ tab: "toggles" });
        press(panel, "G", ENTER);
        expect(apply).toHaveBeenCalledWith("toggle.locale", 0);
    });
    it("RF-330-PANEL-3: after applying, the panel rebuilds and keeps the selection on the same row", () => {
        let calls = 0;
        const { panel } = makePanel({
            tab: "toggles",
            rebuild: () => {
                calls += 1;
                return buildPolyreplPanelModel(makeApi());
            },
        });
        press(panel, DOWN, ENTER);
        expect(calls).toBe(1);
        expect(panel.selectedRowId()).toBe("toggle.extension");
    });
});
describe("RF-330-PANEL-6: closing", () => {
    it("RF-330-PANEL-6: q closes the panel exactly once, even when pressed twice", () => {
        const { panel, done } = makePanel();
        press(panel, "q", "q");
        expect(done).toHaveBeenCalledTimes(1);
    });
    it("RF-330-PANEL-6: Esc closes the panel", () => {
        const { panel, done } = makePanel();
        press(panel, ESC);
        expect(done).toHaveBeenCalledTimes(1);
    });
    it("RF-330-PANEL-6: keys are inert after the panel closed (no second close, no mutation)", () => {
        const { panel, done, apply } = makePanel({ tab: "toggles" });
        press(panel, "q");
        press(panel, ENTER, DOWN, TAB, "3");
        expect(done).toHaveBeenCalledTimes(1);
        expect(apply).not.toHaveBeenCalled();
    });
});
describe("RNF-330-PANEL-6: input robustness", () => {
    it("RNF-330-PANEL-6: unknown keys never throw and never mutate state", () => {
        const { panel, apply, done } = makePanel({ tab: "settings" });
        for (const key of ["x", "z", "F1", "\u0000", "é", "🙂", "\u001b[99~", "\u001b[1;5A"]) {
            expect(() => panel.handleInput(key)).not.toThrow();
        }
        expect(apply).not.toHaveBeenCalled();
        expect(done).not.toHaveBeenCalled();
    });
    it("RNF-330-PANEL-6: a fuzz corpus of byte sequences is absorbed without throwing", () => {
        const { panel } = makePanel();
        const corpus = [];
        for (let i = 0; i < 256; i += 1)
            corpus.push(String.fromCharCode(i));
        corpus.push("\u001b", "\u001b[", "\u001b[1;", "\u001b[200~", "\t\t\t", "\r\r", "q\u001b[B");
        for (const data of corpus) {
            expect(() => panel.handleInput(data)).not.toThrow();
        }
    });
});
