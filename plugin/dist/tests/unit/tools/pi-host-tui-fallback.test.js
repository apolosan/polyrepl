// RF-PI-TUI-FB: @earendil-works/pi-tui is a runtime HOST dependency the published npm
// install does not ship (absent from dependencies/peerDependencies), and the resolution
// chain from the installed copy never reaches pi's own node_modules. piTui() used to
// throw MODULE_NOT_FOUND *inside the TUI render*, which closed pi on every framed
// envelope. These tests pin the fallback contract (Fallback Pattern; design-patterns
// MCP consultation 2026-12-10): degrade, never crash the host renderer.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { FramedEnvelope, renderEnvelopeFrames, renderTurnFrame } from "../../../src/repl/envelope.js";
import { piTui, resetPiTuiForTests, setPiTuiResolveFailureForTests, } from "../../../src/tools/pi-host.js";
const ANSI = /\x1b\[[0-9;]*m/g;
const plain = (l) => l.replace(ANSI, "");
const cols = (l) => [...plain(l)].length;
const sec = (n, b) => `## [${n}]\n\`\`\`text\n${b}\n\`\`\``;
const ENVELOPE = [
    sec("AMBIENTE", "lang=js node=22\nturn=#42 clm=on"),
    sec("SAÍDA", "42\nhello world this line is long"),
    sec("ACOES_RECOMENDADAS", "a) Score: 10 | first\n\nb) Score: 7 | second"),
    "## [FIM]",
].join("\n\n");
describe("RF-PI-TUI-FB-01: piTui() degrades instead of throwing when pi-tui is unresolvable", () => {
    it("returns a usable fallback surface (Text, Markdown, width helpers, matchesKey)", () => {
        setPiTuiResolveFailureForTests(true);
        resetPiTuiForTests();
        try {
            const fb = piTui();
            expect(typeof fb.Text).toBe("function");
            expect(typeof fb.Markdown).toBe("function");
            expect(fb.visibleWidth("\x1b[36mab\x1b[0m")).toBe(2);
            expect(fb.truncateToWidth("abcdef", 4)).toBe("abcd");
            expect(fb.wrapTextWithAnsi("hello world", 5)).toEqual(["hello", "world"]);
            expect(typeof fb.matchesKey).toBe("function");
        }
        finally {
            setPiTuiResolveFailureForTests(false);
            resetPiTuiForTests();
        }
    });
});
describe("RF-PI-TUI-FB-02: frame rendering survives the fallback (the exact crash surface)", () => {
    it("renderEnvelopeFrames / renderTurnFrame / FramedEnvelope.render produce bounded lines", () => {
        setPiTuiResolveFailureForTests(true);
        resetPiTuiForTests();
        try {
            const w = 64;
            const frames = renderEnvelopeFrames(ENVELOPE, w);
            expect(frames).not.toBeNull();
            for (const l of frames)
                expect(cols(l)).toBeLessThanOrEqual(w);
            const turn = renderTurnFrame(ENVELOPE, w);
            expect(turn).not.toBeNull();
            for (const l of turn)
                expect(cols(l)).toBeLessThanOrEqual(w);
            const drawn = new FramedEnvelope(ENVELOPE).render(w);
            expect(drawn.length).toBeGreaterThan(0);
            for (const l of drawn)
                expect(cols(l)).toBeLessThanOrEqual(w);
        }
        finally {
            setPiTuiResolveFailureForTests(false);
            resetPiTuiForTests();
        }
    });
});
describe("RF-PI-TUI-FB-03: a working pi-tui install still wins", () => {
    it("piTui() resolves the real module in the dev tree and memoizes it", () => {
        resetPiTuiForTests();
        const real = piTui();
        expect(typeof real.Text).toBe("function");
        expect(real.visibleWidth("ab")).toBe(2);
        expect(piTui()).toBe(real);
    });
});
describe("RF-PI-TUI-FB-04: the package keeps its documented peer contract; the fallback is the guard", () => {
    it("package.json does NOT add @earendil-works/pi-tui to peerDependencies (RNF-809: the host suppresses automatic peer installation — the runtime fallback closes the gap instead)", () => {
        const pkg = JSON.parse(readFileSync(fileURLToPath(new URL("../../../package.json", import.meta.url)), "utf8"));
        expect(Object.keys(pkg.peerDependencies ?? {})).toEqual(["@earendil-works/pi-coding-agent"]);
    });
});
