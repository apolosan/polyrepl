import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    coverage: { provider: "v8", reporter: ["text", "html"] },
    pool: "forks",
    // F-m-4 / PASSO 8: default testTimeout is 30s. Tests that depend on cold-boot
    // (e.g. spawning the Python REPL kernel for the first time in a projectRoot)
    // MUST opt-in to `slowTestTimeout: 60_000` by tagging themselves with
    // `it.runIf(!process.env.SKIP_SLOW)` and the `setupFiles` below expose
    // the SKIP_SLOW gate. See tests/setup/reset-i18n.ts.
    // RF-FIX-LIB-02: keep testTimeout at 30s for fast tests (PASSO 8 F-m-4 invariant
    // enforced by tests/unit/tsconfig-strictness.test.ts). Cold-boot integration
    // tests that exceed 30s are auto-classified as slow via slowTestThreshold and
    // get the larger slowTestTimeout budget. Hooks also get the slow budget.
    testTimeout: 30_000,
    slowTestThreshold: 30_000,
    slowTestTimeout: 120_000,
    hookTimeout: 120_000,
    // RNF-08: load the locale-isolation setup file in EVERY test process so
    // the in-memory locale cache is reset + forced to en-us per test,
    // independent of the persisted `.agent/polyrepl-state.json` value.
    setupFiles: ["./tests/setup/reset-i18n.ts"],
  },
});
