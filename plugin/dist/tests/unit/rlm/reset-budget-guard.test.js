// RF-SUBP2-04: resetBudget must not bypass max_subcalls_per_turn mid-turn
import { describe, expect, it } from "vitest";
import { createFakeBackend } from "../../../src/rlm/backend.js";
import { createRlm } from "../../../src/rlm/llm-query.js";
describe("resetBudget guard (RF-SUBP2-04)", () => {
    it("throws when invoked during an in-flight sub-LLM call", async () => {
        let resetThrew = false;
        let rlm;
        const backend = {
            complete: async () => {
                try {
                    rlm.resetBudget();
                }
                catch {
                    resetThrew = true;
                }
                return "ok";
            },
        };
        rlm = createRlm({ backend, budget: { max_subcalls_per_turn: 5 } });
        await rlm.llmQuery("p");
        expect(resetThrew).toBe(true);
    });
    it("allows reset only after the in-flight call has settled", async () => {
        const rlm = createRlm({ backend: createFakeBackend(["ok"]), budget: { max_subcalls_per_turn: 1 } });
        await rlm.llmQuery("a");
        await expect(rlm.llmQuery("b")).rejects.toThrow(/BUDGET_EXCEEDED/);
        expect(() => rlm.resetBudget()).not.toThrow();
        await expect(rlm.llmQuery("c")).resolves.toBe("ok");
    });
});
