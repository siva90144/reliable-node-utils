---
"reliable-node-utils": minor
---

Add the `read*` module: type-safe `node:fs` wrappers for text, JSON, JSONC,
binary, line-streamed, and batched file reads.

New functions

- `readTextFile` / `readTextFileSync` — UTF-8 text reads with
  `AbortSignal`, `maxBytes`, and `stripBom`.
- `readTextFileIfExists` / `readTextFileIfExistsSync` — returns `fallback`
  (default `null`) on `ENOENT`; other errors still throw.
- `readBytes` / `readBytesSync` — raw `Buffer` reads with `AbortSignal`
  and `maxBytes`.
- `readJsonFile<T>` / `readJsonFileSync<T>` — `JSON.parse` with optional
  `validate` hook (works with `zod`/`valibot`) and BOM stripping by
  default. `SyntaxError`s include the file path.
- `readJsonFileIfExists<T,F>` / `readJsonFileIfExistsSync<T,F>` —
  `ENOENT`-only fallback; other errors and `SyntaxError` still throw.
- `readJsoncFile<T>` / `readJsoncFileSync<T>` — JSON-with-comments
  parser; strips `//`, `/* */`, and trailing commas in a string-aware
  pass.
- `readTextFiles(paths, opts?)` — concurrent batch read backed by
  `pLimit` with abort short-circuit.
- `readTextFilesSettled` — never rejects per file; returns
  `ReadTextFileResult[]` with one entry per input.
- `readTextFilesAsRecord` — same as `readTextFiles` but keyed by path
  (later input wins on duplicates).
- `readLines` — bounded-memory `AsyncIterable<string>`; honors `\n`
  and `\r\n`.
- `pathExists` / `pathExistsSync` — boolean existence helpers.
- `isScriptSourcePath` — case-insensitive predicate against
  `SCRIPT_SOURCE_EXTENSIONS` (`.ts/.tsx/.mts/.cts/.js/.jsx/.mjs/.cjs`).
- `read.*` — grouped namespace export for ergonomic imports.
- `UTF8_BOM` — exposed `\uFEFF` constant.

New error class

- `IoError` (extends `UtilsError`) — wraps Node fs errors with
  typed `code` and `path` and preserves the original via `cause`.

Behavior

- Every async reader normalizes Node's native `AbortError` to the
  project's `AbortError` so `instanceof` checks are consistent across
  `retry`, `withTimeout`, and the read module.
- All readers validate inputs (path, encoding, signal, maxBytes,
  concurrency) and throw `TypeError` on invalid options.
- `tsconfig.json` now declares `"types": ["node"]` and explicit
  `typeRoots` so editors reliably resolve Node's ambient types.
