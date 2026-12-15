// tests/unit/clm/settings.test.ts
// RF-CLM-039: settings persistence (user preferences for CLM).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadSettings, saveSettings, DEFAULT_SETTINGS, } from "../../../src/clm/settings.js";
describe("settings (RF-CLM-039)", () => {
    let tmpDir;
    beforeEach(() => { tmpDir = mkdtempSync(join(tmpdir(), "polyrepl-clm-set-")); });
    afterEach(() => { rmSync(tmpDir, { recursive: true, force: true }); });
    it("RF-CLM-039: DEFAULT_SETTINGS has clmEnabled=true, strictSteering=false", () => {
        expect(DEFAULT_SETTINGS.clmEnabled).toBe(true);
        expect(DEFAULT_SETTINGS.strictSteering).toBe(false);
    });
    it("RF-CLM-039: loadSettings returns defaults when no file exists", () => {
        const s = loadSettings(tmpDir);
        expect(s.clmEnabled).toBe(true);
    });
    it("RF-CLM-039: saveSettings writes JSON to <baseDir>/settings.json", () => {
        const path = saveSettings({ ...DEFAULT_SETTINGS, strictSteering: true }, tmpDir);
        expect(path).toContain("settings.json");
    });
    it("RF-CLM-039: loadSettings returns saved settings after save", () => {
        saveSettings({ ...DEFAULT_SETTINGS, strictSteering: true, annotationBaseDir: "/custom" }, tmpDir);
        const loaded = loadSettings(tmpDir);
        expect(loaded.strictSteering).toBe(true);
        expect(loaded.annotationBaseDir).toBe("/custom");
    });
    it("RF-CLM-039: loadSettings returns defaults when JSON is corrupted", () => {
        const fs2 = require("node:fs");
        fs2.writeFileSync(join(tmpDir, "settings.json"), "not valid json");
        const s = loadSettings(tmpDir);
        expect(s).toEqual(DEFAULT_SETTINGS);
    });
    it("RF-CLM-039: saveSettings merges with defaults (unknown fields are kept)", () => {
        const path = saveSettings({ clmEnabled: false, strictSteering: true, annotationBaseDir: ".agent/x", _future: "ok" }, tmpDir);
        const loaded = loadSettings(tmpDir);
        expect(loaded.clmEnabled).toBe(false);
        expect(loaded.strictSteering).toBe(true);
        // _future is preserved (not stripped)
        expect(loaded._future).toBe("ok");
    });
});
