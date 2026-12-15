// M7 — RF-22: loop Reflexion lite (tentativa -> crítica -> refino)
import { describe, expect, it } from "vitest";
import { createFakeBackend } from "../../../src/rlm/backend.js";
import { createReflector } from "../../../src/rlm/reflect.js";
describe("createReflector (RF-22)", () => {
    it("RF-22: converge em 2 iterações quando a crítica reprova depois aprova", async () => {
        const backend = createFakeBackend([
            "tentativa 1",
            "REFUTACAO: faltou detalhe X",
            "tentativa 2 com X",
            "APPROVED",
        ]);
        const r = createReflector({ llmQuery: (p) => backend.complete(p) });
        const res = await r.reflect("faça a tarefa", "rubrica: deve ter X");
        expect(res.output).toBe("tentativa 2 com X");
        expect(res.iters).toBe(2);
        expect(res.exhausted).toBe(false);
    });
    it("RF-22: max_iters respeitado — retorna última tentativa com exhausted=true", async () => {
        const backend = createFakeBackend([
            "a1", "REFUTACAO ruim",
            "a2", "REFUTACAO ruim",
            "a3", "REFUTACAO ruim",
        ]);
        const r = createReflector({ llmQuery: (p) => backend.complete(p) });
        const res = await r.reflect("tarefa", "rubrica", { maxIters: 3 });
        expect(res.exhausted).toBe(true);
        expect(res.output).toBe("a3");
        expect(res.iters).toBe(3);
    });
    it("RF-22: cada iteração é registrada no journal (onEvent)", async () => {
        const events = [];
        const backend = createFakeBackend(["x", "APPROVED"]);
        const r = createReflector({
            llmQuery: (p) => backend.complete(p),
            onEvent: (e) => events.push({ iter: e.iter, approved: e.approved }),
        });
        await r.reflect("tarefa", "rubrica");
        expect(events).toEqual([{ iter: 1, approved: true }]);
    });
});
