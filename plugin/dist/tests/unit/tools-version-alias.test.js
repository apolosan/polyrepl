// RF-96: LUAREPL_VERSION + PYREPL_VERSION are aliases of the package version
// (POLYREPL_VERSION in src/version.ts). Both surface the same string, which is
// read from package.json (NOT hardcoded).
import { describe, it, expect } from "vitest";
import { LUAREPL_VERSION } from "../../src/tools/luarepl.js";
import { PYREPL_VERSION } from "../../src/tools/pyrepl.js";
import { getPolyreplVersion } from "../../src/version.js";
describe("RF-96: package version is the single source of truth", () => {
    it("RF-96: getPolyreplVersion() returns the package.json version (non-empty, semver-shaped)", () => {
        const v = getPolyreplVersion();
        expect(v).toMatch(/^\d+\.\d+\.\d+/);
        expect(v.length).toBeGreaterThan(4);
    });
    it("RF-96: LUAREPL_VERSION === getPolyreplVersion()", () => {
        expect(LUAREPL_VERSION).toBe(getPolyreplVersion());
    });
    it("RF-96: PYREPL_VERSION === getPolyreplVersion()", () => {
        expect(PYREPL_VERSION).toBe(getPolyreplVersion());
    });
    it("RF-96: LUAREPL_VERSION === PYREPL_VERSION (same package version, regardless of tool)", () => {
        expect(LUAREPL_VERSION).toBe(PYREPL_VERSION);
    });
});
