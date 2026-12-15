// tests/unit/envelope-collapsed-locale.test.ts
//
// RF-IO-15.8 (fix plan 2026-11-11-A, Passo 5; user report "pt-br -> en-us still shows
// [CONTEXTO] collapsed"): the collapsed preview and the envelope headers follow the
// CURRENT persisted UI locale. Root cause: the per-root locale cache won forever over
// `.agent/polyrepl-state.json`, so (D1) a switch recorded under a different spelling of
// the same root (panel `projectRoot` vs `process.cwd()`: trailing slash, symlink) or
// (D2) a switch made by ANOTHER process never reached the renderer.
//
// Real filesystem, real envelope builder, real collapse path; no mocks.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildCollapsedPreview, buildEnvelope } from "../../src/repl/envelope.js";
import { recallLocale, rememberLocale, resetLiveLocaleForTests, setLiveLocaleForTests, } from "../../src/i18n/index.js";
const INPUT = {
    env: { lang: "js", node: "26", rep: "r", polyrepl: "1" },
    stateKeys: ["a"],
    agentVersion: 1,
    input: "x",
    output: "y",
    context: "The turn listed the project files.",
};
let root = "";
let originalCwd = "";
function statePath(r = root) {
    return path.join(r, ".agent", "polyrepl-state.json");
}
/** Another process (a second pi session) persisting a locale: write + distinct mtime. */
function externalWrite(locale, bump) {
    const p = statePath();
    const existing = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : {};
    existing.__polyrepl_ui_locale__ = locale;
    fs.writeFileSync(p, JSON.stringify(existing));
    const t = new Date(Date.now() + bump * 1000);
    fs.utimesSync(p, t, t);
}
function collapsedHeader() {
    return buildCollapsedPreview(buildEnvelope(INPUT), "js").split("\n")[0];
}
beforeEach(() => {
    originalCwd = process.cwd();
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "loc-collapse-")));
    process.chdir(root);
    resetLiveLocaleForTests();
});
afterEach(() => {
    process.chdir(originalCwd);
    resetLiveLocaleForTests();
    setLiveLocaleForTests("en-us");
    fs.rmSync(root, { recursive: true, force: true });
});
describe("RF-IO-15.8 (D2): a switch persisted by another process reaches the renderer", () => {
    it("RF-IO-15.8: pt-br captured, then another process persists en-us -> collapsed header is [CONTEXT] (and back)", () => {
        rememberLocale("pt-br");
        expect(collapsedHeader()).toBe("## [CONTEXTO]");
        externalWrite("en-us", 5);
        expect(recallLocale()).toBe("en-us");
        expect(collapsedHeader()).toBe("## [CONTEXT]");
        expect(buildEnvelope(INPUT)).toContain("## [OUTPUT]");
        externalWrite("pt-br", 10);
        expect(collapsedHeader()).toBe("## [CONTEXTO]");
        expect(buildEnvelope(INPUT)).toContain("## [SAÍDA]");
    });
});
describe("RF-IO-15.8 (D1): one root, two spellings — the switch is never shadowed by a stale entry", () => {
    it("RF-IO-15.8: a switch recorded under the trailing-slash spelling of the cwd updates the cwd renderer", () => {
        rememberLocale("pt-br"); // keyed by process.cwd()
        expect(collapsedHeader()).toBe("## [CONTEXTO]");
        rememberLocale("en-us", root + path.sep); // the panel's projectRoot spelling
        expect(recallLocale()).toBe("en-us");
        expect(collapsedHeader()).toBe("## [CONTEXT]");
    });
    it("RF-IO-15.8: a switch recorded through a SYMLINK to the project root updates the cwd renderer", () => {
        const link = path.join(os.tmpdir(), `loc-link-${process.pid}-${Date.now()}`);
        fs.symlinkSync(root, link);
        try {
            rememberLocale("pt-br");
            expect(collapsedHeader()).toBe("## [CONTEXTO]");
            // ensure the write after the first one carries a distinct mtime on coarse clocks
            const before = fs.statSync(statePath()).mtimeMs;
            rememberLocale("en-us", link);
            if (fs.statSync(statePath()).mtimeMs === before) {
                const t = new Date(Date.now() + 3000);
                fs.utimesSync(statePath(), t, t);
            }
            expect(collapsedHeader()).toBe("## [CONTEXT]");
        }
        finally {
            fs.rmSync(link, { force: true });
        }
    });
});
describe("RF-IO-15.8: cache invariants that keep the fix safe (sentinels)", () => {
    it("RF-IO-15.8: a locale pinned by the test harness (no disk write) survives unrelated state-file writes", () => {
        fs.mkdirSync(path.join(root, ".agent"), { recursive: true });
        fs.writeFileSync(statePath(), JSON.stringify({ __polyrepl_ui_locale__: "pt-br" }));
        setLiveLocaleForTests("en-us");
        externalWrite("pt-br", 5); // e.g. a sibling key rewritten by another writer
        expect(recallLocale()).toBe("en-us");
    });
    it("RF-IO-15.8: a CORRUPT state file written by another process keeps the last known locale (never silently en-us)", () => {
        rememberLocale("pt-br");
        fs.writeFileSync(statePath(), "{corrupt");
        const t = new Date(Date.now() + 5000);
        fs.utimesSync(statePath(), t, t);
        const warn = console.warn;
        console.warn = () => undefined;
        try {
            expect(recallLocale()).toBe("pt-br");
        }
        finally {
            console.warn = warn;
        }
    });
    it("RNF-08: validated recall stays cheap — 20 000 recalls under 400 ms", () => {
        rememberLocale("pt-br");
        const started = performance.now();
        for (let i = 0; i < 20_000; i += 1)
            recallLocale();
        expect(performance.now() - started).toBeLessThan(400);
    });
});
