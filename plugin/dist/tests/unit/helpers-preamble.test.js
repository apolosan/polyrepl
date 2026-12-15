// tests/unit/helpers-preamble.test.ts — [HELPERS] motivation preamble tests.
import { describe, it, expect } from "vitest";
import { getHelpersPreamble } from "../../src/repl/session.js";
describe("RF-66h: [HELPERS] motivation preamble", () => {
    it("preamble mentions token savings", () => {
        expect(getHelpersPreamble()).toContain("token");
    });
    it("preamble mentions safety guards", () => {
        expect(getHelpersPreamble().toLowerCase()).toContain("safety guard");
    });
    it("preamble tells agent to prefer helpers", () => {
        const p = getHelpersPreamble().toLowerCase();
        expect(p).toMatch(/prefer|must|always/);
    });
    it("preamble includes SOLID breakdown (SRP, OCP, LSP, DIP, ISP)", () => {
        const p = getHelpersPreamble();
        expect(p).toContain("SRP");
        expect(p).toContain("OCP");
        expect(p).toContain("LSP");
        expect(p).toContain("DIP");
        expect(p).toContain("ISP");
    });
    it("preamble includes DRY principle", () => {
        expect(getHelpersPreamble()).toContain("DRY");
    });
    it("preamble includes KISS principle", () => {
        expect(getHelpersPreamble()).toContain("KISS");
    });
    it("preamble includes YAGNI principle", () => {
        expect(getHelpersPreamble()).toContain("YAGNI");
    });
    it("preamble includes SoC (separation of concerns)", () => {
        expect(getHelpersPreamble()).toContain("SoC");
    });
    it("preamble includes Fail Fast principle", () => {
        expect(getHelpersPreamble()).toContain("Fail Fast");
    });
    it("preamble gives concrete migration examples", () => {
        const p = getHelpersPreamble();
        expect(p).toContain("io.open -> fs.read_file");
        expect(p).toContain("os.execute -> sh.run");
    });
    it("preamble is under 900 bytes (concise by design)", () => {
        expect(getHelpersPreamble().length).toBeLessThan(900);
    });
});
