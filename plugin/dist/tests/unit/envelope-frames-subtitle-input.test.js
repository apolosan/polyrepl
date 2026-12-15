// RF-PI-FRAME-09: inside [RECOMMENDED_ACTIONS]/[ACOES_RECOMENDADAS] the metrics head of every `a)` item
// ("a) Score: … | Overall Score: …") is a subtitle — its own line, bold, in the section's title color — and
// the narrative after " -> " follows on the next line, unstyled.
// RF-PI-FRAME-10: the [INPUT]/[ENTRADA] code is drawn with pi's syntax highlighter for the fence language;
// the code text and its indentation are never rewritten, and without the host theme it is drawn plain.
import { afterEach, describe, expect, it } from "vitest";
import { renderEnvelopeFrames } from "../../src/repl/envelope.js";
import { loadPiHost, resetPiHostForTests } from "../../src/tools/pi-host.js";
const ANSI = /\x1b\[[0-9;]*m/g;
const plain = (l) => l.replace(ANSI, "");
const inner = (l) => plain(l).replace(/^│ (│ )?/, "").replace(/ *(│ *)?│$/, "");
const sec = (n, b, lang = "text") => `## [${n}]\n\`\`\`${lang}\n${b}\n\`\`\``;
const HEAD_A = "a) Score: 10.0 | Throughput: 0 B/s | Similarity: 0.7949 | Overall Score: 6.3187";
const HEAD_B = "b) Score: -7.0 | Throughput: 157 B/s | Similarity: 0.7482 | Overall Score: -23.7667";
const actions = (name) => sec(name, `${HEAD_A} -> The agent fixed the queue.\n\n${HEAD_B} -> The push failed.\n\n[aviso] advisory closing notice`);
const BOLD_YELLOW = "\x1b[1;33m";
const CODE = "function f(x) {\n  if (x) {\n    return \"deep\";\n  }\n}";
afterEach(() => resetPiHostForTests());
describe("RF-PI-FRAME-09 metric heads as subtitles", () => {
    it.each(["ACOES_RECOMENDADAS", "RECOMMENDED_ACTIONS", "AÇÕES_RECOMENDADAS"])("RF-PI-FRAME-09: %s heads are bold in the title color on their own line", (name) => {
        const out = renderEnvelopeFrames(actions(name), 120);
        for (const head of [HEAD_A, HEAD_B]) {
            const line = out.find((l) => plain(l).includes(head));
            expect(line).toContain(`${BOLD_YELLOW}${head}`);
            expect(inner(line)).toBe(head);
        }
        const next = out[out.findIndex((l) => plain(l).includes(HEAD_A)) + 1];
        expect(inner(next)).toBe("The agent fixed the queue.");
        expect(next).not.toContain(BOLD_YELLOW);
    });
    it("RF-PI-FRAME-09: the title and the subtitles share one style; the closing notice is not a subtitle", () => {
        const out = renderEnvelopeFrames(actions("ACOES_RECOMENDADAS"), 120);
        expect(out.find((l) => plain(l).includes("ACOES_RECOMENDADAS"))).toContain(`${BOLD_YELLOW}ACOES_RECOMENDADAS`);
        expect(out.find((l) => plain(l).includes("advisory closing notice"))).not.toContain(BOLD_YELLOW);
    });
    it("RF-PI-FRAME-09: an item without metrics (no ' -> ') is left as it was", () => {
        const out = renderEnvelopeFrames(sec("ACOES_RECOMENDADAS", "a) plain item text"), 80);
        expect(out.find((l) => plain(l).includes("a) plain item text"))).not.toContain(BOLD_YELLOW);
    });
    it("RF-PI-FRAME-09: other sections never promote an 'a)' line to a subtitle", () => {
        const out = renderEnvelopeFrames(sec("SAÍDA", `${HEAD_A} -> x`), 120);
        expect(out.join("\n")).not.toContain(BOLD_YELLOW + "a)");
    });
});
describe("RF-PI-FRAME-10 highlighted [INPUT]", () => {
    it.each(["ENTRADA", "INPUT"])("RF-PI-FRAME-10: %s code keeps every character and indentation, colored by the host highlighter", async (name) => {
        const host = await loadPiHost();
        host.initTheme();
        const out = renderEnvelopeFrames(sec(name, CODE, "javascript"), 100);
        const body = out.slice(2, -1).map(inner);
        expect(body).toEqual(CODE.split("\n"));
        const coloredRows = out.slice(2, -1).filter((l) => l.replace(/^\S*│\S* /, "").replace(/ \S*│\S*$/, "").match(ANSI));
        expect(coloredRows.length).toBeGreaterThan(0);
    });
    it("RF-PI-FRAME-10: without the host runtime the code is drawn plain and complete", () => {
        resetPiHostForTests();
        const out = renderEnvelopeFrames(sec("ENTRADA", CODE, "javascript"), 100);
        expect(out.slice(2, -1).map(inner)).toEqual(CODE.split("\n"));
    });
    it("RF-PI-FRAME-10: an unknown fence language never throws and keeps the text", async () => {
        (await loadPiHost()).initTheme();
        const out = renderEnvelopeFrames(sec("INPUT", "(+ 1 2)", "no-such-lang"), 60);
        expect(out.slice(2, -1).map(inner)).toEqual(["(+ 1 2)"]);
    });
});
