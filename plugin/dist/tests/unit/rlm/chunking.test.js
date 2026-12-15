// M2/M5 — RF-17: estratégias puras e determinísticas de chunking
import { describe, expect, it } from "vitest";
import { byLines, byTokens, bySeparator, byRegex, withOverlap, } from "../../../src/rlm/chunking.js";
const corpus = Array.from({ length: 50 }, (_, i) => `linha ${i} texto`).join("\n");
describe("estratégias de chunking (RF-17)", () => {
    it("RF-17: byLines fatia em blocos de n linhas com offsets corretos", () => {
        const chunks = byLines(10)(corpus);
        expect(chunks).toHaveLength(5);
        expect(chunks[0].text.split("\n").filter((l) => l.length > 0)).toHaveLength(10);
        // offsets reconstruíveis: cada chunk começa onde o anterior termina
        let off = 0;
        for (const c of chunks) {
            expect(c.offset).toBe(off);
            off += c.text.length;
        }
    });
    it("RF-17/RNF: determinismo — 100 runs, mesmas fronteiras (propriedade)", () => {
        const base = JSON.stringify(byTokens(200)(corpus));
        for (let i = 0; i < 100; i++) {
            expect(JSON.stringify(byTokens(200)(corpus))).toBe(base);
        }
    });
    it("RF-17: bySeparator respeita delimitador exato", () => {
        const parts = bySeparator("---")("a\n---\nb\n---\nc");
        expect(parts.map((p) => p.text.trim())).toEqual(["a", "b", "c"]);
    });
    it("RF-17: byRegex fatia por fronteira de padrão", () => {
        const doc = "cap 1 texto cap 2 texto cap 3";
        const chunks = byRegex(/cap \d+/g)(doc);
        expect(chunks.length).toBeGreaterThanOrEqual(3);
    });
    it("RF-17: withOverlap preserva sentença da fronteira no bloco seguinte", () => {
        const sents = Array.from({ length: 20 }, (_, i) => `Sentença número ${i} completa.`).join(" ");
        const chunks = withOverlap(byTokens(60), 30)(sents);
        expect(chunks.length).toBeGreaterThan(1);
        // primeira sentença do chunk k+1 aparece no final do chunk k (overlap)
        for (let k = 0; k < chunks.length - 1; k++) {
            const tailWord = chunks[k + 1].text.slice(0, 20);
            if (tailWord.length > 0) {
                expect(chunks[k].text.includes(tailWord)).toBe(true);
            }
        }
    });
    it("RF-17: entrada vazia => um chunk vazio, nunca erro", () => {
        expect(byLines(10)("")[0].text).toBe("");
        expect(byTokens(10)("")[0].text).toBe("");
    });
});
