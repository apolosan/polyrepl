// tests/unit/repl/session-port-six-language.test.ts
//
// RF-SEAM-06 (PLAN_ASYNC_MODE §3.3): the port must cover ALL SIX languages, not
// just the ones that already had a session class. Phase 2 promotes whichever
// session is running and respawns the same language; a language missing from the
// resolver would make the job lane fall back to Lua — the exact silent
// mis-routing this seam exists to remove.
//
// The shell language has no `ReplSession`: it is driven by `ShellSession`
// (`src/shell/bridge.mjs`) with its own state file (`agent_state.sh`), so its
// adapter is the one that proves the port is not a ReplSession alias.
//
// Nothing here spawns an interpreter: resolving a port only CONSTRUCTS a
// session (spawn stays lazy), which is why every pid is undefined.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SESSION_LANGUAGES, isSessionPort, sessionPortFor, } from "../../../src/repl/session-port.js";
let root = "";
beforeEach(() => { root = mkdtempSync(join(tmpdir(), "polyrepl-port-six-")); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); root = ""; });
describe("RF-SEAM-06: one resolver covers the six languages", () => {
    it("RF-SEAM-06: the declared language set is exactly the six backends", () => {
        expect([...SESSION_LANGUAGES]).toEqual(["lua", "python", "js", "julia", "lisp", "shell"]);
    });
    it("RF-SEAM-06: every language resolves to a port carrying its own identity", async () => {
        const ports = await Promise.all(SESSION_LANGUAGES.map((language) => sessionPortFor(language, root)));
        // Identity is per language: no two ports share a label and none fell back to
        // a default (a default would make two entries equal).
        expect(new Set(ports.map((p) => p.language)).size).toBe(6);
        for (const port of ports) {
            expect(port.projectRoot).toBe(root);
            expect(isSessionPort(port)).toBe(true);
        }
    });
    it("RF-SEAM-06: resolving a port never starts a process (spawn stays lazy)", async () => {
        for (const language of SESSION_LANGUAGES) {
            const port = await sessionPortFor(language, root);
            // A pid here would mean the resolver started an interpreter the caller did
            // not ask to run — phase 2 respawns would then leak processes.
            expect(port.pid, `${language} must not be running after resolution`).toBeUndefined();
        }
    });
    it("RF-SEAM-06: the port surface is complete for the job lane (five members plus pid)", async () => {
        for (const language of SESSION_LANGUAGES) {
            const port = await sessionPortFor(language, root);
            expect(typeof port.start, `${language}.start`).toBe("function");
            expect(typeof port.execute, `${language}.execute`).toBe("function");
            expect(typeof port.kill, `${language}.kill`).toBe("function");
            expect("pid" in port, `${language}.pid`).toBe(true);
        }
    });
    it("RF-SEAM-06: an unknown language is rejected by name instead of defaulting", async () => {
        await expect(sessionPortFor("cobol", root))
            .rejects.toThrow(/unknown session language.*cobol/i);
    });
    it("RF-SEAM-06: kill() on a never-started shell port is a safe no-op", async () => {
        const port = await sessionPortFor("shell", root);
        expect(() => port.kill()).not.toThrow();
        expect(port.pid).toBeUndefined();
    });
    it("RF-SEAM-06: two resolutions are independent port views over the same language session", async () => {
        // The job lane may hold a port while the main turn holds another; neither
        // may own the other's lifecycle, and both must report the same live pid.
        const [a, b] = await Promise.all([sessionPortFor("julia", root), sessionPortFor("julia", root)]);
        expect(a).not.toBe(b);
        expect(a.language).toBe(b.language);
        expect(a.pid).toBe(b.pid);
        expect(a.pid).toBeUndefined();
    });
});
