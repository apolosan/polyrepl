// tests/unit/polyrepl-in-memory-cache.test.ts
//
// RF-CACHE (Option C, layer 1 of 2): the in-memory `liveLanguageByRoot` Map
// in src/tools/polyrepl.ts is the SESSION-AUTHORITATIVE routing source.
// The persisted hint file is a durable mirror; the cache is the live source.
//
// Contract: after `rememberLanguage(lang, root)` returns, `recallLanguage(root)`
// MUST return `lang` even if the disk file is missing, malformed, or externally
// mutated. The cache is keyed by projectRoot — each project has its own entry.
//
// This file covers RF-CACHE.1 through RF-CACHE.10.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { rememberLanguage, recallLanguage, resetLiveLanguageForTests, } from "../../src/tools/polyrepl.js";
describe("RF-CACHE: per-cwd in-memory cache as authoritative routing source", () => {
    let tmpDir;
    let originalCwd;
    beforeEach(() => {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-cache-"));
        originalCwd = process.cwd();
        process.chdir(tmpDir);
        resetLiveLanguageForTests();
    });
    afterEach(() => {
        process.chdir(originalCwd);
        fs.rmSync(tmpDir, { recursive: true, force: true });
        resetLiveLanguageForTests();
    });
    it("RF-CACHE.1: cache survives disk write failure (cache-first write semantics)", () => {
        // Force fs.writeFileSync to fail by passing a projectRoot with embedded
        // null bytes. On Linux this triggers ENOENT/ENAMETOOLONG before any I/O.
        // The cache MUST be set BEFORE the disk attempt.
        const badRoot = "/\u0000bad/root";
        expect(() => rememberLanguage("lua", badRoot)).not.toThrow();
        expect(recallLanguage(badRoot), "cache must be set for badRoot even when disk write throws").toBe("lua");
    });
    it("RF-CACHE.2: cache value beats file value when both present", () => {
        // When the cache has an entry for projectRoot, the file is NOT consulted.
        // Indirect verification: external mutation of the file does NOT override
        // the cache (also covered by RF-CACHE.4, but this case establishes the
        // "cache is read first" property without fs mocking).
        rememberLanguage("python", tmpDir);
        const statePath = path.join(tmpDir, ".agent", "polyrepl-state.json");
        fs.writeFileSync(statePath, JSON.stringify({ __polyrepl_last_used_language__: "lua" }));
        expect(recallLanguage(tmpDir), "cache wins over file (no fs.readFileSync needed)").toBe("python");
    });
    it("RF-CACHE.3: cache survives external file deletion mid-session", () => {
        rememberLanguage("lua", tmpDir);
        const statePath = path.join(tmpDir, ".agent", "polyrepl-state.json");
        expect(fs.existsSync(statePath)).toBe(true);
        fs.unlinkSync(statePath);
        expect(fs.existsSync(statePath)).toBe(false);
        expect(recallLanguage(tmpDir), "cache persists after external file deletion").toBe("lua");
    });
    it("RF-CACHE.4: cache survives external file mutation mid-session", () => {
        rememberLanguage("lua", tmpDir);
        const statePath = path.join(tmpDir, ".agent", "polyrepl-state.json");
        fs.writeFileSync(statePath, JSON.stringify({ __polyrepl_last_used_language__: "python" }));
        expect(recallLanguage(tmpDir), "cache persists despite external file mutation").toBe("lua");
    });
    it("RF-CACHE.5: last rememberLanguage wins (last-write semantics)", () => {
        rememberLanguage("lua", tmpDir);
        expect(recallLanguage(tmpDir)).toBe("lua");
        rememberLanguage("python", tmpDir);
        expect(recallLanguage(tmpDir), "latest write wins, in-memory and on disk").toBe("python");
    });
    it("RF-CACHE.6: fresh module has empty cache (recallLanguage falls through to file)", () => {
        expect(fs.existsSync(path.join(tmpDir, ".agent", "polyrepl-state.json"))).toBe(false);
        expect(recallLanguage(tmpDir), "no cache, no file → null").toBeNull();
    });
    it("RF-CACHE.7: resetLiveLanguageForTests clears the cache (test isolation helper)", () => {
        // Set cache to "lua" AND externally mutate the file to "python". After
        // reset, the cache is cleared, so the file value ("python") wins.
        rememberLanguage("lua", tmpDir);
        const statePath = path.join(tmpDir, ".agent", "polyrepl-state.json");
        fs.writeFileSync(statePath, JSON.stringify({ __polyrepl_last_used_language__: "python" }));
        // BEFORE reset: cache wins → "lua"
        expect(recallLanguage(tmpDir)).toBe("lua");
        resetLiveLanguageForTests();
        // AFTER reset: cache cleared, file has "python" → "python"
        expect(recallLanguage(tmpDir), "after reset, cache is gone; recall falls through to file").toBe("python");
    });
    it("RF-CACHE.8: rememberLanguage writes cache + file atomically from caller perspective", () => {
        rememberLanguage("python", tmpDir);
        const statePath = path.join(tmpDir, ".agent", "polyrepl-state.json");
        expect(recallLanguage(tmpDir), "cache layer").toBe("python");
        expect(fs.existsSync(statePath), "file layer written").toBe(true);
        const onDisk = JSON.parse(fs.readFileSync(statePath, "utf8"));
        expect(onDisk.__polyrepl_last_used_language__, "file layer content").toBe("python");
    });
    it("RF-CACHE.9: cache is keyed by projectRoot (no cross-project leakage)", () => {
        // Per-cwd semantics: each projectRoot has its own cached language.
        // This is the OPPOSITE of process-global: switching cwds gives different
        // routing. This is the desired behavior — each project has independent
        // language settings, mirroring the file layer.
        const tmpDirB = fs.mkdtempSync(path.join(os.tmpdir(), "polyrepl-cache-B-"));
        try {
            rememberLanguage("lua", tmpDir);
            rememberLanguage("python", tmpDirB);
            expect(recallLanguage(tmpDir), "tmpDir cached lua").toBe("lua");
            expect(recallLanguage(tmpDirB), "tmpDirB cached python").toBe("python");
            expect(recallLanguage("/nonexistent"), "unrelated cwd has no cache and no file → null").toBeNull();
        }
        finally {
            fs.rmSync(tmpDirB, { recursive: true, force: true });
        }
    });
    it("RF-CACHE.10: cache persists across many remember/recall cycles without drift", () => {
        for (let i = 0; i < 50; i++) {
            const lang = i % 2 === 0 ? "lua" : "python";
            rememberLanguage(lang, tmpDir);
            expect(recallLanguage(tmpDir), `cycle ${i}: cache consistent`).toBe(lang);
        }
    });
});
