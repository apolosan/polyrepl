// RNF-12: redator de secrets para logs de sub-LLM
import { describe, expect, it } from "vitest";
import { redact } from "../../../src/rlm/redact.js";
describe("redact (RNF-12)", () => {
    it("remove chave sk-like longa", () => {
        const out = redact("key=sk-abcdef1234567890XYZ fim");
        expect(out).not.toMatch(/abcdef1234567890/);
        expect(out).toMatch(/sk-\[REDACTED\]/);
    });
    it("remove token Bearer", () => {
        const out = redact("Authorization: Bearer abc.def.ghi");
        expect(out).not.toMatch(/abc\.def\.ghi/);
        expect(out).toMatch(/\[REDACTED\]/);
    });
    it("preserva texto normal (sem falsos positivos triviais)", () => {
        expect(redact("sketch e skywalker seguem")).toBe("sketch e skywalker seguem");
        expect(redact("texto limpo 42")).toBe("texto limpo 42");
    });
    it("é determinístico", () => {
        const s = "k=sk-aaaaaaaa11111111 b=Bearer ttt.uuu.vvv";
        expect(redact(s)).toBe(redact(s));
    });
});
