// tests/unit/clm/session-persistence.test.ts
// RF-CLM-032: complete session entry persistence.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saveSessionState, loadSessionState, listSessions, deleteSessionState, } from "../../../src/clm/session-persistence.js";
function mkState(overrides = {}) {
    return {
        version: 1,
        enabled: true,
        revision: 1,
        sourceDigest: "d",
        messages: [],
        ...overrides,
    };
}
describe("session-persistence (RF-CLM-032)", () => {
    let tmpDir;
    beforeEach(() => { tmpDir = mkdtempSync(join(tmpdir(), "polyrepl-clm-sess-")); });
    afterEach(() => { rmSync(tmpDir, { recursive: true, force: true }); });
    it("RF-CLM-032: saveSessionState writes JSON to <baseDir>/sessions/<id>.json", () => {
        const path = saveSessionState("s1", mkState({ revision: 5 }), tmpDir);
        expect(path).toContain("sessions/s1.json");
    });
    it("RF-CLM-032: loadSessionState returns the stored state from disk", () => {
        saveSessionState("s1", mkState({ revision: 7 }), tmpDir);
        const loaded = loadSessionState("s1", tmpDir);
        expect(loaded).not.toBeNull();
        expect(loaded?.revision).toBe(7);
        expect(loaded?.enabled).toBe(true);
    });
    it("RF-CLM-032: loadSessionState returns null when file doesn't exist", () => {
        const loaded = loadSessionState("never-saved", tmpDir);
        expect(loaded).toBeNull();
    });
    it("RF-CLM-032: save then load roundtrip preserves all fields", () => {
        const original = mkState({
            revision: 42,
            sourceDigest: "abc123",
            messages: [{ role: "user", content: "hello" }],
        });
        saveSessionState("s1", original, tmpDir);
        const loaded = loadSessionState("s1", tmpDir);
        expect(loaded).toMatchObject({
            revision: 42,
            sourceDigest: "abc123",
        });
        expect(loaded?.messages?.length).toBe(1);
    });
    it("RF-CLM-032: listSessions returns all saved session IDs", () => {
        saveSessionState("alpha", mkState(), tmpDir);
        saveSessionState("beta", mkState(), tmpDir);
        saveSessionState("gamma", mkState(), tmpDir);
        const ids = listSessions(tmpDir);
        expect(ids.sort()).toEqual(["alpha", "beta", "gamma"]);
    });
    it("RF-CLM-032: deleteSessionState removes the session file", () => {
        saveSessionState("s1", mkState(), tmpDir);
        expect(loadSessionState("s1", tmpDir)).not.toBeNull();
        const ok = deleteSessionState("s1", tmpDir);
        expect(ok).toBe(true);
        expect(loadSessionState("s1", tmpDir)).toBeNull();
    });
    it("RF-CLM-032: loadSessionState returns null for a corrupted JSON file", () => {
        const fs2 = require("node:fs");
        const path = join(tmpDir, "sessions", "broken.json");
        fs2.mkdirSync(join(tmpDir, "sessions"), { recursive: true });
        fs2.writeFileSync(path, "not valid json");
        const loaded = loadSessionState("broken", tmpDir);
        expect(loaded).toBeNull();
    });
});
