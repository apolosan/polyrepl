// tests/unit/repl/recommended-actions-strategy-notice.test.ts
//
// RF-SF-15..17 (docs/FIX_PLAN_2026-11-11-B.md §6 F6, owner instruction 2026-11-11):
// in unsupervised-learning mode with `strict-follow recommended_actions` ON, the
// [RECOMMENDED_ACTIONS] body closes with the STRATEGY-framing notice (the items are
// strategies the agent executed in previous similar actions; adopting one is
// mandatory — executed, implemented OR assimilated; prioritize higher similarity /
// score). The OFF path keeps the shipped advisory notice.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { buildRecommendedActionsBody } from "../../../src/repl/learning-v3.js";
import { rememberStrictFollow } from "../../../src/repl/strict-follow-flag.js";
import { rememberLearningActive } from "../../../src/repl/learning-flag.js";
import { CATALOGS, setLiveLocaleForTests } from "../../../src/i18n/index.js";
const KEY = "strict_follow.recommended_actions.notice";
/** The owner's IDEAL text, verbatim (2026-11-11). */
const OWNER_PT_BR = "[aviso] Os itens acima apresentam estratégias executadas pelo agente em ações anteriores similares à sua ação atual. A adoção destas estratégias é OBRIGATÓRIA! Antes da sua próxima ação, MODIFIQUE sua ação ou intenção original de modo que PELO MENOS uma das estratégias adotadas nos itens recomendados acima seja executada/implementada ou ASSIMILADA, da MELHOR MANEIRA, à sua ação. Priorize estratégias com maior Overall Score. Tratá-las como opcionais é uma violação.";
const EN_US = "[notice] The items above present strategies executed by the agent in previous actions similar to your current action. Adopting these strategies is OBLIGATORY! Before your next action, MODIFY your original action or intention so that AT LEAST ONE of the strategies adopted in the recommended items above is executed/implemented or ASSIMILATED, in the BEST WAY, into your action. Prioritize strategies with higher Overall Score. Treating them as optional is a violation.";
const OLD_PT_PHRASE = "um dos itens recomendados acima seja executado";
const OLD_EN_PHRASE = "of the recommended items above is performed";
let root = "";
beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-strategy-notice-"));
    // 2026-11-20 (user decision): fresh installs ship strict-follow ON; these tests pin the OFF baseline explicitly.
    rememberStrictFollow("all", false, root);
    setLiveLocaleForTests("en-us", process.cwd());
    rememberLearningActive(true, root);
    fs.mkdirSync(path.join(root, ".agent", "learning"), { recursive: true });
    fs.writeFileSync(path.join(root, ".agent", "learning", "recommendations.json"), JSON.stringify({
        active: true,
        lines: [
            { text: "run the typecheck before the next commit", score: 8.5, similarity: 0.91 },
            { text: "read the failing test before editing", score: 6, similarity: 0.72 },
        ],
    }), "utf8");
});
afterEach(() => {
    setLiveLocaleForTests("en-us", process.cwd());
    fs.rmSync(root, { recursive: true, force: true });
});
/** The closing notice = the last non-empty line of the body. */
function closingLine(body) {
    return body.trim().split("\n").filter((l) => l.trim() !== "").at(-1) ?? "";
}
describe("RF-SF-15: strict-follow ON closes [RECOMMENDED_ACTIONS] with the strategy framing", () => {
    it("RF-SF-15: en-US — the body closes with the exact strategy-framing notice", () => {
        rememberStrictFollow("recommended_actions", true, root);
        const body = buildRecommendedActionsBody(root) ?? "";
        expect(closingLine(body)).toBe(EN_US);
        expect(body).not.toContain(OLD_EN_PHRASE);
        expect(body).not.toContain("RECOMMENDATIONS, not obligations");
    });
    it("RF-SF-15: pt-BR — the body closes with the owner's text verbatim", () => {
        rememberStrictFollow("recommended_actions", true, root);
        setLiveLocaleForTests("pt-br", process.cwd());
        const body = buildRecommendedActionsBody(root) ?? "";
        expect(closingLine(body)).toBe(OWNER_PT_BR);
        expect(body).not.toContain(OLD_PT_PHRASE);
    });
    it("RF-SF-15: the notice carries every clause — framing, mandatory adoption (3 acceptances), prioritization, violation", () => {
        const clauses = {
            "en-us": [
                /strategies executed by the agent in previous actions similar to your current action/,
                /OBLIGATORY!/,
                /AT LEAST ONE/,
                /executed\/implemented or ASSIMILATED/,
                /Prioritize strategies with higher Overall Score/,
                /Treating them as optional is a violation\.$/,
            ],
            "pt-br": [
                /estratégias executadas pelo agente em ações anteriores similares à sua ação atual/,
                /OBRIGATÓRIA!/,
                /PELO MENOS uma/,
                /executada\/implementada ou ASSIMILADA/,
                /Priorize estratégias com maior Overall Score/,
                /Tratá-las como opcionais é uma violação\.$/,
            ],
        };
        for (const [loc, res] of Object.entries(clauses)) {
            const text = CATALOGS[loc][KEY] ?? "";
            for (const re of res)
                expect(text, `${loc}: ${re}`).toMatch(re);
        }
    });
    it("RF-SF-15: the notice is emitted once and only after the recommended items", () => {
        rememberStrictFollow("recommended_actions", true, root);
        const body = buildRecommendedActionsBody(root) ?? "";
        expect(body.split(EN_US).length - 1).toBe(1);
        expect(body.indexOf("run the typecheck")).toBeLessThan(body.indexOf(EN_US));
        expect(body.indexOf("read the failing test")).toBeLessThan(body.indexOf(EN_US));
    });
});
describe("RF-SF-16: both locales carry the notice in their own language", () => {
    it("RF-SF-16: no cross-language leakage between the two notices", () => {
        const pt = CATALOGS["pt-br"][KEY] ?? "";
        const en = CATALOGS["en-us"][KEY] ?? "";
        expect(pt).toMatch(/^\[aviso\] /);
        expect(en).toMatch(/^\[notice\] /);
        expect(pt).not.toMatch(/\b(strateg(y|ies)|OBLIGATORY|at least one|similarity|(?<!Overall )score)\b/i);
        expect(en).not.toMatch(/estratégia|OBRIGATÓRIA|pelo menos|similaridade|pontuação|ação/i);
    });
    it("RF-SF-16: the pt-BR copy keeps its diacritics (an unaccented copy is a misspelling)", () => {
        const pt = CATALOGS["pt-br"][KEY] ?? "";
        for (const word of ["estratégias", "ações", "ação", "adoção", "OBRIGATÓRIA", "próxima", "intenção", "Tratá-las", "violação"]) {
            expect(pt, word).toContain(word);
        }
    });
    it("RF-SF-16: the notice adds no placeholder (key/placeholder parity, RF-326)", () => {
        for (const loc of ["en-us", "pt-br"]) {
            expect(CATALOGS[loc][KEY] ?? "").not.toMatch(/\{[a-zA-Z_]+\}/);
        }
    });
});
describe("RF-SF-17: strict-follow OFF keeps the shipped advisory notice", () => {
    it("RF-SF-17: OFF renders the advisory notice verbatim, never the mandatory framing", () => {
        for (const loc of ["en-us", "pt-br"]) {
            setLiveLocaleForTests(loc, process.cwd());
            const body = buildRecommendedActionsBody(root) ?? "";
            expect(closingLine(body)).toBe(CATALOGS[loc]["learning.recommendation.notice"]);
            expect(body).not.toContain(CATALOGS[loc][KEY] ?? "<none>");
            expect(body).not.toMatch(/OBLIGATORY|MANDATORY|OBRIGATÓRIA/);
        }
    });
    it("RF-SF-17: a persisted switch with the learner OFF stays advisory (effective strictness, RF-SF-13)", () => {
        rememberStrictFollow("recommended_actions", true, root);
        rememberLearningActive(false, root);
        const body = buildRecommendedActionsBody(root) ?? "";
        expect(body).not.toContain(EN_US);
    });
});
