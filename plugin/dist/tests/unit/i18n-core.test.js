// RF-321/RF-323/RF-325/RF-326/RF-328 + RNF-08: i18n core — catalogs, t(),
// locale persistence, orthogonality, reactivity.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { listLocales, normalizeLocaleId, recallLocale, rememberLocale, resetLiveLocaleForTests, t, LOCALE_STATE_KEY, } from "../../src/i18n/index.js";
import { rememberLanguage, rememberToolActive, recallLanguage, recallToolActive } from "../../src/tools/polyrepl.js";
let tmpDir;
let originalCwd;
beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-i18n-"));
    originalCwd = process.cwd();
    process.chdir(tmpDir);
    resetLiveLocaleForTests();
});
afterEach(() => {
    process.chdir(originalCwd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
    resetLiveLocaleForTests();
});
describe("RF-321: t() resolution, interpolation, fallbacks", () => {
    it("RF-321: default locale is en-us when no state file exists", () => {
        expect(recallLocale()).toBe("en-us");
        expect(t("menu.title")).toMatch(/polyrepl/i);
    });
    it("RF-321: t() interpolates {var} placeholders in en-us", () => {
        const msg = t("builtin.deactivated", { count: 3, remaining: 5 });
        expect(msg).toContain("3");
        expect(msg).toContain("5");
        expect(msg).not.toMatch(/\{count\}|\{remaining\}/);
    });
    it("RF-321: t() interpolates {var} placeholders in pt-br", () => {
        rememberLocale("pt-br");
        const msg = t("builtin.deactivated", { count: 2, remaining: 4 });
        expect(msg).toContain("2");
        expect(msg).toContain("4");
        expect(msg).not.toMatch(/\{count\}/);
        expect(msg).not.toBe(t("builtin.deactivated", { count: 2, remaining: 4 }, "en-us"));
    });
    it("RF-321: unknown key falls back to a visible [key] marker, never throws, never empty", () => {
        expect(t("no.such.key.anywhere")).toBe("[no.such.key.anywhere]");
        expect(t("no.such.key.anywhere").length).toBeGreaterThan(0);
    });
    it("RF-321: explicit locale arg overrides the active locale for one call (no persistence)", () => {
        rememberLocale("pt-br");
        const pt = t("menu.title", undefined, "pt-br");
        const en = t("menu.title", undefined, "en-us");
        expect(pt).not.toBe(en);
        expect(recallLocale()).toBe("pt-br"); // one-shot override did not leak
    });
});
describe("RF-322: listLocales()", () => {
    it("RF-322: exposes exactly en-us and pt-br with native labels", () => {
        const locales = listLocales();
        expect(locales.map((l) => l.id)).toEqual(["en-us", "pt-br"]);
        const pt = locales.find((l) => l.id === "pt-br");
        expect(pt.label).toMatch(/Portugu/);
        const en = locales.find((l) => l.id === "en-us");
        expect(en.label).toMatch(/English/);
    });
});
describe("RF-323: rememberLocale/recallLocale persistence", () => {
    const statePath = () => path.join(tmpDir, ".agent", "polyrepl-state.json");
    it("RF-323: persists the locale under the reserved key, preserving sibling keys", () => {
        rememberLanguage("lua");
        rememberToolActive(false);
        rememberLocale("pt-br");
        const data = JSON.parse(fs.readFileSync(statePath(), "utf8"));
        expect(data[LOCALE_STATE_KEY]).toBe("pt-br");
        expect(data["__polyrepl_last_used_language__"]).toBe("lua");
        expect(data["__polyrepl_tool_active__"]).toBe(false);
    });
    it("RF-323: normalizeLocaleId is case-insensitive (pt-BR === pt-br, EN-US === en-us)", () => {
        expect(normalizeLocaleId("pt-BR")).toBe("pt-br");
        expect(normalizeLocaleId("PT-br")).toBe("pt-br");
        expect(normalizeLocaleId("en-US")).toBe("en-us");
        expect(normalizeLocaleId("fr-fr")).toBeNull();
        expect(normalizeLocaleId("")).toBeNull();
    });
    it("RF-323: recallLocale defaults to en-us on missing file, absent key, or corrupt JSON", () => {
        expect(recallLocale()).toBe("en-us"); // no file
        fs.mkdirSync(path.join(tmpDir, ".agent"), { recursive: true });
        fs.writeFileSync(statePath(), JSON.stringify({ other: 1 }));
        resetLiveLocaleForTests();
        expect(recallLocale()).toBe("en-us"); // key absent
        fs.writeFileSync(statePath(), "{not json");
        resetLiveLocaleForTests();
        expect(recallLocale()).toBe("en-us"); // corrupt
    });
    it("RF-323/RNF-08: write-through cache — recall hits cache even after the file is deleted", () => {
        rememberLocale("pt-br");
        fs.rmSync(statePath());
        expect(recallLocale()).toBe("pt-br"); // cache, not disk
    });
    it("RF-323: cache is per-root — two project roots do not leak locales", () => {
        const rootA = fs.mkdtempSync(path.join(os.tmpdir(), "i18n-rootA-"));
        const rootB = fs.mkdtempSync(path.join(os.tmpdir(), "i18n-rootB-"));
        try {
            rememberLocale("pt-br", rootA);
            expect(recallLocale(rootA)).toBe("pt-br");
            expect(recallLocale(rootB)).toBe("en-us"); // no leak
        }
        finally {
            fs.rmSync(rootA, { recursive: true, force: true });
            fs.rmSync(rootB, { recursive: true, force: true });
        }
    });
});
describe("RF-326: catalog parity", () => {
    it("RF-326: pt-br and en-us expose identical key sets", async () => {
        const { CATALOGS } = await import("../../src/i18n/index.js");
        const enKeys = Object.keys(CATALOGS["en-us"]).sort();
        const ptKeys = Object.keys(CATALOGS["pt-br"]).sort();
        expect(ptKeys).toEqual(enKeys);
        expect(enKeys.length).toBeGreaterThan(20); // real coverage, not a toy catalog
    });
    it("RF-326: placeholder sets match per key and no value is blank", async () => {
        const { CATALOGS } = await import("../../src/i18n/index.js");
        const ph = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
        for (const [key, enVal] of Object.entries(CATALOGS["en-us"])) {
            const ptVal = CATALOGS["pt-br"][key];
            expect(enVal.trim().length, `en-us ${key} blank`).toBeGreaterThan(0);
            expect(ptVal.trim().length, `pt-br ${key} blank`).toBeGreaterThan(0);
            expect(ph(ptVal), `placeholder mismatch on ${key}`).toEqual(ph(enVal));
        }
    });
});
describe("RF-328: orthogonality with REPL language hint and tool-active flag", () => {
    it("RF-328: locale switch never touches the REPL hint nor the tool flag", () => {
        rememberLanguage("lua");
        rememberToolActive(false);
        rememberLocale("pt-br");
        expect(recallLanguage()).toBe("lua");
        expect(recallToolActive()).toBe(false);
    });
    it("RF-328: REPL hint switch never touches the persisted locale", () => {
        rememberLocale("pt-br");
        rememberLanguage("python");
        expect(recallLocale()).toBe("pt-br");
    });
});
describe("RF-325: locale-reactive tool metadata", () => {
    it("RF-325: polyreplTool.description re-renders in pt-br after a locale switch", async () => {
        const { polyreplTool } = await import("../../src/tools/polyrepl.js");
        const before = polyreplTool.description;
        expect(before).toMatch(/Polyglot REPL/i);
        rememberLocale("pt-br");
        const after = polyreplTool.description;
        expect(after).not.toBe(before);
        expect(after.length).toBeGreaterThan(40);
        rememberLocale("en-us");
        expect(polyreplTool.description).toBe(before);
    });
    it("RF-325: promptGuidelines re-render per access in the active locale", async () => {
        const { polyreplTool } = await import("../../src/tools/polyrepl.js");
        const en = polyreplTool.promptGuidelines;
        expect(en.length).toBeGreaterThanOrEqual(5);
        rememberLocale("pt-br");
        const pt = polyreplTool.promptGuidelines;
        expect(pt.length).toBe(en.length);
        expect(pt[0]).not.toBe(en[0]);
        rememberLocale("en-us");
    });
});
