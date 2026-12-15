/**
 * RF-690..RF-695 (S2 + S18) — the whole-suite runner contract.
 *
 * Why this exists: every long subprocess driven from the agent stalls the REPL when it stays silent for
 * more than ~240 s (a real incident happened twice during this work). The runner therefore has to be
 * observable (heartbeat), bounded (per-unit timeout + kill), auditable (machine-readable summary) and
 * budgeted (S18): a "green" run nobody can afford is not a gate.
 *
 * These tests pin the PURE parts — enumeration, output parsing, heartbeat formatting and the budget
 * verdict — so the loop itself is a thin shell over them.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { budgetReport, enumerateUnits, formatHeartbeat, parseUnittestSummary, parseVitestSummary, summarize, } from "../../scripts/run-all-tests.js";
const tempDirs = [];
function tmpTree(files) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "runner-"));
    tempDirs.push(root);
    for (const [rel, body] of Object.entries(files)) {
        const target = path.join(root, rel);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, body);
    }
    return root;
}
afterEach(() => {
    while (tempDirs.length)
        fs.rmSync(tempDirs.pop(), { recursive: true, force: true });
});
describe("whole-suite runner (RF-690..RF-695)", () => {
    // RF-690: enumeration is complete, typed and deterministic — the inventory the audit found wrong.
    it("RF-690: enumerates every TS suite and Python battery, sorted, ignoring everything else", () => {
        const root = tmpTree({
            "tests/unit/b.test.ts": "",
            "tests/unit/a.test.ts": "",
            "tests/unit/python/z.test.py": "",
            "tests/unit/python/helpers_a.test.py": "",
            "tests/unit/notes.md": "",
            "tests/unit/fixture.ts": "",
            "src/index.ts": "",
        });
        const units = enumerateUnits(root);
        expect(units.map((u) => u.relPath)).toEqual([
            "tests/unit/a.test.ts",
            "tests/unit/b.test.ts",
            "tests/unit/python/helpers_a.test.py",
            "tests/unit/python/z.test.py",
        ]);
        expect(units.map((u) => u.kind)).toEqual(["ts", "ts", "py", "py"]);
        for (const unit of units)
            expect(unit.id).toBe(unit.relPath);
        // the real repo must match the audit inventory (119 TS + 28 py batteries at audit time)
        const real = enumerateUnits(path.resolve(__dirname, "..", ".."));
        expect(real.filter((u) => u.kind === "ts").length).toBeGreaterThanOrEqual(100);
        expect(real.filter((u) => u.kind === "py").length).toBeGreaterThanOrEqual(20);
        expect(real.map((u) => u.relPath)).toContain("tests/unit/envelope.test.ts");
    });
    // RF-691: vitest summaries decide the gate — counts must be exact or the run is not trustworthy.
    it("RF-691: parses vitest summaries, including failures, and tolerates junk", () => {
        const pass = " Test Files  8 passed (8)\n      Tests  98 passed (98)\n   Duration  12.34s";
        expect(parseVitestSummary(pass)).toEqual({ files: 8, tests: 98, skipped: 0, failed: 0 });
        const fail = " Test Files  1 failed | 2 passed (3)\n      Tests  1 failed | 10 passed (11)";
        expect(parseVitestSummary(fail)).toEqual({ files: 3, tests: 11, skipped: 0, failed: 1 });
        const skipped = "      Tests  2 skipped | 3 passed (5)";
        expect(parseVitestSummary(skipped)).toEqual({ files: 0, tests: 5, skipped: 2, failed: 0 });
        expect(parseVitestSummary("no summary here")).toEqual({ files: 0, tests: 0, skipped: 0, failed: 0 });
    });
    // RF-692: unittest output is the Python gate — `OK` vs `FAILED (...)` cannot be guessed.
    it("RF-692: parses unittest summaries and their failure counts", () => {
        const ok = "test_x ... ok\n\n----------------------------------------------------------------------\nRan 3 tests in 28.312s\n\nOK\n";
        expect(parseUnittestSummary(ok)).toEqual({ tests: 3, failures: 0, errors: 0, ok: true, durationMs: 28312 });
        const bad = "Ran 6 tests in 209.570s\n\nFAILED (failures=1, errors=2)\n";
        expect(parseUnittestSummary(bad)).toEqual({ tests: 6, failures: 1, errors: 2, ok: false, durationMs: 209570 });
        const bare = "Ran 1 test in 0.500s\n\nOK\n";
        expect(parseUnittestSummary(bare).tests).toBe(1);
        expect(parseUnittestSummary("nothing").ok).toBe(false);
    });
    // RF-693: the heartbeat is what keeps an agent-driven run from tripping the stall watchdog.
    it("RF-693: heartbeat is one short ASCII line with progress and remaining estimate", () => {
        const line = formatHeartbeat({ index: 3, total: 10, id: "tests/unit/envelope.test.ts", elapsedMs: 61_000, budgetMs: 300_000 });
        expect(/^[\x20-\x7e]+$/.test(line)).toBe(true);
        expect(line).toContain("[3/10]");
        expect(line).toContain("envelope.test.ts");
        expect(line).toContain("61s");
        expect(line).toMatch(/left=/);
        expect(line.length).toBeLessThanOrEqual(120);
        expect(line).not.toContain("\n");
    });
    // RF-694: S18 — the budget is a gate, and the report names who to blame.
    it("RF-694: budget verdict fails an expensive run and ranks the slowest units", () => {
        const results = [
            { id: "a", kind: "ts", status: "ok", durationMs: 1_000 },
            { id: "b", kind: "py", status: "ok", durationMs: 314_194 },
            { id: "c", kind: "py", status: "failed", durationMs: 2_000 },
            { id: "d", kind: "py", status: "timeout", durationMs: 600_000 },
        ];
        const under = budgetReport({ results, budgetMs: 1_200_000, slowest: 2 });
        expect(under.totalMs).toBe(917_194);
        expect(under.overBudget).toBe(false);
        expect(under.verdict).toBe("fail");
        expect(under.failedIds).toEqual(["c", "d"]);
        expect(under.slowest.map((r) => r.id)).toEqual(["d", "b"]);
        const over = budgetReport({ results, budgetMs: 600_000, slowest: 1 });
        expect(over.overBudget).toBe(true);
        expect(over.verdict).toBe("fail");
        const green = budgetReport({ results: results.filter((r) => r.status === "ok"), budgetMs: 1_000_000 });
        expect(green.verdict).toBe("pass");
    });
    // RF-695: the summary is machine-readable — the run is auditable after the fact.
    it("RF-695: summary is JSON-serializable with totals, rows and the budget verdict", () => {
        const summary = summarize({
            results: [
                { id: "a", kind: "ts", status: "ok", durationMs: 1_000, tests: 5 },
                { id: "b", kind: "py", status: "ok", durationMs: 2_000, tests: 3 },
            ],
            budgetMs: 1_000_000,
            startedAt: "2026-09-01T00:00:00Z",
            finishedAt: "2026-09-01T00:00:03Z",
        });
        const round = JSON.parse(JSON.stringify(summary));
        expect(round.totals.units).toBe(2);
        expect(round.totals.tests).toBe(8);
        expect(round.totals.ms).toBe(3_000);
        expect(round.budgetMs).toBe(1_000_000);
        expect(round.verdict).toBe("pass");
        expect(round.results).toHaveLength(2);
    });
});
