/**
 * RF-761 (i18n-2) — iterate every key in BOTH catalogs and assert parity.
 *
 * The i18n subsystem (src/i18n/catalogs/{en-us,pt-br}.ts) MUST carry the same set of keys,
 * otherwise runtime envelope rendering can fall back to a hard-coded English string for a
 * missing translation. This test scans both catalogs and asserts the key sets are equal.
 */
import { afterEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { CATALOGS, setLiveLocaleForTests } from "../../src/i18n/index.js";
import { getReflectionNotice } from "../../src/repl/envelope.js";
function readCatalog(loc) {
    const src = fs.readFileSync(path.join(__dirname, "..", "..", "src", "i18n", "catalogs", `${loc}.ts`), "utf8");
    const map = {};
    const re = /"([^"]+)":\s*"([^"]*)"/g;
    let m;
    while ((m = re.exec(src)) !== null) {
        const k = m[1] ?? "";
        const v = m[2] ?? "";
        if (k && !k.startsWith("_"))
            map[k] = v;
    }
    return map;
}
describe("i18n catalog parity (RF-761)", () => {
    it("RF-761 en-US and pt-br catalogs expose the same set of keys", () => {
        const en = Object.keys(readCatalog("en-us")).sort();
        const pt = Object.keys(readCatalog("pt-br")).sort();
        const missingInPt = en.filter((k) => !pt.includes(k));
        const missingInEn = pt.filter((k) => !en.includes(k));
        expect(missingInPt).toEqual([]);
        expect(missingInEn).toEqual([]);
    });
    it("RF-761 no key in either catalog is empty", () => {
        for (const loc of ["en-us", "pt-br"]) {
            const cat = readCatalog(loc);
            for (const [k, v] of Object.entries(cat)) {
                expect(v.length, `empty value at ${loc}:${k}`).toBeGreaterThan(0);
            }
        }
    });
});
// RNF-SF-04 / RNF-SF-05: the strict-follow texts are USER-FACING locale strings. They
// live in the catalogs (never hardcoded at the call site) and the pt-br copy must carry
// its Portuguese diacritics — an unaccented copy is a misspelled Brazilian Portuguese
// artifact, not a stylistic choice.
describe("RNF-SF-04/RNF-SF-05: the strict-follow texts live in the catalogs", () => {
    afterEach(() => {
        setLiveLocaleForTests("en-us");
    });
    it("RNF-SF-04: the pt-br strict-follow texts keep their Portuguese diacritics", () => {
        const pt = CATALOGS["pt-br"];
        expect(pt["menu.cmd.strictFollow.detail"]).toContain("obrigatório");
        expect(pt["menu.cmd.strictFollow.detail"]).toContain("REFLEXÃO");
        const reflection = pt["strict_follow.reflection.notice"] ?? "";
        expect(reflection).toContain("análises");
        expect(reflection).toContain("são OBRIGATÓRIAS");
        expect(reflection).toContain("próxima ação");
        expect(reflection).toContain("intenção");
        expect(reflection).toContain("é uma violação");
        const recommended = pt["strict_follow.recommended_actions.notice"] ?? "";
        // RF-SF-15 (owner text 2026-11-11; Restriction 15 exception (d), logged in
        // AGENT_STATE.tests_modified): the strategy-framing notice is verbatim.
        expect(recommended).toContain("é OBRIGATÓRIA!");
        expect(recommended).toContain("próxima ação");
        expect(recommended).toContain("Tratá-las");
        expect(recommended).toContain("é uma violação");
    });
    it("RNF-SF-05: the strict notice is RESOLVED through the active catalog", () => {
        setLiveLocaleForTests("pt-br");
        const ptNotice = getReflectionNotice({ strict: true });
        expect(ptNotice).toBe(CATALOGS["pt-br"]["strict_follow.reflection.notice"]);
        expect(ptNotice).toContain("OBRIGATÓRIAS");
        setLiveLocaleForTests("en-us");
        const enNotice = getReflectionNotice({ strict: true });
        expect(enNotice).toBe(CATALOGS["en-us"]["strict_follow.reflection.notice"]);
        expect(enNotice).toContain("MANDATORY");
        expect(enNotice).not.toBe(ptNotice);
        // The advisory notice resolves through the same seam (one switch, one catalogue).
        expect(getReflectionNotice()).toBe(CATALOGS["en-us"]["reflection.notice"]);
    });
});
