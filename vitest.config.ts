import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    coverage: { provider: "v8", reporter: ["text", "html"] },
    pool: "forks",
    // Integration tests spawn real lua5.1/rep.lua processes (~30-80ms each)
    // M3b: pyrepl integration needs ~10-15s for first dump + respawn race (RNF-26 deviation).
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // RNF-08: load the locale-isolation setup file in EVERY test process so
    // the in-memory locale cache is reset + forced to en-us per test,
    // independent of the persisted `.agent/polyrepl-state.json` value.
    setupFiles: ["./tests/setup/reset-i18n.ts"],
  },
});
