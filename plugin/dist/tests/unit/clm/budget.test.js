// tests/unit/clm/budget.test.ts
// RF-CLM-027: budget tracking (simple counter, sensible defaults).
import { describe, it, expect } from "vitest";
import { newBudget, recordUsage, getRemaining, getUsagePercent, isOverBudget, clampUsage, reset, DEFAULT_BUDGET_TOKENS, } from "../../../src/clm/budget.js";
describe("budget (RF-CLM-027)", () => {
    describe("constants", () => {
        it("RF-CLM-027: DEFAULT_BUDGET_TOKENS is 200000 (sensible: typical 200k context)", () => {
            expect(DEFAULT_BUDGET_TOKENS).toBe(200000);
        });
    });
    describe("newBudget", () => {
        it("RF-CLM-027: newBudget() creates a budget with full remaining tokens", () => {
            const b = newBudget();
            expect(b.total).toBe(DEFAULT_BUDGET_TOKENS);
            expect(b.used).toBe(0);
            expect(getRemaining(b)).toBe(DEFAULT_BUDGET_TOKENS);
        });
        it("RF-CLM-027: newBudget(initial) respects custom initial total", () => {
            const b = newBudget(5000);
            expect(b.total).toBe(5000);
            expect(getRemaining(b)).toBe(5000);
        });
    });
    describe("recordUsage", () => {
        it("RF-CLM-027: recordUsage adds to the used counter", () => {
            const b = newBudget(1000);
            recordUsage(b, 100);
            expect(b.used).toBe(100);
        });
        it("RF-CLM-027: recordUsage is additive across calls", () => {
            const b = newBudget(1000);
            recordUsage(b, 100);
            recordUsage(b, 250);
            expect(b.used).toBe(350);
        });
        it("RF-CLM-027: recordUsage updates the remaining via clampUsage", () => {
            const b = newBudget(1000);
            recordUsage(b, 200);
            expect(getRemaining(b)).toBe(800);
        });
    });
    describe("getUsagePercent", () => {
        it("RF-CLM-027: returns 0 when nothing used", () => {
            const b = newBudget(1000);
            expect(getUsagePercent(b)).toBe(0);
        });
        it("RF-CLM-027: returns 50 when half used", () => {
            const b = newBudget(1000);
            recordUsage(b, 500);
            expect(getUsagePercent(b)).toBe(50);
        });
        it("RF-CLM-027: clamps to 100 when over budget", () => {
            const b = newBudget(1000);
            recordUsage(b, 2000);
            expect(getUsagePercent(b)).toBe(100);
        });
        it("RF-CLM-027: returns 0 when total is 0 (no division by zero)", () => {
            const b = newBudget(0);
            expect(getUsagePercent(b)).toBe(0);
        });
    });
    describe("isOverBudget", () => {
        it("RF-CLM-027: returns false when remaining > 0", () => {
            const b = newBudget(1000);
            recordUsage(b, 500);
            expect(isOverBudget(b)).toBe(false);
        });
        it("RF-CLM-027: returns true when remaining <= 0", () => {
            const b = newBudget(1000);
            recordUsage(b, 1000);
            expect(isOverBudget(b)).toBe(true);
        });
        it("RF-CLM-027: returns true when usage exceeds total", () => {
            const b = newBudget(1000);
            recordUsage(b, 1500);
            expect(isOverBudget(b)).toBe(true);
        });
    });
    describe("clampUsage", () => {
        it("RF-CLM-027: clamps used to total when over", () => {
            const b = newBudget(1000);
            recordUsage(b, 2000);
            clampUsage(b);
            expect(b.used).toBe(1000);
            expect(getRemaining(b)).toBe(0);
        });
        it("RF-CLM-027: leaves used untouched when under", () => {
            const b = newBudget(1000);
            recordUsage(b, 500);
            clampUsage(b);
            expect(b.used).toBe(500);
        });
    });
    describe("reset", () => {
        it("RF-CLM-027: reset zeros the used counter and restores remaining", () => {
            const b = newBudget(1000);
            recordUsage(b, 800);
            reset(b);
            expect(b.used).toBe(0);
            expect(getRemaining(b)).toBe(1000);
        });
    });
});
