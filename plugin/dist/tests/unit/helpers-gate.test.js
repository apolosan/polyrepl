// RF-67: one-shot [HELPERS] gate — armed on load/session events, consumed on
// the first luarepl interaction so the catalog is offered exactly once per
// session (and again after /new, /resume, /fork and /compact re-arm).
import { describe, expect, it, beforeEach } from "vitest";
import { setHelpersSectionVisible, consumeHelpersSection, } from "../../src/tools/luarepl.js";
describe("RF-67: one-shot helpers gate", () => {
    beforeEach(() => setHelpersSectionVisible(true));
    it("RF-67: gate starts armed so the first interaction receives [HELPERS]", () => {
        expect(consumeHelpersSection()).toBe(true);
    });
    it("RF-67: consume is one-shot — a second consume returns false", () => {
        expect(consumeHelpersSection()).toBe(true);
        expect(consumeHelpersSection()).toBe(false);
        expect(consumeHelpersSection()).toBe(false);
    });
    it("RF-67: setHelpersSectionVisible(true) re-arms the gate (session/compact events)", () => {
        consumeHelpersSection(); // consumed
        setHelpersSectionVisible(true); // e.g. session_start / session_compact
        expect(consumeHelpersSection()).toBe(true);
    });
    it("RF-67: disarm (false) prevents the section without touching later re-arms", () => {
        setHelpersSectionVisible(false);
        expect(consumeHelpersSection()).toBe(false);
        setHelpersSectionVisible(true);
        expect(consumeHelpersSection()).toBe(true);
    });
});
