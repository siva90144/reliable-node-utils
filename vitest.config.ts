import { defineConfig } from "vitest/config";
import { resolve } from "path";

export default defineConfig({
  test: {
    globals: false,
    environment: "node",
    include: ["tests/**/*.test.ts"],
    coverage: {
      provider: "v8",
      reporter: ["text", "lcov", "html"],
      include: ["src/**/*.ts"],
      // Only exclude the top-level barrel and pure type files. Nested
      // `index.ts` files (e.g. src/read/index.ts) are real implementation
      // and must be measured.
      exclude: ["src/index.ts", "src/address/types.ts", "**/*.test.ts"],
      thresholds: {
        statements: 90,
        branches: 90,
        functions: 90,
        lines: 90,
      },
    },
  },
  resolve: {
    alias: {
      "reliable-node-utils": resolve(__dirname, "./src/index.ts"),
    },
  },
});
