// PASSO 5 — verify the delegated Python test runner and its failure semantics.
import { describe, it, expect, beforeAll } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync, existsSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import path from "node:path";
const ROOT = process.cwd();
const pkg = JSON.parse(readFileSync(path.resolve(ROOT, "package.json"), "utf8"));
const runnerPath = path.resolve(ROOT, "scripts/test-python.sh");
const runner = readFileSync(runnerPath, "utf8");
describe("PASSO 5 — bun run test:py and test:all", () => {
    beforeAll(() => {
        expect(pkg.scripts, "package.json must contain scripts object").toBeDefined();
    });
    it("PASSO5-P03: package.json delegates test:py to the checked-in runner", () => {
        expect(pkg.scripts).toHaveProperty("test:py");
        expect(pkg.scripts["test:py"]).toBe("bash scripts/test-python.sh");
        expect(existsSync(runnerPath)).toBe(true);
    });
    it("PASSO5-P04/P14: the runner covers both Python test locations", () => {
        // The implementation uses the absolute ROOT derived from this script's path.
        expect(runner).toContain('find "$ROOT/tests/unit/python" -type f -name \'*.test.py\'');
        expect(runner).toContain('find "$ROOT/tests/unit" -maxdepth 1 -type f -name \'python*.test.py\'');
    });
    it("PASSO5-P03: the runner does not suppress Python test failures", () => {
        expect(runner).not.toMatch(/\|\|\s*true\b/);
        expect(runner).not.toMatch(/\|\|\s*:/);
        expect(runner).toMatch(/set -euo pipefail/);
    });
    it("PASSO5-P25: the runner exits non-zero when any test fails", () => {
        expect(runner).toContain('echo "FAIL:');
        expect(runner).toMatch(/exit 1\b/);
    });
    it("PASSO5-P24: the runner resolves the repository root independently of cwd", () => {
        expect(runner).toContain('ROOT="$(cd "$(dirname "$' + '{BASH_SOURCE[0]}")/.." && pwd)"');
        expect(runner).toContain('"$ROOT/tests/unit/python"');
    });
    it("PASSO5-P04+: a failing Python test makes test:py exit non-zero", () => {
        const tmpDir = path.resolve(ROOT, "tests/unit/python/_tmp_failcheck");
        const tmpFile = path.join(tmpDir, "zz_failcheck.test.py");
        mkdirSync(tmpDir, { recursive: true });
        writeFileSync(tmpFile, '"""Sentinel failing test for runner negative-path validation."""\nimport sys\nsys.exit("DELIBERATE_FAIL_FOR_TEST")\n', "utf8");
        try {
            // Filter to the sentinel, so this contract test measures exit-code propagation
            // rather than redundantly running the entire Keras/model test suite.
            const result = spawnSync("bun", ["run", "test:py"], {
                encoding: "utf8",
                timeout: 90_000,
                env: { ...process.env, POLYREPL_TEST_PYTHON_FILTER: "zz_failcheck.test.py" },
            });
            const output = String(result.stdout ?? "") + "\n" + String(result.stderr ?? "");
            expect(result.error, "test:py must finish the filtered negative-path run rather than time out").toBeUndefined();
            expect(result.status, output).not.toBe(0);
            expect(output).toContain("DELIBERATE_FAIL_FOR_TEST");
        }
        finally {
            rmSync(tmpDir, { recursive: true, force: true });
        }
    }, 110_000);
    it("PASSO5-P17: test:all chains Vitest and the Python test runner", () => {
        expect(pkg.scripts).toHaveProperty("test:all");
        const all = pkg.scripts["test:all"];
        expect(all).toMatch(/test\b/);
        expect(all).toMatch(/test:py\b/);
        expect(all).toMatch(/&&/);
    });
});
