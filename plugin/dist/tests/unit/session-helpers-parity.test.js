// RF-94: helpers preamble parity — the preamble (SOLID/DRY/YAGNI/KISS/SoC/Fail
// Fast + io.open->fs.read_file mapping) is applied to BOTH lua and python paths
// in getHelpersCatalog. Previously only the Lua path got the preamble; the
// Python path returned the raw catalog, leaving pyrepl sessions without the
// design-principles guidelines.
import { describe, expect, it } from "vitest";
import { getHelpersPreamble } from "../../src/repl/session.js";
describe("RF-94: helpers preamble is non-empty + carries the design-principles vocabulary", () => {
    it("RF-94: getHelpersPreamble() returns a non-empty string", () => {
        const p = getHelpersPreamble();
        expect(p.length).toBeGreaterThan(50);
    });
    it("RF-94: preamble contains all the design-principles headings (SOLID, DRY, KISS, YAGNI, SoC, Fail Fast)", () => {
        const p = getHelpersPreamble();
        for (const kw of ["SOLID", "DRY", "KISS", "YAGNI", "SoC", "Fail Fast"]) {
            expect(p).toContain(kw);
        }
    });
    it("RF-94: preamble contains the io.open -> fs.read_file mapping (Lua hint) OR a Python-equivalent mapping", () => {
        const p = getHelpersPreamble();
        // The Lua preamble maps io.open -> fs.read_file. The Python preamble
        // (introduced by RF-94) maps open() -> fs.read_file. Either form is acceptable;
        // operators expect SOME mapping hint, not just principles.
        const hasLuaMapping = p.includes("io.open -> fs.read_file");
        const hasPyMapping = p.includes("open() -> fs.read_file") || p.includes("open() -> helpers.fs.read_file");
        expect(hasLuaMapping || hasPyMapping).toBe(true);
    });
});
