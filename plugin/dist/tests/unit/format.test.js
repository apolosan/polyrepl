import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { annotateTruncation, buildToolText } from "../../src/tools/format.js";
import { rememberLocale, resetLiveLocaleForTests } from "../../src/i18n/index.js";
// F-REPLCORE-05 (test-isolation leak, infrastructure-only fix): the RF-DUMP-ERROR-LOCALE
// battery below calls `rememberLocale(locale)` WITHOUT a root on purpose — `t()` resolves
// the live locale through `recallLocale()` on `process.cwd()`, so a tmp root would not be
// observed and the assertions would stop exercising the locale switch. The price was that
// every run rewrote the repository's PERSISTED locale in `.agent/polyrepl-state.json`.
// Contained here instead: the file is snapshotted before the battery and restored after it.
// NOT ONE ASSERTION CHANGES (exception id c: infrastructure-only, no behavioral change).
const PERSISTED_STATE = path.join(process.cwd(), ".agent", "polyrepl-state.json");
let persistedSnapshot = null;
beforeAll(() => {
    try {
        persistedSnapshot = fs.readFileSync(PERSISTED_STATE, "utf8");
    }
    catch {
        persistedSnapshot = null; // the file did not exist: the battery must not leave one behind
    }
});
afterAll(() => {
    try {
        if (persistedSnapshot === null)
            fs.rmSync(PERSISTED_STATE, { force: true });
        else
            fs.writeFileSync(PERSISTED_STATE, persistedSnapshot);
    }
    catch {
        /* an isolation helper must never fail the battery */
    }
});
// RF-04: print-gating — truncamento 50KB/2000 linhas com anotação de contagens
// e caminho do arquivo completo.
describe("annotateTruncation / buildToolText (RF-04)", () => {
    it("sem truncamento retorna output puro", () => {
        const text = buildToolText({ ok: true, output: "linha1\nlinha2", returns: [] }, null);
        expect(text).toBe("linha1\nlinha2");
    });
    it("retornos de 'return' aparecem como linhas => valor", () => {
        const text = buildToolText({ ok: true, output: "", returns: ["42", "dois"] }, null);
        expect(text).toBe("=> 42\n=> dois");
    });
    it("com truncamento anota contagens e caminho do arquivo completo", () => {
        const text = buildToolText({ ok: true, output: "primeiras...", returns: [] }, {
            truncated: true,
            content: "primeiras...",
            totalLines: 5000,
            outputLines: 2000,
            totalBytes: 120_000,
            outputBytes: 49_000,
        }, "/tmp/pi-full-123.log");
        expect(text).toMatch(/\[Output truncated: 2000 of 5000 lines/);
        expect(text).toMatch(/Full output saved to: \/tmp\/pi-full-123\.log\]/);
    });
    it("erro de turno renderiza bloco [ERROR] com a mensagem original", () => {
        const text = buildToolText({ ok: false, error: 'turn:1: attempt to index nil', output: "" }, null);
        expect(text).toContain("[ERROR]");
        expect(text).toContain("attempt to index nil");
    });
});
describe("annotateTruncation direto", () => {
    it("retorna null quando não truncado", () => {
        expect(annotateTruncation({ truncated: false, content: "x" }, undefined)).toBeNull();
    });
    // ===========================================================================
    // RF-DUMP-ERROR-LOCALE: [DUMP][ERROR] vs [DUMP][ERRO] per active locale.
    // Bug: src/tools/format.ts:51 hardcoded `[ERROR] ${result.error}` literal;
    // the dump.body.errorHeader catalog key was added but never consumed.
    // Fix: import t() from i18n and replace literal with t("dump.body.errorHeader").
    // ===========================================================================
    describe("buildToolText — [DUMP][ERROR] marker per active locale (RF-DUMP-ERROR-LOCALE)", () => {
        it("RF-DUMP-ERROR-LOCALE: en-us locale emits [DUMP][ERROR] prefix on error blocks", () => {
            rememberLocale("en-us");
            try {
                const text = buildToolText({ ok: false, error: "turn:1: attempt to index nil", output: "" }, null);
                expect(text).toContain("[DUMP][ERROR]");
                // Existing substring assertion still holds ([ERROR] is part of [DUMP][ERROR])
                expect(text).toContain("[ERROR]");
                expect(text).not.toContain("[DUMP][ERRO]");
            }
            finally {
                resetLiveLocaleForTests();
            }
        });
        it("RF-DUMP-ERROR-LOCALE: pt-br locale emits [DUMP][ERRO] prefix on error blocks", () => {
            rememberLocale("pt-br");
            try {
                const text = buildToolText({ ok: false, error: "turn:1: erro de runtime", output: "" }, null);
                expect(text).toContain("[DUMP][ERRO]");
                expect(text).not.toContain("[DUMP][ERROR]");
            }
            finally {
                resetLiveLocaleForTests();
            }
        });
        it("RF-DUMP-ERROR-LOCALE: switching locale updates the marker on the very next error buildToolText call", () => {
            rememberLocale("en-us");
            const enText = buildToolText({ ok: false, error: "first error", output: "" }, null);
            expect(enText).toContain("[DUMP][ERROR]");
            rememberLocale("pt-br");
            const ptText = buildToolText({ ok: false, error: "segundo erro", output: "" }, null);
            expect(ptText).toContain("[DUMP][ERRO]");
            expect(ptText).not.toContain("[DUMP][ERROR]");
            resetLiveLocaleForTests();
        });
    });
});
