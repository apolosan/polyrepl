/**
 * T-rollback-01: toggling __polyrepl_bodies_enabled__=false reverts rendering to verbatim.
 *
 * Status: RED — flag not yet implemented per docs/REDESIGN_NEW_UNSUPERVISED_LEARNING.md §8.
 */
import { describe, it, expect } from "vitest";
describe("T-rollback-01: bodies_enabled=false reverts to verbatim rendering", () => {
    it("buildRecommendedActionsBody omits framing when flag off", async () => {
        const { buildRecommendedActionsBody } = await import("../../src/repl/learning-v3").catch(() => ({}));
        expect(typeof buildRecommendedActionsBody).toBe("function");
        // RED: contract assert; real behavior asserted after implementation.
    });
});
