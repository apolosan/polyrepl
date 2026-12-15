// RF-2012 / RF-DENY (JS surface parity): the [SITUATION] and [CONTEXT] narratives must
// describe the OPERATIONAL situation (repo/working copy state, recent results,
// blockers, next-step implications) and must NOT carry REPL runtime spans.
//
// The denylist already strips "REPL Python"/"REPL lua"/ipykernel/kernel versions, so the
// Lua/Python surfaces never echo their runtime. The JS surface was missing from the list,
// which is why every JSREPL narrative kept saying "REPL de JavaScript" / "REPL ativo de
// JavaScript" / "JavaScript REPL" / "JSREPL".
import { describe, expect, it } from "vitest";
import { normalizeSituation, sanitizeSituation } from "../../../src/repl/situation.js";
const JS_SPANS = [
    "REPL de JavaScript",
    "REPL em JavaScript",
    "REPL ativo de JavaScript",
    "REPL JavaScript",
    "REPL js",
    "JavaScript REPL",
    "JS REPL",
    "JSREPL",
    "Node.js",
    "node 24.16.0",
    "bridge.mjs",
];
describe("RF-2012 (JS surface): [SITUATION] strips JS runtime spans", () => {
    it.each(JS_SPANS)("RF-2012-JS1: removes the runtime span %s", (span) => {
        const out = sanitizeSituation("O usuário quer corrigir o parser; " + span + " está ativo agora");
        expect(out.toLowerCase()).not.toContain("jsrepl");
        expect(out).not.toMatch(/REPL\s*(de\s+|em\s+|ativo\s+de\s+)?(JavaScript|JS|js)\b/i);
        expect(out).not.toMatch(/(JavaScript|JS)\s+REPL/i);
        expect(out).not.toMatch(/node\.js|node\s+\d/i);
        expect(out).not.toContain("bridge.mjs");
        expect(out).toContain("corrigir o parser");
    });
    it("RF-2012-JS2: a narrative made only of JS runtime spans collapses to empty", () => {
        expect(sanitizeSituation("JSREPL REPL de JavaScript node 24.16.0 bridge.mjs")).toBe("");
    });
    it("RF-2012-JS3: operational content survives intact (repo, blockers, next step)", () => {
        const narrative = "A cópia de trabalho tem dois arquivos modificados; o build falha por dependência ausente; " +
            "a próxima ação é corrigir o parser antes de rodar a suíte.";
        expect(normalizeSituation(narrative)).toBe(narrative);
    });
    it("RF-2012-JS4: Lua/Python runtime spans are still stripped (parity regression guard)", () => {
        const out = normalizeSituation("REPL Python kernel 5.5.1 ipykernel numpy 2.5.1 REPL lua");
        expect(out).toBe("");
    });
    it("RF-2012-JS5: mixed narrative keeps the operation and drops both runtime families", () => {
        const out = normalizeSituation("O turno falhou; REPL de JavaScript node 24.16.0 segue ativo; corrigir o import quebrado.");
        expect(out).not.toMatch(/REPL|node\s+\d/i);
        expect(out).toContain("corrigir o import quebrado");
    });
});
