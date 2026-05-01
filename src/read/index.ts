import {
  createReadStream,
  existsSync,
  readFileSync,
  statSync,
  type PathLike,
} from "node:fs";
import { access, readFile, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { Buffer } from "node:buffer";
import { createInterface } from "node:readline";
import { AbortError, IoError } from "../errors.js";
import { pLimit } from "../async/pLimit.js";

/**
 * File extensions commonly used for JavaScript and TypeScript sources.
 *
 * Intentionally excludes declaration files (`.d.ts`, `.d.mts`, `.d.cts`),
 * data formats (`.json`), and framework SFCs (`.vue`, `.svelte`).
 *
 * @public
 */
export const SCRIPT_SOURCE_EXTENSIONS = [
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
] as const satisfies readonly string[];

const SCRIPT_SOURCE_EXTENSIONS_SET = new Set<string>(SCRIPT_SOURCE_EXTENSIONS);

const UTF8_BOM = "\uFEFF";

/**
 * Common options shared by file readers that touch disk.
 * @public
 */
export interface ReadGuardOptions {
  /**
   * Maximum allowed file size in bytes; rejected with {@link IoError}
   * (code `ERR_FILE_TOO_LARGE`) before any read happens. Verified via `stat`.
   */
  maxBytes?: number;
}

/**
 * Options for {@link readTextFile}.
 * @public
 */
export interface ReadTextFileOptions extends ReadGuardOptions {
  /** Text encoding; defaults to `utf8`. */
  encoding?: BufferEncoding;
  /** Aborts the read; rejects with {@link AbortError}. */
  signal?: AbortSignal;
  /** Strip a leading UTF-8 BOM (`\uFEFF`) from the result. Default: `false`. */
  stripBom?: boolean;
}

/**
 * Options for {@link readTextFileSync} (no `signal`; sync API).
 * @public
 */
export type ReadTextFileSyncOptions = Omit<ReadTextFileOptions, "signal">;

/**
 * Options for {@link readBytes}.
 * @public
 */
export interface ReadBytesOptions extends ReadGuardOptions {
  /** Aborts the read; rejects with {@link AbortError}. */
  signal?: AbortSignal;
}

/**
 * Options for {@link readJsonFile}.
 *
 * Note: `stripBom` defaults to `true` here (BOM-prefixed JSON would otherwise
 * fail to parse).
 *
 * The optional `validate` hook narrows / validates the parsed value at
 * runtime — pair it with libraries like `zod`, `valibot`, or `arktype`.
 *
 * @public
 */
export interface ReadJsonFileOptions<T = unknown> extends ReadTextFileOptions {
  /** Optional reviver passed to `JSON.parse`. */
  reviver?: Parameters<typeof JSON.parse>[1];
  /**
   * Optional validator. When provided, called with the parsed value and
   * its return value becomes the result of the read. Throw to reject.
   */
  validate?: (value: unknown) => T;
}

/**
 * Options for {@link readJsonFileSync}.
 * @public
 */
export type ReadJsonFileSyncOptions<T = unknown> = Omit<ReadJsonFileOptions<T>, "signal">;

/**
 * Options for {@link readJsonFileIfExists}.
 * @public
 */
export interface ReadJsonFileIfExistsOptions<
  T = unknown,
  F = null,
> extends ReadJsonFileOptions<T> {
  /** Value returned when the file does not exist. Default: `null`. */
  fallback?: F;
}

/**
 * Options for {@link readJsoncFile}. Same shape as {@link ReadJsonFileOptions},
 * but the parser also strips `//` line comments, `/* *\/` block comments,
 * and trailing commas in objects/arrays.
 * @public
 */
export interface ReadJsoncFileOptions<T = unknown> extends ReadJsonFileOptions<T> {
  /** Allow trailing commas in objects and arrays. Default: `true`. */
  allowTrailingCommas?: boolean;
}

/**
 * @public
 */
export type ReadJsoncFileSyncOptions<T = unknown> = Omit<
  ReadJsoncFileOptions<T>,
  "signal"
>;

/**
 * Options for {@link readTextFiles}.
 * @public
 */
export interface ReadTextFilesOptions extends ReadTextFileOptions {
  /** Maximum number of concurrent reads. Default: 8. */
  concurrency?: number;
}

/**
 * Per-file outcome from {@link readTextFilesSettled}. Mirrors the shape of
 * `Promise.allSettled` results but with the originating path attached.
 * @public
 */
export type ReadTextFileResult =
  | { path: string; ok: true; value: string }
  | { path: string; ok: false; error: unknown };

/**
 * Options for {@link readLines}.
 * @public
 */
export interface ReadLinesOptions extends ReadGuardOptions {
  /** Text encoding; defaults to `utf8`. */
  encoding?: BufferEncoding;
  /** Aborts the iteration; throws {@link AbortError}. */
  signal?: AbortSignal;
  /** Strip a leading UTF-8 BOM from the very first line. Default: `true`. */
  stripBom?: boolean;
}

/**
 * Options for {@link readTextFileIfExists}.
 * @public
 */
export interface ReadTextFileIfExistsOptions<F = null> extends ReadTextFileOptions {
  /** Value returned when the file does not exist. Default: `null`. */
  fallback?: F;
}

/**
 * Convert any {@link PathLike} into a normalized string suitable for
 * extension matching. Uses `fileURLToPath` for `URL` to handle Windows
 * drive letters and percent-encoding correctly.
 * @internal
 */
function pathStringForMatch(filePath: PathLike): string {
  if (typeof filePath === "string") return filePath;
  if (filePath instanceof URL) {
    if (filePath.protocol !== "file:") return filePath.toString();
    return fileURLToPath(filePath);
  }
  return filePath.toString();
}

/**
 * Best-effort string for use in error messages.
 * @internal
 */
function pathForError(filePath: PathLike): string {
  try {
    return pathStringForMatch(filePath);
  } catch {
    return String(filePath);
  }
}

/**
 * @internal
 */
function assertValidPath(filePath: unknown, fnName: string): void {
  if (
    typeof filePath !== "string" &&
    !(filePath instanceof URL) &&
    !Buffer.isBuffer(filePath)
  ) {
    throw new TypeError(`${fnName}: filePath must be a string, URL, or Buffer`);
  }
  if (typeof filePath === "string" && filePath.trim() === "") {
    throw new TypeError(`${fnName}: filePath must be a non-empty string`);
  }
}

/**
 * @internal
 */
function assertValidEncoding(encoding: unknown, fnName: string): void {
  if (encoding !== undefined && typeof encoding !== "string") {
    throw new TypeError(`${fnName}: encoding must be a string`);
  }
  if (typeof encoding === "string" && !Buffer.isEncoding(encoding)) {
    throw new TypeError(
      `${fnName}: encoding "${encoding}" is not a supported BufferEncoding`
    );
  }
}

/**
 * @internal
 */
function assertValidSignal(signal: unknown, fnName: string): void {
  if (signal !== undefined && !(signal instanceof AbortSignal)) {
    throw new TypeError(`${fnName}: signal must be an AbortSignal`);
  }
}

/**
 * @internal
 */
function assertValidMaxBytes(maxBytes: unknown, fnName: string): void {
  if (maxBytes === undefined) return;
  if (typeof maxBytes !== "number" || !Number.isFinite(maxBytes) || maxBytes < 0) {
    throw new TypeError(`${fnName}: maxBytes must be a finite number >= 0`);
  }
}

/**
 * Identify Node's filesystem-style errors (have a string `code`).
 * @internal
 */
function isErrnoLike(err: unknown): err is NodeJS.ErrnoException & { code?: string } {
  return err !== null && typeof err === "object" && ("code" in err || "errno" in err);
}

/**
 * @internal
 */
function isAbortLike(err: unknown): boolean {
  return (
    err !== null &&
    typeof err === "object" &&
    "name" in err &&
    (err as { name: unknown }).name === "AbortError"
  );
}

/**
 * Re-throw an error from a read operation, normalizing aborts to the
 * project's {@link AbortError} and Node fs errors to {@link IoError}
 * with `path` and `code` context.
 * @internal
 */
function rethrowAsIo(err: unknown, fnName: string, filePath: PathLike): never {
  if (isAbortLike(err)) {
    throw new AbortError("Aborted", { cause: err });
  }
  if (isErrnoLike(err)) {
    const path = pathForError(filePath);
    const code = err.code ?? "EUNKNOWN";
    throw new IoError(`${fnName}: ${code} on ${path}`, code, path, { cause: err });
  }
  throw err;
}

/**
 * Enforce a `maxBytes` cap by `stat`-ing the file first. No-op if `maxBytes`
 * is `undefined`. Throws {@link IoError} with code `ERR_FILE_TOO_LARGE`.
 * @internal
 */
async function enforceMaxBytes(
  filePath: PathLike,
  maxBytes: number | undefined,
  fnName: string
): Promise<void> {
  if (maxBytes === undefined) return;
  let size: number;
  try {
    size = (await stat(filePath)).size;
  } catch (err) {
    rethrowAsIo(err, fnName, filePath);
  }
  if (size > maxBytes) {
    const path = pathForError(filePath);
    throw new IoError(
      `${fnName}: file size ${size} exceeds maxBytes ${maxBytes} on ${path}`,
      "ERR_FILE_TOO_LARGE",
      path
    );
  }
}

/**
 * @internal
 */
function enforceMaxBytesSync(
  filePath: PathLike,
  maxBytes: number | undefined,
  fnName: string
): void {
  if (maxBytes === undefined) return;
  let size: number;
  try {
    size = statSync(filePath).size;
  } catch (err) {
    rethrowAsIo(err, fnName, filePath);
  }
  if (size > maxBytes) {
    const path = pathForError(filePath);
    throw new IoError(
      `${fnName}: file size ${size} exceeds maxBytes ${maxBytes} on ${path}`,
      "ERR_FILE_TOO_LARGE",
      path
    );
  }
}

/**
 * Strip a leading UTF-8 BOM if present.
 * @internal
 */
function maybeStripBom(text: string, strip: boolean | undefined): string {
  if (!strip) return text;
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/**
 * True when the path ends with a known JS/TS source extension
 * (case-insensitive). Uses the file's actual extension rather than a
 * substring match.
 *
 * @public
 */
export function isScriptSourcePath(filePath: PathLike): boolean {
  const s = pathStringForMatch(filePath).toLowerCase();
  const dot = s.lastIndexOf(".");
  if (dot < 0) return false;
  const slash = Math.max(s.lastIndexOf("/"), s.lastIndexOf("\\"));
  if (dot < slash) return false;
  return SCRIPT_SOURCE_EXTENSIONS_SET.has(s.slice(dot));
}

/**
 * Returns `true` when the path exists (regardless of file type), `false`
 * when it does not. Other errors (e.g. `EACCES`) are wrapped in
 * {@link IoError}.
 *
 * @public
 */
export async function pathExists(filePath: PathLike): Promise<boolean> {
  assertValidPath(filePath, "pathExists");
  try {
    await access(filePath);
    return true;
  } catch (err) {
    if (isErrnoLike(err) && err.code === "ENOENT") return false;
    rethrowAsIo(err, "pathExists", filePath);
  }
}

/**
 * Synchronous variant of {@link pathExists}. Returns `false` for any
 * filesystem error (matches `fs.existsSync` semantics).
 *
 * @public
 */
export function pathExistsSync(filePath: PathLike): boolean {
  assertValidPath(filePath, "pathExistsSync");
  return existsSync(filePath);
}

/**
 * Read a file as text (default UTF-8). Works for `.js`, `.ts`, and any
 * other path {@link readFile} accepts (including `file:` URLs).
 *
 * @throws {TypeError} When `filePath`, `encoding`, `signal`, or `maxBytes` is invalid
 * @throws {AbortError} When `signal` is aborted
 * @throws {IoError} When the underlying read fails or `maxBytes` is exceeded
 *
 * @example
 * ```ts
 * import { readTextFile } from "reliable-node-utils";
 * const src = await readTextFile("./src/app.ts");
 * ```
 *
 * @public
 */
export async function readTextFile(
  filePath: PathLike,
  options: ReadTextFileOptions = {}
): Promise<string> {
  const { encoding = "utf8", signal, stripBom, maxBytes } = options;
  assertValidPath(filePath, "readTextFile");
  assertValidEncoding(encoding, "readTextFile");
  assertValidSignal(signal, "readTextFile");
  assertValidMaxBytes(maxBytes, "readTextFile");

  if (signal?.aborted) {
    throw new AbortError("Aborted");
  }

  await enforceMaxBytes(filePath, maxBytes, "readTextFile");

  let text: string;
  try {
    text = await readFile(filePath, { encoding, signal });
  } catch (err) {
    rethrowAsIo(err, "readTextFile", filePath);
  }
  return maybeStripBom(text, stripBom);
}

/**
 * Synchronous variant of {@link readTextFile}.
 *
 * @throws {TypeError} When `filePath`, `encoding`, or `maxBytes` is invalid
 * @throws {IoError} When the underlying read fails or `maxBytes` is exceeded
 *
 * @public
 */
export function readTextFileSync(
  filePath: PathLike,
  options: ReadTextFileSyncOptions = {}
): string {
  const { encoding = "utf8", stripBom, maxBytes } = options;
  assertValidPath(filePath, "readTextFileSync");
  assertValidEncoding(encoding, "readTextFileSync");
  assertValidMaxBytes(maxBytes, "readTextFileSync");
  enforceMaxBytesSync(filePath, maxBytes, "readTextFileSync");

  let text: string;
  try {
    text = readFileSync(filePath, { encoding });
  } catch (err) {
    rethrowAsIo(err, "readTextFileSync", filePath);
  }
  return maybeStripBom(text, stripBom);
}

/**
 * Like {@link readTextFile}, but returns `fallback` (default `null`)
 * when the file does not exist. Other I/O errors still throw.
 *
 * @example
 * ```ts
 * const tsconfig = await readTextFileIfExists("./tsconfig.json", {
 *   fallback: "{}",
 * });
 * ```
 *
 * @public
 */
export async function readTextFileIfExists<F = null>(
  filePath: PathLike,
  options: ReadTextFileIfExistsOptions<F> = {}
): Promise<string | F> {
  const { fallback = null as unknown as F, ...rest } = options;
  try {
    return await readTextFile(filePath, rest);
  } catch (err) {
    if (err instanceof IoError && err.code === "ENOENT") return fallback;
    throw err;
  }
}

/**
 * Synchronous variant of {@link readTextFileIfExists}.
 *
 * @public
 */
export function readTextFileIfExistsSync<F = null>(
  filePath: PathLike,
  options: Omit<ReadTextFileIfExistsOptions<F>, "signal"> = {}
): string | F {
  const { fallback = null as unknown as F, ...rest } = options;
  try {
    return readTextFileSync(filePath, rest);
  } catch (err) {
    if (err instanceof IoError && err.code === "ENOENT") return fallback;
    throw err;
  }
}

/**
 * Read a file as raw bytes.
 *
 * @throws {TypeError} When `filePath`, `signal`, or `maxBytes` is invalid
 * @throws {AbortError} When `signal` is aborted
 * @throws {IoError} When the underlying read fails or `maxBytes` is exceeded
 *
 * @public
 */
export async function readBytes(
  filePath: PathLike,
  options: ReadBytesOptions = {}
): Promise<Buffer> {
  const { signal, maxBytes } = options;
  assertValidPath(filePath, "readBytes");
  assertValidSignal(signal, "readBytes");
  assertValidMaxBytes(maxBytes, "readBytes");

  if (signal?.aborted) {
    throw new AbortError("Aborted");
  }

  await enforceMaxBytes(filePath, maxBytes, "readBytes");

  try {
    return await readFile(filePath, { signal });
  } catch (err) {
    rethrowAsIo(err, "readBytes", filePath);
  }
}

/**
 * Synchronous variant of {@link readBytes}.
 *
 * @throws {TypeError} When `filePath` or `maxBytes` is invalid
 * @throws {IoError} When the underlying read fails or `maxBytes` is exceeded
 *
 * @public
 */
export function readBytesSync(
  filePath: PathLike,
  options: Omit<ReadBytesOptions, "signal"> = {}
): Buffer {
  const { maxBytes } = options;
  assertValidPath(filePath, "readBytesSync");
  assertValidMaxBytes(maxBytes, "readBytesSync");
  enforceMaxBytesSync(filePath, maxBytes, "readBytesSync");
  try {
    return readFileSync(filePath);
  } catch (err) {
    rethrowAsIo(err, "readBytesSync", filePath);
  }
}

/**
 * Read and parse a JSON file. Combines {@link readTextFile} with
 * `JSON.parse`. `stripBom` defaults to `true`.
 *
 * On parse failure, throws a `SyntaxError` whose message includes the file
 * path for easier debugging in multi-file pipelines.
 *
 * Pass `validate` to runtime-check the parsed value (e.g. via `zod`); its
 * return value becomes the typed result.
 *
 * @throws {TypeError} When inputs are invalid
 * @throws {AbortError} When `signal` is aborted
 * @throws {IoError} When the underlying read fails or `maxBytes` is exceeded
 * @throws {SyntaxError} When the file contents are not valid JSON
 *
 * @example
 * ```ts
 * interface Config { port: number }
 * const cfg = await readJsonFile<Config>("./config.json");
 * ```
 *
 * @example
 * ```ts
 * import { z } from "zod";
 * const Config = z.object({ port: z.number() });
 * const cfg = await readJsonFile("./config.json", {
 *   validate: (v) => Config.parse(v),
 * });
 * ```
 *
 * @public
 */
export async function readJsonFile<T = unknown>(
  filePath: PathLike,
  options: ReadJsonFileOptions<T> = {}
): Promise<T> {
  const { reviver, stripBom = true, validate, ...rest } = options;
  const text = await readTextFile(filePath, { ...rest, stripBom });
  return parseJsonWithContext<T>(text, reviver, filePath, validate);
}

/**
 * Synchronous variant of {@link readJsonFile}.
 *
 * @public
 */
export function readJsonFileSync<T = unknown>(
  filePath: PathLike,
  options: ReadJsonFileSyncOptions<T> = {}
): T {
  const { reviver, stripBom = true, validate, ...rest } = options;
  const text = readTextFileSync(filePath, { ...rest, stripBom });
  return parseJsonWithContext<T>(text, reviver, filePath, validate);
}

/**
 * Like {@link readJsonFile}, but returns `fallback` (default `null`)
 * when the file does not exist. Other I/O errors and JSON parse errors
 * still throw.
 *
 * @public
 */
export async function readJsonFileIfExists<T = unknown, F = null>(
  filePath: PathLike,
  options: ReadJsonFileIfExistsOptions<T, F> = {}
): Promise<T | F> {
  const { fallback = null as unknown as F, ...rest } = options;
  try {
    return await readJsonFile<T>(filePath, rest);
  } catch (err) {
    if (err instanceof IoError && err.code === "ENOENT") return fallback;
    throw err;
  }
}

/**
 * Synchronous variant of {@link readJsonFileIfExists}.
 *
 * @public
 */
export function readJsonFileIfExistsSync<T = unknown, F = null>(
  filePath: PathLike,
  options: Omit<ReadJsonFileIfExistsOptions<T, F>, "signal"> = {}
): T | F {
  const { fallback = null as unknown as F, ...rest } = options;
  try {
    return readJsonFileSync<T>(filePath, rest);
  } catch (err) {
    if (err instanceof IoError && err.code === "ENOENT") return fallback;
    throw err;
  }
}

/**
 * Read and parse a JSONC (JSON with comments) file. Strips `//` line
 * comments, `/* *\/` block comments, and trailing commas in objects/arrays
 * (controlled by `allowTrailingCommas`, default `true`).
 *
 * Useful for `tsconfig.json`-style configuration files.
 *
 * @throws {TypeError} When inputs are invalid
 * @throws {AbortError} When `signal` is aborted
 * @throws {IoError} When the underlying read fails or `maxBytes` is exceeded
 * @throws {SyntaxError} When the file contents are not valid JSON after stripping
 *
 * @public
 */
export async function readJsoncFile<T = unknown>(
  filePath: PathLike,
  options: ReadJsoncFileOptions<T> = {}
): Promise<T> {
  const {
    reviver,
    stripBom = true,
    validate,
    allowTrailingCommas = true,
    ...rest
  } = options;
  const text = await readTextFile(filePath, { ...rest, stripBom });
  const cleaned = stripJsonc(text, allowTrailingCommas);
  return parseJsonWithContext<T>(cleaned, reviver, filePath, validate);
}

/**
 * Synchronous variant of {@link readJsoncFile}.
 *
 * @public
 */
export function readJsoncFileSync<T = unknown>(
  filePath: PathLike,
  options: ReadJsoncFileSyncOptions<T> = {}
): T {
  const {
    reviver,
    stripBom = true,
    validate,
    allowTrailingCommas = true,
    ...rest
  } = options;
  const text = readTextFileSync(filePath, { ...rest, stripBom });
  const cleaned = stripJsonc(text, allowTrailingCommas);
  return parseJsonWithContext<T>(cleaned, reviver, filePath, validate);
}

/**
 * Strip JSONC features (line/block comments and, optionally, trailing
 * commas) in a single string-aware pass. Strings (including escapes) are
 * preserved verbatim.
 * @internal
 */
function stripJsonc(src: string, allowTrailingCommas: boolean): string {
  let out = "";
  let i = 0;
  let inString = false;
  while (i < src.length) {
    const c = src[i];
    const next = src[i + 1];

    if (inString) {
      if (c === "\\") {
        out += c + (next ?? "");
        i += 2;
        continue;
      }
      if (c === '"') inString = false;
      out += c;
      i++;
      continue;
    }

    if (c === '"') {
      inString = true;
      out += c;
      i++;
      continue;
    }

    if (c === "/" && next === "/") {
      i += 2;
      while (i < src.length && src[i] !== "\n") i++;
      continue;
    }

    if (c === "/" && next === "*") {
      i += 2;
      while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) {
        i++;
      }
      i += 2;
      continue;
    }

    if (allowTrailingCommas && c === ",") {
      let j = i + 1;
      while (j < src.length && /\s/.test(src[j] as string)) j++;
      const after = src[j];
      if (after === "}" || after === "]") {
        i++;
        continue;
      }
    }

    out += c;
    i++;
  }
  return out;
}

/**
 * @internal
 */
function parseJsonWithContext<T>(
  text: string,
  reviver: ReadJsonFileOptions<T>["reviver"],
  filePath: PathLike,
  validate?: (value: unknown) => T
): T {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text, reviver);
  } catch (err) {
    const path = pathForError(filePath);
    const original = err instanceof Error ? err.message : String(err);
    const wrapped = new SyntaxError(`Failed to parse JSON in ${path}: ${original}`);
    (wrapped as Error & { cause?: unknown }).cause = err;
    throw wrapped;
  }
  return validate ? validate(parsed) : (parsed as T);
}

/**
 * Read multiple files as text concurrently, capped by `concurrency`.
 * Internally uses {@link pLimit}. Result order matches input order.
 *
 * If `signal` aborts, queued reads are skipped and the returned promise
 * rejects with {@link AbortError}.
 *
 * @public
 */
export async function readTextFiles(
  filePaths: ReadonlyArray<PathLike>,
  options: ReadTextFilesOptions = {}
): Promise<string[]> {
  if (!Array.isArray(filePaths)) {
    throw new TypeError("readTextFiles: filePaths must be an array");
  }
  const { concurrency = 8, signal, ...readOpts } = options;
  if (
    typeof concurrency !== "number" ||
    !Number.isInteger(concurrency) ||
    concurrency < 1
  ) {
    throw new TypeError("readTextFiles: concurrency must be an integer >= 1");
  }
  assertValidSignal(signal, "readTextFiles");
  for (const p of filePaths) assertValidPath(p, "readTextFiles");

  const limit = pLimit(concurrency);
  return Promise.all(
    filePaths.map((p) =>
      limit(() => {
        if (signal?.aborted) {
          return Promise.reject(new AbortError("Aborted"));
        }
        return readTextFile(p, { ...readOpts, signal });
      })
    )
  );
}

/**
 * Like {@link readTextFiles}, but never rejects on a per-file failure;
 * returns one {@link ReadTextFileResult} per input describing success or
 * the captured error. Useful when one bad file shouldn't fail the batch.
 *
 * Order matches the input order.
 *
 * @public
 */
export async function readTextFilesSettled(
  filePaths: ReadonlyArray<PathLike>,
  options: ReadTextFilesOptions = {}
): Promise<ReadTextFileResult[]> {
  if (!Array.isArray(filePaths)) {
    throw new TypeError("readTextFilesSettled: filePaths must be an array");
  }
  const { concurrency = 8, signal, ...readOpts } = options;
  if (
    typeof concurrency !== "number" ||
    !Number.isInteger(concurrency) ||
    concurrency < 1
  ) {
    throw new TypeError("readTextFilesSettled: concurrency must be an integer >= 1");
  }
  assertValidSignal(signal, "readTextFilesSettled");
  for (const p of filePaths) assertValidPath(p, "readTextFilesSettled");

  const limit = pLimit(concurrency);
  return Promise.all(
    filePaths.map(async (p): Promise<ReadTextFileResult> => {
      const path = pathForError(p);
      try {
        const value = await limit(() => {
          if (signal?.aborted) {
            return Promise.reject(new AbortError("Aborted"));
          }
          return readTextFile(p, { ...readOpts, signal });
        });
        return { path, ok: true, value };
      } catch (error) {
        return { path, ok: false, error };
      }
    })
  );
}

/**
 * Like {@link readTextFiles}, but returns a `Record<string, string>` keyed
 * by each input path (stringified). If two inputs normalize to the same
 * path, the later one wins.
 *
 * @public
 */
export async function readTextFilesAsRecord(
  filePaths: ReadonlyArray<PathLike>,
  options: ReadTextFilesOptions = {}
): Promise<Record<string, string>> {
  const values = await readTextFiles(filePaths, options);
  const out: Record<string, string> = {};
  filePaths.forEach((p, i) => {
    out[pathForError(p)] = values[i] as string;
  });
  return out;
}

/**
 * Stream a file line-by-line as an async iterable. Backed by
 * `readline.createInterface(createReadStream(...))`, so memory usage stays
 * bounded regardless of file size.
 *
 * Both `\n` and `\r\n` are treated as line terminators.
 *
 * @example
 * ```ts
 * for await (const line of readLines("./big.log")) {
 *   if (line.includes("ERROR")) console.log(line);
 * }
 * ```
 *
 * @throws {TypeError} When inputs are invalid
 * @throws {AbortError} When `signal` is aborted
 * @throws {IoError} When the underlying stream fails or `maxBytes` is exceeded
 *
 * @public
 */
export async function* readLines(
  filePath: PathLike,
  options: ReadLinesOptions = {}
): AsyncIterableIterator<string> {
  const { encoding = "utf8", signal, stripBom = true, maxBytes } = options;
  assertValidPath(filePath, "readLines");
  assertValidEncoding(encoding, "readLines");
  assertValidSignal(signal, "readLines");
  assertValidMaxBytes(maxBytes, "readLines");

  if (signal?.aborted) {
    throw new AbortError("Aborted");
  }

  await enforceMaxBytes(filePath, maxBytes, "readLines");

  const stream = createReadStream(filePath, { encoding });
  const rl = createInterface({ input: stream, crlfDelay: Infinity });

  const onAbort = () => {
    rl.close();
    stream.destroy();
  };
  signal?.addEventListener("abort", onAbort, { once: true });

  let first = true;
  try {
    for await (const line of rl) {
      if (signal?.aborted) {
        throw new AbortError("Aborted");
      }
      if (first) {
        first = false;
        yield maybeStripBom(line, stripBom);
        continue;
      }
      yield line;
    }
  } catch (err) {
    if (signal?.aborted || isAbortLike(err)) {
      throw new AbortError("Aborted", { cause: err });
    }
    rethrowAsIo(err, "readLines", filePath);
  } finally {
    signal?.removeEventListener("abort", onAbort);
    rl.close();
    stream.destroy();
  }
}

// re-export so consumers can import from a single place
export { UTF8_BOM };

/**
 * Grouped namespace export. Convenient for files that use many readers:
 *
 * ```ts
 * import { read } from "reliable-node-utils";
 * const cfg = await read.json<Cfg>("./config.json");
 * for await (const line of read.lines("./big.log")) { ... }
 * ```
 *
 * @public
 */
export const read = {
  text: readTextFile,
  textSync: readTextFileSync,
  textIfExists: readTextFileIfExists,
  textIfExistsSync: readTextFileIfExistsSync,
  texts: readTextFiles,
  textsSettled: readTextFilesSettled,
  textsAsRecord: readTextFilesAsRecord,
  bytes: readBytes,
  bytesSync: readBytesSync,
  json: readJsonFile,
  jsonSync: readJsonFileSync,
  jsonIfExists: readJsonFileIfExists,
  jsonIfExistsSync: readJsonFileIfExistsSync,
  jsonc: readJsoncFile,
  jsoncSync: readJsoncFileSync,
  lines: readLines,
  exists: pathExists,
  existsSync: pathExistsSync,
  isScriptSource: isScriptSourcePath,
  scriptSourceExtensions: SCRIPT_SOURCE_EXTENSIONS,
} as const;
