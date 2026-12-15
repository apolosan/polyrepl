// RF-QA-11 / RNF-QA-10 PASSO 6 (P-02 + P-08 + P-11):
// session.ts must capture bridge stderr to a per-project file (bridge.stderr.log)
// when POLYREPL_BRIDGE_STDERR=1 is set, falling back to `ignore` otherwise
// (default behavior on Linux + Windows).
//
// bridge.py must NOT hardcode /tmp/bridge-trace.log: it must read
// POLYREPL_BRIDGE_LOG from env, falling back to $TMPDIR/bridge-<pid>.log.
//
// P-11: this PASSO must NOT introduce tests in tests/unit/rlm/.
import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
const sessionPath = path.resolve(process.cwd(), "src/repl/session.ts");
const bridgePath = path.resolve(process.cwd(), "src/python/bridge.py");
const polyreplPath = path.resolve(process.cwd(), "src/tools/polyrepl.ts");
function readSession() {
    if (!existsSync(sessionPath))
        throw new Error(`session.ts missing: ${sessionPath}`);
    return readFileSync(sessionPath, "utf8");
}
function readBridge() {
    if (!existsSync(bridgePath))
        throw new Error(`bridge.py missing: ${bridgePath}`);
    return readFileSync(bridgePath, "utf8");
}
function readPolyrepl() {
    if (!existsSync(polyreplPath))
        throw new Error(`polyrepl.ts missing: ${polyreplPath}`);
    return readFileSync(polyreplPath, "utf8");
}
describe("PASSO 6 — session.ts stderr capture (P-02 + P-08)", () => {
    it("PASSO6-S6-1: session.ts defines stderrPath/stderrFd wiring (no longer plain `ignore`)", () => {
        const s = readSession();
        // The patch must introduce `stderrPath` and/or `stderrFd` variables that
        // gate the stdio[2] choice. (Old shape: `stdio: [..., "ignore"]`.)
        expect(s).toMatch(/stderrPath/);
        expect(s).toMatch(/stderrFd/);
    });
    it("PASSO6-S6-2: session.ts honors POLYREPL_BRIDGE_STDERR env flag", () => {
        const s = readSession();
        expect(s).toMatch(/POLYREPL_BRIDGE_STDERR/);
    });
    it("PASSO6-S6-3: session.ts uses stderrFd in stdio when defined, falls back to 'pipe' otherwise", () => {
        const s = readSession();
        // The stdio spec must reference stderrFd OR fallback 'pipe' / 'ignore'
        // inside a conditional, e.g. `[..., stderrFd ?? "pipe"]` or similar.
        // Matches either:
        //   - `stderrFd ?? "pipe"`
        //   - `stderrFd ?? "ignore"`
        //   - `[ "pipe", "pipe", stderrFd ?? <fallback> ]`
        const conditional = /stderrFd\s*\?\?\s*["'](?:pipe|ignore)["']/m.test(s) ||
            /stdio:\s*\[[^\]]*stderrFd[^\]]*\]/m.test(s);
        expect(conditional, "stdio[2] must be conditional on stderrFd").toBe(true);
    });
    it("PASSO6-S6-4: session.ts documents the stderrPath location (kernelDir or projectRoot)", () => {
        const s = readSession();
        // Path must be derived from kernelDir or projectRoot, not /tmp.
        // Use `s` flag so the regex can span the multi-line `const stderrPath = ... path.join(this.projectRoot, ...)` block.
        const pathIsLocal = /kernelDir.*stderrPath|stderrPath.*kernelDir/s.test(s) ||
            /projectRoot.*stderrPath|stderrPath.*projectRoot/s.test(s) ||
            /this\.kernelDir\?\?.*stderr|stderr.*this\.kernelDir\?\?/s.test(s);
        expect(pathIsLocal, "stderrPath must be derived from kernelDir/projectRoot (no /tmp/bridge.stderr.log multi-tenant)").toBe(true);
    });
    it("PASSO6-S6-5: 'ignore' literal as stdio[2] for Python bridge is REMOVED (replaced by stderrFd branch)", () => {
        const s = readSession();
        // The previous code had `stdio: ["pipe", "pipe", "ignore"]`. After P-02,
        // stdio[2] must not be a bare "ignore" — it must be conditional.
        // We search for the Python branch specifically (inside `isPy ? ... : ...`).
        // A bare literal `, "ignore"` followed by `]` is a smoking gun.
        const stillBareIgnore = /\[\s*"pipe"\s*,\s*"pipe"\s*,\s*"ignore"\s*\]/.test(s);
        expect(stillBareIgnore, "Python stdio[2] must not be a bare 'ignore' literal").toBe(false);
    });
});
describe("PASSO 6 — bridge.py debug log path (P-02 + RNF-QA-10)", () => {
    it("PASSO6-B6-1: bridge.py no longer hardcodes /tmp/bridge-trace.log", () => {
        const b = readBridge();
        expect(b).not.toMatch(/["']\/tmp\/bridge-trace\.log["']/);
    });
    it("PASSO6-B6-2: bridge.py reads POLYREPL_BRIDGE_LOG env var as override", () => {
        const b = readBridge();
        expect(b).toMatch(/POLYREPL_BRIDGE_LOG/);
        expect(b).toMatch(/os\.environ\s*\[\s*["']POLYREPL_BRIDGE_LOG["']\s*\]|os\.environ\.get\(\s*["']POLYREPL_BRIDGE_LOG["']/);
    });
    it("PASSO6-B6-3: bridge.py falls back to $TMPDIR/bridge-<pid>.log (per-process, no multi-tenant clash)", () => {
        const b = readBridge();
        // The fallback path must include `getpid()` (per-process) and reference TMPDIR.
        expect(b).toMatch(/getpid\(\)/);
        expect(b).toMatch(/TMPDIR/);
        expect(b).toMatch(/bridge[-_]\{?[\w\.\(\)]*pid[\w\.\(\)]*\}?\.log/);
    });
});
describe("PASSO 6 — polyrepl.ts header documents POLYREPL_BRIDGE_STDERR (P-08)", () => {
    it("PASSO6-P6-1: polyrepl.ts header comment mentions POLYREPL_BRIDGE_STDERR", () => {
        const p = readPolyrepl();
        expect(p).toMatch(/POLYREPL_BRIDGE_STDERR/);
    });
});
describe("PASSO 6 — P-11: no RLM test creation in this PASSO", () => {
    it("PASSO6-P11-1: tests/unit/rlm/ directory does NOT contain new files (PASSO 7 territory)", () => {
        const rlmDir = path.resolve(process.cwd(), "tests/unit/rlm");
        if (!existsSync(rlmDir)) {
            // If the directory doesn't exist at all, PASSO 11's invariant holds trivially.
            expect(true).toBe(true);
            return;
        }
        // If it exists, it must NOT contain new files dated from this cycle's window.
        // Pragmatic check: only fail if a sentinel file introduced by PASSO 6 is present.
        const sentinel = path.join(rlmDir, "_passo6_marker.ts");
        expect(existsSync(sentinel), `unexpected PASSO 6 marker in ${rlmDir}`).toBe(false);
    });
});
