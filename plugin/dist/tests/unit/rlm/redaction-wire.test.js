// RNF-12: integração redator x journal de erros
import { describe, expect, it } from "vitest";
import { createFakeBackend } from "../../../src/rlm/backend.js";
import { createRlm } from "../../../src/rlm/llm-query.js";
describe("createRlm — redação de eventos (RNF-12)", () => {
    it("RNF-12: sub_llm_error NUNCA carrega secret (redação aplicada)", async () => {
        const events = [];
        const rlm = createRlm({
            backend: {
                complete: async () => { throw new Error("auth falhou para sk-secret123456789"); },
            },
            budget: {},
            onEvent: (e) => events.push(e),
        });
        await expect(rlm.llmQuery("x")).rejects.toThrow();
        const errEv = events.find((e) => e.type === "sub_llm_error");
        expect(errEv).toBeDefined();
        expect(errEv.error ?? "").not.toMatch(/sk-secret123456789/);
        expect(errEv.error).toMatch(/sk-\[REDACTED\]/);
    });
    it("RF-13: fluxo normal continua intacto após wire de redação", async () => {
        const rlm = createRlm({ backend: createFakeBackend(["ok"]), budget: {} });
        await expect(rlm.llmQuery("p")).resolves.toBe("ok");
    });
});
