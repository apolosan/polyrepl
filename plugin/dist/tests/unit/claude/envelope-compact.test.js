// RF-CC-COMPACT-01..07: the Claude Code mod shows the WHOLE envelope to the user and hands the
// model a compact copy. The learner never reads this copy (it is fed server-side before the
// tool returns), so narrative sections may leave the MODEL view without touching the corpus.
import { describe, expect, it } from "vitest";
import { compactEnvelope, envelopeSections } from "../../../plugin/hooks/compact.js";
const sec = (name, body) => `## [${name}]\n\`\`\`text\n${body}\n\`\`\``;
const PT = [
    sec("AMBIENTE", "lua=Lua 5.5"),
    sec("SITUACAO", "S".repeat(1500)),
    sec("ESTADO", "AGENT_STATE keys: a, b"),
    sec("ENTRADA", "print(1)"),
    sec("ACOES_RECOMENDADAS", `a) Score: 9.0 -> ${"A".repeat(900)}\n\nb) Score: 8.0 -> ${"B".repeat(900)}\n\nc) Score: 7.0 -> C\n\n[aviso] adopt one`),
    sec("SAÍDA", "hello\n## [CONTEXTO]\nnot a header: inside the output fence"),
    sec("REFLEXÃO", "1. [o que] q?\n2. [reforco] ok [score: +8]"),
    sec("CONTEXTO", "C".repeat(1500)),
    sec("APRENDIZADO", "universo: 1"),
    sec("FIM", ""),
].join("\n\n");
const EN = PT.replace("SITUACAO", "SITUATION").replace("ENTRADA", "INPUT").replace("## [CONTEXTO]\n```", "## [CONTEXT]\n```")
    .replace("APRENDIZADO", "LEARNING").replace("ACOES_RECOMENDADAS", "RECOMMENDED_ACTIONS").replace("SAÍDA", "OUTPUT");
const names = (t) => envelopeSections(t).map((s) => s.name);
describe("RF-CC-COMPACT: model view of the envelope", () => {
    it.each([["pt-br", PT, ["SITUACAO", "ENTRADA", "CONTEXTO", "APRENDIZADO"]], ["en-us", EN, ["SITUATION", "INPUT", "CONTEXT", "LEARNING"]]])("RF-CC-COMPACT-01: %s drops the user-facing narrative sections from the model copy", (_l, env, dropped) => {
        const out = names(compactEnvelope(env));
        for (const d of dropped)
            expect(out).not.toContain(d);
    });
    it("RF-CC-COMPACT-02: keeps every actionable section verbatim (output, reflection, state, env, end)", () => {
        const out = compactEnvelope(PT);
        for (const keep of ["AMBIENTE", "ESTADO", "SAÍDA", "REFLEXÃO", "FIM"]) {
            const before = envelopeSections(PT).find((s) => s.name === keep);
            expect(envelopeSections(out).find((s) => s.name === keep)?.raw).toBe(before.raw);
        }
    });
    it("RF-CC-COMPACT-03: a '## [X]' line INSIDE a fenced body is output, never a section boundary", () => {
        const saida = envelopeSections(compactEnvelope(PT)).find((s) => s.name === "SAÍDA");
        expect(saida.raw).toContain("not a header: inside the output fence");
        expect(envelopeSections(PT).filter((s) => s.name === "CONTEXTO")).toHaveLength(1);
    });
    it("RF-CC-COMPACT-04: recommended actions keep only the top item (<= 400 chars) plus the closing notice", () => {
        const acoes = envelopeSections(compactEnvelope(PT)).find((s) => s.name === "ACOES_RECOMENDADAS");
        expect(acoes.raw).toContain("a) Score: 9.0");
        expect(acoes.raw).not.toContain("b) Score: 8.0");
        expect(acoes.raw).not.toContain("c) Score: 7.0");
        expect(acoes.raw).toContain("[aviso] adopt one");
        expect(acoes.raw.length).toBeLessThan(400 + 120);
    });
    it.each(["", "plain tool output, no envelope", "## [SAÍDA] without a fence", "[ENV] legacy single-line"])("RF-CC-COMPACT-05: text that is not a fenced envelope is returned byte-identical (%j)", (t) => expect(compactEnvelope(t)).toBe(t));
    it("RF-CC-COMPACT-06: compaction is idempotent and shrinks a narrative-heavy turn by more than half", () => {
        const once = compactEnvelope(PT);
        expect(compactEnvelope(once)).toBe(once);
        expect(once.length).toBeLessThan(PT.length / 2);
    });
    it("RF-CC-COMPACT-07: the model copy names what it omitted so the model knows the user saw it", () => {
        expect(compactEnvelope(PT)).toMatch(/omitted from the model view: SITUACAO, ENTRADA, CONTEXTO, APRENDIZADO/);
    });
});
