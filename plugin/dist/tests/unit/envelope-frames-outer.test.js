// RF-PI-FRAME-12..16: every polyrepl turn is drawn inside ONE outer frame titled "polyrepl #N" that encloses all
// section frames (and their nested a)/b) item sub-frames), the way [RECOMMENDED_ACTIONS] encloses its items.
import { describe, expect, it } from "vitest";
import { FramedEnvelope, renderEnvelopeFrames, renderTurnFrame } from "../../src/repl/envelope.js";
const ANSI = /\x1b\[[0-9;]*m/g;
const plain = (l) => l.replace(ANSI, "");
const cols = (l) => [...plain(l)].length;
const sec = (n, b) => `## [${n}]\n\`\`\`text\n${b}\n\`\`\``;
const LONG = "word ".repeat(80).trim();
const ENVELOPE = [
    sec("AMBIENTE", "lang=js node=22\nturn=#42 clm=on"),
    sec("SAÍDA", `42\n${LONG}`),
    sec("ACOES_RECOMENDADAS", `a) Score: 10 | first ${LONG}\n\nb) Score: 7 | second\n\n[aviso] advisory`),
    sec("REFLEXÃO", "9. [reforco] ok [score: +9]"),
    "## [FIM]",
].join("\n\n");
const SECTIONS = ["AMBIENTE", "SAÍDA", "ACOES_RECOMENDADAS", "REFLEXÃO"];
describe("RF-PI-FRAME-12 one outer frame per turn", () => {
    it.each([30, 60, 80, 120])("RF-PI-FRAME-12: width %i -> first/last lines close ONE outer frame, every line exactly w columns", (w) => {
        const out = renderTurnFrame(ENVELOPE, w).map(plain);
        expect(out[0]).toMatch(/^╭─+╮$/);
        expect(out.at(-1)).toMatch(/^╰─+╯$/);
        for (const l of out)
            expect(cols(l)).toBe(w);
        // nothing escapes the outer frame: every inner line is "│ … │"
        for (const l of out.slice(1, -1))
            expect(l).toMatch(/^│ .* │$/);
        expect(out.filter((l) => /^╭─+╮$/.test(l)).length).toBe(1);
    });
    it("RF-PI-FRAME-13: the outer title reads 'polyrepl #N' from [ENV] turn=#N, 'polyrepl' without a turn index", () => {
        const out = renderTurnFrame(ENVELOPE, 70).map(plain);
        expect(out[1]).toMatch(/^│ polyrepl #42 +│$/);
        expect(out.filter((l) => l.includes("#42")).length).toBe(2); // outer title + the turn=#42 body line, never the ENV title
        expect(renderTurnFrame(sec("SAÍDA", "hi"), 70).map(plain)[1]).toMatch(/^│ polyrepl +│$/);
    });
});
describe("RF-PI-FRAME-14 nesting", () => {
    it("RF-PI-FRAME-14: each section is a frame one level in; action items two levels in", () => {
        const out = renderTurnFrame(ENVELOPE, 80).map(plain);
        expect(out.filter((l) => /^│ ╭─+╮ │$/.test(l)).length).toBe(SECTIONS.length);
        for (const n of SECTIONS)
            expect(out.some((l) => new RegExp(`^│ │ ${n} +│ │$`).test(l))).toBe(true);
        expect(out.filter((l) => /^│ │ ╭─+╮ │ │$/.test(l)).length).toBe(2);
        expect(out.some((l) => /^│ │ │ a\) Score: 10/.test(l))).toBe(true);
        expect(out.some((l) => /^│ │ │ b\) Score: 7/.test(l))).toBe(true);
    });
    it("RF-PI-FRAME-14: the inner layout is exactly the section layout at width-4 (no section is redrawn differently)", () => {
        const w = 72;
        const inner = renderTurnFrame(ENVELOPE, w).slice(2, -1).map(plain).map((l) => l.slice(2, -2));
        expect(inner).toEqual(renderEnvelopeFrames(ENVELOPE, w - 4).map(plain));
    });
    it("RF-PI-FRAME-15: loose preview lines (header, expand hint) are inside the outer frame too", () => {
        const preview = ["## [LUAREPL]", sec("SAÍDA", "hi"), "_ctrl+o to expand_"].join("\n");
        const out = renderTurnFrame(preview, 50).map(plain);
        const hint = out.find((l) => l.includes("ctrl+o to expand"));
        expect(hint).toMatch(/^│ .* │$/);
    });
});
describe("RF-PI-FRAME-16 component + fallbacks", () => {
    it("RF-PI-FRAME-16: FramedEnvelope (what pi draws) renders the outer turn frame", () => {
        const w = 64;
        expect(new FramedEnvelope(ENVELOPE).render(w)).toEqual(renderTurnFrame(ENVELOPE, w));
    });
    it("RF-PI-FRAME-16: non-envelope text or a width too narrow for two frame levels -> null", () => {
        expect(renderTurnFrame("plain text", 80)).toBeNull();
        expect(renderTurnFrame(ENVELOPE, 15)).toBeNull();
    });
});
