// tests/unit/clm/config.test.ts
// RF-CLM-001: POLYREPL_CLM feature flag controls whether CLM is active.
// User instruction 2026-10 supersedes D5: default ON; opt-out via POLYREPL_CLM=off.
import { describe, expect, it, afterEach } from "vitest";
import { isClmEnabled, parseClmMode, CLM_MODES } from '../../../src/clm/config.js';
describe("clm/config (RF-CLM-001, RF-CLM-002)", () => {
    const origEnv = process.env.POLYREPL_CLM;
    afterEach(() => { process.env.POLYREPL_CLM = origEnv; });
    it("RF-CLM-001: default (unset) returns ON (user instruction 2026-10 supersedes D5)", () => {
        delete process.env.POLYREPL_CLM;
        expect(isClmEnabled()).toBe(true);
        expect(parseClmMode()).toBe("on");
    });
    it("RF-CLM-001: POLYREPL_CLM=on enables CLM", () => {
        process.env.POLYREPL_CLM = "on";
        expect(isClmEnabled()).toBe(true);
        expect(parseClmMode()).toBe("on");
    });
    it("RF-CLM-001: POLYREPL_CLM=debug enables CLM and marks debug mode", () => {
        process.env.POLYREPL_CLM = "debug";
        expect(isClmEnabled()).toBe(true);
        expect(parseClmMode()).toBe("debug");
    });
    it("RF-CLM-002: unknown value falls back to ON (fail-open, user instruction 2026-10)", () => {
        process.env.POLYREPL_CLM = "garbage";
        expect(isClmEnabled()).toBe(true);
        expect(parseClmMode()).toBe("on");
    });
    it("RF-CLM-002: case-insensitive parsing", () => {
        process.env.POLYREPL_CLM = "ON";
        expect(parseClmMode()).toBe("on");
        process.env.POLYREPL_CLM = "DeBuG";
        expect(parseClmMode()).toBe("debug");
    });
    it("RF-CLM-002: empty string falls back to ON", () => {
        process.env.POLYREPL_CLM = "";
        expect(isClmEnabled()).toBe(true);
    });
    it("RF-CLM-002: CLM_MODES lists the three valid modes", () => {
        expect(CLM_MODES).toEqual(["off", "on", "debug"]);
    });
});
