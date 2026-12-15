/**
 * RF-2021 / RF-2023 / RNF-2015: the [RECOMMENDED_ACTIONS] section shows the similarity factor.
 *
 * User request: for each suggested action, show the similarity factor between the consulted
 * element (the current [SITUATION] environment) and the neighbour returned by the k-NN search
 * (or the X-Means cluster pass), rendered as `| Similarity: 0.9547`.
 *
 * The value travels in the read model (`.agent/learning/recommendations.json`, RF-2023); the
 * renderer formats it and never recomputes the geometry (single source of truth).
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildRecommendedActionsBody, RECOMMENDED_BODY_MAX } from "../../src/repl/learning-v3.js";
import { resetLiveLocaleForTests, setLiveLocaleForTests } from "../../src/i18n/index.js";
import { enUs } from "../../src/i18n/catalogs/en-us.js";
import { ptBr } from "../../src/i18n/catalogs/pt-br.js";
const REC = path.join(".agent", "learning", "recommendations.json");
function writeRecs(root, value) {
    const p = path.join(root, REC);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify(value));
}
function items(body) {
    return body.split("\n").filter((l) => /^[a-j]\) /.test(l));
}
describe("RF-2021 similarity factor in [RECOMMENDED_ACTIONS]", () => {
    let root;
    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), "rec-similarity-"));
        resetLiveLocaleForTests();
        setLiveLocaleForTests("en-us");
    });
    afterEach(() => {
        resetLiveLocaleForTests();
        fs.rmSync(root, { recursive: true, force: true });
    });
    it("RF-2021: each item closes with the similarity label and its value", () => {
        writeRecs(root, {
            active: true,
            lines: [
                { rank: 1, score: 9, similarity: 0.9547, text: "run the full vitest battery" },
                { rank: 2, score: 7, similarity: 0.9123, text: "inspect the failing cluster gate" },
            ],
        });
        const body = buildRecommendedActionsBody(root);
        const lines = items(body);
        expect(lines).toHaveLength(2);
        expect(lines[0]).toContain("run the full vitest battery");
        expect(lines[0]).toMatch(/\| Similarity: 0\.9547 \|/);
        expect(lines[1]).toMatch(/\| Similarity: 0\.9123 \|/);
    });
    it("RF-2021: score leads, the similarity precedes the narrative", () => {
        writeRecs(root, {
            active: true,
            lines: [{ rank: 1, score: 8.5, similarity: 0.7777, text: "alpha narrative body" }],
        });
        const item = items(buildRecommendedActionsBody(root))[0];
        expect(item.indexOf("Score")).toBeLessThan(item.indexOf("alpha narrative body"));
        expect(item.indexOf("Similarity:")).toBeLessThan(item.indexOf("alpha narrative body"));
    });
    it("RF-2021: the value is rendered with exactly four decimals", () => {
        writeRecs(root, {
            active: true,
            lines: [
                { rank: 1, score: 9, similarity: 1, text: "perfect match" },
                { rank: 2, score: 8, similarity: 0.91234, text: "rounded match" },
                { rank: 3, score: 7, similarity: 0, text: "no match" },
            ],
        });
        const body = buildRecommendedActionsBody(root);
        expect(body).toContain("| Similarity: 1.0000");
        expect(body).toContain("| Similarity: 0.9123");
        expect(body).toContain("| Similarity: 0.0000");
    });
    it("i18n: pt-br keeps the English metric labels like en-us", () => {
        writeRecs(root, {
            active: true,
            lines: [{ rank: 1, score: 9, similarity: 0.9547, text: "executar a bateria" }],
        });
        const en = buildRecommendedActionsBody(root);
        expect(en).toContain("| Similarity: 0.9547");
        setLiveLocaleForTests("pt-br");
        const pt = buildRecommendedActionsBody(root);
        expect(pt).toContain("| Similarity: 0.9547");
        resetLiveLocaleForTests();
        setLiveLocaleForTests("en-us");
    });
    it("i18n: both catalogs keep the key and the {similarity} placeholder (RF-326 parity)", () => {
        const en = enUs["learning.v3.lineSimilarity"];
        const pt = ptBr["learning.v3.lineSimilarity"];
        expect(en).toBeDefined();
        expect(pt).toBeDefined();
        expect(en).toContain("{similarity}");
        expect(pt).toContain("{similarity}");
        expect(pt).toBe(en); // metric labels stay English in every locale
    });
    it("RNF-2015: a legacy line without similarity renders no similarity text", () => {
        writeRecs(root, {
            active: true,
            lines: [{ rank: 1, score: 9, text: "legacy line without the field" }],
        });
        const body = buildRecommendedActionsBody(root);
        expect(body).toContain("legacy line without the field");
        expect(body).not.toContain("Similarity");
        expect(body).not.toContain("NaN");
        expect(body).not.toContain("undefined");
    });
    it("RNF-2015: non-finite or out-of-range similarity is never rendered as a value", () => {
        writeRecs(root, {
            active: true,
            lines: [
                { rank: 1, score: 9, similarity: null, text: "null similarity" },
                { rank: 2, score: 8, similarity: 1.5, text: "above range" },
                { rank: 3, score: 7, similarity: -0.2, text: "below range" },
                { rank: 4, score: 6, similarity: "NaN", text: "string similarity" },
            ],
        });
        const body = buildRecommendedActionsBody(root);
        expect(items(body)).toHaveLength(4);
        expect(body).not.toContain("Similarity");
        expect(body).not.toContain("1.5");
        expect(body).not.toContain("-0.2");
    });
    it("RF-2021: three live-size items keep their narrative and suffix inside the 4000-char budget", () => {
        const narrative = "n".repeat(1000);
        writeRecs(root, {
            active: true,
            lines: [
                { rank: 1, score: 9, similarity: 0.9547, text: narrative + " one" },
                { rank: 2, score: 8, similarity: 0.9123, text: narrative + " two" },
                { rank: 3, score: 7, similarity: 0.8654, text: narrative + " three" },
            ],
        });
        const body = buildRecommendedActionsBody(root);
        const lines = items(body);
        expect(lines).toHaveLength(3);
        expect(lines[0]).toMatch(/\| Similarity: 0\.9547 \|/);
        expect(lines[1]).toMatch(/\| Similarity: 0\.9123 \|/);
        expect(lines[2]).toMatch(/\| Similarity: 0\.8654 \|/);
        expect(body.length).toBeLessThanOrEqual(RECOMMENDED_BODY_MAX);
    });
});
