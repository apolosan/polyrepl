// RF-PI-FRAME-11: the [reinforcement]/[reforco] score token ([score: +N]) is drawn in the same style as the
// subsection tag (bold cyan); the verdict prose around it stays unstyled.
import { describe, expect, it } from "vitest";
import { renderEnvelopeFrames } from "../../src/repl/envelope.js";
const plain = (l) => l.replace(/\x1b\[[0-9;]*m/g, "");
const TAG = "\x1b[1;36m";
const sec = (n, b) => "## [" + n + "]\n```text\n" + b + "\n```";
describe("RF-PI-FRAME-11 highlighted reinforcement score", () => {
    it.each([
        ["REFLEXÃO", "9. [reforco] The build passed.", "[score: +9]"],
        ["REFLECTION", "1. [reinforcement] Script failed early.", "[score: -7]"],
        ["REFLEXÃO", "8. [reforco] tight form", "[score:+10]"],
    ])("RF-PI-FRAME-11: %s draws %s's score like its tag", (name, verdict, score) => {
        const line = renderEnvelopeFrames(sec(name, "analysis:\n" + verdict + " " + score), 120).find((l) => plain(l).includes(score));
        expect(line).toContain(TAG + score);
        expect(line).toMatch(new RegExp(TAG.replace(/[[\\]/g, "\\$&") + "\\[(reforco|reinforcement)\\]"));
        const words = verdict.replace(/^\d+\.\s*\[[^\]]+\]\s*/, "");
        expect(line).not.toContain(TAG + words);
        expect(plain(line)).toContain(words + " " + score);
    });
    it("RF-PI-FRAME-11: text that only mentions 'score' is not highlighted", () => {
        const line = renderEnvelopeFrames(sec("SAÍDA", "the score was 9"), 80).find((l) => plain(l).includes("score was"));
        expect(line).not.toContain(TAG);
    });
});
