// M2 (=M5) — RF-18: peek/grep/partition sobre strings grandes SEM despejar corpo
import { describe, expect, it } from "vitest";
import { createCtxStore } from "../../../src/rlm/jit.js";
const big = Array.from({ length: 1000 }, (_, i) => i === 500 ? `ERRO critico na linha ${i}` : `linha normal ${i}`).join("\n");
describe("createCtxStore (RF-18)", () => {
    it("RF-18: peek retorna slice limitado por bytes", () => {
        const st = createCtxStore();
        st.set("doc", big);
        const head = st.peek("doc", 50);
        expect(head.length).toBeLessThanOrEqual(50);
        expect(head.startsWith("linha normal 0")).toBe(true);
    });
    it("RF-18: grep retorna linhas + offsets, NUNCA corpo integral", () => {
        const st = createCtxStore();
        st.set("doc", big);
        const hits = st.grep("doc", /ERRO/);
        expect(hits).toHaveLength(1);
        expect(hits[0].lineNumber).toBe(501); // 1-based
        expect(hits[0].offset).toBeGreaterThan(0);
        expect(JSON.stringify(hits).length).toBeLessThan(500); // não despejou o doc
    });
    it("RF-18: partition divide em n fatias balanceadas reconstituíveis", () => {
        const st = createCtxStore();
        st.set("doc", big);
        const parts = st.partition("doc", 4);
        expect(parts).toHaveLength(4);
        expect(parts.map((p) => p.text).join("")).toBe(big);
    });
    it("RF-18: var desconhecida => erro tipado CTX_VAR_NOT_FOUND", () => {
        const st = createCtxStore();
        expect(() => st.peek("nada", 10)).toThrow(/CTX_VAR_NOT_FOUND/);
    });
});
