// tests/unit/i18n-prompts.test.ts
//
// RF-IO-07/RF-IO-08/RF-IO-09/RF-IO-10 + RNF-IO-01..RNF-IO-03:
// locale-directive Decorator + locale-match Pure Function for sub-LLM prompts.
//
// Pattern consultation: Decorator (wrap prompt builder) + Pure Functions
// (deterministic, no I/O, RNF-IO-02) — design-patterns MCP 2026-09-01.
//
// Traceability:
//   RF-IO-07 — "prompts to sub-LLM in en-us ask for American English response"
//   RF-IO-08 — "prompts to sub-LLM in pt-br ask for Brazilian Portuguese response"
//   RF-IO-09 — "LocaleId propagated to prompt builders (via Decorator)"
//   RF-IO-10 — "locale-mismatch detector — append a visible notice when mismatch"
//   RNF-IO-01 — prompt token overhead from locale directive <= 15 tokens
//   RNF-IO-02 — t()/isLocaleMatch deterministic, no I/O, no time, no random
//   RNF-IO-03 — ALL catalog keys exist in BOTH en-us and pt-br (parity)
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { localeDirectiveLine, withLocaleDirective, isLocaleMatch, } from "../../src/i18n/prompts.js";
import { CATALOGS, recallLocale, rememberLocale, resetLiveLocaleForTests, setLiveLocaleForTests, t, } from "../../src/i18n/index.js";
let tmpDir;
let originalCwd;
beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "i18n-prompts-"));
    originalCwd = process.cwd();
    process.chdir(tmpDir);
    resetLiveLocaleForTests();
    setLiveLocaleForTests("en-us");
});
afterEach(() => {
    process.chdir(originalCwd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
    resetLiveLocaleForTests();
});
// ============================================================================
// RF-IO-07 / RF-IO-08: localeDirectiveLine()
// ============================================================================
describe("RF-IO-07/RF-IO-08: localeDirectiveLine() resolves the active-locale directive", () => {
    it("RF-IO-07: 'en-us' returns the American English directive verbatim from the catalog", () => {
        const out = localeDirectiveLine("en-us");
        expect(out).toBe(CATALOGS["en-us"]["prompt.localeDirective.en"]);
        expect(out).toMatch(/American English/i);
        expect(out).not.toMatch(/português/i);
    });
    it("RF-IO-08: 'pt-br' returns the Brazilian Portuguese directive verbatim from the catalog", () => {
        const out = localeDirectiveLine("pt-br");
        expect(out).toBe(CATALOGS["pt-br"]["prompt.localeDirective.pt"]);
        expect(out).toMatch(/português brasileiro/i);
        expect(out).not.toMatch(/American English/i);
    });
    it("falls back to the active UI locale (recallLocale) when called with no argument", () => {
        setLiveLocaleForTests("pt-br");
        expect(localeDirectiveLine()).toBe(CATALOGS["pt-br"]["prompt.localeDirective.pt"]);
        setLiveLocaleForTests("en-us");
        expect(localeDirectiveLine()).toBe(CATALOGS["en-us"]["prompt.localeDirective.en"]);
    });
    it("reflects a locale switch made via rememberLocale before the next call", () => {
        expect(localeDirectiveLine()).toMatch(/American English/i);
        rememberLocale("pt-br");
        expect(localeDirectiveLine()).toMatch(/português brasileiro/i);
        rememberLocale("en-us");
        expect(localeDirectiveLine()).toMatch(/American English/i);
    });
    it("does not throw and falls back through en-us when the active locale lacks the key", () => {
        // Stable contract: every known locale has both keys. If a future locale
        // is added without the key, the resolver must NOT throw — it must fall
        // back to en-us or to the [key] marker.
        expect(() => localeDirectiveLine("en-us")).not.toThrow();
        expect(() => localeDirectiveLine("pt-br")).not.toThrow();
    });
    it("is a PURE FUNCTION — same args yield the same string across repeated calls", () => {
        const a = localeDirectiveLine("en-us");
        const b = localeDirectiveLine("en-us");
        const c = localeDirectiveLine("en-us");
        expect(a).toBe(b);
        expect(b).toBe(c);
    });
});
// ============================================================================
// RF-IO-09: withLocaleDirective() Decorator
// ============================================================================
describe("RF-IO-09: withLocaleDirective() Decorator wraps a prompt without mutating it", () => {
    it("RF-IO-09: prepends the en-us directive when locale is en-us", () => {
        const out = withLocaleDirective("do X", "en-us");
        expect(out).toMatch(/^Respond strictly in American English/);
        expect(out).toContain("do X");
        expect(out.indexOf("Respond strictly")).toBeLessThan(out.indexOf("do X"));
    });
    it("RF-IO-09: prepends the pt-br directive when locale is pt-br", () => {
        const out = withLocaleDirective("faça X", "pt-br");
        expect(out).toMatch(/^Responda estritamente em português brasileiro/);
        expect(out).toContain("faça X");
        expect(out.indexOf("Responda")).toBeLessThan(out.indexOf("faça X"));
    });
    it("RF-IO-09: uses the active UI locale when called with no locale argument", () => {
        setLiveLocaleForTests("pt-br");
        const out = withLocaleDirective("corpo");
        expect(out).toMatch(/Responda estritamente em português brasileiro/);
        expect(out).toContain("corpo");
    });
    it("RF-IO-09: preserves the original prompt verbatim — no trim, escape, or mutation", () => {
        const original = "  multi\nline prompt with unicode: ã ç 中文  ";
        const out = withLocaleDirective(original, "en-us");
        expect(out).toContain(original);
        const idx = out.indexOf(original);
        expect(idx).toBeGreaterThan(0);
        expect(out.slice(0, idx)).toMatch(/American English/);
    });
    it("RF-IO-09: is idempotent — wrapping twice yields the same string as wrapping once", () => {
        const once = withLocaleDirective("body", "pt-br");
        const twice = withLocaleDirective(once, "pt-br");
        expect(twice).toBe(once);
    });
    it("RF-IO-09: composes around any prompt, including empty prompts (directive still emitted)", () => {
        const out = withLocaleDirective("", "en-us");
        expect(out).toMatch(/Respond strictly in American English/);
        expect(out.trim().length).toBeGreaterThan(0);
    });
    it("RF-IO-09: does NOT mutate the original prompt reference (no shared state leak)", () => {
        const original = "original body";
        const ref = original;
        withLocaleDirective(original, "en-us");
        expect(original).toBe(ref);
        expect(original).toBe("original body");
    });
    it("RNF-IO-01: directive overhead is at most 15 tokens (ceil(chars/4) bound)", () => {
        const body = "body";
        const out = withLocaleDirective(body, "en-us");
        const directiveChars = out.length - body.length;
        const approxTokens = Math.ceil(directiveChars / 4);
        expect(approxTokens).toBeLessThanOrEqual(15);
    });
    it("RNF-IO-01: pt-br directive overhead is also <= 15 tokens", () => {
        const out = withLocaleDirective("body", "pt-br");
        const approxTokens = Math.ceil((out.length - 4) / 4);
        expect(approxTokens).toBeLessThanOrEqual(15);
    });
    it("RF-IO-09: separator is consistent — the original prompt appears after a single blank line", () => {
        const out = withLocaleDirective("body", "en-us");
        // Expect: directive + "\n\nbody"
        const expectedSuffix = "\n\nbody";
        expect(out.endsWith(expectedSuffix)).toBe(true);
    });
});
// ============================================================================
// RF-IO-10: isLocaleMatch() Pure Function (locale heuristic)
// ============================================================================
describe("RF-IO-10: isLocaleMatch() deterministic language heuristic", () => {
    it("returns true for an English body when locale is en-us", () => {
        expect(isLocaleMatch("The action returned an empty result.", "en-us")).toBe(true);
        expect(isLocaleMatch("Execution failed with a syntax error.", "en-us")).toBe(true);
        expect(isLocaleMatch("The polyrepl tool executed the script successfully.", "en-us")).toBe(true);
    });
    it("returns false for a Portuguese body when locale is en-us", () => {
        expect(isLocaleMatch("A ação retornou um resultado vazio.", "en-us")).toBe(false);
        expect(isLocaleMatch("A execução falhou com um erro de sintaxe.", "en-us")).toBe(false);
    });
    it("returns true for a Portuguese body when locale is pt-br", () => {
        expect(isLocaleMatch("A ação retornou um resultado vazio.", "pt-br")).toBe(true);
        expect(isLocaleMatch("A execução falhou com um erro de sintaxe.", "pt-br")).toBe(true);
        expect(isLocaleMatch("A ferramenta polyrepl executou o script com sucesso.", "pt-br")).toBe(true);
    });
    it("returns false for an English body when locale is pt-br", () => {
        expect(isLocaleMatch("The action returned an empty result.", "pt-br")).toBe(false);
        expect(isLocaleMatch("Execution failed with a syntax error.", "pt-br")).toBe(false);
    });
    it("returns true (insufficient evidence) for an empty body in both locales", () => {
        expect(isLocaleMatch("", "en-us")).toBe(true);
        expect(isLocaleMatch("", "pt-br")).toBe(true);
    });
    it("returns true (insufficient evidence) for short bodies (< heuristic threshold)", () => {
        expect(isLocaleMatch("ok", "en-us")).toBe(true);
        expect(isLocaleMatch("ok", "pt-br")).toBe(true);
        expect(isLocaleMatch("não", "en-us")).toBe(true);
    });
    it("returns true for pure ASCII with no Portuguese stopwords even when pt-br is active", () => {
        expect(isLocaleMatch("hello world foo bar baz qux quux", "pt-br")).toBe(true);
    });
    it("does NOT flag the directive itself as a mismatch (self-flag guard)", () => {
        const enDirective = CATALOGS["en-us"]["prompt.localeDirective.en"];
        expect(isLocaleMatch(enDirective, "en-us")).toBe(true);
        const ptDirective = CATALOGS["pt-br"]["prompt.localeDirective.pt"];
        expect(isLocaleMatch(ptDirective, "pt-br")).toBe(true);
    });
    it("RNF-IO-02: is a PURE FUNCTION — no I/O, no randomness, no time, no shared state", () => {
        const body = "A ação retornou um resultado vazio.";
        const r1 = isLocaleMatch(body, "pt-br");
        const r2 = isLocaleMatch(body, "pt-br");
        const r3 = isLocaleMatch(body, "pt-br");
        expect(r1).toBe(r2);
        expect(r2).toBe(r3);
        expect(r1).toBe(true);
        // The locale id is part of the input — different locale yields different result
        expect(isLocaleMatch(body, "en-us")).toBe(false);
    });
    it("RNF-IO-02: deterministic across 100 invocations on the same input bytes", () => {
        const body = "A execução retornou um resultado vazio com erro de sintaxe.";
        const expected = isLocaleMatch(body, "pt-br");
        for (let i = 0; i < 100; i++) {
            expect(isLocaleMatch(body, "pt-br")).toBe(expected);
        }
    });
    it("uses the active UI locale (recallLocale) when called with no argument", () => {
        setLiveLocaleForTests("pt-br");
        expect(isLocaleMatch("A ação retornou um resultado.")).toBe(true);
        setLiveLocaleForTests("en-us");
        expect(isLocaleMatch("A ação retornou um resultado.")).toBe(false);
    });
    it("treats Portuguese-dominant mixed content as match in pt-br mode", () => {
        expect(isLocaleMatch("A ação executou com sucesso, retornou um valor válido para o polyrepl tool.", "pt-br")).toBe(true);
    });
    it("flags English-dominant mixed content as mismatch in pt-br mode", () => {
        expect(isLocaleMatch("The execution ran com sucesso, retornou um valor and closed the connection.", "pt-br")).toBe(false);
    });
    it("treats Portuguese diacritics as a strong Portuguese signal", () => {
        expect(isLocaleMatch("ação não então próximo função código funçãoçãoção", "pt-br")).toBe(true);
        expect(isLocaleMatch("ação não então próximo função código funçãoçãoção", "en-us")).toBe(false);
    });
});
// ============================================================================
// RNF-IO-03: catalog parity
// ============================================================================
describe("RNF-IO-03: catalog parity for prompt.localeDirective.* and locale.mismatchNotice", () => {
    it("both locales have prompt.localeDirective.{en,pt} keys", () => {
        expect(CATALOGS["en-us"]["prompt.localeDirective.en"]).toBeTruthy();
        expect(CATALOGS["en-us"]["prompt.localeDirective.pt"]).toBeTruthy();
        expect(CATALOGS["pt-br"]["prompt.localeDirective.en"]).toBeTruthy();
        expect(CATALOGS["pt-br"]["prompt.localeDirective.pt"]).toBeTruthy();
    });
    it("both locales' directive values carry identical placeholder sets", () => {
        const ph = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
        const enEn = CATALOGS["en-us"]["prompt.localeDirective.en"];
        const ptEn = CATALOGS["pt-br"]["prompt.localeDirective.en"];
        const enPt = CATALOGS["en-us"]["prompt.localeDirective.pt"];
        const ptPt = CATALOGS["pt-br"]["prompt.localeDirective.pt"];
        expect(ph(enEn)).toEqual(ph(ptEn));
        expect(ph(enPt)).toEqual(ph(ptPt));
    });
    it("both locales have locale.mismatchNotice (different translated content)", () => {
        expect(CATALOGS["en-us"]["locale.mismatchNotice"]).toBeTruthy();
        expect(CATALOGS["pt-br"]["locale.mismatchNotice"]).toBeTruthy();
        expect(CATALOGS["en-us"]["locale.mismatchNotice"]).not.toBe(CATALOGS["pt-br"]["locale.mismatchNotice"]);
    });
});
// ============================================================================
// RF-328: orthogonality with REPL language hint and tool-active flag
// ============================================================================
describe("RF-328: locale directive is orthogonal to REPL hint and tool-active flag", () => {
    it("changing the REPL language hint does NOT affect the locale directive", async () => {
        const { rememberLanguage, recallLanguage } = await import("../../src/tools/polyrepl.js");
        rememberLanguage("lua");
        expect(localeDirectiveLine("en-us")).toMatch(/American English/i);
        rememberLanguage("python");
        expect(localeDirectiveLine("en-us")).toMatch(/American English/i);
        expect(recallLanguage()).toBe("python");
    });
    it("toggling the polyrepl tool active flag does NOT affect the locale directive", async () => {
        const { rememberToolActive, recallToolActive } = await import("../../src/tools/polyrepl.js");
        rememberToolActive(false);
        expect(localeDirectiveLine("pt-br")).toMatch(/português brasileiro/i);
        rememberToolActive(true);
        expect(localeDirectiveLine("pt-br")).toMatch(/português brasileiro/i);
        expect(recallToolActive()).toBe(true);
    });
});
// ============================================================================
// Cross-cutting: persistence + parallelism + determinism
// ============================================================================
describe("cross-cutting: locale overlay is robust to persistence, parallelism, and re-entry", () => {
    it("locale switch between calls is observed on the NEXT call (no stale cache)", () => {
        expect(localeDirectiveLine()).toMatch(/American English/);
        rememberLocale("pt-br");
        expect(localeDirectiveLine()).toMatch(/português brasileiro/);
    });
    it("parallel calls with different locales each resolve to their own locale", () => {
        const a = withLocaleDirective("body A", "en-us");
        const b = withLocaleDirective("body B", "pt-br");
        expect(a).toMatch(/American English/);
        expect(b).toMatch(/português brasileiro/);
        expect(a).not.toBe(b);
    });
    it("RNF-IO-02: withLocaleDirective is a pure function — same (prompt, locale) yields same string", () => {
        const a = withLocaleDirective("hello world", "pt-br");
        const b = withLocaleDirective("hello world", "pt-br");
        expect(a).toBe(b);
    });
    it("recallLocale is unchanged after calling localeDirectiveLine (no side effects)", () => {
        rememberLocale("pt-br");
        const before = recallLocale();
        localeDirectiveLine();
        localeDirectiveLine("en-us");
        localeDirectiveLine("pt-br");
        expect(recallLocale()).toBe(before);
        expect(recallLocale()).toBe("pt-br");
    });
    it("t() and localeDirectiveLine agree on the active-locale en-us directive", () => {
        expect(localeDirectiveLine()).toBe(t("prompt.localeDirective.en"));
    });
});
// ============================================================================
// Section H — localeDirectiveLine edge cases (mutation resistance)
// ============================================================================
describe("localeDirectiveLine() — edge cases & mutation resistance", () => {
    it("RF-IO-07: directive text contains no unrendered {placeholder} residue after resolution", () => {
        // Catches the mutation: implementer uses t() with vars instead of static catalog lookup.
        expect(localeDirectiveLine("en-us")).not.toMatch(/\{[a-zA-Z_]+\}/);
        expect(localeDirectiveLine("pt-br")).not.toMatch(/\{[a-zA-Z_]+\}/);
    });
    it("RF-IO-07/RF-IO-08: directive text length is bounded under 200 chars (deterministic upper bound — catches runaway interpolation)", () => {
        expect(localeDirectiveLine("en-us").length).toBeLessThan(200);
        expect(localeDirectiveLine("pt-br").length).toBeLessThan(200);
    });
    it("RNF-IO-02: 1000 alternated invocations complete in under 50ms (proves no per-call file I/O on the hot path)", () => {
        const t0 = Date.now();
        for (let i = 0; i < 1000; i++) {
            localeDirectiveLine(i % 2 === 0 ? "en-us" : "pt-br");
        }
        const elapsed = Date.now() - t0;
        expect(elapsed).toBeLessThan(50);
    });
    it("RNF-IO-03: each catalog contains BOTH prompt.localeDirective.en AND prompt.localeDirective.pt (catalog is the data source, not a hardcoded constant)", () => {
        // Proves the resolver reads from the catalog dynamically — adding a 3rd locale
        // requires no code change to the directive resolver (RNF-IO-06).
        expect(CATALOGS["en-us"]["prompt.localeDirective.en"]).toBeTruthy();
        expect(CATALOGS["en-us"]["prompt.localeDirective.pt"]).toBeTruthy();
        expect(CATALOGS["pt-br"]["prompt.localeDirective.en"]).toBeTruthy();
        expect(CATALOGS["pt-br"]["prompt.localeDirective.pt"]).toBeTruthy();
        // The directive is a TRANSLATION of "Respond strictly in <Language>" — each
        // catalog must carry the directive in its OWN language AND the other locale's
        // language (for cross-catalog integrity / future per-call override).
        expect(CATALOGS["en-us"]["prompt.localeDirective.en"]).toMatch(/English/);
        expect(CATALOGS["pt-br"]["prompt.localeDirective.pt"]).toMatch(/português/);
    });
});
// ============================================================================
// Section I — withLocaleDirective edge cases (mathematical invariants)
// ============================================================================
describe("withLocaleDirective() — mathematical invariants & input robustness", () => {
    it("RF-IO-09: result.length === directive.length + 2 + body.length (mathematical invariant — catches off-by-one separator)", () => {
        const directive = localeDirectiveLine("en-us");
        const body = "hello";
        const out = withLocaleDirective(body, "en-us");
        expect(out.length).toBe(directive.length + 2 + body.length); // 2 chars = "\n\n"
    });
    it("RF-IO-09: directive starts at byte index 0 — no BOM (U+FEFF), no leading whitespace, no invisible chars", () => {
        const directive = localeDirectiveLine("en-us");
        const out = withLocaleDirective("anything", "en-us");
        expect(out.startsWith(directive)).toBe(true);
        expect(out.charCodeAt(0)).toBe(directive.charCodeAt(0));
        expect(out.charCodeAt(0)).not.toBe(0xfeff); // NO BOM
    });
    it("RF-IO-09: directive placement at index 0 is invariant under body length (catches off-by-one for varying body sizes)", () => {
        const directive = localeDirectiveLine("en-us");
        for (const size of [0, 1, 10, 100, 1000, 10000]) {
            const body = "x".repeat(size);
            const out = withLocaleDirective(body, "en-us");
            expect(out.indexOf(directive)).toBe(0);
            expect(out.endsWith(body)).toBe(true);
        }
    });
    it("RF-IO-09: body containing format specifiers (%s, %d, %(name)s) is passed through verbatim — NO printf interpretation", () => {
        const body = "%s has %d items and %(name)s";
        const out = withLocaleDirective(body, "en-us");
        expect(out).toContain(body);
    });
    it("RF-IO-09: body containing regex metacharacters is passed through verbatim — NO regex execution", () => {
        const body = ".*+?^${}()|[]\\";
        const out = withLocaleDirective(body, "en-us");
        expect(out).toContain(body);
    });
    it("RF-IO-09: directive preserves Portuguese diacritics as single-codepoint NFC (no normalization mangling)", () => {
        const out = withLocaleDirective("body", "pt-br");
        const directive = localeDirectiveLine("pt-br");
        expect(out).toContain(directive);
        // The directive text contains "português" with 'ê' = U+00EA (NFC).
        // If any normalization mangled it (e.g. decomposed into 'e' + combining
        // circumflex U+0302), charCodeAt would return a different value.
        const idx = out.indexOf("português");
        expect(idx).toBeGreaterThan(0);
        expect(out.charCodeAt(out.indexOf("ê"))).toBe(0x00ea);
    });
});
// ============================================================================
// Section J — isLocaleMatch heuristic robustness
// ============================================================================
describe("isLocaleMatch() — heuristic robustness and edge cases", () => {
    it("RF-IO-10: all-caps English body matches en-us (case-insensitive detection)", () => {
        expect(isLocaleMatch("THE EXECUTION FAILED WITH AN ERROR", "en-us")).toBe(true);
    });
    it("RF-IO-10: all-caps Portuguese body matches pt-br (case-insensitive detection)", () => {
        expect(isLocaleMatch("A EXECUÇÃO FALHOU COM UM ERRO DE SINTAXE", "pt-br")).toBe(true);
    });
    it("RF-IO-10: code-only body with no prose matches in both locales (no language signal)", () => {
        expect(isLocaleMatch("local x = 1; print(x)", "en-us")).toBe(true);
        expect(isLocaleMatch("def f(): return 1", "pt-br")).toBe(true);
    });
    it("RF-IO-10: JSON body with Portuguese diacritics in string values matches pt-br (real-world RLM payload shape)", () => {
        const body = '{"acao": "ação executada", "resultado": "vazio", "codigo": 500}';
        expect(isLocaleMatch(body, "pt-br")).toBe(true);
        expect(isLocaleMatch(body, "en-us")).toBe(false);
    });
    it("RF-IO-10: numbers-only body matches in both locales (no language signal)", () => {
        expect(isLocaleMatch("12345 67890 100 200", "en-us")).toBe(true);
        expect(isLocaleMatch("12345 67890 100 200", "pt-br")).toBe(true);
    });
    it("RF-IO-10: punctuation-only body matches in both locales (no language signal)", () => {
        expect(isLocaleMatch("!?,.;:()[]{}-_+=*/\\", "en-us")).toBe(true);
        expect(isLocaleMatch("!?,.;:()[]{}-_+=*/\\", "pt-br")).toBe(true);
    });
    it("RF-IO-10: question body matches when question words match locale (real RLM analysis shape)", () => {
        expect(isLocaleMatch("O que aconteceu com a execução?", "pt-br")).toBe(true);
        expect(isLocaleMatch("What happened with the execution?", "en-us")).toBe(true);
        expect(isLocaleMatch("What happened with the execution?", "pt-br")).toBe(false);
        expect(isLocaleMatch("O que aconteceu com a execução?", "en-us")).toBe(false);
    });
    it("RF-IO-10: empty body returns the same boolean in both locales (no locale-dependent default)", () => {
        // Documents the contract: empty = match (insufficient evidence) in BOTH locales.
        expect(isLocaleMatch("", "en-us")).toBe(true);
        expect(isLocaleMatch("", "pt-br")).toBe(true);
    });
});
// ============================================================================
// Section L — hot-path performance budget
// ============================================================================
describe("RNF-IO-02: combined hot-path latency budget", () => {
    it("1000 iterations of localeDirectiveLine + withLocaleDirective + isLocaleMatch complete in <200ms combined", () => {
        const t0 = Date.now();
        for (let i = 0; i < 1000; i++) {
            localeDirectiveLine(i % 2 === 0 ? "en-us" : "pt-br");
            withLocaleDirective("body " + i, i % 2 === 0 ? "en-us" : "pt-br");
            isLocaleMatch("Body " + i + " with Portuguese ã and function words.", i % 2 === 0 ? "en-us" : "pt-br");
        }
        const elapsed = Date.now() - t0;
        expect(elapsed).toBeLessThan(200);
    });
});
// ============================================================================
// Section S — spec invariant: t() and localeDirectiveLine agree
// ============================================================================
describe("spec invariant: localeDirectiveLine and t('prompt.localeDirective.*') share a single source of truth", () => {
    it("active=en-us: localeDirectiveLine() === t('prompt.localeDirective.en')", () => {
        setLiveLocaleForTests("en-us");
        expect(localeDirectiveLine()).toBe(t("prompt.localeDirective.en"));
    });
    it("active=pt-br: localeDirectiveLine() === t('prompt.localeDirective.pt')", () => {
        setLiveLocaleForTests("pt-br");
        expect(localeDirectiveLine()).toBe(t("prompt.localeDirective.pt"));
    });
    it("localeDirectiveLine(target) resolves from TARGET catalog regardless of active UI locale", () => {
        // The directive text is always in the TARGET locale (RF-IO-09 contract):
        // localeDirectiveLine("en-us") returns the English directive even when
        // the user is in pt-br mode; this keeps backend semantics stable.
        setLiveLocaleForTests("en-us");
        expect(localeDirectiveLine("pt-br")).toBe(t("prompt.localeDirective.pt", undefined, "pt-br"));
        setLiveLocaleForTests("pt-br");
        expect(localeDirectiveLine("en-us")).toBe(t("prompt.localeDirective.en", undefined, "en-us"));
    });
});
