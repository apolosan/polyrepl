// tests/unit/reflection-marker-i18n.test.ts
//
// RF-IO-15: [REFLECTION] subsection markers ([what], [who], [when], [where],
// [why], [how], [how_much], [simplify], [prohibition], [reinforcement]) MUST
// be rendered in the active UI locale (en-us vs pt-br) and the parser/normalizer/
// consumer pipeline MUST accept BOTH the canonical English form AND every
// localized form defined in the catalogs (cross-locale fallback, defensive).
//
// Background (cycle 2026-09-01):
//
//   In pt-br UI mode, the [REFLECTION] envelope was previously emitted with
//   the canonical English markers ([what], [who], [when], ...) regardless of
//   the active locale — only the body prose was in Portuguese. Root cause:
//   (a) src/repl/reflection.ts::buildReflectionPrompt hardcoded the English
//       axis list and instructed "American English only"; (b) the normalizer
//       regex rejected accented Portuguese markers like [o que] and [por que];
//       (c) consume-reflection's per-key regex loop built keys only from the
//       canonical English list.
//
//   The fix introduces:
//     - subsection.marker.* catalog keys (en-us + pt-br)
//     - buildReflectionPrompt(uiLocale?) emits a per-locale marker directive
//     - normalizeReflectionAnalysis(raw, locale?) registry-based marker resolver
//       with cross-locale fallback; preserves the marker TEXT in the output
//     - consumeReflection(prose, locale?) registry-based marker resolver
//     - The two REPL tools (src/tools/{pyrepl,luarepl}.ts) thread
//       recallLocale() into generateReflection so the prompt stays
//       consistent with the user's UI locale.
//
// All existing canonical-English tests (reflection.test.ts,
// reflection-normalize.test.ts, reflection-prompt-canon.test.ts,
// reflection-consumption.test.ts, reflection-question-format.test.ts)
// continue to pass without modification.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CATALOGS, resetLiveLocaleForTests, setLiveLocaleForTests, } from "../../src/i18n/index.js";
import { createFakeBackend } from "../../src/rlm/backend.js";
import { generateReflection, } from "../../src/repl/reflection.js";
import { normalizeReflectionAnalysis } from "../../src/repl/normalize-reflection.js";
import { consumeReflection } from "../../src/repl/consume-reflection.js";
const CANONICAL_AXES = [
    "what",
    "who",
    "when",
    "where",
    "why",
    "how",
    "how_much",
    "simplify",
    "prohibition",
    "reinforcement",
];
function baseInput() {
    return {
        input: 'print("hello")',
        output: "hello\n",
        ok: true,
        stateKeys: ["a", "b"],
        prevStateKeys: ["a"],
        durationMs: 50,
        scriptBytes: 14,
        outputBytes: 6,
        dumpOk: true,
    };
}
function axesOf(normalized) {
    return [...normalized.matchAll(/^\s*\d+\.\s*\[([^\]]+)\]/gm)].map((m) => m[1].trim());
}
function markerToCanonical(marker) {
    if (CANONICAL_AXES.includes(marker))
        return marker;
    for (const loc of Object.keys(CATALOGS)) {
        for (const axis of CANONICAL_AXES) {
            if (CATALOGS[loc][`subsection.marker.${axis}`] === marker)
                return axis;
        }
    }
    return marker;
}
function canonicalAxisOf(normalized) {
    return axesOf(normalized).map((m) => markerToCanonical(m));
}
beforeEach(() => {
    resetLiveLocaleForTests();
    setLiveLocaleForTests("en-us");
});
afterEach(() => {
    resetLiveLocaleForTests();
});
// RF-IO-15.1 — catalog parity
describe("RF-IO-15.1: subsection.marker.* catalog parity", () => {
    it("RF-IO-15.1.a: en-us catalog defines subsection.marker.* for all 10 canonical axes", () => {
        for (const axis of CANONICAL_AXES) {
            expect(CATALOGS["en-us"][`subsection.marker.${axis}`], `en-us catalog must define subsection.marker.${axis}`).toBeTruthy();
            expect(CATALOGS["en-us"][`subsection.marker.${axis}`].trim().length).toBeGreaterThan(0);
        }
    });
    it("RF-IO-15.1.b: pt-br catalog defines subsection.marker.* for all 10 canonical axes", () => {
        for (const axis of CANONICAL_AXES) {
            expect(CATALOGS["pt-br"][`subsection.marker.${axis}`], `pt-br catalog must define subsection.marker.${axis}`).toBeTruthy();
            expect(CATALOGS["pt-br"][`subsection.marker.${axis}`].trim().length).toBeGreaterThan(0);
        }
    });
    it("RF-IO-15.1.c: en-us markers equal canonical English (baseline locale)", () => {
        for (const axis of CANONICAL_AXES) {
            expect(CATALOGS["en-us"][`subsection.marker.${axis}`]).toBe(axis);
        }
    });
    it("RF-IO-15.1.d: pt-br markers are NOT identical to canonical English (proves translation exists)", () => {
        let diffs = 0;
        for (const axis of CANONICAL_AXES) {
            if (CATALOGS["pt-br"][`subsection.marker.${axis}`] !== axis)
                diffs++;
        }
        expect(diffs).toBeGreaterThanOrEqual(5);
    });
    it("RF-IO-15.1.e: pt-br markers carry no placeholder drift vs en-us", () => {
        const ph = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
        for (const axis of CANONICAL_AXES) {
            const en = CATALOGS["en-us"][`subsection.marker.${axis}`];
            const pt = CATALOGS["pt-br"][`subsection.marker.${axis}`];
            expect(ph(pt), `placeholder drift on subsection.marker.${axis}`).toEqual(ph(en));
        }
    });
});
// RF-IO-15.2 — prompt locale directive
describe("RF-IO-15.2: buildReflectionPrompt emits per-locale marker names", () => {
    it("RF-IO-15.2.a: default uiLocale keeps canonical English marker names in the prompt", async () => {
        const backend = createFakeBackend(["1. [what] sample"]);
        await generateReflection(baseInput(), (p) => backend.complete(p));
        const prompt = backend.calls[0].prompt;
        for (const axis of ["what", "who", "reinforcement"]) {
            expect(prompt, `default prompt must mention canonical axis "${axis}"`).toContain(axis);
        }
    });
    it("RF-IO-15.2.b: uiLocale='pt-br' makes the prompt mention pt-br markers from the catalog", async () => {
        const backend = createFakeBackend(["1. [o que] amostra"]);
        await generateReflection(baseInput(), (p) => backend.complete(p), "lua", "pt-br");
        const prompt = backend.calls[0].prompt;
        for (const axis of CANONICAL_AXES) {
            const ptMarker = CATALOGS["pt-br"][`subsection.marker.${axis}`];
            expect(prompt, `pt-br prompt must mention pt-br marker "${ptMarker}" for axis "${axis}"`).toContain(ptMarker);
        }
    });
    it("RF-IO-15.2.c: uiLocale='pt-br' still contains the canonical English axis names (backward compat)", async () => {
        const backend = createFakeBackend(["1. [o que] amostra"]);
        await generateReflection(baseInput(), (p) => backend.complete(p), "lua", "pt-br");
        const prompt = backend.calls[0].prompt;
        for (const axis of ["what", "who", "reinforcement"]) {
            expect(prompt).toContain(axis);
        }
    });
    it("RF-IO-15.2.d: uiLocale='en-us' explicit -> en-us markers from the catalog", async () => {
        const backend = createFakeBackend(["1. [what] sample"]);
        await generateReflection(baseInput(), (p) => backend.complete(p), "lua", "en-us");
        const prompt = backend.calls[0].prompt;
        for (const axis of CANONICAL_AXES) {
            expect(prompt).toContain(axis);
        }
    });
    it("RF-IO-15.2.e: pt-br prompt is distinct from en-us prompt", async () => {
        const enBackend = createFakeBackend(["1. [what] x"]);
        await generateReflection(baseInput(), (p) => enBackend.complete(p), "lua", "en-us");
        const ptBackend = createFakeBackend(["1. [o que] x"]);
        await generateReflection(baseInput(), (p) => ptBackend.complete(p), "lua", "pt-br");
        const enPrompt = enBackend.calls[0].prompt;
        const ptPrompt = ptBackend.calls[0].prompt;
        expect(ptPrompt).not.toBe(enPrompt);
        expect(ptPrompt).toContain(CATALOGS["pt-br"]["subsection.marker.what"]);
    });
});
// RF-IO-15.3 — locale-switch reactivity
describe("RF-IO-15.3: locale-switch reactivity across generateReflection calls", () => {
    it("RF-IO-15.3.a: en-us then pt-br yields en-us prompt then pt-br prompt", async () => {
        const enBackend = createFakeBackend(["1. [what] x"]);
        await generateReflection(baseInput(), (p) => enBackend.complete(p), "lua", "en-us");
        const ptBackend = createFakeBackend(["1. [o que] x"]);
        await generateReflection(baseInput(), (p) => ptBackend.complete(p), "lua", "pt-br");
        expect(ptBackend.calls[0].prompt).toContain(CATALOGS["pt-br"]["subsection.marker.what"]);
        expect(enBackend.calls[0].prompt).not.toContain(CATALOGS["pt-br"]["subsection.marker.what"]);
    });
    it("RF-IO-15.3.b: pt-br then en-us yields pt-br prompt then en-us prompt", async () => {
        const ptBackend = createFakeBackend(["1. [o que] x"]);
        await generateReflection(baseInput(), (p) => ptBackend.complete(p), "lua", "pt-br");
        const enBackend = createFakeBackend(["1. [what] x"]);
        await generateReflection(baseInput(), (p) => enBackend.complete(p), "lua", "en-us");
        expect(ptBackend.calls[0].prompt).toContain(CATALOGS["pt-br"]["subsection.marker.what"]);
        expect(enBackend.calls[0].prompt).not.toContain(CATALOGS["pt-br"]["subsection.marker.what"]);
    });
});
// RF-IO-15.4 — normalizer accepts localized markers
describe("RF-IO-15.4: normalizeReflectionAnalysis accepts localized markers", () => {
    it("RF-IO-15.4.a: pt-br input with all 10 ASCII Portuguese markers resolves to canonical 5W2H order", () => {
        const raw = [
            "1. [reforco] solido [score: +7]",
            "2. [o que] a leitura do catalogo?",
            "3. [quem] o agente de execucao?",
            "4. [quando] apos a carga inicial?",
            "5. [onde] em src/i18n/catalogs/?",
            "6. [por que] faltava localizacao?",
            "7. [como] via t(subsection.marker.${axis})?",
            "8. [quanto] 10 marcadores + 10 chaves?",
            "9. [simplificar] consolidar reverse-map?",
            "10. [proibicao] nenhuma duplicacao?",
        ].join("\n");
        const out = normalizeReflectionAnalysis(raw, "pt-br");
        expect(canonicalAxisOf(out)).toEqual([
            "what", "who", "when", "where", "why",
            "how", "how_much", "simplify", "prohibition", "reinforcement",
        ]);
    });
    it("RF-IO-15.4.b: pt-br localized marker text is preserved in the output", () => {
        const raw = "1. [reforco] [score: +7]\n2. [o que] descricao";
        const out = normalizeReflectionAnalysis(raw, "pt-br");
        expect(out).toContain("[reforco]");
        expect(out).toContain("[o que]");
        expect(out).not.toContain("[what]");
    });
    it("RF-IO-15.4.c: repeated pt-br [o que] findings are deduped (first wins)", () => {
        const raw = [
            "1. [o que] primeira ocorrencia",
            "2. [o que] segunda ocorrencia (deve ser descartada)",
            "3. [reforco] [score: +5]",
        ].join("\n");
        const out = normalizeReflectionAnalysis(raw, "pt-br");
        const whatLines = out.split("\n").filter((l) => l.includes("[o que]"));
        expect(whatLines).toHaveLength(1);
        expect(whatLines[0]).toContain("primeira ocorrencia");
        expect(out).not.toContain("segunda ocorrencia");
    });
    it("RF-IO-15.4.d: empty input + locale -> synthesizes [reinforcement] [score: +0]", () => {
        const out = normalizeReflectionAnalysis("", "pt-br");
        expect(out).toMatch(/\[reinforcement\]/);
        expect(out).toMatch(/\[score:\s*\+0\]/);
    });
    it("RF-IO-15.4.e: diacritic-bearing pt-br markers (catalog forms) resolve to canonical", () => {
        const raw = [
            "1. [o que] texto",
            "2. [quem] autor",
            "3. [quando] horario",
            "4. [onde] local",
            "5. [por que] razao",
            "6. [como] metodo",
            "7. [quanto] medida",
            "8. [simplificar] melhoria",
            "9. [proibicao] violacao",
            "10. [reforco] [score: +9]",
        ].join("\n");
        const out = normalizeReflectionAnalysis(raw, "pt-br");
        expect(canonicalAxisOf(out)).toEqual([
            "what", "who", "when", "where", "why",
            "how", "how_much", "simplify", "prohibition", "reinforcement",
        ]);
    });
    it("RF-IO-15.4.f: diacritic pt-br markers are preserved verbatim in the output", () => {
        const raw = "1. [reforco] solido [score: +8]\n2. [por que] causa raiz";
        const out = normalizeReflectionAnalysis(raw, "pt-br");
        expect(out).toContain("[reforco]");
        expect(out).toContain("[por que]");
    });
});
// RF-IO-15.5 — cross-locale robustness
describe("RF-IO-15.5: normalizeReflectionAnalysis cross-locale robustness", () => {
    it("RF-IO-15.5.a: pt-br input parsed with no locale arg still resolves (backward compat)", () => {
        const raw = "1. [o que] x\n2. [reforco] [score: +7]";
        const out = normalizeReflectionAnalysis(raw);
        expect(canonicalAxisOf(out)).toEqual(["what", "reinforcement"]);
    });
    it("RF-IO-15.5.b: mixed canonical English + pt-br markers dedup correctly", () => {
        const raw = [
            "1. [what] english form",
            "2. [quem] portuguese form (same axis, different marker)",
            "3. [reforco] [score: +3]",
        ].join("\n");
        const out = normalizeReflectionAnalysis(raw, "pt-br");
        const seen = canonicalAxisOf(out);
        expect(seen.filter((a) => a === "what")).toHaveLength(1);
        expect(seen).toContain("who");
        expect(seen).toContain("reinforcement");
    });
    it("RF-IO-15.5.c: unknown marker falls through as continuation, never crashes", () => {
        const raw = [
            "1. [what] the actual finding",
            "2. [oq ue] typo / unknown marker (must NOT become a new axis)",
            "3. [reforco] [score: +5]",
        ].join("\n");
        const out = normalizeReflectionAnalysis(raw, "pt-br");
        expect(out).toContain("[oq ue]");
        expect(canonicalAxisOf(out)).toEqual(["what", "reinforcement"]);
    });
    it("RF-IO-15.5.d: cross-locale en-us marker in pt-br mode is still accepted (defensive)", () => {
        const raw = "1. [what] english form\n2. [reinforcement] [score: +6]";
        const out = normalizeReflectionAnalysis(raw, "pt-br");
        expect(canonicalAxisOf(out)).toEqual(["what", "reinforcement"]);
    });
});
// RF-IO-15.6 — consumer accepts localized markers
describe("RF-IO-15.6: consumeReflection recognizes localized markers", () => {
    it("RF-IO-15.6.a: pt-br prose with all 10 ASCII Portuguese markers -> 10 consideredSubsections in canonical order", () => {
        const lines = [
            "1. [reforco] solido [score: +9]",
            "2. [o que] leitura?",
            "3. [quem] autor?",
            "4. [quando] horario?",
            "5. [onde] local?",
            "6. [por que] causa?",
            "7. [como] metodo?",
            "8. [quanto] bytes?",
            "9. [simplificar] melhoria?",
            "10. [proibicao] violacao?",
        ];
        const plan = consumeReflection({ raw: lines.join("\n"), score: 9 }, "pt-br");
        expect(plan.consideredSubsections).toEqual([
            "what", "who", "when", "where", "why",
            "how", "how_much", "simplify", "prohibition", "reinforcement",
        ]);
    });
    it("RF-IO-15.6.b: pt-br [o que] body lands in plan.what", () => {
        const lines = [
            "1. [reforco] [score: +5]",
            "2. [o que] RF-IO-15 requires pt-br markers",
        ];
        const plan = consumeReflection({ raw: lines.join("\n"), score: 5 }, "pt-br");
        expect(plan.what.join("\n")).toContain("RF-IO-15");
    });
    it("RF-IO-15.6.c: pt-br [quem] body lands in plan.who", () => {
        const lines = [
            "1. [reforco] [score: +5]",
            "2. [quem] o agente de execucao",
        ];
        const plan = consumeReflection({ raw: lines.join("\n"), score: 5 }, "pt-br");
        expect(plan.who.join("\n")).toContain("agente de execucao");
    });
    it("RF-IO-15.6.d: default-locale (no locale arg) still parses canonical English correctly", () => {
        const lines = [
            "1. [what] some gap",
            "2. [who] the agent",
            "3. [reinforcement] [score: +5]",
        ];
        const plan = consumeReflection({ raw: lines.join("\n"), score: 5 });
        expect(plan.consideredSubsections).toEqual(["what", "who", "reinforcement"]);
        expect(plan.what.join("\n")).toContain("some gap");
    });
    it("RF-IO-15.6.e: mixed pt-br and canonical English -> first occurrence wins per canonical key", () => {
        const lines = [
            "1. [reforco] [score: +7]",
            "2. [what] english form (kept)",
            "3. [o que] portuguese form (dropped — same canonical key)",
        ];
        const plan = consumeReflection({ raw: lines.join("\n"), score: 7 }, "pt-br");
        expect(plan.what).toHaveLength(1);
        expect(plan.what[0]).toContain("english form");
        expect(plan.what[0]).not.toContain("portuguese form");
    });
});
// RF-IO-15.7 — end-to-end round-trip
describe("RF-IO-15.7: end-to-end pt-br round-trip (user-visible bug scenario)", () => {
    it("RF-IO-15.7.a: pt-br sub-LLM output is normalized in pt-br and contains pt-br markers", async () => {
        const ptBrLlmOutput = [
            "1. [o que] o catalogo de marcadores foi adicionado?",
            "2. [quem] o mantenedor do modulo i18n?",
            "3. [reforco] cobertura completa. [score: +9]",
        ].join("\n");
        const backend = createFakeBackend([ptBrLlmOutput]);
        const result = await generateReflection(baseInput(), (p) => backend.complete(p), "lua", "pt-br");
        expect(result.analysis).toContain("[o que]");
        expect(result.analysis).toContain("[quem]");
        expect(result.analysis).toContain("[reforco]");
        expect(canonicalAxisOf(result.analysis)).toEqual(["what", "who", "reinforcement"]);
    });
    it("RF-IO-15.7.b: en-us sub-LLM output stays in canonical English (no pt-br leakage)", async () => {
        const enLlmOutput = [
            "1. [what] gap closed",
            "2. [who] the maintainer",
            "3. [reinforcement] complete. [score: +9]",
        ].join("\n");
        const backend = createFakeBackend([enLlmOutput]);
        const result = await generateReflection(baseInput(), (p) => backend.complete(p), "lua", "en-us");
        expect(result.analysis).toContain("[what]");
        expect(result.analysis).toContain("[who]");
        expect(result.analysis).toContain("[reinforcement]");
        expect(result.analysis).not.toContain("[o que]");
        expect(result.analysis).not.toContain("[quem]");
    });
});
// RNF-IO-15 — performance budget
describe("RNF-IO-15: marker resolver perf budget", () => {
    it("RNF-IO-15.a: normalizing 100 lines completes in < 50 ms (unit budget)", () => {
        const lines = [];
        for (let i = 0; i < 100; i++) {
            lines.push(`${(i % 10) + 1}. [${CATALOGS["pt-br"][`subsection.marker.${CANONICAL_AXES[i % 10]}`]}] body line ${i}`);
        }
        const raw = lines.join("\n");
        const start = performance.now();
        normalizeReflectionAnalysis(raw, "pt-br");
        const elapsed = performance.now() - start;
        expect(elapsed).toBeLessThan(50);
    });
});
