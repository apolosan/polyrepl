/**
 * tests/i18n-full-coverage.test.ts
 *
 * feat_full_i18n_coverage_plan — Cycle 1 tests.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it, expect, beforeEach } from "vitest";
const CATALOGS_DIR = path.resolve("src/i18n/catalogs");
function loadCatalog(locale) {
    const src = fs.readFileSync(path.join(CATALOGS_DIR, locale + ".ts"), "utf8");
    const out = {};
    for (const rawLine of src.split("\n")) {
        const line = rawLine.trim();
        if (!line)
            continue;
        // Skip comments and TS declarations (export const, export type, interface, etc.)
        if (line.startsWith("//") || line.startsWith("*") || line.startsWith("/*"))
            continue;
        if (line.startsWith("export ") || line.startsWith("interface ") || line.startsWith("type ") || line.startsWith("import "))
            continue;
        // Lines like `"key": "value",` — find colon, then quote-enclosed value
        const colonIdx = line.indexOf(": ");
        if (colonIdx < 0)
            continue;
        const key = line.slice(0, colonIdx).trim().replace(/^"|"$/g, "");
        if (!key)
            continue;
        // Skip non-translation keys (TS identifiers, exports, etc.)
        if (!key.includes("."))
            continue; // translation keys use dotted notation
        if (/^[a-z_]+\s/.test(key))
            continue; // has space → not a key
        const afterColon = line.slice(colonIdx + 2);
        const firstQuote = afterColon.indexOf("\"");
        if (firstQuote < 0)
            continue;
        let lastQuote = afterColon.lastIndexOf("\"");
        if (lastQuote <= firstQuote)
            lastQuote = afterColon.length;
        const value = afterColon.slice(firstQuote + 1, lastQuote);
        out[key] = value;
    }
    return out;
}
describe("feat_full_i18n_coverage - Cycle 1 catalog parity (RNF-IO-03)", () => {
    const en = loadCatalog("en-us");
    const pt = loadCatalog("pt-br");
    it("RNF-IO-03: every key in en-us also exists in pt-br", () => {
        const enKeys = new Set(Object.keys(en));
        const ptKeys = new Set(Object.keys(pt));
        const missing = Array.from(enKeys).filter((k) => !ptKeys.has(k));
        expect(missing).toEqual([]);
    });
    it("RNF-IO-03: every key in pt-br also exists in en-us", () => {
        const enKeys = new Set(Object.keys(en));
        const ptKeys = new Set(Object.keys(pt));
        const missing = Array.from(ptKeys).filter((k) => !enKeys.has(k));
        expect(missing).toEqual([]);
    });
    it("RNF-IO-03: both catalogs have >= 110 keys", () => {
        expect(Object.keys(en).length).toBeGreaterThanOrEqual(110);
        expect(Object.keys(pt).length).toBeGreaterThanOrEqual(110);
    });
    it("RF-IO-02/14: REFLECTION_NOTICE content localized per locale (AGENT_GUIDANCE message)", () => {
        // Cycle 2 wired envelope.ts to read this notice from the catalog.
        // Both locales carry the AGENT_GUIDANCE message translated to each language.
        expect(en["reflection.notice.en"]).toMatch(/reflective guidance|previous questions/i);
        expect(en["reflection.notice.en"]).toMatch(/\baviso\b|notice/i);
        expect(pt["reflection.notice.pt"]).toMatch(/orienta[çc][ãa]o reflexiva|perguntas anteriores/i);
        expect(pt["reflection.notice.pt"]).toMatch(/\baviso\b/i);
        expect(en["reflection.notice.en"]).not.toEqual(pt["reflection.notice.pt"]);
    });
    it("RF-IO-07/08: prompt.localeDirective differs between locales", () => {
        expect(en["prompt.localeDirective.en"]).toMatch(/American English/i);
        expect(pt["prompt.localeDirective.pt"]).toMatch(/português brasileiro/i);
        expect(en["prompt.localeDirective.en"]).not.toEqual(pt["prompt.localeDirective.pt"]);
    });
    it("RF-IO-10: locale.mismatchNotice exists in both locales", () => {
        expect(en["locale.mismatchNotice"]).toBeTruthy();
        expect(pt["locale.mismatchNotice"]).toBeTruthy();
        expect(en["locale.mismatchNotice"]).not.toEqual(pt["locale.mismatchNotice"]);
    });
    it("RF-IO-11: action.* labels exist in both locales (error->erro)", () => {
        for (const k of ["action.ok", "action.error", "action.ms", "action.bytes"]) {
            expect(en[k]).toBeTruthy();
            expect(pt[k]).toBeTruthy();
        }
        expect(en["action.error"]).toBe("error");
        expect(pt["action.error"]).toBe("erro");
    });
    it("RF-IO-13: prompt.heading.* keys (RULES vs REGRAS)", () => {
        expect(en["prompt.heading.rules"]).toBe("RULES");
        expect(pt["prompt.heading.rules"]).toBe("REGRAS");
    });
});
describe("feat_full_i18n_coverage - Cycle 1 t() resolver (RNF-IO-02)", () => {
    let t;
    let setActiveLocale;
    beforeEach(async () => {
        const mod = await import("../src/i18n/index.js");
        t = mod.t;
        setActiveLocale = mod.setLiveLocaleForTests;
    });
    it("RNF-IO-02: t(reflection.notice.en) returns English AGENT_GUIDANCE notice text", () => {
        setActiveLocale("en-us");
        const out = t("reflection.notice.en");
        expect(out).toMatch(/reflective guidance|previous questions/i);
    });
    it("RNF-IO-02: t(reflection.notice.pt) returns Portuguese AGENT_GUIDANCE notice text", () => {
        setActiveLocale("pt-br");
        const out = t("reflection.notice.pt");
        expect(out).toMatch(/orienta[çc][ãa]o reflexiva|perguntas anteriores/i);
        expect(out).toMatch(/\baviso\b/i);
    });
    it("RNF-IO-02: deterministic — same args return same output", () => {
        setActiveLocale("en-us");
        const a = t("reflection.notice.en");
        const b = t("reflection.notice.en");
        expect(a).toEqual(b);
    });
    it("RNF-IO-02: exception — missing key returns [key] marker, never throws", () => {
        setActiveLocale("en-us");
        const out = t("does.not.exist.anywhere");
        expect(out).toBe("[does.not.exist.anywhere]");
    });
});
