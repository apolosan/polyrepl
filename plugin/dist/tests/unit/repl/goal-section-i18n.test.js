// RF-GOAL-I18N-01: the [GOAL]/[OBJETIVO] body — its labels and the closing rule — follows the UI locale;
// en-us stays byte-identical to the historical text. The user's goal text and criteria are never translated.
import { describe, expect, it } from "vitest";
import { goalResultBlock, goalSectionBody } from "../../../src/repl/goal-state.js";
const goal = { active: true, text: "Ship the fix", origin: "inferred", criteria: ["tests green", "build clean"], status: "active", createdAt: "2026-11-29T00:00:00Z", turnId: "t1" };
const EN = "Objective: Ship the fix\nCriteria:\n- tests green\n- build clean\nRule: every polyrepl execution must advance this goal.";
const PT = "Objetivo: Ship the fix\nCritérios:\n- tests green\n- build clean\nRegra: toda execução polyrepl deve avançar neste objetivo.";
describe("RF-GOAL-I18N-01 localized [GOAL] body", () => {
    it.each([["en-us", EN], ["pt-br", PT]])("RF-GOAL-I18N-01: %s section body", (locale, expected) => {
        expect(goalSectionBody(goal, locale)).toBe(expected);
    });
    it.each([["en-us", EN, "GOAL"], ["pt-br", PT, "OBJETIVO"]])("RF-GOAL-I18N-01: %s result block keeps its label and localizes the body", (locale, expected, label) => {
        expect(goalResultBlock(goal, label, locale)).toBe(`[${label}]\n${expected}`);
    });
    it("RF-GOAL-I18N-01: pt-br never leaks the English rule", () => {
        expect(goalSectionBody(goal, "pt-br")).not.toMatch(/Rule:|must advance/);
    });
    it.each(["en-us", "pt-br"])("RF-GOAL-I18N-01: %s inactive goal still yields nothing", (locale) => {
        expect(goalSectionBody({ ...goal, status: "degraded" }, locale)).toBe("");
        expect(goalSectionBody(null, locale)).toBe("");
    });
});
