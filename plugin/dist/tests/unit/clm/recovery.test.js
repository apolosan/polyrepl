// tests/unit/clm/recovery.test.ts
// RF-CLM-044: recovery flow + status metric for continuity.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { recoverSessionState, getContinuityMetric, } from "../../../src/clm/recovery.js";
import { saveSessionState } from "../../../src/clm/session-persistence.js";
function mkState(overrides = {}) {
    return { version: 1, enabled: true, revision: 1, sourceDigest: "d", messages: [], ...overrides };
}
describe("recovery (RF-CLM-044)", () => {
    let tmpDir;
    beforeEach(() => { tmpDir = mkdtempSync(join(tmpdir(), "polyrepl-clm-rec-")); });
    afterEach(() => { rmSync(tmpDir, { recursive: true, force: true }); });
    it("RF-CLM-044: recoverSessionState returns status=missing when no file exists", () => {
        const r = recoverSessionState("never-saved", tmpDir);
        expect(r.status).toBe("missing");
    });
    it("RF-CLM-044: recoverSessionState returns status=ok when state loads cleanly", () => {
        saveSessionState("s1", mkState({ revision: 5 }), tmpDir);
        const r = recoverSessionState("s1", tmpDir);
        expect(r.status).toBe("ok");
        expect(r.state?.revision).toBe(5);
    });
    it("RF-CLM-044: recoverSessionState returns status=corrupted when JSON is invalid", () => {
        const fs2 = require("node:fs");
        const path = join(tmpDir, "sessions", "broken.json");
        fs2.mkdirSync(join(tmpDir, "sessions"), { recursive: true });
        fs2.writeFileSync(path, "not valid json");
        const r = recoverSessionState("broken", tmpDir);
        expect(r.status).toBe("corrupted");
        expect(r.state).toBeUndefined();
    });
    it("RF-CLM-044: recoverSessionState returns status=corrupted when version is wrong", () => {
        saveSessionState("s1", mkState(), tmpDir);
        // Manually overwrite with version: 999
        const fs2 = require("node:fs");
        const path = join(tmpDir, "sessions", "s1.json");
        fs2.writeFileSync(path, JSON.stringify({ version: 999, enabled: true, revision: 0 }));
        const r = recoverSessionState("s1", tmpDir);
        expect(r.status).toBe("corrupted");
    });
    it("RF-CLM-044: getContinuityMetric reports status, revision, and lastSaved", () => {
        saveSessionState("s1", mkState({ revision: 3 }), tmpDir);
        const m = getContinuityMetric("s1", tmpDir);
        expect(m.status).toBe("ok");
        expect(m.revision).toBe(3);
        expect(typeof m.lastSaved).toBe("number");
    });
    it("RF-CLM-044: getContinuityMetric for missing session returns status=missing", () => {
        const m = getContinuityMetric("never", tmpDir);
        expect(m.status).toBe("missing");
    });
});
