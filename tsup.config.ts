import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm", "cjs"],
  dts: true,
  sourcemap: true,
  clean: true,
  target: "node18",
  splitting: false,
  treeshake: true,
  minify: false,
  outDir: "dist",
  // @faker-js/faker is ESM-only as of v10. Without bundling it, the CJS
  // output emits `require('@faker-js/faker')`, which Node rejects with
  // ERR_REQUIRE_ESM. Bundling makes the CJS half of the dual-publish work.
  noExternal: ["@faker-js/faker"],
});
