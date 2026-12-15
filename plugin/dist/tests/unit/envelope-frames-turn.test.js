// RF-TURN-IDX-04 (amended 2026-11-29): the turn index lives in the outer turn frame ("polyrepl #N", RF-PI-FRAME-13);
// the [ENV]/[AMBIENTE] frame title is just the section name, styled like every title.
import { describe, expect, it } from "vitest";
import { renderEnvelopeFrames } from "../../src/repl/envelope.js";
const plain = (l) => l.replace(/\x1b\[[0-9;]*m/g, "");
const sec = (n, b) => "## [" + n + "]\n```text\n" + b + "\n```";
describe("RF-TURN-IDX-04 turn index in the frame title", () => {
    it.each(["AMBIENTE", "ENV"])("RF-TURN-IDX-04: %s title is just the name in the title style, even with turn=#N in its body", (name) => {
        const out = renderEnvelopeFrames(sec(name, "lang=js node=22\nturn=#42 clm=on"), 80);
        expect(out[1]).toContain("\x1b[1;90m" + name + "\x1b[0m");
        expect(plain(out[1])).toMatch(new RegExp(`^│ ${name} +│$`));
    });
    it("RF-TURN-IDX-04: without a turn token the title is just the name", () => {
        expect(plain(renderEnvelopeFrames(sec("AMBIENTE", "lang=js"), 60)[1])).toMatch(/^│ AMBIENTE +│$/);
    });
    it("RF-TURN-IDX-04: a turn token in another section never alters its title", () => {
        expect(plain(renderEnvelopeFrames(sec("SAÍDA", "turn=#5"), 60)[1])).toMatch(/^│ SAÍDA +│$/);
    });
});
