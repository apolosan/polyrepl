/**
 * RF-2024 / RF-2025 / RNF-2016: [RECOMMENDED_ACTIONS] renders exactly k items.
 *
 * User requirement (verbatim): "Certifique de que, no k-NN, valores diferentes de k tambem exibam
 * as respectivas quantidades de acoes sugeridas. k minimo de 1 e maximo de 7".
 *
 * Live defect under test: the renderer derived each item letter from the payload `rank` and
 * silently dropped any line whose narrative decompressed to the empty string, so a payload of
 * k lines rendered k-1 items and skipped a letter ("b)", "c)").
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildRecommendedActionsBody, RECOMMENDED_BODY_MAX } from "../../src/repl/learning-v3.js";
import { clampTopK, TOP_K_DEFAULT, TOP_K_MAX, TOP_K_MIN } from "../../src/repl/learning-flag.js";
import { resetLiveLocaleForTests, setLiveLocaleForTests } from "../../src/i18n/index.js";
import { enUs } from "../../src/i18n/catalogs/en-us.js";
import { ptBr } from "../../src/i18n/catalogs/pt-br.js";
const REC = path.join(".agent", "learning", "recommendations.json");
const K_SWEEP = [1, 2, 3, 4, 5, 6, 7];
const LETTERS = "abcdefg";
function writeRecs(root, lines, active = true) {
    const p = path.join(root, REC);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify({ active, top_k: lines.length, lines }));
}
function items(body) {
    return body.split("\n").filter((l) => /^[a-g]\) /.test(l));
}
function letters(body) {
    return items(body).map((l) => l.charAt(0));
}
describe("RF-2024 [RECOMMENDED_ACTIONS] shows exactly k items", () => {
    let root;
    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), "rec-count-"));
        resetLiveLocaleForTests();
        setLiveLocaleForTests("en-us");
    });
    afterEach(() => {
        resetLiveLocaleForTests();
        fs.rmSync(root, { recursive: true, force: true });
    });
    it("RF-2024: every k in [1, 7] renders exactly k items with contiguous letters", () => {
        for (const k of K_SWEEP) {
            const lines = [];
            for (let i = 0; i < k; i += 1)
                lines.push({ rank: i + 1, score: 9 - i, text: "narrative " + (i + 1) });
            writeRecs(root, lines);
            const body = buildRecommendedActionsBody(root);
            expect(body, "k=" + k).toBeDefined();
            expect(items(body), "k=" + k).toHaveLength(k);
            expect(letters(body).join(""), "k=" + k).toEqual(LETTERS.slice(0, k));
            expect(body).toContain("narrative " + k);
        }
    });
    it("RF-2024: the letter follows the rendered position, never a legacy rank gap", () => {
        writeRecs(root, [
            { rank: 4, score: 9, text: "first rendered item" },
            { rank: 5, score: 8, text: "second rendered item" },
        ]);
        const body = buildRecommendedActionsBody(root);
        expect(letters(body)).toEqual(["a", "b"]);
        expect(items(body)).toHaveLength(2);
    });
    it("RF-2025: a line whose narrative is empty is still rendered, never silently dropped", () => {
        writeRecs(root, [
            { rank: 1, score: 9, text: "" },
            { rank: 2, score: 8, text: "kept narrative" },
            { rank: 3, score: 7, text: "also kept narrative" },
        ]);
        const body = buildRecommendedActionsBody(root);
        expect(items(body)).toHaveLength(3);
        expect(letters(body)).toEqual(["a", "b", "c"]);
        expect(body).toContain("kept narrative");
        expect(body).not.toContain("undefined");
    });
    it("RF-2024: the payload order is preserved (rank 1 stays first)", () => {
        writeRecs(root, [
            { rank: 1, score: 9, text: "alpha" },
            { rank: 2, score: 8, text: "bravo" },
            { rank: 3, score: 7, text: "charlie" },
        ]);
        const body = buildRecommendedActionsBody(root);
        const order = items(body).map((l) => l.indexOf("alpha") >= 0 ? "alpha" : l.indexOf("bravo") >= 0 ? "bravo" : "charlie");
        expect(order).toEqual(["alpha", "bravo", "charlie"]);
    });
    it("RF-2024: an inactive or empty payload still omits the section", () => {
        writeRecs(root, [{ rank: 1, score: 9, text: "ignored" }], false);
        expect(buildRecommendedActionsBody(root)).toBeUndefined();
        writeRecs(root, []);
        expect(buildRecommendedActionsBody(root)).toBeUndefined();
    });
    it("RNF-2016: k=7 with long narratives keeps all 7 items inside RECOMMENDED_BODY_MAX", () => {
        const lines = [];
        for (let i = 0; i < 7; i += 1)
            lines.push({ rank: i + 1, score: 9 - i, text: "item" + (i + 1) + " " + "x".repeat(1500) });
        writeRecs(root, lines);
        const body = buildRecommendedActionsBody(root);
        expect(items(body)).toHaveLength(7);
        expect(letters(body).join("")).toEqual(LETTERS);
        expect(body.length).toBeLessThanOrEqual(RECOMMENDED_BODY_MAX);
    });
    it("RNF-2016: narratives that already fit are rendered whole (small k is untouched)", () => {
        const narrative = "y".repeat(1000);
        writeRecs(root, [
            { rank: 1, score: 9, text: narrative },
            { rank: 2, score: 8, text: narrative },
            { rank: 3, score: 7, text: narrative },
        ]);
        const body = buildRecommendedActionsBody(root);
        const rendered = items(body);
        expect(rendered).toHaveLength(3);
        expect(rendered[0]).toContain(narrative);
        expect(body.length).toBeLessThanOrEqual(RECOMMENDED_BODY_MAX);
    });
    it("RF-2024: the similarity factor survives the count fix", () => {
        writeRecs(root, [
            { rank: 1, score: 9, similarity: 0.9547, text: "with similarity" },
            { rank: 2, score: 8, text: "without similarity" },
        ]);
        const body = buildRecommendedActionsBody(root);
        expect(items(body)).toHaveLength(2);
        expect(items(body)[0]).toMatch(/\| Similarity: 0\.9547 \|/);
    });
});
describe("RF-2024 top-K knob range [1, 7]", () => {
    it("RF-2024: the ceiling is 7 and every k in range is honoured verbatim", () => {
        expect(TOP_K_MIN).toBe(1);
        expect(TOP_K_MAX).toBe(7);
        for (const k of K_SWEEP)
            expect(clampTopK(k)).toBe(k);
    });
    it("RF-2024: out-of-range and unparsable values clamp to the new bounds", () => {
        expect(clampTopK(0)).toBe(1);
        expect(clampTopK(-4)).toBe(1);
        expect(clampTopK(8)).toBe(7);
        expect(clampTopK(99)).toBe(7);
        expect(clampTopK("abc")).toBe(TOP_K_DEFAULT);
        expect(clampTopK(undefined)).toBe(TOP_K_DEFAULT);
    });
});
describe("i18n parity for the empty-narrative fallback", () => {
    it("RF-2025: both catalogs carry the fallback key with translated wording", () => {
        const en = enUs["learning.v3.lineNoNarrative"];
        const pt = ptBr["learning.v3.lineNoNarrative"];
        expect(en).toBeDefined();
        expect(pt).toBeDefined();
        expect(en.length).toBeGreaterThan(0);
        expect(pt.length).toBeGreaterThan(0);
        expect(pt).not.toBe(en);
    });
});
