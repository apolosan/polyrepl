// M4a — RF-27: telemetria de janela POR TURNO (sinal REAL primário, heurística fallback)
import { describe, expect, it } from "vitest";
import { computeWindowLevel } from "../../../src/rlm/window-telemetry.js";
describe("computeWindowLevel (RF-27)", () => {
    it("usa sinal REAL (getContextUsage) quando presente — não chars/4", () => {
        const s = { turn: 1, usageTokens: 12345, workingSetChars: 999999, limitTokens: 200000 };
        const r = computeWindowLevel(s, []);
        expect(r.tokensEst).toBe(12345);
        expect(r.source).toBe("real");
    });
    it("fallback chars/4 quando usage undefined (documentado)", () => {
        const s = { turn: 1, workingSetChars: 40000 }; // sem limite conhecido
        const r = computeWindowLevel(s, []);
        expect(r.tokensEst).toBe(10000);
        expect(r.source).toBe("heuristic");
    });
    it("limiares absolutos determinísticos sem limite conhecido (24k/27k/30k)", () => {
        expect(computeWindowLevel({ turn: 1, workingSetChars: 23999 * 4 }, []).level).toBe("OK");
        expect(computeWindowLevel({ turn: 1, workingSetChars: 25000 * 4 }, []).level).toBe("INFO");
        expect(computeWindowLevel({ turn: 1, workingSetChars: 28000 * 4 }, []).level).toBe("SOFT");
        expect(computeWindowLevel({ turn: 1, workingSetChars: 31000 * 4 }, []).level).toBe("HARD");
    });
    it("slope projeta overflow em <=3 turnos => HARD mesmo abaixo do limiar fixo", () => {
        const hist = [
            { turn: 1, usageTokens: 1000 },
            { turn: 2, usageTokens: 2000 },
            { turn: 3, usageTokens: 3000 },
        ];
        const r = computeWindowLevel({ turn: 4, usageTokens: 4000, limitTokens: 6000 }, hist);
        // janela k=3: slope = (4000-2000)/2 = 1000/turno => eta = (6000-4000)/1000 = 2
        expect(r.slopePerTurn).toBeGreaterThan(0);
        expect(r.etaTurns).not.toBeNull();
        expect(r.etaTurns).toBeLessThanOrEqual(3);
        expect(r.level).toBe("HARD");
    });
    it("é determinístico dado o mesmo histórico", () => {
        const s = { turn: 5, usageTokens: 15000, limitTokens: 20000 };
        expect(JSON.stringify(computeWindowLevel(s, [])))
            .toBe(JSON.stringify(computeWindowLevel(s, [])));
    });
    it("transição de nível detectável (INFO->SOFT->HARD)", () => {
        const mk = (usage) => ({ turn: 1, usageTokens: usage, limitTokens: 100000 });
        expect(computeWindowLevel(mk(72_000), []).level).toBe("INFO"); // 72%
        expect(computeWindowLevel(mk(88_000), []).level).toBe("SOFT"); // 88%
        expect(computeWindowLevel(mk(96_000), []).level).toBe("HARD"); // 96%
    });
});
