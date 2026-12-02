import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  test: {
    globals: false,
    environment: "node",
    include: [
      "packages/*/src/**/*.test.ts",
      "apps/*/src/**/*.test.ts",
      "packages/evals/src/**/*.test.ts",
    ],
    testTimeout: 30_000,
  },
  resolve: {
    alias: {
      "@signal/domain": path.resolve(__dirname, "packages/domain/src"),
      "@signal/db": path.resolve(__dirname, "packages/db/src"),
      "@signal/news": path.resolve(__dirname, "packages/news/src"),
      "@signal/llm": path.resolve(__dirname, "packages/llm/src"),
      "@signal/evals": path.resolve(__dirname, "packages/evals/src"),
    },
  },
});
