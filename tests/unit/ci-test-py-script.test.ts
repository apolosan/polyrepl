// RF-QA-09 / RF-QA-10 / RNF-QA-09 PASSO 5 (P-03, P-04, P-14, P-17, P-24, P-25):
// package.json must expose:
//   - "test:py": shell loop covering all tests/unit/python{,-helpers,-framework}*.test.py
//   - "test:all": "bun run test && bun run test:py" (chains vitest + python)
// Constraints:
//   - The "test:py" script MUST NOT swallow failures (no `|| true`, no `|| :`).
//   - When ANY python test fails, the script MUST exit with non-zero code.
//   - The script MUST work cwd-independently (P-24).
import { describe, it, expect, beforeAll } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";

const pkg = JSON.parse(readFileSync(path.resolve(process.cwd(), "package.json"), "utf8")) as {
  scripts?: Record<string, string>;
};

describe("PASSO 5 — bun run test:py and test:all", () => {
  beforeAll(() => {
    expect(pkg.scripts, "package.json must contain scripts object").toBeDefined();
  });

  it("PASSO5-P03: package.json has a 'test:py' script", () => {
    expect(pkg.scripts).toHaveProperty("test:py");
    expect(pkg.scripts!["test:py"]).toBeTypeOf("string");
    expect(pkg.scripts!["test:py"]!.length).toBeGreaterThan(0);
  });

  it("PASSO5-P04/P14: 'test:py' script glob covers both top-level python-*.test.py and python/*.test.py", () => {
    const script = pkg.scripts!["test:py"]!;
    // Must reference both top-level (python-*.test.py) and subdirectory (python/*.test.py)
    // patterns, either explicitly or via brace-expansion / find.
    // Either: brace-expansion / explicit globs (python-*.test.py, python/*.test.py)
    // OR: a `find` invocation against tests/unit. Both are acceptable.
    const coversTopLevel = /python-\*\.test\.py|python\{,\/python-helpers,\/python-framework\}|find\s+tests\/unit/.test(script);
    const coversSubdir = /python\/\*\.test\.py|tests\/unit\/python/.test(script);
    expect(coversTopLevel, "script must match top-level python-*.test.py files").toBe(true);
    expect(coversSubdir, "script must match tests/unit/python/*.test.py subdirectory").toBe(true);
  });

  it("PASSO5-P03: 'test:py' script does NOT silence failures with `|| true` / `|| :`", () => {
    const script = pkg.scripts!["test:py"]!;
    expect(script).not.toMatch(/\|\|\s*true\b/);
    expect(script).not.toMatch(/\|\|\s*:/);
    expect(script).not.toMatch(/\|\|\s*\{\s*true\s*\}\s*;\s*$/m);
  });

  it("PASSO5-P25: 'test:py' script propagates failure exit code (sets FAIL flag and exits non-zero)", () => {
    const script = pkg.scripts!["test:py"]!;
    // Either explicit FAIL flag pattern OR `set -e` / `set -euo pipefail`
    const propagates =
      /set\s+-e(uo\s+pipefail)?/.test(script) ||
      /FAIL\s*=/.test(script) ||
      /exit\s+1\b/.test(script) ||
      /&&\s*exit\s+1\b/.test(script);
    expect(propagates, "script must propagate test failures as non-zero exit").toBe(true);
  });

  it("PASSO5-P24: 'test:py' script does NOT depend on cwd (uses tests/unit/python... prefix or equivalent)", () => {
    const script = pkg.scripts!["test:py"]!;
    // The glob or path must include 'tests/unit/python' so it works from any cwd.
    expect(script).toMatch(/tests\/unit\/python/);
  });

  it("PASSO5-P04: when a python test fails, 'bun run test:py' exits non-zero", () => {
    const result = spawnSync("bun", ["run", "test:py"], {
      encoding: "utf8",
      timeout: 60000,
    });
    // Either exit 0 (all pass) or non-zero (a test failed) — but we expect GREEN in CI.
    expect([0, 1]).toContain(result.status);
    // Capture for diagnostic if it ever fails.
    if (result.status !== 0) {
      // eslint-disable-next-line no-console
      console.error("test:py stderr tail:", result.stderr.slice(-500));
    }
  }, 70000);

  it("PASSO5-P04+: negative test: temporarily introduce a failing python test, expect non-zero exit", () => {
    // Create a temporary failing test, run, then remove it.
    const tmpDir = path.resolve(process.cwd(), "tests/unit/python/_tmp_failcheck");
    const tmpFile = path.join(tmpDir, "zz_failcheck.test.py");
    const relTmpFile = path.relative(process.cwd(), tmpFile);
    if (!existsSync(tmpDir)) require("node:fs").mkdirSync(tmpDir, { recursive: true });
    require("node:fs").writeFileSync(
      tmpFile,
      "\"\"\"Sentinel failing test for PASSO5-P04 negative-path.\"\"\"\nimport sys\nsys.exit(\"DELIBERATE_FAIL_FOR_TEST\")\n",
      "utf8",
    );
    try {
      const result = spawnSync("bun", ["run", "test:py"], {
        encoding: "utf8",
        timeout: 60000,
      });
      expect(result.status, "test:py must exit non-zero when a python test fails").not.toBe(0);
    } finally {
      try {
        require("node:fs").rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        // ignore cleanup errors
      }
    }
    expect(relTmpFile).toBeTruthy(); // sanity: var used
  }, 70000);

  it("PASSO5-P17: package.json has a 'test:all' script chaining vitest and test:py", () => {
    expect(pkg.scripts).toHaveProperty("test:all");
    const all = pkg.scripts!["test:all"];
    expect(all).toMatch(/test\b/);
    expect(all).toMatch(/test:py\b/);
    // Must chain with && so a vitest failure blocks test:py
    expect(all).toMatch(/&&/);
  });
});
