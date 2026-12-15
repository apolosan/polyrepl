// RF-781: i18n labels for 'js' in en-us/pt-br catalogs + menu display.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
const ROOT = new URL("../../src/i18n/catalogs/", import.meta.url).pathname;
describe("js i18n (RF-781)", () => {
    it("RF-781: en-us has menu.cmd.js + menu.cmd.js.detail", () => {
        const src = readFileSync(join(ROOT, "en-us.ts"), "utf8");
        expect(src).toContain('"menu.cmd.js"');
        expect(src).toContain('"menu.cmd.js.detail"');
        expect(src).toContain("Node.js >= 18");
    });
    it("RF-781: pt-br has menu.cmd.js + menu.cmd.js.detail (parity with en-us)", () => {
        const src = readFileSync(join(ROOT, "pt-br.ts"), "utf8");
        expect(src).toContain('"menu.cmd.js"');
        expect(src).toContain('"menu.cmd.js.detail"');
        expect(src).toContain("Node.js >= 18");
    });
    it("RF-781: repl.usage mentions 'lua|python|js' in BOTH locales (RF-184 + RF-772)", () => {
        const en = readFileSync(join(ROOT, "en-us.ts"), "utf8");
        const pt = readFileSync(join(ROOT, "pt-br.ts"), "utf8");
        const enUsage = en.match(/"repl\.usage":\s*"([^"]*)"/)?.[1] ?? "";
        const ptUsage = pt.match(/"repl\.usage":\s*"([^"]*)"/)?.[1] ?? "";
        expect(enUsage).toMatch(/lua\|python\|js/);
        expect(ptUsage).toMatch(/lua\|python\|js/);
    });
});
