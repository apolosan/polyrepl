// RF-WASM-01 (Phase 4) — the markdown theme must resolve WITHOUT the host
// runtime being imported.
//
// The extension never imports `@earendil-works/pi-coding-agent` statically
// (it costs ~940 ms under pi's loader). The theme is therefore resolved from
// pi's GLOBAL theme object — the same object pi's own `getMarkdownTheme()`
// reads — so the rendered output keeps its ANSI colours.
//
// Restriction 15: this battery adds coverage; it never weakens an existing
// test.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getMarkdownTheme, initTheme } from "@earendil-works/pi-coding-agent";
import { hasHostTheme, loadPiHost, markdownTheme, resetPiHostForTests } from "../../src/tools/pi-host.js";
function stripAnsi(text) {
    // eslint-disable-next-line no-control-regex
    return text.replace(/\u001b\[[0-9;]*m/g, "");
}
describe("lazy pi-host theme resolution (RF-WASM-01)", () => {
    beforeEach(() => {
        resetPiHostForTests();
        initTheme("dark", false);
    });
    afterEach(() => {
        resetPiHostForTests();
    });
    it("RF-WASM-01: the theme resolves to pi's REAL theme before the host runtime is loaded — the colours are not lost", () => {
        expect(hasHostTheme()).toBe(false);
        const theme = markdownTheme();
        expect(theme).toBeDefined();
        // A coloured theme produces ANSI sequences; the plain fallback does not.
        const sample = theme.heading("head");
        expect(sample.length).toBeGreaterThan(stripAnsi(sample).length);
        expect(sample).toMatch(/\u001b\[/);
    });
    it("RF-WASM-01: every required markdown theme entry is present — the Markdown component would break otherwise", () => {
        const theme = markdownTheme();
        for (const key of [
            "heading",
            "link",
            "linkUrl",
            "code",
            "codeBlock",
            "codeBlockBorder",
            "quote",
            "quoteBorder",
            "hr",
            "listBullet",
            "bold",
            "italic",
            "strikethrough",
            "underline",
        ]) {
            expect(typeof theme[key], `theme.${key} must be a function`).toBe("function");
        }
    });
    it("RF-WASM-01: after the host runtime loads, the theme is pi's own getMarkdownTheme() — full fidelity", async () => {
        await loadPiHost();
        expect(hasHostTheme()).toBe(true);
        // pi's getMarkdownTheme() builds fresh closures on every call, so the
        // contract is BEHAVIOURAL, not object identity.
        expect(markdownTheme().heading("head")).toBe(getMarkdownTheme().heading("head"));
    });
    it("RF-WASM-01: loadPiHost() is idempotent — the runtime is resolved once", async () => {
        const first = await loadPiHost();
        const second = await loadPiHost();
        expect(first).not.toBeNull();
        expect(second).toBe(first);
    });
});
