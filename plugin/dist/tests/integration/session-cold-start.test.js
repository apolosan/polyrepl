// tests/integration/session-cold-start.test.ts
//
// RF-FIX-LIB-01/02/11: helpersLoadChunk timeout budget must absorb cold-start
// scenarios (60 s budget with safety margin per plan §3 1a).
//
// Three test classes:
//
//   * RF-FIX-LIB-01 — warm kernel completes the bootstrap within the budget.
//     Already GREEN on current 10 s code; regression sentinel for the bump.
//
//   * RF-FIX-LIB-02 — chaos: the helpersLoadChunk takes 35 s (longer than
//     the OLD 10 s budget). RED on current code; GREEN after the 60 s bump.
//
//   * RF-FIX-LIB-11 — cold-start ceiling: a fresh Python session completes
//     within 60 s wall-clock.
//
// Each @slow-tagged test spawns a real Python interpreter (legitimate
// exception to the < 10 ms unit budget per skill P5).
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReplSession } from "../../src/repl/session.js";
import { PythonBackend } from "../../src/repl/backend-python.js";
let root;
let sessions = [];
beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "cold-start-"));
});
afterEach(async () => {
    for (const s of sessions) {
        try {
            s.kill();
        }
        catch { /* gone */ }
    }
    sessions.length = 0;
    fs.rmSync(root, { recursive: true, force: true });
});
// ---------------------------------------------------------------------------
// RF-FIX-LIB-01: warm-kernel baseline.
// ---------------------------------------------------------------------------
describe("RF-FIX-LIB-01: warm-kernel helpers-load completes within budget", () => {
    it("RF-FIX-LIB-01.1: Lua session starts and executes user code in < 5 s", async () => {
        const luaRoot = fs.mkdtempSync(path.join(os.tmpdir(), "lua-warm-"));
        try {
            const s = await ReplSession.start({ projectRoot: luaRoot });
            sessions.push(s);
            const t0 = Date.now();
            const r = await s.execute("return 41 + 1", { timeoutMs: 5_000 });
            const elapsedMs = Date.now() - t0;
            expect(r.ok).toBe(true);
            expect(r.ok && r.returns).toEqual(["42"]);
            expect(elapsedMs).toBeLessThan(5_000);
        }
        finally {
            fs.rmSync(luaRoot, { recursive: true, force: true });
        }
    }, 10_000);
});
// ---------------------------------------------------------------------------
// RF-FIX-LIB-02: CHAOS — helpersLoadChunk emits a chunk that runs for 35 s
// inside the kernel. The OLD 10 s budget aborts; the NEW 60 s budget accepts.
// ---------------------------------------------------------------------------
describe("RF-FIX-LIB-02: chaos — 35 s helpers-load must NOT abort session.start()", () => {
    it("RF-FIX-LIB-02.1: session.start() resolves within 65 s under a 35 s helpers-load", async () => {
        const pyRoot = fs.mkdtempSync(path.join(os.tmpdir(), "py-chaos-"));
        try {
            // Build a Python backend whose helpersLoadChunk returns a chunk that
            // sleeps for 35 s. The TS-side timer for helpersLoadChunk starts at
            // this moment, so the OLD 10 s budget kills the bridge at t=10 s.
            const backend = new PythonBackend();
            const SLOW_MS = 35_000;
            backend.helpersLoadChunk = vi.fn((..._args) => {
                // Python source the kernel executes when this chunk is sent in.
                // Uses import time + time.sleep to consume the budget cleanly.
                return `import time as _t; _t.sleep(${SLOW_MS / 1000}); print('done')`;
            });
            const s = new ReplSession(pyRoot, backend);
            sessions.push(s);
            const t0 = Date.now();
            await s.start({}); // 10 s would fire at t≈10 s on current code → throw
            const elapsedMs = Date.now() - t0;
            // Sanity: the helpersLoadChunk actually took ~35 s.
            expect(elapsedMs).toBeGreaterThanOrEqual(SLOW_MS - 2_000);
            // After fix: budget = 60 s. helpersChunk (35 s) + preamble + globals
            // all fit. Total wall-clock should be < 65 s (allowing overhead).
            expect(elapsedMs).toBeLessThan(65_000);
            // Session is alive and accepts a follow-up turn.
            // In Python, the bridge routes execute_result MSG frames through
            // the [OUTPUT] envelope (the tuple-decoded r.returns bucket is the
            // Lua-style protocol). We assert the computed value via stdout.
            const r = await s.execute("print(7 + 35)", { timeoutMs: 5_000 });
            expect(r.ok).toBe(true);
            expect(r.output).toContain("42");
        }
        finally {
            fs.rmSync(pyRoot, { recursive: true, force: true });
        }
    }, 80_000);
});
// ---------------------------------------------------------------------------
// RF-FIX-LIB-11: cold-start session start budget ceiling.
// ---------------------------------------------------------------------------
describe("RF-FIX-LIB-11: cold-start session start budget ceiling", () => {
    it("RF-FIX-LIB-11.1: a fresh Python session completes within 60 s wall-clock", async () => {
        const pyRoot = fs.mkdtempSync(path.join(os.tmpdir(), "py-cold-"));
        try {
            const t0 = Date.now();
            const s = await ReplSession.start({ projectRoot: pyRoot });
            sessions.push(s);
            const elapsedMs = Date.now() - t0;
            // SLA ceiling from plan §3 1a: 60 s p95.
            expect(elapsedMs).toBeLessThan(60_000);
        }
        finally {
            fs.rmSync(pyRoot, { recursive: true, force: true });
        }
    }, 70_000);
});
