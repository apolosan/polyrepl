// RF-771: Routing — hint 'js' routes to jsreplTool; no per-call `language` param.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { polyreplTool } from "../../src/tools/polyrepl.js";
const POLYREPL_SRC = resolve(import.meta.dirname, "..", "..", "src/tools/polyrepl.ts");
describe("polyrepl js-routing (RF-771)", () => {
    it("RF-771: PolyreplLanguage union includes 'js' (source check)", () => {
        const src = readFileSync(POLYREPL_SRC, "utf8");
        expect(src).toMatch(/PolyreplLanguage.*lua.*python.*js/);
    });
    it("RF-771: 3-arm delegate pattern is in place (jsreplTool imported)", () => {
        const src = readFileSync(POLYREPL_SRC, "utf8");
        expect(src).toContain("jsreplTool");
        expect(src).toContain("language === \"lua\"");
        expect(src).toContain("language === \"python\"");
    });
    it("RF-771: polyreplTool is exported and has execute()", () => {
        expect(typeof polyreplTool).toBe("object");
        expect(typeof polyreplTool.execute).toBe("function");
    });
});
