// RF-309: __polyrepl_intelligence_v1__ feature flag — kill switch for the entire
// intelligence layer (L1..L10). The flag defaults to OFF; opt-in via
// rememberIntelligenceV1(true). See docs/EXECUCAO_INTELIGENTE_PYREPL_PLANO.md
// (Section 6 Step 1, Appendix E P-08 / F-A03 / F-K01).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { rememberIntelligenceV1, recallIntelligenceV1, resetLiveIntelligenceV1ForTests, } from "../../../src/tools/polyrepl.js";
describe("intelligence v1 flag (RF-309 + RF-188)", () => {
    let tmpDir;
    beforeEach(() => {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-flag-test-"));
        resetLiveIntelligenceV1ForTests();
    });
    afterEach(() => {
        fs.rmSync(tmpDir, { recursive: true, force: true });
        resetLiveIntelligenceV1ForTests();
    });
    it("RF-309: recallIntelligenceV1() returns false by default when no state file exists", () => {
        // Nominal: fresh project, no .agent/polyrepl-state.json yet
        expect(recallIntelligenceV1(tmpDir)).toBe(false);
    });
    it("RF-309: recallIntelligenceV1() returns false when state file exists but flag key is absent", () => {
        // Variant: legacy state file with only the language hint (RF-99 era)
        const statePath = path.join(tmpDir, ".agent", "polyrepl-state.json");
        fs.mkdirSync(path.dirname(statePath), { recursive: true });
        fs.writeFileSync(statePath, JSON.stringify({ __polyrepl_last_used_language__: "python" }));
        expect(recallIntelligenceV1(tmpDir)).toBe(false);
    });
    it("RF-309: rememberIntelligenceV1(true) then recallIntelligenceV1() returns true (cache write)", () => {
        rememberIntelligenceV1(true, tmpDir);
        expect(recallIntelligenceV1(tmpDir)).toBe(true);
    });
    it("RF-309: rememberIntelligenceV1(false) overrides a prior true (toggle semantics)", () => {
        rememberIntelligenceV1(true, tmpDir);
        rememberIntelligenceV1(false, tmpDir);
        expect(recallIntelligenceV1(tmpDir)).toBe(false);
    });
    it("RF-309: rememberIntelligenceV1 writes the flag to .agent/polyrepl-state.json under __polyrepl_intelligence_v1__", () => {
        rememberIntelligenceV1(true, tmpDir);
        const statePath = path.join(tmpDir, ".agent", "polyrepl-state.json");
        expect(fs.existsSync(statePath)).toBe(true);
        const data = JSON.parse(fs.readFileSync(statePath, "utf8"));
        expect(data["__polyrepl_intelligence_v1__"]).toBe(true);
    });
    it("RF-309: simulated process restart restores the flag from disk (cache cleared, disk wins)", () => {
        rememberIntelligenceV1(true, tmpDir);
        // Clear the in-memory cache to simulate a fresh process
        resetLiveIntelligenceV1ForTests();
        expect(recallIntelligenceV1(tmpDir)).toBe(true);
    });
    it("RF-188: rememberIntelligenceV1 preserves pre-existing __polyrepl_last_used_language__ and __polyrepl_ui_locale__", () => {
        // Pre-seed with both language hint (RF-140) and UI locale (RF-I18N-EXC)
        const statePath = path.join(tmpDir, ".agent", "polyrepl-state.json");
        fs.mkdirSync(path.dirname(statePath), { recursive: true });
        fs.writeFileSync(statePath, JSON.stringify({
            __polyrepl_last_used_language__: "python",
            __polyrepl_ui_locale__: "pt-br",
        }));
        rememberIntelligenceV1(true, tmpDir);
        const data = JSON.parse(fs.readFileSync(statePath, "utf8"));
        expect(data["__polyrepl_intelligence_v1__"]).toBe(true);
        expect(data["__polyrepl_last_used_language__"]).toBe("python");
        expect(data["__polyrepl_ui_locale__"]).toBe("pt-br");
    });
});
