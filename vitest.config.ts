import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    coverage: { provider: "v8", reporter: ["text", "html"] },
    pool: "forks",
    testTimeout: 30_000,
    slowTestThreshold: 30_000,
    slowTestTimeout: 120_000,
    hookTimeout: 120_000,
    env: { PYREPL_LIBHUB_AUTOINSTALL: "0", PYTHONDONTWRITEBYTECODE: "1" },
    fileParallelism: false,
    setupFiles: ["./tests/setup/host-env.ts", "./tests/setup/state-root.ts", "./tests/setup/reset-i18n.ts", "./tests/setup/clm-provider.ts"],
  },
  // Allow .js imports in tests to resolve to .ts source files.
  // RF-CLM: new src/clm/ modules are .ts only; tests use .js per project convention.
  resolve: {
    extensions: [".ts", ".js", ".mjs", ".cjs", ".json"],
    extensionAlias: {
      ".js": [".ts", ".js"],
      ".mjs": [".mts", ".mjs"],
    },
  },
});
