// tests/unit/repl/helper-catalog.test.ts
// RF-HELPER-PARITY-01..08: helper catalog completeness.
import { describe, expect, it } from "vitest";
import { HELPER_CATALOG, hasHelper, validateCatalogUniqueness, } from "../../../src/repl/helper-catalog.js";
describe("helper catalog (RF-HELPER-PARITY-01..08)", () => {
    it("RF-HELPER-PARITY-01: catalog has at least 10 entries", () => {
        expect(HELPER_CATALOG.length).toBeGreaterThanOrEqual(10);
    });
    it("RF-HELPER-PARITY-02: every entry has a name/pack/signature/description", () => {
        for (const h of HELPER_CATALOG) {
            expect(h.name).toMatch(/^[a-z][a-z0-9_]+$/);
            expect(h.pack).toMatch(/^[a-z][a-z0-9_]+$/);
            expect(h.signature).toMatch(/[a-zA-Z_]/);
            expect(h.description.length).toBeGreaterThanOrEqual(10);
        }
    });
    it("RF-HELPER-PARITY-03: no duplicate helper names", () => {
        const result = validateCatalogUniqueness();
        expect(result.ok).toBe(true);
        expect(result.dups).toEqual([]);
    });
    it("RF-HELPER-PARITY-04: hasHelper returns true for known names", () => {
        expect(hasHelper("read_file")).toBe(true);
        expect(hasHelper("write_file")).toBe(true);
        expect(hasHelper("sha256")).toBe(true);
    });
    it("RF-HELPER-PARITY-05: hasHelper returns false for unknown names", () => {
        expect(hasHelper("definitely_not_a_real_helper")).toBe(false);
    });
    it("RF-HELPER-PARITY-06: fs/json/path/sh/crypto packs each have at least one entry", () => {
        const packs = new Set(HELPER_CATALOG.map((h) => h.pack));
        for (const required of ["fs", "json", "path", "sh", "crypto"]) {
            expect(packs.has(required)).toBe(true);
        }
    });
});
