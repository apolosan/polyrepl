// RF-MEM-I18N-01..05: the [MEMORY]/[MEMÓRIA] section speaks ONE language — the UI locale — and saved and
// recalled items share one layout (a labeled list); the curator/answer prompts ask the sub-LLM for that language.
import { describe, expect, it } from "vitest";
import { answerMemoryQuery, buildCuratorPrompt, buildMemoryQueryPrompt, curateTurn, renderMemoryAnswer, renderMemorySection } from "../../../src/repl/memory-curator.js";
import { CATALOGS } from "../../../src/i18n/index.js";
const saved = { key: "parser_fix_note", entry: { summary: "Parser fixed in envelope.ts." } };
const recall = [{ key: "build_gate_status", summary: "Build is green." }];
const LABELS = /^(saved|recall|degraded|query|answer):/m;
describe("RF-MEM-I18N-01 one layout for saved and recalled items", () => {
    it("RF-MEM-I18N-01: en-us — saved and recall are labeled lists, degraded last", () => {
        expect(renderMemorySection({ saved, recall, degraded: "x" }, "en-us")).toBe("saved:\n- parser_fix_note: Parser fixed in envelope.ts.\nrecall:\n- build_gate_status: Build is green.\ndegraded: x");
    });
    it("RF-MEM-I18N-01: pt-br — same layout, localized labels, no English label leaks", () => {
        const body = renderMemorySection({ saved, recall, degraded: "x" }, "pt-br");
        expect(body).toBe("salvo:\n- parser_fix_note: Parser fixed in envelope.ts.\nlembrado:\n- build_gate_status: Build is green.\ndegradado: x");
        expect(body).not.toMatch(LABELS);
    });
    it("RF-MEM-I18N-01: empty parts are omitted; nothing at all yields ''", () => {
        expect(renderMemorySection({ saved: null, recall, degraded: undefined }, "pt-br")).toBe("lembrado:\n- build_gate_status: Build is green.");
        expect(renderMemorySection({ saved: null, recall: [], degraded: undefined }, "en-us")).toBe("");
    });
});
describe("RF-MEM-I18N-02 explicit question block", () => {
    const a = { question: "Q?", answer: "A.", cited: recall, degraded: "d" };
    it("RF-MEM-I18N-02: en-us keeps query/answer labels", () => {
        expect(renderMemoryAnswer(a, "en-us")).toBe("query: Q?\nanswer: A.\n- build_gate_status: Build is green.\ndegraded: d");
    });
    it("RF-MEM-I18N-02: pt-br localizes every label", () => {
        expect(renderMemoryAnswer(a, "pt-br")).toBe("pergunta: Q?\nresposta: A.\n- build_gate_status: Build is green.\ndegradado: d");
    });
    it("RF-MEM-I18N-02: pt-br deterministic answers and notices are Portuguese", async () => {
        expect((await answerMemoryQuery("Onde?", {}, undefined, undefined, "pt-br")).answer).toBe("ainda não há memória armazenada");
        const state = { build_gate_status: { __memory__: true, summary: "Build verde em envelope.", updatedAt: "t" } };
        const r = await answerMemoryQuery("build envelope", state, undefined, undefined, "pt-br");
        expect(r.degraded).toMatch(/^sub-LLM indisponível/);
        expect(r.answer).toMatch(/memórias|nenhuma memória/);
    });
});
describe("RF-MEM-I18N-03 fallback summary language", () => {
    const base = { goal: "Corrigir parser de envelope acentos", script: "fix()", output: "ok\n" };
    it.each([
        ["pt-br", /^Trabalhou em: .*\. Resultado: ok$/, /^sub-LLM indisponível/],
        ["en-us", /^Worked on: .*\. Result: ok$/, /^sub-LLM unavailable/],
    ])("RF-MEM-I18N-03: %s fallback summary and notice follow the locale", async (locale, summary, notice) => {
        const c = await curateTurn({ ...base, state: {}, locale });
        expect(c.saved?.entry.summary).toMatch(summary);
        expect(c.degraded).toMatch(notice);
    });
});
describe("RF-MEM-I18N-04 prompts request the UI language", () => {
    it.each([["pt-br", /portugu[eê]s|Portuguese/i], ["en-us", /English/i]])("RF-MEM-I18N-04: %s", (locale, lang) => {
        expect(buildCuratorPrompt({ goal: "g", script: "s", output: "o", catalog: [], locale })).toMatch(lang);
        expect(buildMemoryQueryPrompt("q", [], locale)).toMatch(lang);
    });
});
describe("RF-MEM-I18N-05 catalog parity", () => {
    it("RF-MEM-I18N-05: every memory.* key exists, non-empty, in every locale", () => {
        const keys = new Set(Object.values(CATALOGS).flatMap((c) => Object.keys(c).filter((k) => k.startsWith("memory."))));
        expect(keys.size).toBeGreaterThanOrEqual(12);
        for (const cat of Object.values(CATALOGS))
            for (const k of keys)
                expect(cat[k], k).toBeTruthy();
    });
});
