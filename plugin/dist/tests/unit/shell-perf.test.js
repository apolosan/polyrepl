// tests/unit/shell-perf.test.ts
// RNF-SH-001 / RNF-SH-005 performance envelopes for the SHREPL surface.
// These are sanity gates (not micro-benchmarks): the reference targets are
// <10 ms for pure bridge functions and <50 ms for the `/polyrepl shell on`
// command frame; the subprocess bounds are generous enough for loaded CI.
import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { classifyShellRisk, parseBridgeOutput, spawnShellSync } from "../../src/shell/bridge.mjs";
import { handleReplSubcommand } from "../../src/tools/repl-toggle.js";
const dirs = [];
function makeDir() {
    const d = mkdtempSync(join(tmpdir(), "shrepl-perf-"));
    dirs.push(d);
    return d;
}
afterEach(() => {
    for (const d of dirs)
        rmSync(d, { recursive: true, force: true });
    dirs.length = 0;
    vi.restoreAllMocks();
});
describe("SHREPL performance envelopes (RNF-SH-001/RNF-SH-005)", () => {
    it("RNF-SH-001: pure bridge functions stay well under the unit budget", () => {
        const t0 = performance.now();
        for (let i = 0; i < 500; i++) {
            classifyShellRisk("rm -rf /tmp/x; echo ok");
            parseBridgeOutput(`noise\nPOLYREPL_MARK_${i}_1_START\nout-${i}\nPOLYREPL_MARK_${i}_1_END\n`, `${i}_1`);
        }
        const elapsed = performance.now() - t0;
        expect(elapsed).toBeLessThan(50); // 1000 calls; unit budget is <10 ms/test
    });
    it("RNF-SH-005: `/polyrepl shell on` completes under the 50 ms target (median of 5)", () => {
        const samples = [];
        for (let i = 0; i < 5; i++) {
            const root = makeDir();
            const api = {
                getActiveTools: () => ["polyrepl"],
                getAllTools: () => [{ name: "polyrepl", sourceInfo: { source: "extension" } }],
                setActiveTools: vi.fn(),
            };
            const t0 = performance.now();
            const r = handleReplSubcommand(["shell", "on"], api, root);
            samples.push(performance.now() - t0);
            expect(r?.activeRepl).toBe("shell");
        }
        samples.sort((a, b) => a - b);
        expect(samples[2]).toBeLessThan(50);
    });
    it("RNF-SH-001: a one-shot bash turn completes within a generous subprocess budget", () => {
        const t0 = performance.now();
        const r = spawnShellSync("echo perf-ok", { timeoutMs: 5000 });
        const elapsed = performance.now() - t0;
        expect(r.stdout.trim()).toBe("perf-ok");
        expect(elapsed).toBeLessThan(1500); // reference target <100 ms/test
    });
});
