import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    coverage: { provider: "v8", reporter: ["text", "html"] },
    pool: "forks",
    // Integration tests spawn real lua5.1/rep.lua processes (~30-80ms each)
    testTimeout: 10_000,
    hookTimeout: 10_000,
  },
});
