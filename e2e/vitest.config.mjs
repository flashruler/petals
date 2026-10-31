import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["e2e/**/*.test.mjs"],
    testTimeout: 30_000,
    hookTimeout: 10_000,
  },
});
