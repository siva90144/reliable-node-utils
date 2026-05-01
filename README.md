# reliable-node-utils

Reliable, type-safe utilities for Node.js and TypeScript:

- `retry` with exponential backoff, jitter, hooks, and `AbortSignal`
- `withTimeout` for promise/function timeboxing with abort support
- `pLimit` for concurrency control
- `memoize` with TTL, max size, and custom keying
- `deepMerge` for safe recursive object merging
- File reading: text, JSON, bytes, line-stream, batch, BOM strip, size cap
- Runtime guards: `isDefined`, `isNonEmptyString`, `isPlainObject`
- Realistic name generators with uniqueness helpers
- Postal-code/address utilities with USPS-first US verification

Built in strict TypeScript and published as both **ESM + CJS** with bundled `.d.ts` types.

## Table of Contents

- [Why this package](#why-this-package)
- [Install](#install)
- [Quick start](#quick-start)
- [Compatibility](#compatibility)
- [API reference](#api-reference)
  - [`retry(fn, options?)`](#retryfn-options)
  - [`withTimeout(promiseOrFn, ms, options?)`](#withtimeoutpromiseorfn-ms-options)
  - [`pLimit(concurrency)`](#plimitconcurrency)
  - [`memoize(fn, options?)`](#memoizefn-options)
  - [`deepMerge(a, b)`](#deepmergea-b)
  - [Read utilities (`read*`)](#read-utilities-read)
  - [Guards](#guards)
  - [Error classes](#error-classes)
- [Utility domains](#utility-domains)
- [Behavior notes and tradeoffs](#behavior-notes-and-tradeoffs)
- [Identity and address utilities](#identity-and-address-utilities)
- [Versioning and deprecation](#versioning-and-deprecation)
- [Maintainer release guide](#maintainer-release-guide)
- [Scripts](#scripts)
- [License](#license)

## Why this package

- **Production-focused defaults** with explicit runtime validation
- **Works everywhere in Node projects** (`import` and `require`)
- **Tree-shake friendly** (named exports only, `sideEffects: false`)
- **Strong tests and coverage thresholds** for confidence

## Install

```bash
npm install reliable-node-utils
```

## Before you start (address utilities)

Address lookup/verification requires provider credentials:

- US: set `USPS_USER_ID` and use `UspsAddressProvider`
- Canada: set `CANADA_POST_KEY` and use `CanadaPostAddressProvider`

Without configured providers/keys, address methods cannot verify real addresses.

## Quick start

### Most common picks

- API calls: `retry` + `withTimeout`
- Concurrency: `pLimit`
- Derived caching: `memoize`
- Loading config: `readJsonFile<T>` (or `readJsoncFile` for `tsconfig`-style files)
- Scanning files: `readTextFiles` (concurrent) / `readTextFilesSettled` (tolerate failures)
- Streaming logs: `readLines` (bounded-memory line iterator)
- Test data names: `generateFullName` or `generateUniqueFullName`
- Real address validation: `getValidAddressByPostalCode` / `verifyAddress` with provider keys

### TypeScript (ESM)

```ts
import {
  retry,
  withTimeout,
  pLimit,
  memoize,
  deepMerge,
  isDefined,
  readJsonFile,
} from "reliable-node-utils";

interface AppConfig { baseUrl: string }
const config = await readJsonFile<AppConfig>("./config.json");

const limit = pLimit(2);

const fetchJson = (url: string) =>
  withTimeout(() => fetch(url).then((r) => r.json()), 5000);

const safeFetch = (url: string) =>
  retry(() => fetchJson(`${config.baseUrl}${url}`), {
    maxAttempts: 3,
    baseDelayMs: 250,
  });

const cachedUser = memoize(
  async (id: string) => safeFetch(`/api/users/${id}`),
  { ttlMs: 60_000, keyFn: (id) => id }
);

const merged = deepMerge({ retries: 2, headers: { a: "1" } }, { headers: { b: "2" } });

const arr: Array<string | undefined> = ["a", undefined, "b"];
const clean = arr.filter(isDefined);
```

### JavaScript (CJS)

```js
const {
  retry,
  withTimeout,
  pLimit,
  memoize,
  deepMerge,
  readJsonFile,
} = require("reliable-node-utils");

(async () => {
  const config = await readJsonFile("./config.json");

  const limit = pLimit(3);
  const get = memoize(
    async (id) =>
      withTimeout(fetch(`${config.baseUrl}/api/${id}`).then((r) => r.json()), 3000),
    { maxSize: 100 }
  );

  await retry(() => limit(() => get("123")), { maxAttempts: 4, baseDelayMs: 200 });
})();
```

## Compatibility

- **Node:** `>=18`
- **Module formats:** ESM and CJS via `exports`
- **Types:** included (`dist/index.d.ts`)
- **Tree-shaking:** named exports + `sideEffects: false`

## API reference

### `retry(fn, options?)`

Retry an async operation with exponential backoff and optional jitter.

```ts
retry<T>(fn: () => Promise<T>, options?: RetryOptions): Promise<T>
```

**Options**

- `maxAttempts?: number` (default `3`) - integer `>= 1`
- `baseDelayMs?: number` (default `1000`) - finite number `>= 0`
- `maxDelayMs?: number` (default `30000`) - finite number `>= baseDelayMs`
- `jitter?: boolean` (default `true`) - full jitter in `[0, computedDelay]`
- `onRetry?: (attempt: number, error: unknown) => void | Promise<void>`
- `signal?: AbortSignal`

**Throws**

- `TypeError` - invalid options
- `AbortError` - aborted via signal
- `RetryExhaustedError` - attempts exhausted (`attempt`, `lastError`)

**Example**

```ts
const response = await retry(() => fetch("/api/data"), {
  maxAttempts: 5,
  baseDelayMs: 250,
  maxDelayMs: 4000,
  onRetry: (attempt, err) => {
    console.warn(`attempt ${attempt} failed`, err);
  },
  signal: controller.signal,
});
```

### `withTimeout(promiseOrFn, ms, options?)`

Apply a timeout to a promise or async function.

```ts
withTimeout<T>(
  promiseOrFn: Promise<T> | (() => Promise<T>),
  ms: number,
  options?: { signal?: AbortSignal }
): Promise<T>
```

**Parameters**

- `ms` must be finite and `>= 0`
- If `signal` is already aborted, function rejects immediately

**Throws**

- `TypeError` - invalid `ms`
- `TimeoutError` - timeout exceeded
- `AbortError` - aborted via signal

**Example**

```ts
const data = await withTimeout(
  () => fetch("/api/data").then((r) => r.json()),
  5000,
  { signal: controller.signal }
);
```

### `pLimit(concurrency)`

Limit concurrent async executions.

```ts
pLimit(concurrency: number): <T, A extends unknown[]>(
  fn: (...args: A) => Promise<T>,
  ...args: A
) => Promise<T>
```

**Parameters**

- `concurrency` must be a finite number `>= 1` (throws `TypeError` otherwise)

**Example**

```ts
const limit = pLimit(2);
const results = await Promise.all([
  limit(() => fetch("/a")),
  limit(() => fetch("/b")),
  limit(() => fetch("/c")),
]);
```

### `memoize(fn, options?)`

Memoize function results with optional expiration and LRU-style size cap.

```ts
memoize<F extends (...args: unknown[]) => unknown>(
  fn: F,
  options?: MemoizeOptions<F>
): F
```

**Options**

- `ttlMs?: number` - entry expiration in milliseconds
- `maxSize?: number` - maximum entries (evicts least recently used)
- `keyFn?: (...args) => string` - custom cache key; default `JSON.stringify(args)`

**Notes**

- `undefined` return values are cached correctly
- If `fn` returns a `Promise`, the promise itself is cached

**Example**

```ts
const getUser = memoize(
  async (id: string) => fetch(`/api/users/${id}`).then((r) => r.json()),
  { ttlMs: 60_000, maxSize: 200, keyFn: (id) => id }
);
```

### `deepMerge(a, b)`

Recursively merge plain objects. `b` overrides `a`.

```ts
deepMerge<T extends object, U extends object>(a: T, b: U): T & U
```

**Behavior**

- merges nested plain objects recursively
- replaces arrays and non-plain objects from `b`
- skips `undefined` values from `b`
- does not mutate inputs
- ignores dangerous keys: `__proto__`, `prototype`, `constructor`

**Example**

```ts
const merged = deepMerge(
  { service: { retries: 2, tags: ["a"] } },
  { service: { retries: 3, tags: ["b"] } }
);
// => { service: { retries: 3, tags: ["b"] } }
```

### Read utilities (`read*`)

Type-safe wrappers around `node:fs` for the most common patterns: text, JSON,
binary, line-streaming, and batch reads. All async variants accept an
`AbortSignal` and reject with the project's `AbortError`. Filesystem failures
are wrapped in `IoError` with `code` and `path` context.

| Function | Purpose |
| --- | --- |
| `readTextFile(path, opts?)` / `readTextFileSync` | Read a file as text (default UTF-8) |
| `readTextFileIfExists(path, opts?)` / `...Sync` | Same, but returns `fallback` (default `null`) on `ENOENT` |
| `readBytes(path, opts?)` / `readBytesSync` | Read a file as a `Buffer` |
| `readJsonFile<T>(path, opts?)` / `...Sync` | Read + `JSON.parse`, generic-typed; supports `validate` hook |
| `readJsonFileIfExists<T,F>(path, opts?)` / `...Sync` | Same, returns `fallback` on `ENOENT` |
| `readJsoncFile<T>(path, opts?)` / `...Sync` | Read JSON-with-comments (strips `//`, `/* */`, trailing commas) |
| `readTextFiles(paths, opts?)` | Concurrent batch text read with `concurrency` cap (uses `pLimit`) |
| `readTextFilesSettled(paths, opts?)` | Same, never rejects per file — returns `ReadTextFileResult[]` |
| `readTextFilesAsRecord(paths, opts?)` | Same, returns `Record<path, contents>` (later input wins on duplicates) |
| `readLines(path, opts?)` | `AsyncIterable<string>` — bounded-memory line stream |
| `pathExists(path)` / `pathExistsSync` | Boolean existence check |
| `isScriptSourcePath(path)` | True for `.ts/.tsx/.mts/.cts/.js/.jsx/.mjs/.cjs` |
| `SCRIPT_SOURCE_EXTENSIONS` | The canonical extension list |
| `UTF8_BOM` | The UTF-8 byte-order-mark constant (`"\uFEFF"`) — useful when you need to write or test for one |
| `read.*` | Grouped namespace (`read.text`, `read.json`, `read.lines`, ...) for ergonomic imports |

**Result types**

- `ReadTextFileResult` — per-file outcome from `readTextFilesSettled`:
  `{ path: string; ok: true; value: string } | { path: string; ok: false; error: unknown }`

**Common options**

- `encoding?: BufferEncoding` (default `"utf8"`) — text reads
- `signal?: AbortSignal` — async reads only
- `stripBom?: boolean` — strip leading UTF-8 BOM. Default `false` for `readTextFile`,
  **`true`** for `readJsonFile` / `readJsoncFile` / `readLines`
- `maxBytes?: number` — `stat`-based size cap; throws `IoError` (`ERR_FILE_TOO_LARGE`)
- `concurrency?: number` (default `8`) — batch readers only
- `reviver?` — JSON readers only; passed to `JSON.parse`
- `validate?: (v: unknown) => T` — JSON readers; runtime narrowing (e.g. `zod`/`valibot`)
- `allowTrailingCommas?: boolean` (default `true`) — `readJsoncFile` only
- `fallback?: F` — `readTextFileIfExists` / `readJsonFileIfExists` only

**Throws**

- `TypeError` — invalid options (path, encoding, signal, maxBytes, concurrency)
- `AbortError` — pre-aborted or mid-flight `signal`
- `IoError` — wraps `ENOENT`, `EACCES`, `EISDIR`, `ERR_FILE_TOO_LARGE`, etc., with `code` and `path`
- `SyntaxError` — `readJsonFile` / `readJsoncFile` parse failures (message includes the file path)

**`*IfExists` behavior**

`readTextFileIfExists` and `readJsonFileIfExists` only swallow `ENOENT` —
returning `fallback` (default `null`). All other errors still throw:
permission failures (`IoError` with `code: "EACCES"`), the path being a
directory (`code: "EISDIR"`), and (for the JSON variant) `SyntaxError` on
malformed contents. Use them for *optional* files, not *forgiving* parsing.

**Example: typed config + cancellable text read**

```ts
import {
  readJsonFile,
  readTextFile,
  AbortError,
  IoError,
} from "reliable-node-utils";

interface AppConfig { port: number; templatesDir: string }

const config = await readJsonFile<AppConfig>("./config.json", {
  maxBytes: 1 * 1024 * 1024,
});

try {
  const html = await readTextFile(`${config.templatesDir}/index.html`, {
    signal: AbortSignal.timeout(2000),
    stripBom: true,
  });
  send(html);
} catch (err) {
  if (err instanceof AbortError) return;
  if (err instanceof IoError && err.code === "ENOENT") return send404();
  throw err;
}
```

**Example: scan, filter, and stream large logs**

```ts
import {
  isScriptSourcePath,
  readLines,
  readTextFiles,
} from "reliable-node-utils";
import { readdir } from "node:fs/promises";
import { join } from "node:path";

const entries = await readdir("./src", { withFileTypes: true });
const sources = entries
  .filter((e) => e.isFile() && isScriptSourcePath(e.name))
  .map((e) => join("./src", e.name));

const contents = await readTextFiles(sources, { concurrency: 16 });
console.log(`scanned ${sources.length} sources`);

for await (const line of readLines("./server.log")) {
  if (line.includes("ERROR")) console.log(line);
}
```

**Example: tsconfig (JSONC) + schema-validated config + batched-with-failures**

```ts
import { z } from "zod";
import {
  read,
  readJsoncFile,
  readTextFilesSettled,
  type ReadTextFileResult,
} from "reliable-node-utils";

// JSON-with-comments + trailing commas
const tsconfig = await readJsoncFile<{ compilerOptions: { target: string } }>(
  "./tsconfig.json"
);

// runtime-validated typed config
const ConfigSchema = z.object({ port: z.number(), name: z.string() });
type Config = z.infer<typeof ConfigSchema>;
const config = await read.json<Config>("./config.json", {
  validate: (v) => ConfigSchema.parse(v),
});

// don't let one bad file kill the batch
const settled: ReadTextFileResult[] = await readTextFilesSettled(
  ["a.ts", "missing.ts", "b.ts"]
);
const failures = settled.filter((r) => !r.ok);
```

**Grouped `read.*` namespace**

```ts
import { read } from "reliable-node-utils";

const cfg = await read.json<{ port: number }>("./config.json");
const opt = await read.textIfExists("./.env", { fallback: "" });
const map = await read.textsAsRecord(["a.ts", "b.ts"]);
for await (const line of read.lines("./big.log")) { /* ... */ }
```

### Guards

- `isDefined<T>(value: T | null | undefined): value is T`
- `isNonEmptyString(value: unknown): value is string`
- `isPlainObject(value: unknown): value is Record<string, unknown>`

**Example**

```ts
const values: Array<string | undefined> = ["a", undefined, "b"];
const defined = values.filter(isDefined); // string[]
```

### Error classes

- `AbortError`
- `TimeoutError`
- `RetryExhaustedError`
- `IoError` — read-utility filesystem failures; carries `code` and `path`

These classes are exported for `instanceof` checks.

## Identity and address utilities

### Names

- `generateFirstName()`
- `generateLastName()`
- `generateFullName()`
- `generateUniqueFirstName(options?)`
- `generateUniqueLastName(options?)`
- `generateUniqueFullName(options?)`
- Providers: `StaticDatasetNameProvider` (default), `FakerNameProvider`, custom `NameProvider`

```ts
import {
  generateUniqueFullName,
  InMemoryUniqueValueStore,
} from "reliable-node-utils";

const store = new InMemoryUniqueValueStore();
const fullName = await generateUniqueFullName({ store });
```

```ts
import { FakerNameProvider, generateFullName } from "reliable-node-utils";

const provider = new FakerNameProvider();
const fullName = generateFullName({ provider });
```

### Address utilities

- `getValidAddressByPostalCode(options)`
- `verifyAddress(options)`
- Providers: `UspsAddressProvider`, `CanadaPostAddressProvider`, `ZippopotamAddressProvider`

```ts
import {
  UspsAddressProvider,
  CanadaPostAddressProvider,
  ZippopotamAddressProvider,
  getValidAddressByPostalCode,
} from "reliable-node-utils";

const providers = [
  new UspsAddressProvider({ userId: process.env.USPS_USER_ID! }),
  new CanadaPostAddressProvider({ key: process.env.CANADA_POST_KEY! }),
  new ZippopotamAddressProvider(),
];

const us = await getValidAddressByPostalCode({
  country: "US",
  postalCode: "10001",
  providers,
});
```

### USPS and Canada note

USPS validates **US** addresses only.  
For Canada, use `CanadaPostAddressProvider` for official Canada Post-backed
validation. `ZippopotamAddressProvider` remains useful as a lightweight fallback
for postal-code consistency checks.

### Environment variables example

```bash
export USPS_USER_ID="your-usps-user-id"
export CANADA_POST_KEY="your-canadapost-key"
```

## Utility domains

### String

| Function | Purpose |
| --- | --- |
| `replaceTemplateValues` | Replace `{key}` tokens with quoted replacement values |
| `splitString` | Split input by delimiter |
| `parseBooleanString` | Strict parse of `"true"`/`"false"` |
| `isNullOrEmptyString` | Null/undefined/empty-after-trim check |
| `snakeToPascalCase` | Convert `snake_case` to `PascalCase` |

Legacy aliases:

- `formatStringValue` -> `replaceTemplateValues`
- `convertToCamelCase` -> `snakeToPascalCase` (legacy name retained; output is PascalCase)

### Random

| Function | Purpose |
| --- | --- |
| `generateRandomAlphanumericString` | Random alphanumeric string |
| `generateRandomNDigitNumber` | Random number with exact digit length |
| `generateRandomAlphabeticString` | Random letters-only string |

Legacy aliases: `getAlphaNumericString`, `generateRandomNumber`, `generateRandomString`.

### JSON

| Function | Purpose |
| --- | --- |
| `updateJsonValues` | Recursively update matching keys in JSON text |

Legacy alias: `updateJsonData`.

### Date

| Function | Purpose |
| --- | --- |
| `getRelativeDate` | Format Today / Yesterday / Year(-1) with pattern |
| `getCurrentTimeInTimeZone` | Format current time as `HH:mm:ss` for any IANA timezone |
| `isValidTimeZone` | Validate IANA timezone support in current runtime |
| `getCurrentTimeInEst` | Convenience helper for `America/New_York` |

Legacy aliases: `getDate`, `printCurrentTimeInEST`.

```ts
import {
  getDate,
  getCurrentTimeInTimeZone,
  getCurrentTimeInEst,
  isValidTimeZone,
} from "reliable-node-utils";

// Relative date formatting
const today = getDate("Today", "yyyy-MM-dd"); // e.g. 2026-03-06

// Any IANA timezone
const utcTime = getCurrentTimeInTimeZone("UTC"); // e.g. 15:04:05
const indiaTime = getCurrentTimeInTimeZone("Asia/Kolkata"); // e.g. 20:34:05

// Validate timezone before formatting
const zone = "America/New_York";
const safeTime = isValidTimeZone(zone) ? getCurrentTimeInTimeZone(zone) : "invalid-timezone";

// EST convenience helper (America/New_York)
const estTime = getCurrentTimeInEst(); // e.g. 10:04:05
```

```js
const {
  getCurrentTimeInTimeZone,
  getCurrentTimeInEst,
  isValidTimeZone,
} = require("reliable-node-utils");

const zone = "Europe/London";
const time = isValidTimeZone(zone)
  ? getCurrentTimeInTimeZone(zone)
  : "invalid-timezone";

console.log("London:", time);
console.log("Eastern:", getCurrentTimeInEst());
```

### Collections

| Function | Purpose |
| --- | --- |
| `renameMapKey` | Rename key in `Map<string, string>` and strip wrapping quotes |

Legacy alias: `updateKey`.

## Behavior notes and tradeoffs

- `retry` uses **full jitter** when `jitter: true`, which helps reduce synchronized retries.
- `withTimeout` cannot cancel the underlying operation by itself; it only rejects the wrapper promise.
  Use your own `AbortController` in underlying APIs (like `fetch`) when cancellation is needed.
- `memoize` default keying uses `JSON.stringify(args)`; for complex or non-serializable args, provide `keyFn`.
- `deepMerge` is intentionally conservative and only deeply merges plain objects.
- Read utilities — `maxBytes` adds one extra `stat` call per read; skip it for hot paths where you already trust the input.
- Read utilities — `readLines` treats both `\n` and `\r\n` as terminators (uses `readline` with `crlfDelay: Infinity`), so files written on Windows behave identically to POSIX.
- Read utilities — `readJsoncFile` strips comments and trailing commas in a single **string-aware** pass; `//`, `/* */`, and `,` inside JSON string literals are preserved verbatim.
- Read utilities — `readTextFilesSettled` never rejects per file; aborts via `signal` surface as failure entries on each in-flight result, so the batch always resolves to one entry per input.
- Read utilities — every async reader's `AbortError` is the project's `AbortError` (from `errors.ts`), not Node's native `DOMException`, so `instanceof AbortError` works consistently across `retry`, `withTimeout`, and the read module.

## Versioning and deprecation

- **Versioning:** [SemVer](https://semver.org/)
- **Deprecation policy:** APIs are marked deprecated in docs/JSDoc before removal in the next major release.

## Maintainer release guide

1. `npm ci`
2. Add a changeset: `npx changeset`
3. Commit and open PR
4. After merge to `main`, release workflow runs version/publish
5. Ensure `NPM_TOKEN` is configured in repo secrets

Local release command:

```bash
npm run release
```

## Scripts

| Command | Description |
| --- | --- |
| `npm run build` | Build ESM + CJS + types |
| `npm run dev` | Watch mode build |
| `npm run lint` | Run ESLint |
| `npm run lint:fix` | Run ESLint with autofix |
| `npm run format` | Run Prettier write |
| `npm run format:check` | Run Prettier check |
| `npm run typecheck` | Run `tsc --noEmit` |
| `npm run test` | Run Vitest |
| `npm run test:coverage` | Run tests with coverage |

## License

Apache-2.0
