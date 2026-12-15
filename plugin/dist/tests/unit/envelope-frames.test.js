// RF-PI-FRAME-01..08: pi's polyrepl row drawn like the Claude Code plugin row (plugin/hooks/register.tsx):
// one rounded frame per envelope section in the section's color, `[tag]` subsections bold cyan, `a)` items
// in gray sub-frames, never the raw markdown.
import { describe, expect, it } from "vitest";
import { renderEnvelopeFrames } from "../../src/repl/envelope.js";
import { polyreplTool } from "../../src/tools/polyrepl.js";
const ANSI = /\x1b\[[0-9;]*m/g;
const plain = (l) => l.replace(ANSI, "");
const cols = (l) => [...plain(l)].length;
const sec = (n, b) => `## [${n}]\n\`\`\`text\n${b}\n\`\`\``;
const LONG = "word ".repeat(120).trim();
const ENVELOPE = [
    sec("AMBIENTE", "lua=Lua 5.5 rep=lua5.5 -i polyrepl=0.31.0"),
    sec("SAÍDA", `42\n${LONG}`),
    sec("REFLEXÃO", "analysis:\n1. [o que] What is printed?\n9. [reforco] ok [score: +9]"),
    sec("ACOES_RECOMENDADAS", `a) Score: 10 | first ${LONG}\n\nb) Score: 7 | second\n\n[aviso] advisory closing notice`),
    sec("ESTADO", ""),
    "## [FIM]",
].join("\n\n");
describe("RF-PI-FRAME: envelope sections drawn as colored frames", () => {
    it("RF-PI-FRAME-01: every fenced section becomes exactly one rounded frame titled with its name", () => {
        const lines = renderEnvelopeFrames(ENVELOPE, 80).map(plain);
        expect(lines.filter((l) => l.startsWith("╭─")).length).toBe(5); // item sub-frames start with "│ ╭"
        expect(lines.filter((l) => /^╰─+╯$/.test(l)).length).toBe(5);
        for (const n of ["AMBIENTE", "SAÍDA", "REFLEXÃO", "ACOES_RECOMENDADAS", "ESTADO"])
            expect(lines.some((l) => new RegExp(`^│ ${n} +│$`).test(l))).toBe(true);
    });
    it.each([24, 40, 80, 133])("RF-PI-FRAME-02: at width %i every line fills the width exactly (wrapped, never overflowing)", (w) => {
        const lines = renderEnvelopeFrames(ENVELOPE, w);
        for (const l of lines)
            expect(cols(l)).toBe(w);
        expect(lines.map(plain).join(" ")).toContain("word word"); // the long body survives the wrap
    });
    it("RF-PI-FRAME-03: frame and title carry the section color (SAÍDA green, REFLEXÃO yellow, AMBIENTE gray, unknown white)", () => {
        const lines = renderEnvelopeFrames(`${ENVELOPE}\n\n${sec("CUSTOM", "x")}`, 60);
        const title = (n) => lines.find((l) => plain(l).startsWith(`│ ${n} `));
        expect(title("SAÍDA")).toContain("\x1b[1;32mSAÍDA");
        expect(title("REFLEXÃO")).toContain("\x1b[1;33mREFLEXÃO");
        expect(title("AMBIENTE")).toContain("\x1b[1;90mAMBIENTE");
        expect(title("CUSTOM")).toContain("\x1b[1;37mCUSTOM");
        expect(title("SAÍDA").startsWith("\x1b[32m│")).toBe(true);
    });
    it("RF-PI-FRAME-04: `[tag]` subsections are bold cyan and keep their numbered prefix", () => {
        const lines = renderEnvelopeFrames(ENVELOPE, 80);
        const tagged = lines.find((l) => plain(l).includes("1. [o que] What is printed?"));
        expect(tagged).toContain("1. \x1b[1;36m[o que]\x1b[0m");
        expect(lines.find((l) => plain(l).includes("[aviso] advisory"))).toContain("\x1b[1;36m[aviso]");
    });
    it("RF-PI-FRAME-05: `a)` items sit in gray sub-frames inside their section; the closing notice is not boxed", () => {
        const lines = renderEnvelopeFrames(ENVELOPE, 80).map(plain);
        const inner = lines.filter((l) => l.startsWith("│ ╭"));
        expect(inner.length).toBe(2);
        expect(lines.some((l) => /^│ │ a\) Score: 10/.test(l))).toBe(true);
        expect(lines.some((l) => /^│ │ b\) Score: 7/.test(l))).toBe(true);
        expect(lines.some((l) => /^│ \[aviso\] advisory/.test(l))).toBe(true);
    });
    it("RF-PI-FRAME-06: no raw markdown reaches the screen (no fences, no `## [` header of a framed section)", () => {
        const text = renderEnvelopeFrames(ENVELOPE, 80).map(plain).join("\n");
        expect(text).not.toContain("```");
        expect(text).not.toMatch(/## \[(SAÍDA|AMBIENTE|REFLEXÃO)\]/);
        expect(text).toMatch(/│ — +│/); // an empty section shows a dash, not nothing
    });
    it("RF-PI-FRAME-07: text that is not an envelope yields null (caller keeps Markdown); loose lines of a preview are kept unboxed", () => {
        expect(renderEnvelopeFrames("plain tool output\nno sections", 80)).toBeNull();
        const preview = ["## [LUAREPL]", sec("SAÍDA", "hi"), "_ctrl+o to expand_"].join("\n");
        const lines = renderEnvelopeFrames(preview, 50).map(plain);
        expect(lines.some((l) => l.trimEnd() === "LUAREPL")).toBe(true);
        expect(lines.some((l) => l.includes("ctrl+o to expand") && !l.startsWith("│"))).toBe(true);
    });
    it("RF-PI-FRAME-08: polyreplTool.renderResult draws the frames when expanded and falls back to Markdown for non-envelopes", () => {
        const draw = (text) => polyreplTool.renderResult({ content: [{ type: "text", text }], details: { envelope: text, polyreplLanguage: "lua" } }, { expanded: true, isPartial: false }, {}).render(70).map(plain);
        const framed = draw(ENVELOPE);
        expect(framed.some((l) => /^╭─+╮$/.test(l))).toBe(true);
        expect(framed.join("\n")).not.toContain("```");
        expect(draw("just text").join("\n")).toContain("just text");
    });
});
