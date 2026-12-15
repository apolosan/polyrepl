/**
 * RF-2008 (format amendment): score LEADS each recommendation, frequency is NOT rendered.
 *
 * User instruction (verbatim): "primeiro o score, depois a recomendação" and
 * "A informação de frequência (freq) não é necessária".
 *
 * So each item renders as `a) Score: 9.0 | Throughput: 0 B/s -> <narrative>`, there is no trailing
 * `scores: ...` aggregate line, and no `score/freq` pair anywhere in the body.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildRecommendedActionsBody, RECOMMENDED_BODY_MAX } from "../../src/repl/learning-v3.js";
import { rememberStrictFollow } from "../../src/repl/strict-follow-flag.js";
import { resetLiveLocaleForTests, setLiveLocaleForTests } from "../../src/i18n/index.js";
const REC = path.join(".agent", "learning", "recommendations.json");
function writeJson(root, rel, value) {
    const p = path.join(root, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify(value));
}
describe("RF-2008 score-first recommendation layout", () => {
    let root;
    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), "score-first-"));
        // resetLiveLocaleForTests() restores the HOST locale (pt-br in CI/dev); pin en-us so the
        // notice-text assertions are deterministic (RNF-2013 below covers the pt-br parity).
        resetLiveLocaleForTests();
        setLiveLocaleForTests("en-us");
    });
    afterEach(() => {
        resetLiveLocaleForTests();
        fs.rmSync(root, { recursive: true, force: true });
    });
    it("RF-2008: each item leads with `Score <n>` immediately after the letter and before the narrative", () => {
        writeJson(root, REC, {
            active: true,
            lines: [
                { rank: 1, score: 9, freq: 3, text: "run the full vitest battery" },
                { rank: 2, score: 7, freq: 1, text: "inspect the failing cluster gate" },
            ],
        });
        const body = buildRecommendedActionsBody(root);
        expect(body).toContain("a) Score: 9.0 | Throughput: 0 B/s -> run the full vitest battery");
        expect(body).toContain("b) Score: 7.0 | Throughput: 0 B/s -> inspect the failing cluster gate");
    });
    it("RF-2008: the score sits BEFORE the narrative in every item (not appended after it)", () => {
        writeJson(root, REC, {
            active: true,
            lines: [
                { rank: 1, score: 8.5, freq: 2, text: "alpha narrative body" },
                { rank: 2, score: 6.5, freq: 1, text: "beta narrative body" },
            ],
        });
        const body = buildRecommendedActionsBody(root);
        const pairs = [
            ["a", "alpha narrative body"],
            ["b", "beta narrative body"],
        ];
        for (const [letter, text] of pairs) {
            const item = body.split("\n").find((l) => l.startsWith(`${letter}) `));
            expect(item).toBeDefined();
            expect(item.indexOf("Score ")).toBeLessThan(item.indexOf(text));
            expect(item.indexOf("-> ")).toBeLessThan(item.indexOf(text));
        }
    });
    it("RF-2008: no trailing `scores:` aggregate line is emitted", () => {
        writeJson(root, REC, {
            active: true,
            lines: [
                { rank: 1, score: 9, freq: 3, text: "do the thing" },
                { rank: 2, score: 7.3, freq: 1, text: "do the other thing" },
            ],
        });
        const body = buildRecommendedActionsBody(root);
        expect(body).not.toContain("scores:");
    });
    it("RF-2008: frequency is never rendered anywhere (user: freq is not necessary)", () => {
        writeJson(root, REC, {
            active: true,
            lines: [
                { rank: 1, score: 9, freq: 7, text: "highly frequent action" },
                { rank: 2, score: 7, freq: 2, text: "occasional action" },
            ],
        });
        const body = buildRecommendedActionsBody(root);
        expect(body).not.toMatch(/\d+(\.\d)?\/\d+/);
    });
    it("RF-2008: score renders with exactly one decimal digit", () => {
        writeJson(root, REC, {
            active: true,
            lines: [
                { rank: 1, score: 9, freq: 1, text: "integer score" },
                { rank: 2, score: 7.2, freq: 1, text: "decimal score" },
            ],
        });
        const body = buildRecommendedActionsBody(root);
        expect(body).toContain("a) Score: 9.0 | Throughput: 0 B/s -> integer score");
        expect(body).toContain("b) Score: 7.2 | Throughput: 0 B/s -> decimal score");
    });
    it("RF-2008: negative scores render with the sign intact", () => {
        writeJson(root, REC, { active: true, lines: [{ rank: 1, score: -2, freq: 1, text: "costly action" }] });
        const body = buildRecommendedActionsBody(root);
        expect(body).toContain("a) Score: -2.0 | Throughput: 0 B/s -> costly action");
    });
    it("RF-2008: a missing or non-finite score falls back to 0.0 instead of leaking `NaN`", () => {
        writeJson(root, REC, {
            active: true,
            lines: [
                { rank: 1, text: "no score key" },
                { rank: 2, score: Number.NaN, freq: 1, text: "nan score" },
            ],
        });
        const body = buildRecommendedActionsBody(root);
        expect(body).toContain("a) Score: 0.0 | Throughput: 0 B/s -> no score key");
        expect(body).toContain("b) Score: 0.0 | Throughput: 0 B/s -> nan score");
        expect(body).not.toContain("NaN");
    });
    it("RF-2008: letters follow rank order and carry each item own score", () => {
        writeJson(root, REC, {
            active: true,
            lines: [
                { rank: 1, score: 8, freq: 1, text: "first" },
                { rank: 2, score: 7, freq: 1, text: "second" },
                { rank: 3, score: 6, freq: 1, text: "third" },
            ],
        });
        const body = buildRecommendedActionsBody(root);
        expect(body).toContain("a) Score: 8.0 | Throughput: 0 B/s -> first");
        expect(body).toContain("b) Score: 7.0 | Throughput: 0 B/s -> second");
        expect(body).toContain("c) Score: 6.0 | Throughput: 0 B/s -> third");
    });
    it("RF-2008: the narrative itself stays whole (no per-item truncation of the full body)", () => {
        const long = "z".repeat(1100);
        writeJson(root, REC, { active: true, lines: [{ rank: 1, score: 5, freq: 1, text: long }] });
        const body = buildRecommendedActionsBody(root);
        expect(body).toContain(`a) Score: 5.0 | Throughput: 0 B/s -> ${long}`);
    });
    it("RF-2009: the advisory notice is still the final line", () => {
        rememberStrictFollow("all", false, root); // fresh installs ship strict-follow ON (2026-11-20); this test covers the advisory notice
        writeJson(root, REC, { active: true, lines: [{ rank: 1, score: 5, freq: 2, text: "do the thing" }] });
        const body = buildRecommendedActionsBody(root);
        const last = body.split("\n").at(-1);
        expect(last.toLowerCase()).toContain("recommendation");
        expect(last.toLowerCase()).toContain("not obligations");
    });
    it("RNF-2003: the score-first body still fits the 4000-char budget", () => {
        writeJson(root, REC, {
            active: true,
            lines: Array.from({ length: 40 }, (_, i) => ({ rank: i + 1, score: 10 - i * 0.1, freq: 1, text: "a".repeat(400) })),
        });
        const body = buildRecommendedActionsBody(root);
        expect(body.length).toBeLessThanOrEqual(RECOMMENDED_BODY_MAX);
    });
    it("RNF-2013: the item template is identical across pt-br and en-us locales", () => {
        writeJson(root, REC, { active: true, lines: [{ rank: 1, score: 9, freq: 1, text: "locale check" }] });
        setLiveLocaleForTests("en-us");
        const en = buildRecommendedActionsBody(root);
        setLiveLocaleForTests("pt-br");
        const pt = buildRecommendedActionsBody(root);
        expect(en).toContain("a) Score: 9.0 | Throughput: 0 B/s -> locale check");
        expect(pt).toContain("a) Score: 9.0 | Throughput: 0 B/s -> locale check");
        expect(en.split("\n")[0]).toBe(pt.split("\n")[0]);
    });
    it("RNF-2007: inactive or missing payload still omits the section entirely", () => {
        expect(buildRecommendedActionsBody(root)).toBeUndefined();
        writeJson(root, REC, { active: false, reason: "below-floor", floor: { current: 3, required: 20 }, lines: [] });
        expect(buildRecommendedActionsBody(root)).toBeUndefined();
    });
});
