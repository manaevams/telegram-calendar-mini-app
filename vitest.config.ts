import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    coverage: {
      reporter: ["text", "html"],
    },
    environment: "node",
    globals: true,
    include: ["tests/**/*.test.ts"],
    hookTimeout: 30_000,
    restoreMocks: true,
    testTimeout: 15_000,
  },
});
