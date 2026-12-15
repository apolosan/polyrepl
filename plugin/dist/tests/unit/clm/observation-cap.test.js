// tests/unit/clm/observation-cap.test.ts
// RF-CLM-042: observation cap (limit agent_start observations per turn).
import { beforeEach, describe, expect, it } from "vitest";
import { recordObservation, getObservations, getObservationCount, clearObservations, OBSERVATION_CAP, _resetForTests, } from "../../../src/clm/observation-cap.js";
describe("observation-cap (RF-CLM-042)", () => {
    beforeEach(() => _resetForTests());
    it("RF-CLM-042: OBSERVATION_CAP is a sensible default (5)", () => {
        expect(OBSERVATION_CAP).toBe(5);
    });
    it("RF-CLM-042: getObservationCount starts at 0 for a new turn", () => {
        expect(getObservationCount("turn-1")).toBe(0);
    });
    it("RF-CLM-042: recordObservation increments the per-turn count", () => {
        recordObservation("turn-1", "first");
        recordObservation("turn-1", "second");
        expect(getObservationCount("turn-1")).toBe(2);
    });
    it("RF-CLM-042: getObservations returns up to OBSERVATION_CAP items (newest first)", () => {
        for (let i = 0; i < 8; i++)
            recordObservation("turn-1", `obs-${i}`);
        const obs = getObservations("turn-1");
        expect(obs.length).toBe(OBSERVATION_CAP);
        expect(obs[0]).toBe("obs-7"); // newest
    });
    it("RF-CLM-042: clearObservations resets the per-turn state", () => {
        recordObservation("turn-1", "x");
        recordObservation("turn-1", "y");
        clearObservations("turn-1");
        expect(getObservationCount("turn-1")).toBe(0);
    });
    it("RF-CLM-042: separate turns are tracked independently", () => {
        recordObservation("turn-1", "a");
        recordObservation("turn-2", "b");
        expect(getObservationCount("turn-1")).toBe(1);
        expect(getObservationCount("turn-2")).toBe(1);
    });
});
