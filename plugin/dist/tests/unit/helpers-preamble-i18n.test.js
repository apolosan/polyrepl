// RF-344: [HELPERS] Python preamble teaches the import contract (pre-loaded
// global; `import helpers` safe; packs as direct globals) in the ACTIVE locale.
// The Lua branch is byte-identical to the pre-i18n text (regression guard).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { getHelpersPreamble } from "../../src/repl/session.js";
import { rememberLocale, resetLiveLocaleForTests } from "../../src/i18n/index.js";
let tmpDir;
let originalCwd;
beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-preamble-"));
    originalCwd = process.cwd();
    process.chdir(tmpDir);
    resetLiveLocaleForTests();
});
afterEach(() => {
    process.chdir(originalCwd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
    resetLiveLocaleForTests();
});
describe("RF-344: Python preamble import contract (en-us default)", () => {
    it("RF-344: tells the agent helpers is PRE-LOADED — no import needed", () => {
        const p = getHelpersPreamble("python");
        expect(p).toMatch(/pre-?loaded|already (loaded|available|injected)/i);
        expect(p).toMatch(/no import|without import|import.*not (needed|required)/i);
    });
    it("RF-344: guarantees `import helpers` is safe (never degrades the surface)", () => {
        const p = getHelpersPreamble("python");
        expect(p).toContain("import helpers");
        expect(p).toMatch(/safe|equivalent|harmless/i);
    });
    it("RF-344: mentions packs are also injected as direct globals (fs, sh, state)", () => {
        const p = getHelpersPreamble("python");
        expect(p).toMatch(/direct globals|injected as globals|global namespace/i);
        expect(p).toContain("fs");
        expect(p).toContain("sh");
    });
    it("RF-344: keeps the Python migration mapping line (regression guard)", () => {
        const p = getHelpersPreamble("python");
        expect(p).toContain("open() -> fs.read_file");
        expect(p).toContain("subprocess.run -> sh.run");
    });
    it("RF-344: keeps SOLID/DRY/KISS/YAGNI/SoC/Fail Fast guidance (regression guard)", () => {
        const p = getHelpersPreamble("python");
        for (const token of ["SRP", "OCP", "LSP", "DIP", "ISP", "DRY", "KISS", "YAGNI", "SoC", "Fail Fast"]) {
            expect(p).toContain(token);
        }
    });
});
describe("RF-344: preamble localization", () => {
    it("RF-344: with pt-br active the Python preamble renders in pt-BR", () => {
        rememberLocale("pt-br");
        const p = getHelpersPreamble("python");
        expect(p).toMatch(/auxiliares|ajudantes|prefer/i);
        expect(p).not.toContain("Prefer helpers over raw Python stdlib");
    });
    it("RF-344: an explicit locale arg overrides the active locale for one call", () => {
        rememberLocale("pt-br");
        const en = getHelpersPreamble("python", "en-us");
        expect(en).toContain("Prefer helpers over raw Python stdlib");
    });
});
describe("RF-344: Lua branch byte-identical (no i18n regression)", () => {
    it("RF-344: lua preamble keeps the exact legacy intro and mapping", () => {
        const p = getHelpersPreamble("lua");
        expect(p).toContain("Prefer helpers over raw Lua stdlib -- they save tokens, enforce safety guards, and catch errors early.");
        expect(p).toContain("io.open -> fs.read_file | os.execute -> sh.run | io.write -> fs.write_file | manual concat -> json.encode");
    });
    it("RF-344: default language arg remains lua (backward compat)", () => {
        expect(getHelpersPreamble()).toBe(getHelpersPreamble("lua"));
    });
});
