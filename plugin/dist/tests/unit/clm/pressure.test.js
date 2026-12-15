// tests/unit/clm/pressure.test.ts
// RF-CLM-028: pressure tracking (simple state machine).
import { describe, it, expect } from "vitest";
import { getPressure, nextState, shouldCompactOnPressure, } from "../../../src/clm/pressure.js";
describe("pressure (RF-CLM-028)", () => {
    describe("getPressure", () => {
        it("RF-CLM-028: returns 'low' when usage < 50%", () => {
            expect(getPressure(0)).toBe("low");
            expect(getPressure(25)).toBe("low");
            expect(getPressure(49)).toBe("low");
        });
        it("RF-CLM-028: returns 'medium' when usage in [50, 75)", () => {
            expect(getPressure(50)).toBe("medium");
            expect(getPressure(60)).toBe("medium");
            expect(getPressure(74)).toBe("medium");
        });
        it("RF-CLM-028: returns 'high' when usage in [75, 90)", () => {
            expect(getPressure(75)).toBe("high");
            expect(getPressure(80)).toBe("high");
            expect(getPressure(89)).toBe("high");
        });
        it("RF-CLM-028: returns 'critical' when usage >= 90", () => {
            expect(getPressure(90)).toBe("critical");
            expect(getPressure(95)).toBe("critical");
            expect(getPressure(100)).toBe("critical");
        });
        it("RF-CLM-028: boundary at 50 (medium, not low)", () => {
            expect(getPressure(50)).not.toBe("low");
        });
        it("RF-CLM-028: boundary at 75 (high, not medium)", () => {
            expect(getPressure(75)).not.toBe("medium");
        });
        it("RF-CLM-028: boundary at 90 (critical, not high)", () => {
            expect(getPressure(90)).not.toBe("high");
        });
        it("RF-CLM-028: clamps negative usage to 0 (low)", () => {
            expect(getPressure(-5)).toBe("low");
        });
    });
    describe("nextState", () => {
        it("RF-CLM-028: nextState promotes low to medium at 50%", () => {
            expect(nextState("low", 50)).toBe("medium");
        });
        it("RF-CLM-028: nextState stays low when below threshold", () => {
            expect(nextState("low", 40)).toBe("low");
        });
        it("RF-CLM-028: nextState promotes medium to high at 75%", () => {
            expect(nextState("medium", 75)).toBe("high");
        });
        it("RF-CLM-028: nextState promotes high to critical at 90%", () => {
            expect(nextState("high", 90)).toBe("critical");
        });
        it("RF-CLM-028: nextState never demotes (high stays high even if usage drops)", () => {
            expect(nextState("high", 20)).toBe("high");
            expect(nextState("critical", 30)).toBe("critical");
        });
        it("RF-CLM-028: nextState matches getPressure for forward transitions", () => {
            const states = ["low", "medium", "high", "critical"];
            const thresholds = [0, 50, 75, 90];
            for (let i = 0; i < states.length; i++) {
                const s = states[i];
                const t = thresholds[i];
                const next = nextState(s, t);
                expect(getPressure(t)).toBe(next);
            }
        });
    });
    describe("shouldCompactOnPressure", () => {
        it("RF-CLM-028: returns false at low", () => {
            expect(shouldCompactOnPressure("low")).toBe(false);
        });
        it("RF-CLM-028: returns false at medium", () => {
            expect(shouldCompactOnPressure("medium")).toBe(false);
        });
        it("RF-CLM-028: returns true at high", () => {
            expect(shouldCompactOnPressure("high")).toBe(true);
        });
        it("RF-CLM-028: returns true at critical", () => {
            expect(shouldCompactOnPressure("critical")).toBe(true);
        });
    });
});
