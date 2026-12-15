// M1 — RF-13/14/15/16/26: núcleo PTC do RLM (backend SEMPRE fake — RNF-14)
import { describe, expect, it, vi } from "vitest";
import { createFakeBackend } from "../../../src/rlm/backend.js";
import { createRlm } from "../../../src/rlm/llm-query.js";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
describe("createRlm.llmQuery", () => {
    it("RF-13: resolve prompt via backend e retorna texto", async () => {
        const rlm = createRlm({ backend: createFakeBackend(["resposta"]), budget: {} });
        await expect(rlm.llmQuery("pergunta")).resolves.toBe("resposta");
    });
    it("RF-26: emite sub_llm_start/sub_llm_end com subcall_id, duração e tokens estimados", async () => {
        const events = [];
        const rlm = createRlm({
            backend: createFakeBackend([`x`.repeat(40)]), // 40 chars => out est 10
            budget: {},
            onEvent: (e) => events.push(e),
        });
        await rlm.llmQuery(`y`.repeat(80)); // in est 20
        expect(events.map((e) => e.type)).toEqual(["sub_llm_start", "sub_llm_end"]);
        const end = events[1];
        expect(end.subcallId).toBe(events[0].subcallId);
        expect(typeof end.durationMs).toBe("number");
        expect(end.tokensInEst).toBe(20);
        expect(end.tokensOutEst).toBe(10);
    });
    it("RF-16: exceder max_subcalls_per_turn bloqueia com BUDGET_EXCEEDED; reset libera", async () => {
        const rlm = createRlm({ backend: createFakeBackend(["ok"]), budget: { max_subcalls_per_turn: 2 } });
        await rlm.llmQuery("a");
        await rlm.llmQuery("b");
        await expect(rlm.llmQuery("c")).rejects.toThrow(/BUDGET_EXCEEDED/);
        rlm.resetBudget();
        await expect(rlm.llmQuery("d")).resolves.toBe("ok");
    });
    it("RF-17/RNF-17: contador acumula tokens estimados por turno", async () => {
        const rlm = createRlm({ backend: createFakeBackend([`o`.repeat(80)]), budget: {} });
        await rlm.llmQuery(`q`.repeat(100));
        const b = rlm.getBudget();
        expect(b.subcalls).toBe(1);
        expect(b.tokens_in_est).toBe(25);
        expect(b.tokens_out_est).toBe(20);
    });
});
describe("createRlm.llmQueryBatched", () => {
    it("RF-14/RNF-11: 8 jobs com max_concurrent=4 — pico ≤4 e ordem preservada", async () => {
        let active = 0;
        let peak = 0;
        const backend = {
            complete: vi.fn(async (p) => {
                active++;
                peak = Math.max(peak, active);
                await sleep(5);
                active--;
                return `resp-${p}`;
            }),
        };
        const rlm = createRlm({ backend, budget: { max_concurrent: 4 } });
        const jobs = Array.from({ length: 8 }, (_, i) => `job${i}`);
        const res = await rlm.llmQueryBatched(jobs);
        expect(peak).toBeLessThanOrEqual(4);
        // RF-IO-07/08/09: each prompt now carries the locale directive prepended
        // (choke-point in src/rlm/llm-query.ts::run). The fake backend echoes
        // `resp-<prompt>` where <prompt> includes the directive.
        const DIRECTIVE = "Respond strictly in American English.\n\n";
        expect(res.map((r) => (r.ok ? r.value : "ERR"))).toEqual(jobs.map((j) => `resp-${DIRECTIVE}${j}`));
    });
    it("RF-14: job 2/4 falho preserva resultados 1,3,4 com erro tipado no slot", async () => {
        let call = 0;
        const backend = { complete: vi.fn(async () => { call++; if (call === 2)
                throw new Error("boom"); return `r${call}`; }) };
        const rlm = createRlm({ backend, budget: {} });
        const res = await rlm.llmQueryBatched(["a", "b", "c", "d"]);
        expect(res[0]).toMatchObject({ ok: true, value: "r1" });
        expect(res[1].ok).toBe(false);
        expect(res[1].error.message).toMatch(/boom/);
        expect(res[2]).toMatchObject({ ok: true, value: "r3" });
        expect(res[3]).toMatchObject({ ok: true, value: "r4" });
    });
});
describe("createRlm.rlmQuery (depth)", () => {
    it("RF-15/RNF-10: depth excedido => RLM_DEPTH_EXCEEDED sem tocar o backend (<5ms)", async () => {
        const spy = vi.fn(async () => "x");
        const rlm = createRlm({ backend: { complete: spy }, budget: { max_depth: 1 } });
        await expect(rlm.rlmQuery("q", "ctx", { _depth: 2 })).rejects.toThrow(/RLM_DEPTH_EXCEEDED/);
        expect(spy).not.toHaveBeenCalled();
    });
    it("RF-15: depth dentro do limite executa normalmente", async () => {
        const rlm = createRlm({ backend: createFakeBackend(["profundo"]), budget: { max_depth: 1 } });
        await expect(rlm.rlmQuery("q", "ctx", { _depth: 1 })).resolves.toBe("profundo");
    });
});
