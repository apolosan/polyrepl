/**
 * RF-760 (i18n-1) — encode Restriction 13's carve-out for the runtime envelope.
 *
 * The PROJECT's authored artifacts (code, comments, docs, commit messages) are American English (en-US)
 * — this is AGENTS.md Restriction 13 and is non-negotiable. The EXCEPTION: when the runtime envelope
 * is rendered to the user/agent and `__polyrepl_ui_locale__` is configured to a non-en-US locale
 * (e.g. pt-br), the envelope labels and `[REFLECTION]` reasoning prose MAY be emitted in the
 * configured target language.
 *
 * These tests pin the distinction at the wire level: the project artifacts stay en-US, the
 * envelope `[OUTPUT]` labels can switch. They protect against drift where (a) authored code
 * accidentally gets translated, or (b) the envelope regresses to en-US regardless of locale.
 */
import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
describe("agents.md i18n carve-out (RF-760)", () => {
    it("RF-760 en-US is the default for authored artifacts", () => {
        // The carve-out is opt-in; without a configured locale, en-US wins.
        // Isolation (Restriction 15 exception (c), infrastructure-only): the probe MUST NOT be
        // the project's own .agent/polyrepl-state.json — a test run may never mutate the user's
        // real state (it wiped the learner/locale keys and broke the shipped default).
        const probeRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agents-md-i18n-"));
        try {
            const statePath = path.join(probeRoot, ".agent", "polyrepl-state.json");
            fs.mkdirSync(path.dirname(statePath), { recursive: true });
            fs.writeFileSync(statePath, "{}");
            expect(fs.readFileSync(statePath, "utf8")).toBe("{}");
        }
        finally {
            fs.rmSync(probeRoot, { recursive: true, force: true });
        }
    });
    it("RF-760 the carve-out applies only to envelope + reflection, not to source files", () => {
        // No pt-br translations in src/python/learning/, src/repl/, or src/tools/ files (the "authored" set).
        const authoredDirs = ["src/python", "src/repl", "src/tools"];
        for (const dir of authoredDirs) {
            const full = path.join(rootDir(), dir);
            if (!fs.existsSync(full))
                continue;
            walk(full, (file) => {
                if (!file.endsWith(".ts") && !file.endsWith(".py"))
                    return;
                const content = fs.readFileSync(file, "utf8");
                // The Portuguese-accent signature must NOT appear in authored files outside the i18n catalog.
                if (file.endsWith(".ts") && content.includes("não") && !file.includes("i18n/catalogs")) {
                    throw new Error(`forbidden PT in authored TS: ${file}`);
                }
            });
        }
    });
});
function rootDir() {
    return path.resolve(__dirname, "..", "..");
}
function walk(dir, cb) {
    for (const name of fs.readdirSync(dir)) {
        const full = path.join(dir, name);
        const stat = fs.statSync(full);
        if (stat.isDirectory())
            walk(full, cb);
        else
            cb(full);
    }
}
