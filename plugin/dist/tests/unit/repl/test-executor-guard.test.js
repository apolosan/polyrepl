// tests/unit/repl/test-executor-guard.test.ts
// RF-3286..RF-3290, RNF-3281 — test executor refusal outside helpers.test.run.
//
// The turn is refused when code contains a known test runner invocation
// (vitest, bun test, pytest, cargo test, go test, jest) NOT wrapped in
// helpers.test.run. The refusal message teaches the correct helper.
// False positive/negative table from the plan is exercised.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isTestExecutorCall, TEST_EXECUTOR_PATTERNS } from "../../../src/repl/test-guard.js";
describe("RF-3286: known test runners are detected", () => {
    it("RF-3286: vitest run is detected", () => {
        expect(isTestExecutorCall("await vitest.run()")).toBe(true);
        expect(isTestExecutorCall("vitest run tests/unit")).toBe(true);
        expect(isTestExecutorCall("npx vitest run")).toBe(true);
    });
    it("RF-3286: bun test is detected", () => {
        expect(isTestExecutorCall("await $`bun test`")).toBe(true);
        expect(isTestExecutorCall("bun test tests/integration")).toBe(true);
    });
    it("RF-3286: pytest is detected", () => {
        expect(isTestExecutorCall("pytest tests/")).toBe(true);
        expect(isTestExecutorCall("python -m pytest")).toBe(true);
    });
    it("RF-3286: cargo test is detected", () => {
        expect(isTestExecutorCall("cargo test")).toBe(true);
        expect(isTestExecutorCall("cargo test --lib")).toBe(true);
    });
    it("RF-3286: go test is detected", () => {
        expect(isTestExecutorCall("go test ./...")).toBe(true);
        expect(isTestExecutorCall("go test -v")).toBe(true);
    });
    it("RF-3286: jest is detected", () => {
        expect(isTestExecutorCall("jest")).toBe(true);
        expect(isTestExecutorCall("npx jest --coverage")).toBe(true);
    });
});
describe("RF-3287: helpers.test.run is NOT detected as a raw executor", () => {
    it("RF-3287: helpers.test.run(\"vitest run\") is allowed", () => {
        expect(isTestExecutorCall('helpers.test.run("vitest run")')).toBe(false);
        expect(isTestExecutorCall("await helpers.test.run('bun test')")).toBe(false);
        expect(isTestExecutorCall("helpers.test.run(`cargo test`)")).toBe(false);
    });
    it("RF-3287: the helper call inside a string/template is not a false positive", () => {
        expect(isTestExecutorCall('const cmd = "helpers.test.run(\\"vitest\\")"')).toBe(false);
    });
});
describe("RF-3288: false positives are rejected (plan table)", () => {
    const falsePositives = [
        "vitest", // bare word, not a call
        "test", // generic word
        "testing", // contains test but not a runner
        "await vitest", // incomplete
        "console.log('vitest run')", // inside a string literal
        "// vitest run", // comment
        "/* vitest run */", // block comment
        "const x = vitest", // variable reference
        "import vitest from 'vitest'", // import
    ];
    for (const code of falsePositives) {
        it(`RF-3288: false positive — ${JSON.stringify(code)}`, () => {
            expect(isTestExecutorCall(code)).toBe(false);
        });
    }
});
describe("RF-3289: false negatives are caught (plan table)", () => {
    const falseNegatives = [
        "vitest.run()",
        "$`vitest run`",
        "await vitest.run(['tests/unit'])",
        "bun.test()",
        "pytest.main()",
        "cargo.test()",
        "go.test()",
        "jest.run()",
    ];
    for (const code of falseNegatives) {
        it(`RF-3289: false negative — ${JSON.stringify(code)}`, () => {
            expect(isTestExecutorCall(code)).toBe(true);
        });
    }
});
describe("RF-3290: the refusal message teaches helpers.test.run", () => {
    it("RF-3290: the message contains the helper name and the detected runner", () => {
        const msg = buildRefusalMessage("vitest run tests/unit");
        expect(msg).toContain("helpers.test.run");
        expect(msg).toContain("vitest");
        expect(msg).toContain("use");
    });
    it("RF-3290: different runners get their own message", () => {
        for (const runner of ["bun test", "pytest", "cargo test", "go test", "jest"]) {
            const msg = buildRefusalMessage(runner);
            expect(msg).toContain(runner.split(" ")[0]);
        }
    });
});
describe("RNF-3281: the check is fast and runs before the turn", () => {
    it("RNF-3281: 100 checks complete in <5 ms", () => {
        const start = performance.now();
        for (let i = 0; i < 100; i += 1) {
            isTestExecutorCall("vitest run tests/unit");
        }
        expect(performance.now() - start).toBeLessThan(5);
    });
});
import { buildRefusalMessage } from "../../../src/repl/test-guard.js";
