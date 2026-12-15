// M3 — RF-19: memória local append-only (JSONL + índice keyword)
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createMemoryStore } from "../../../src/rlm/memory-store.js";
let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "rlm-mem-")); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));
describe("createMemoryStore (RF-19)", () => {
    it("RF-19: store grava JSONL e search recupera por termo distinto", () => {
        const st = createMemoryStore(dir);
        st.store("deploy falhou por timeout do serviço auth");
        st.store("release v2 concluída com sucesso");
        const hits = st.search("timeout", { limit: 5 });
        expect(hits).toHaveLength(1);
        expect(hits[0].text).toMatch(/timeout do serviço auth/);
    });
    it("RF-19: ranking determinístico entre chamadas repetidas", () => {
        const st = createMemoryStore(dir);
        for (let i = 0; i < 20; i++)
            st.store(`doc ${i} sobre banco de dados`);
        st.store("nota isolada sem termo comum");
        const r1 = st.search("banco", { limit: 10 }).map((e) => e.id);
        const r2 = st.search("banco", { limit: 10 }).map((e) => e.id);
        expect(r1).toEqual(r2);
        expect(r1.length).toBeGreaterThan(0);
    });
    it("RF-19: append é fato — duplicado gera 2 entradas", () => {
        const st = createMemoryStore(dir);
        st.store("fato x");
        st.store("fato x");
        expect(st.count()).toBe(2);
    });
    it("RF-19: crash entre append e índice => rebuild automático no load", () => {
        const st = createMemoryStore(dir);
        st.store("segredo guardado aqui");
        // simula crash: apaga o índice
        rmSync(join(dir, "index.json"));
        expect(existsSync(join(dir, "index.json"))).toBe(false);
        // nova instância reconstrói
        const st2 = createMemoryStore(dir);
        expect(st2.search("segredo")).toHaveLength(1);
    });
    it("RNF: search sobre 1k entradas < 50ms (in-process)", () => {
        const st = createMemoryStore(dir);
        for (let i = 0; i < 1000; i++)
            st.store(`entrada ${i} conteudo generico alvo-${i % 7}`);
        const t0 = performance.now();
        st.search("alvo-3", { limit: 10 });
        expect(performance.now() - t0).toBeLessThan(50);
    });
});
