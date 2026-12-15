// RF-QA-13 / RNF-QA-12 PASSO 8 (P-15 + F-m-2 + F-m-4):
//   - tsconfig.json must enable `noUncheckedIndexedAccess: true` (F-m-2 / P-15)
//   - vitest.config.ts must default `testTimeout` to 30_000 ms (F-m-4)
//   - vitest.config.ts must expose an opt-in mechanism for slow tests
//     (e.g. an environment variable like SKIP_SLOW=true → only fast tests)
//   - the existing testTimeout must NOT be the only value — slow tests
//     must be opt-in, not silently extended.
import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
const tsconfigPath = path.resolve(process.cwd(), "tsconfig.json");
const vitestConfigPath = path.resolve(process.cwd(), "vitest.config.ts");
function readTsconfig() {
    if (!existsSync(tsconfigPath))
        throw new Error("tsconfig.json missing");
    return readFileSync(tsconfigPath, "utf8");
}
function readVitestConfig() {
    if (!existsSync(vitestConfigPath))
        throw new Error("vitest.config.ts missing");
    return readFileSync(vitestConfigPath, "utf8");
}
describe("PASSO 8 — tsconfig.json noUncheckedIndexedAccess (F-m-2 / P-15)", () => {
    it("PASSO8-P15-1: tsconfig.json enables `noUncheckedIndexedAccess: true`", () => {
        const tsc = readTsconfig();
        expect(tsc).toMatch(/"noUncheckedIndexedAccess"\s*:\s*true/);
        expect(tsc).not.toMatch(/"noUncheckedIndexedAccess"\s*:\s*false/);
    });
    it("PASSO8-P15-2: tsconfig.json preserves `strict: true` alongside the new flag", () => {
        const tsc = readTsconfig();
        expect(tsc).toMatch(/"strict"\s*:\s*true/);
        expect(tsc).toMatch(/"noUncheckedIndexedAccess"\s*:\s*true/);
    });
});
describe("PASSO 8 — vitest.config.ts testTimeout default (F-m-4)", () => {
    it("PASSO8-FM4-1: vitest.config.ts default testTimeout is 30_000 ms", () => {
        const v = readVitestConfig();
        expect(v).toMatch(/testTimeout\s*:\s*30_000/);
    });
    it("PASSO8-FM4-2: vitest.config.ts exposes a slow-test opt-in mechanism (SKIP_SLOW)", () => {
        const v = readVitestConfig();
        // Either: explicit `slowTestTimeout: 60_000` (or similar), or
        // an env-based opt-out like `SKIP_SLOW=...` referenced in setup.
        const hasOptIn = /slowTestTimeout|SKIP_SLOW|@slow/.test(v);
        expect(hasOptIn, "vitest.config.ts must document an opt-in for slow tests").toBe(true);
    });
    it("PASSO8-FM4-3: vitest.config.ts default no longer exceeds 30_000 ms (no silent 60s everywhere)", () => {
        const v = readVitestConfig();
        // The OLD config had `testTimeout: 60_000` as the default. The new one
        // should NOT have 60_000 as the *default* testTimeout (it may still
        // appear as a slowTestTimeout opt-in, but not as the top-level value).
        const lines = v.split("\n");
        for (const line of lines) {
            // The line `testTimeout: 60_000` (or any value > 30_000) would be the
            // OLD behavior — reject it.
            const m = /^\s*testTimeout\s*:\s*(\d[\d_]*)/.exec(line);
            if (m) {
                const value = Number(m[1].replace(/_/g, ""));
                expect(value, `default testTimeout must be <= 30_000, got ${value}`).toBeLessThanOrEqual(30_000);
            }
        }
    });
});
describe("PASSO 8 — slow test gate (F-m-4 opt-in)", () => {
    it("PASSO8-GATE-1: when SKIP_SLOW=1 is set, slow tests must be skipped (runIf style)", () => {
        // We verify the existence of an `it.runIf` or `describe.skipIf` style gate
        // in the test setup file. The cold-boot integration test (polyrepl-tool-queue-integration)
        // is the canonical "slow" test.
        const setupPath = path.resolve(process.cwd(), "tests/setup/reset-i18n.ts");
        if (!existsSync(setupPath)) {
            // If the setup file doesn't exist, the gate must live in vitest.config.ts
            const v = readVitestConfig();
            const hasGate = /it\.runIf|describe\.skipIf|skipIf|runIf/i.test(v);
            expect(hasGate, "vitest.config.ts or tests/setup must define an SKIP_SLOW gate").toBe(true);
            return;
        }
        const setup = readFileSync(setupPath, "utf8");
        const hasGate = /SKIP_SLOW|it\.runIf|describe\.skipIf/i.test(setup);
        expect(hasGate, "tests/setup/reset-i18n.ts must reference SKIP_SLOW or runIf gate").toBe(true);
    });
});
