// tests/unit/repl/helper-card.test.ts
// RF-HLP-CARD-01..07: the per-backend helper card. The tool guideline that tells the
// model which helpers to use is GENERATED from src/repl/helper-catalog.ts for the ACTIVE
// backend, in that backend's callable spelling, so it can never advertise a name that does
// not resolve there (the old static text promised `helpers.fs.read_file` to Lua, `fs.read_file`
// to the shell, `text.peek` to Python and `helpers.list` to SBCL — all broken). Behavior of
// every advertised name is proven by tests/integration/helpers-core-conformance.test.ts.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CATALOG_LANGUAGES, HELPER_CATALOG, callableSymbol, helperCard, returnsFor } from "../../../src/repl/helper-catalog.js";
const SHAPE_TEXT = { tuple: "(value, err)", bool: "bool", value: "value" };
/** Spellings that do NOT resolve in each backend (regressions HLP-01..04 of the 2026-11-27 audit). */
const NEVER = {
    lua: [/helpers\.(fs|sh|json|path|crypto|text)\./],
    shell: [/\b(fs|sh|json|path|crypto)\.[a-z_]+\(/, /helpers\.fs\./],
    python: [],
    js: [/(^|[^.\w])fs\.read_file/],
    julia: [/PolyreplHelpers\./, /text\.peek/],
    sbcl: [/read_file/, /text\.peek/],
};
describe("RF-HLP-CARD-01: the card lists all 13 canonical helpers in the backend's callable spelling", () => {
    it.each(CATALOG_LANGUAGES)("%s", (lang) => {
        const card = helperCard(lang);
        for (const h of HELPER_CATALOG) {
            const sym = callableSymbol(h.pack, h.name, lang);
            expect(sym, `${h.pack}.${h.name}`).toBeTruthy();
            expect(card, `${lang} card misses ${sym}`).toContain(sym);
        }
    });
    it("callable spelling per backend matches how the REPL exposes the packs", () => {
        expect(callableSymbol("fs", "read_file", "lua")).toBe("fs.read_file");
        expect(callableSymbol("fs", "read_file", "python")).toBe("helpers.fs.read_file");
        expect(callableSymbol("fs", "read_file", "js")).toBe("helpers.fs.read_file");
        expect(callableSymbol("fs", "read_file", "julia")).toBe("helpers.fs.read_file");
        expect(callableSymbol("fs", "read_file", "sbcl")).toBe("helpers.fs.read-file");
        expect(callableSymbol("fs", "read_file", "shell")).toBe("fs_read_file");
        expect(callableSymbol("fs", "nope", "lua")).toBeUndefined();
    });
});
describe("RF-HLP-CARD-02: each entry states the declared return shape", () => {
    it.each(CATALOG_LANGUAGES.filter((l) => l !== "shell"))("%s", (lang) => {
        const card = helperCard(lang);
        for (const h of HELPER_CATALOG) {
            const sym = callableSymbol(h.pack, h.name, lang);
            const line = card.split(/[;\n]/).find((seg) => seg.includes(sym + "(") || seg.includes(sym + " ") || seg.includes(sym + ")"));
            expect(line, `${lang}: no entry for ${sym}`).toBeDefined();
            const shape = h.pack === "sh" && h.name === "run" ? "(stdout, exit_code)" : SHAPE_TEXT[returnsFor(h.pack, h.name, lang)];
            expect(line, `${lang} ${sym}`).toContain(shape);
        }
    });
    it("shell states the stdout + exit-status convention instead of tuples", () => {
        const card = helperCard("shell");
        expect(card).toMatch(/stdout/);
        expect(card).toMatch(/exit (status|code)/);
        expect(card).not.toContain("(value, err)");
    });
});
describe("RF-HLP-CARD-03: the card never advertises a spelling that does not resolve", () => {
    it.each(CATALOG_LANGUAGES)("%s", (lang) => {
        const card = helperCard(lang);
        for (const bad of NEVER[lang])
            expect(card, `${lang} card contains ${bad}`).not.toMatch(bad);
    });
});
describe("RF-HLP-CARD-04: discovery calls are written in the backend's syntax", () => {
    it.each([
        ["lua", "helpers.search('", "helpers.help('"],
        ["python", "helpers.search('", "helpers.help('"],
        ["js", "helpers.search('", "helpers.help('"],
        ["julia", 'helpers.search("', 'helpers.help("'],
        ["sbcl", '(helpers.search "', '(helpers.help "'],
        ["shell", "helpers.search ", "helpers.help "],
    ])("%s", (lang, search, help) => {
        const card = helperCard(lang);
        expect(card).toContain(search);
        expect(card).toContain(help);
    });
});
describe("RF-HLP-CARD-05: print-gating extra (text.peek) appears only where it exists", () => {
    it.each(CATALOG_LANGUAGES)("%s", (lang) => {
        const has = lang === "lua" || lang === "python" || lang === "js";
        expect(helperCard(lang).includes("text.peek"), lang).toBe(has);
    });
});
describe("RNF-HLP-CARD-06: the card is cheap enough to ride in the prompt on every turn", () => {
    it.each(CATALOG_LANGUAGES)("%s card stays under 1400 characters and names polyrepl", (lang) => {
        const card = helperCard(lang);
        expect(card.length).toBeLessThanOrEqual(1400);
        expect(card).toMatch(/\bpolyrepl\b/);
    });
});
describe("RF-HLP-CARD-07: the polyrepl tool guideline carries the card of the ACTIVE backend", () => {
    const originalCwd = process.cwd();
    let tmp = "";
    afterEach(() => {
        process.chdir(originalCwd);
        if (tmp)
            fs.rmSync(tmp, { recursive: true, force: true });
    });
    it.each([
        ["lua", "lua"],
        ["shell", "shell"],
        ["lisp", "sbcl"],
        ["julia", "julia"],
        ["python", "python"],
        ["js", "js"],
    ])("hint %s renders the %s card, and switching re-renders on the next read", async (hint, cardLang) => {
        tmp = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-card-"));
        process.chdir(tmp);
        const { polyreplTool, rememberLanguage } = await import("../../../src/tools/polyrepl.js");
        rememberLanguage(hint, tmp);
        const text = polyreplTool.promptGuidelines.join("\n");
        expect(text).toContain(helperCard(cardLang));
        const other = hint === "shell" ? "lua" : "shell";
        rememberLanguage(other, tmp);
        const after = polyreplTool.promptGuidelines.join("\n");
        expect(after).toContain(helperCard(other));
        expect(after).not.toContain(helperCard(cardLang));
    });
});
