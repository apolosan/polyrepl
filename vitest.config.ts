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
    testTimeout: 30_000,
    slowTestTimeout: 60_000,
    hookTimeout: 30_000,
    // RNF-08: load the locale-isolation setup file in EVERY test process so
    // the in-memory locale cache is reset + forced to en-us per test,
    // independent of the persisted `.agent/polyrepl-state.json` value.
    setupFiles: ["./tests/setup/reset-i18n.ts"],
  },
});
