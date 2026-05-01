/**
 * Dist smoke tests.
 *
 * These tests import the published bundles directly (not the source) to catch
 * packaging issues that source-only tests would miss:
 *   - missing exports in tsup output
 *   - dropped type-only re-exports
 *   - CJS interop regressions
 *
 * Requires `npm run build` to have produced `dist/`.
 */
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const distDir = resolve(here, "..", "..", "dist");
const esmPath = resolve(distDir, "index.js");
const cjsPath = resolve(distDir, "index.cjs");

// Skip the entire dist suite when the bundle hasn't been built yet so
// `vitest run` works on a fresh clone. CI runs `npm run build` first
// (see .github/workflows/ci.yml) so these tests always execute there.
const distBuilt = existsSync(esmPath) && existsSync(cjsPath);
const describeIfBuilt = distBuilt ? describe : describe.skip;

const expectedFunctionExports = [
  "retry",
  "withTimeout",
  "pLimit",
  "memoize",
  "deepMerge",
  "isDefined",
  "isNonEmptyString",
  "isPlainObject",
  "readTextFile",
  "readTextFileSync",
  "readTextFileIfExists",
  "readTextFileIfExistsSync",
  "readBytes",
  "readBytesSync",
  "readJsonFile",
  "readJsonFileSync",
  "readJsonFileIfExists",
  "readJsonFileIfExistsSync",
  "readJsoncFile",
  "readJsoncFileSync",
  "readTextFiles",
  "readTextFilesSettled",
  "readTextFilesAsRecord",
  "readLines",
  "pathExists",
  "pathExistsSync",
  "isScriptSourcePath",
];

const expectedClassExports = [
  "AbortError",
  "TimeoutError",
  "RetryExhaustedError",
  "IoError",
];

const expectedConstantExports = ["UTF8_BOM", "SCRIPT_SOURCE_EXTENSIONS"];

describeIfBuilt("dist bundles", () => {
  it("has built ESM and CJS entry files", () => {
    expect(existsSync(esmPath)).toBe(true);
    expect(existsSync(cjsPath)).toBe(true);
  });

  it("ESM bundle exports every public function, class, constant, and the read namespace", async () => {
    const mod = (await import(esmPath)) as Record<string, unknown>;
    for (const name of expectedFunctionExports) {
      expect(typeof mod[name], `${name} should be a function`).toBe("function");
    }
    for (const name of expectedClassExports) {
      expect(typeof mod[name], `${name} should be a class`).toBe("function");
    }
    for (const name of expectedConstantExports) {
      expect(mod[name], `${name} should be defined`).toBeDefined();
    }
    expect(typeof mod.read, "read namespace should be an object").toBe("object");
    const read = mod.read as Record<string, unknown>;
    expect(typeof read.text).toBe("function");
    expect(typeof read.json).toBe("function");
    expect(typeof read.jsonc).toBe("function");
    expect(typeof read.lines).toBe("function");
    expect(typeof read.exists).toBe("function");
  });

  it("CJS bundle exports the same surface", () => {
    const requireCjs = createRequire(import.meta.url);
    const mod = requireCjs(cjsPath) as Record<string, unknown>;
    for (const name of expectedFunctionExports) {
      expect(typeof mod[name], `${name} should be a function`).toBe("function");
    }
    for (const name of expectedClassExports) {
      expect(typeof mod[name], `${name} should be a class`).toBe("function");
    }
    for (const name of expectedConstantExports) {
      expect(mod[name], `${name} should be defined`).toBeDefined();
    }
    expect(typeof mod.read).toBe("object");
  });

  it("ESM and CJS expose the same export names", async () => {
    const esm = (await import(esmPath)) as Record<string, unknown>;
    const requireCjs = createRequire(import.meta.url);
    const cjs = requireCjs(cjsPath) as Record<string, unknown>;

    const esmKeys = Object.keys(esm)
      .filter((k) => k !== "default")
      .sort();
    const cjsKeys = Object.keys(cjs)
      .filter((k) => k !== "default" && k !== "__esModule")
      .sort();

    expect(esmKeys).toEqual(cjsKeys);
  });

  it("ESM readJsonFile actually parses JSON end-to-end", async () => {
    const mod = (await import(esmPath)) as {
      readJsonFile: <T>(path: string) => Promise<T>;
    };
    const pkg = await mod.readJsonFile<{ name: string }>(
      resolve(here, "..", "..", "package.json")
    );
    expect(pkg.name).toBe("reliable-node-utils");
  });

  it("CJS IoError instances inherit from Error", () => {
    const requireCjs = createRequire(import.meta.url);
    const { IoError } = requireCjs(cjsPath) as {
      IoError: new (msg: string, code?: string, path?: string) => Error;
    };
    const err = new IoError("boom", "ENOENT", "/x");
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe("IoError");
  });
});
