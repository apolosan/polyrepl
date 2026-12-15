// M1: roteamento do turno — RLM habilitado x fallback execute normal
import { afterEach, describe, expect, it } from "vitest";
import { createFakeBackend } from "../../../src/rlm/backend.js";
import { resolveRlmForTurn } from "../../../src/rlm/turn-wiring.js";
afterEach(() => { delete process.env.LUAREPL_RLM; });
describe("resolveRlmForTurn", () => {
    it("retorna null quando LUAREPL_RLM=0 (feature flag, plano M1 rollback)", () => {
        process.env.LUAREPL_RLM = "0";
        expect(resolveRlmForTurn({ modelRegistry: {}, model: {} })).toBeNull();
    });
    it("retorna null quando ctx não expõe modelRegistry/model (fallback seguro)", () => {
        expect(resolveRlmForTurn(undefined)).toBeNull();
        expect(resolveRlmForTurn({})).toBeNull();
    });
    it("RF-13: com host completo retorna instância funcional de sub-LLM", async () => {
        const rlm = resolveRlmForTurn({
            modelRegistry: {},
            model: {},
            _inject: { backend: createFakeBackend(["eco"]) },
        });
        expect(rlm).not.toBeNull();
        await expect(rlm.llmQuery("ping")).resolves.toBe("eco");
    });
    it("RF-16: instância por turno começa com budget zerado", () => {
        const rlm = resolveRlmForTurn({ modelRegistry: {}, model: {} });
        expect(rlm.getBudget()).toEqual({ subcalls: 0, tokens_in_est: 0, tokens_out_est: 0 });
    });
});
