import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    coverage: {
      provider: "v8",
      reporter: ["text", "json", "html"],
      exclude: [
        "**/dist/**",
        "**/main.ts",
        "**/server.ts",
        "**/vite.config.ts",
        "**/playwright-browser.ts",
      ],
      thresholds: {
        lines: 80,
        functions: 80,
        statements: 80,
        branches: 70,
      },
    },
    include: ["apps/**/test/**/*.test.ts", "packages/**/test/**/*.test.ts"],
    passWithNoTests: false,
    restoreMocks: true,
  },
});
