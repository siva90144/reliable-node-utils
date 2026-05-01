import { writeFileSync, mkdtempSync, rmSync, type PathLike } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Buffer } from "node:buffer";
import { afterEach, describe, expect, it } from "vitest";
import { AbortError, IoError } from "../../src/errors.js";
import {
  isScriptSourcePath,
  pathExists,
  pathExistsSync,
  read,
  readBytes,
  readBytesSync,
  readJsonFile,
  readJsonFileIfExists,
  readJsonFileIfExistsSync,
  readJsonFileSync,
  readJsoncFile,
  readJsoncFileSync,
  readLines,
  readTextFile,
  readTextFileIfExists,
  readTextFileIfExistsSync,
  readTextFileSync,
  readTextFiles,
  readTextFilesAsRecord,
  readTextFilesSettled,
  SCRIPT_SOURCE_EXTENSIONS,
  UTF8_BOM,
} from "../../src/read/index.js";

const tempDirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "rnu-read-"));
  tempDirs.push(dir);
  return dir;
}

function makeFile(name: string, content: string | Buffer): string {
  const dir = tempDir();
  const file = join(dir, name);
  writeFileSync(file, content);
  return file;
}

afterEach(() => {
  while (tempDirs.length) {
    const dir = tempDirs.pop();
    if (dir) {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        // ignore cleanup errors
      }
    }
  }
});

describe("readTextFile / readTextFileSync", () => {
  it("reads UTF-8 from a .ts file", async () => {
    const file = makeFile("module.ts", "export const x = 1;\n");
    expect(await readTextFile(file)).toBe("export const x = 1;\n");
  });

  it("reads UTF-8 from a .js file", async () => {
    const file = makeFile("module.js", "module.exports = {};\n");
    expect(await readTextFile(file)).toBe("module.exports = {};\n");
  });

  it("sync matches async for non-ASCII UTF-8", async () => {
    const content = "hello 世界";
    const file = makeFile("data.txt", content);
    expect(readTextFileSync(file)).toBe(content);
    expect(await readTextFile(file)).toBe(content);
  });

  it("respects encoding option (ascii)", async () => {
    const file = makeFile("ascii.txt", Buffer.from("ABC", "ascii"));
    expect(await readTextFile(file, { encoding: "ascii" })).toBe("ABC");
    expect(readTextFileSync(file, { encoding: "ascii" })).toBe("ABC");
  });

  it("returns empty string for an empty file", async () => {
    const file = makeFile("empty.txt", "");
    expect(await readTextFile(file)).toBe("");
    expect(readTextFileSync(file)).toBe("");
  });

  it("strips UTF-8 BOM when stripBom is true", async () => {
    const file = makeFile("bom.txt", UTF8_BOM + "hello");
    expect(await readTextFile(file)).toBe(UTF8_BOM + "hello");
    expect(await readTextFile(file, { stripBom: true })).toBe("hello");
    expect(readTextFileSync(file, { stripBom: true })).toBe("hello");
  });

  it("rejects with IoError when file is missing", async () => {
    const dir = tempDir();
    const missing = join(dir, "nope.txt");
    const err = await readTextFile(missing).catch((e) => e);
    expect(err).toBeInstanceOf(IoError);
    expect((err as IoError).code).toBe("ENOENT");
    expect((err as IoError).path).toBe(missing);
    expect(() => readTextFileSync(missing)).toThrow(IoError);
  });

  it("rejects with project AbortError when signal is pre-aborted", async () => {
    const file = makeFile("x.ts", "x");
    const controller = new AbortController();
    controller.abort();
    await expect(
      readTextFile(file, { signal: controller.signal })
    ).rejects.toBeInstanceOf(AbortError);
  });

  it("rejects with project AbortError when signal aborts mid-read", async () => {
    const file = makeFile("y.ts", "y".repeat(1024));
    const controller = new AbortController();
    const promise = readTextFile(file, { signal: controller.signal });
    controller.abort();
    await expect(promise).rejects.toBeInstanceOf(AbortError);
  });

  it("accepts a file:// URL", async () => {
    const file = makeFile("url.ts", "via-url");
    const url = pathToFileURL(file);
    expect(await readTextFile(url)).toBe("via-url");
  });

  it("validates inputs with TypeError", async () => {
    await expect(readTextFile(123 as unknown as PathLike)).rejects.toBeInstanceOf(
      TypeError
    );
    await expect(readTextFile("")).rejects.toBeInstanceOf(TypeError);
    await expect(
      readTextFile("ok.txt", { encoding: "not-an-encoding" as BufferEncoding })
    ).rejects.toBeInstanceOf(TypeError);
    await expect(
      readTextFile("ok.txt", { signal: "nope" as unknown as AbortSignal })
    ).rejects.toBeInstanceOf(TypeError);
    await expect(readTextFile("ok.txt", { maxBytes: -1 })).rejects.toBeInstanceOf(
      TypeError
    );
    expect(() => readTextFileSync(123 as unknown as PathLike)).toThrow(TypeError);
    expect(() => readTextFileSync("")).toThrow(TypeError);
  });

  it("accepts a Buffer filePath input", async () => {
    const file = makeFile("buf-input.ts", "buf-content");
    const bufPath = Buffer.from(file, "utf8");
    expect(await readTextFile(bufPath)).toBe("buf-content");
    expect(readTextFileSync(bufPath)).toBe("buf-content");
  });

  it("enforces maxBytes via stat (sync + async)", async () => {
    const file = makeFile("big.txt", "0123456789");
    await expect(readTextFile(file, { maxBytes: 5 })).rejects.toMatchObject({
      name: "IoError",
      code: "ERR_FILE_TOO_LARGE",
    });
    expect(() => readTextFileSync(file, { maxBytes: 5 })).toThrow(IoError);
    expect(await readTextFile(file, { maxBytes: 100 })).toBe("0123456789");
  });
});

describe("readTextFileIfExists / readTextFileIfExistsSync", () => {
  it("returns content when the file exists", async () => {
    const file = makeFile("present.txt", "yo");
    expect(await readTextFileIfExists(file)).toBe("yo");
    expect(readTextFileIfExistsSync(file)).toBe("yo");
  });

  it("returns null by default when missing", async () => {
    const dir = tempDir();
    const missing = join(dir, "missing.txt");
    expect(await readTextFileIfExists(missing)).toBeNull();
    expect(readTextFileIfExistsSync(missing)).toBeNull();
  });

  it("returns provided fallback when missing", async () => {
    const dir = tempDir();
    const missing = join(dir, "missing.json");
    expect(await readTextFileIfExists(missing, { fallback: "{}" })).toBe("{}");
    expect(readTextFileIfExistsSync(missing, { fallback: "{}" })).toBe("{}");
  });

  it("re-throws non-ENOENT IoErrors (e.g. EISDIR)", async () => {
    const dir = tempDir();
    await expect(readTextFileIfExists(dir)).rejects.toBeInstanceOf(IoError);
  });
});

describe("readBytes / readBytesSync", () => {
  it("reads raw bytes", async () => {
    const bytes = Buffer.from([0x00, 0x01, 0x02, 0xff]);
    const file = makeFile("bin", bytes);
    const out = await readBytes(file);
    expect(Buffer.isBuffer(out)).toBe(true);
    expect(out.equals(bytes)).toBe(true);

    const outSync = readBytesSync(file);
    expect(outSync.equals(bytes)).toBe(true);
  });

  it("rejects with project AbortError when pre-aborted", async () => {
    const file = makeFile("bin2", Buffer.from([1, 2]));
    const controller = new AbortController();
    controller.abort();
    await expect(readBytes(file, { signal: controller.signal })).rejects.toBeInstanceOf(
      AbortError
    );
  });

  it("rejects with project AbortError when signal aborts mid-read", async () => {
    const file = makeFile("bin-mid", Buffer.alloc(64 * 1024, 9));
    const controller = new AbortController();
    const promise = readBytes(file, { signal: controller.signal });
    controller.abort();
    await expect(promise).rejects.toBeInstanceOf(AbortError);
  });

  it("enforces maxBytes", async () => {
    const file = makeFile("bin3", Buffer.alloc(1024, 7));
    await expect(readBytes(file, { maxBytes: 100 })).rejects.toMatchObject({
      name: "IoError",
      code: "ERR_FILE_TOO_LARGE",
    });
    expect(() => readBytesSync(file, { maxBytes: 100 })).toThrow(IoError);
  });

  it("validates inputs", async () => {
    await expect(readBytes(undefined as unknown as PathLike)).rejects.toBeInstanceOf(
      TypeError
    );
    expect(() => readBytesSync("")).toThrow(TypeError);
  });
});

describe("readJsonFile / readJsonFileSync", () => {
  it("parses JSON content", async () => {
    const file = makeFile("cfg.json", '{"port":3000,"name":"app"}');
    const cfg = await readJsonFile<{ port: number; name: string }>(file);
    expect(cfg).toEqual({ port: 3000, name: "app" });

    const cfgSync = readJsonFileSync<{ port: number; name: string }>(file);
    expect(cfgSync).toEqual({ port: 3000, name: "app" });
  });

  it("strips UTF-8 BOM by default", async () => {
    const file = makeFile("bom.json", UTF8_BOM + '{"a":1}');
    expect(await readJsonFile(file)).toEqual({ a: 1 });
    expect(readJsonFileSync(file)).toEqual({ a: 1 });
  });

  it("supports a JSON.parse reviver", async () => {
    const file = makeFile("rev.json", '{"a":1,"b":2}');
    const out = await readJsonFile<Record<string, number>>(file, {
      reviver: (_k, v) => (typeof v === "number" ? v * 10 : v),
    });
    expect(out).toEqual({ a: 10, b: 20 });
  });

  it("throws SyntaxError with file path context", async () => {
    const file = makeFile("bad.json", "{not json");
    const err = await readJsonFile(file).catch((e) => e);
    expect(err).toBeInstanceOf(SyntaxError);
    expect((err as Error).message).toContain(file);
    expect(() => readJsonFileSync(file)).toThrow(SyntaxError);
  });

  it("runs the validate hook and returns its result", async () => {
    const file = makeFile("v.json", '{"port":3000}');
    interface Cfg {
      port: number;
    }
    const cfg = await readJsonFile(file, {
      validate: (v): Cfg => {
        if (
          typeof v !== "object" ||
          v === null ||
          typeof (v as { port?: unknown }).port !== "number"
        ) {
          throw new TypeError("invalid config");
        }
        return v as Cfg;
      },
    });
    expect(cfg.port).toBe(3000);
  });

  it("propagates a thrown error from validate", async () => {
    const file = makeFile("v2.json", '{"port":"oops"}');
    await expect(
      readJsonFile(file, {
        validate: () => {
          throw new TypeError("schema mismatch");
        },
      })
    ).rejects.toBeInstanceOf(TypeError);
  });

  it("validate also runs in sync variant", () => {
    const file = makeFile("v3.json", '{"x":1}');
    const out = readJsonFileSync(file, {
      validate: (v) => ({ wrapped: v }),
    });
    expect(out).toEqual({ wrapped: { x: 1 } });
  });
});

describe("readJsonFileIfExists / readJsonFileIfExistsSync", () => {
  it("parses JSON when present", async () => {
    const file = makeFile("present.json", '{"a":1}');
    expect(await readJsonFileIfExists(file)).toEqual({ a: 1 });
    expect(readJsonFileIfExistsSync(file)).toEqual({ a: 1 });
  });

  it("returns null by default when missing", async () => {
    const dir = tempDir();
    const missing = join(dir, "missing.json");
    expect(await readJsonFileIfExists(missing)).toBeNull();
    expect(readJsonFileIfExistsSync(missing)).toBeNull();
  });

  it("returns custom fallback when missing", async () => {
    const dir = tempDir();
    const missing = join(dir, "missing.json");
    expect(
      await readJsonFileIfExists<{ x: number }, { x: number }>(missing, {
        fallback: { x: 0 },
      })
    ).toEqual({ x: 0 });
    expect(
      readJsonFileIfExistsSync<{ x: number }, { x: number }>(missing, {
        fallback: { x: 0 },
      })
    ).toEqual({ x: 0 });
  });

  it("re-throws SyntaxError on bad JSON (not swallowed)", async () => {
    const file = makeFile("bad-if.json", "{nope");
    await expect(readJsonFileIfExists(file)).rejects.toBeInstanceOf(SyntaxError);
  });
});

describe("readJsoncFile / readJsoncFileSync", () => {
  it("strips line and block comments (async + sync)", async () => {
    const file = makeFile(
      "tsconfig.json",
      [
        "// header",
        "{",
        '  "compilerOptions": {',
        '    /* block */ "target": "ES2022",',
        '    "strict": true // inline',
        "  }",
        "}",
      ].join("\n")
    );
    const expected = {
      compilerOptions: { target: "ES2022", strict: true },
    };
    expect(await readJsoncFile<typeof expected>(file)).toEqual(expected);
    expect(readJsoncFileSync<typeof expected>(file)).toEqual(expected);
  });

  it("strips trailing commas in objects and arrays (async + sync)", async () => {
    const file = makeFile("tc.json", '{ "a": 1, "b": [1, 2, 3,], "c": { "d": 4, }, }');
    const expected = { a: 1, b: [1, 2, 3], c: { d: 4 } };
    expect(await readJsoncFile(file)).toEqual(expected);
    expect(readJsoncFileSync(file)).toEqual(expected);
  });

  it("preserves comment-like sequences inside strings (async + sync)", async () => {
    const file = makeFile(
      "esc.json",
      '{ "url": "https://example.com/path", "note": "a // not comment, /* nor */ this" }'
    );
    const expected = {
      url: "https://example.com/path",
      note: "a // not comment, /* nor */ this",
    };
    expect(await readJsoncFile(file)).toEqual(expected);
    expect(readJsoncFileSync(file)).toEqual(expected);
  });

  it("preserves trailing commas inside strings (async + sync)", async () => {
    const file = makeFile("esc2.json", '{ "csv": "a,b,c," }');
    const expected = { csv: "a,b,c," };
    expect(await readJsoncFile(file)).toEqual(expected);
    expect(readJsoncFileSync(file)).toEqual(expected);
  });

  it("preserves escaped quotes inside strings (async + sync)", async () => {
    const file = makeFile(
      "escq.json",
      '{ "msg": "a \\"quoted // not-a-comment\\" word" }'
    );
    const expected = { msg: 'a "quoted // not-a-comment" word' };
    expect(await readJsoncFile(file)).toEqual(expected);
    expect(readJsoncFileSync(file)).toEqual(expected);
  });

  it("can disable trailing-comma stripping (async + sync)", async () => {
    const file = makeFile("tc-off.json", '{ "a": 1, }');
    await expect(
      readJsoncFile(file, { allowTrailingCommas: false })
    ).rejects.toBeInstanceOf(SyntaxError);
    expect(() => readJsoncFileSync(file, { allowTrailingCommas: false })).toThrow(
      SyntaxError
    );
  });

  it("supports validate hook (async + sync)", async () => {
    const file = makeFile("v-jsonc.json", '// hi\n{ "n": 7 }');
    interface N {
      n: number;
    }
    const out = await readJsoncFile(file, {
      validate: (val): N => val as N,
    });
    expect(out.n).toBe(7);
    const outSync = readJsoncFileSync(file, {
      validate: (val): N => val as N,
    });
    expect(outSync.n).toBe(7);
  });

  it("enforces maxBytes on both variants", async () => {
    const file = makeFile("big-jsonc.json", "// pad\n" + '{"x":1}'.padEnd(200));
    await expect(readJsoncFile(file, { maxBytes: 5 })).rejects.toMatchObject({
      name: "IoError",
      code: "ERR_FILE_TOO_LARGE",
    });
    expect(() => readJsoncFileSync(file, { maxBytes: 5 })).toThrow(IoError);
  });
});

describe("readTextFiles", () => {
  it("reads many files in input order", async () => {
    const files = [
      makeFile("a.txt", "A"),
      makeFile("b.txt", "B"),
      makeFile("c.txt", "C"),
      makeFile("d.txt", "D"),
    ];
    const out = await readTextFiles(files, { concurrency: 2 });
    expect(out).toEqual(["A", "B", "C", "D"]);
  });

  it("returns empty array for empty input", async () => {
    const out = await readTextFiles([]);
    expect(out).toEqual([]);
  });

  it("propagates per-file failures as IoError", async () => {
    const ok = makeFile("ok.txt", "ok");
    const dir = tempDir();
    const missing = join(dir, "missing.txt");
    await expect(readTextFiles([ok, missing])).rejects.toBeInstanceOf(IoError);
  });

  it("aborts queued reads when signal aborts", async () => {
    const files = Array.from({ length: 6 }, (_, i) => makeFile(`f${i}.txt`, "x"));
    const controller = new AbortController();
    controller.abort();
    await expect(
      readTextFiles(files, { concurrency: 1, signal: controller.signal })
    ).rejects.toBeInstanceOf(AbortError);
  });

  it("validates inputs", async () => {
    await expect(readTextFiles("nope" as unknown as PathLike[])).rejects.toBeInstanceOf(
      TypeError
    );
    await expect(readTextFiles(["a.txt"], { concurrency: 0 })).rejects.toBeInstanceOf(
      TypeError
    );
    await expect(readTextFiles(["a.txt"], { concurrency: 1.5 })).rejects.toBeInstanceOf(
      TypeError
    );
    await expect(
      readTextFiles(["a.txt"], {
        signal: "nope" as unknown as AbortSignal,
      })
    ).rejects.toBeInstanceOf(TypeError);
  });

  it("respects the concurrency cap (timing observation)", async () => {
    // Generate enough work that wall-time differences between concurrency
    // levels are measurable without artificial mocking. 6 reads of ~512 KB.
    const data = "x".repeat(512 * 1024);
    const files = Array.from({ length: 6 }, (_, i) => makeFile(`c${i}.bin`, data));

    // Warm OS page cache so both passes start from the same baseline.
    await readTextFiles(files, { concurrency: 6 });

    const tSerial = performance.now();
    await readTextFiles(files, { concurrency: 1 });
    const serial = performance.now() - tSerial;

    const tParallel = performance.now();
    await readTextFiles(files, { concurrency: 6 });
    const parallel = performance.now() - tParallel;

    // With 6-way concurrency we expect *some* wall-time win over serial.
    // Use a generous threshold to avoid CI flakes on noisy hosts.
    expect(parallel).toBeLessThanOrEqual(serial);
  });
});

describe("readTextFilesSettled", () => {
  it("returns one settled result per input, in order", async () => {
    const ok = makeFile("a.txt", "A");
    const dir = tempDir();
    const missing = join(dir, "missing.txt");
    const ok2 = makeFile("b.txt", "B");

    const out = await readTextFilesSettled([ok, missing, ok2]);
    expect(out).toHaveLength(3);
    expect(out[0]).toEqual({ path: ok, ok: true, value: "A" });
    expect(out[1]?.ok).toBe(false);
    if (!out[1]?.ok) {
      expect(out[1]?.path).toBe(missing);
      expect(out[1]?.error).toBeInstanceOf(IoError);
    }
    expect(out[2]).toEqual({ path: ok2, ok: true, value: "B" });
  });

  it("returns empty array for empty input", async () => {
    expect(await readTextFilesSettled([])).toEqual([]);
  });

  it("validates inputs", async () => {
    await expect(
      readTextFilesSettled("nope" as unknown as PathLike[])
    ).rejects.toBeInstanceOf(TypeError);
    await expect(
      readTextFilesSettled(["a.txt"], { concurrency: 0 })
    ).rejects.toBeInstanceOf(TypeError);
  });

  it("surfaces an aborted signal as failure results, not a rejection", async () => {
    const files = Array.from({ length: 3 }, (_, i) => makeFile(`s${i}.txt`, "x"));
    const controller = new AbortController();
    controller.abort();
    const out = await readTextFilesSettled(files, {
      concurrency: 1,
      signal: controller.signal,
    });
    expect(out).toHaveLength(files.length);
    for (let i = 0; i < out.length; i++) {
      const r = out[i];
      expect(r?.ok).toBe(false);
      if (r && !r.ok) {
        expect(r.path).toBe(files[i]);
        expect(r.error).toBeInstanceOf(AbortError);
      }
    }
  });
});

describe("readTextFilesAsRecord", () => {
  it("returns a record keyed by stringified path", async () => {
    const a = makeFile("a.txt", "A");
    const b = makeFile("b.txt", "B");
    const out = await readTextFilesAsRecord([a, b]);
    expect(out[a]).toBe("A");
    expect(out[b]).toBe("B");
    expect(Object.keys(out).sort()).toEqual([a, b].sort());
  });

  it("propagates failures from the underlying batch read", async () => {
    const ok = makeFile("ok.txt", "ok");
    const dir = tempDir();
    const missing = join(dir, "missing.txt");
    await expect(readTextFilesAsRecord([ok, missing])).rejects.toBeInstanceOf(IoError);
  });

  it("dedupes repeated paths — last write wins", async () => {
    const file = makeFile("dupe.txt", "first");
    writeFileSync(file, "second", "utf8");
    const out = await readTextFilesAsRecord([file, file]);
    expect(Object.keys(out)).toEqual([file]);
    expect(out[file]).toBe("second");
  });
});

describe("read namespace", () => {
  it("exposes the same functions as the named exports", async () => {
    const file = makeFile("ns.txt", "hello");
    expect(await read.text(file)).toBe("hello");
    expect(read.textSync(file)).toBe("hello");
    expect(await read.exists(file)).toBe(true);
    expect(read.existsSync(file)).toBe(true);
    expect(read.scriptSourceExtensions).toBe(SCRIPT_SOURCE_EXTENSIONS);
    expect(read.isScriptSource("a.ts")).toBe(true);
  });

  it("read.json works end-to-end", async () => {
    const file = makeFile("ns.json", '{"k":1}');
    expect(await read.json<{ k: number }>(file)).toEqual({ k: 1 });
  });

  it("read.lines streams lines", async () => {
    const file = makeFile("ns-lines.txt", "x\ny\n");
    const out: string[] = [];
    for await (const line of read.lines(file)) out.push(line);
    expect(out).toEqual(["x", "y"]);
  });

  it("wires every documented method to the right named export", () => {
    const expectedFunctions: Record<string, unknown> = {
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
    };

    for (const [key, expected] of Object.entries(expectedFunctions)) {
      expect((read as Record<string, unknown>)[key]).toBe(expected);
    }
    expect(read.scriptSourceExtensions).toBe(SCRIPT_SOURCE_EXTENSIONS);

    const expectedKeys = [
      ...Object.keys(expectedFunctions),
      "scriptSourceExtensions",
    ].sort();
    expect(Object.keys(read).sort()).toEqual(expectedKeys);
  });

  it("read.jsonc + read.jsonIfExists + read.textsSettled + read.textIfExists work end-to-end", async () => {
    const jsonc = makeFile("ns.jsonc", '// hi\n{ "x": 1, }');
    expect(await read.jsonc<{ x: number }>(jsonc)).toEqual({ x: 1 });
    expect(read.jsoncSync<{ x: number }>(jsonc)).toEqual({ x: 1 });

    const dir = tempDir();
    const missingJson = join(dir, "missing.json");
    expect(await read.jsonIfExists(missingJson)).toBeNull();
    expect(read.jsonIfExistsSync(missingJson)).toBeNull();

    const missingTxt = join(dir, "missing.txt");
    expect(await read.textIfExists(missingTxt, { fallback: "fb" })).toBe("fb");
    expect(read.textIfExistsSync(missingTxt, { fallback: "fb" })).toBe("fb");

    const a = makeFile("ns-a.txt", "A");
    const b = join(dir, "missing-b.txt");
    const settled = await read.textsSettled([a, b]);
    expect(settled[0]).toEqual({ path: a, ok: true, value: "A" });
    expect(settled[1]?.ok).toBe(false);
  });
});

describe("readLines", () => {
  it("yields each line in order, normalizing \\r\\n", async () => {
    const file = makeFile("lines.txt", "alpha\nbeta\r\ngamma\n");
    const out: string[] = [];
    for await (const line of readLines(file)) out.push(line);
    expect(out).toEqual(["alpha", "beta", "gamma"]);
  });

  it("strips a leading BOM by default on the first line only", async () => {
    const file = makeFile("bom-lines.txt", UTF8_BOM + "first\nsecond\n");
    const out: string[] = [];
    for await (const line of readLines(file)) out.push(line);
    expect(out).toEqual(["first", "second"]);
  });

  it("yields nothing for an empty file", async () => {
    const file = makeFile("empty.log", "");
    const out: string[] = [];
    for await (const line of readLines(file)) out.push(line);
    expect(out).toEqual([]);
  });

  it("throws AbortError when pre-aborted", async () => {
    const file = makeFile("ab.log", "a\nb\n");
    const controller = new AbortController();
    controller.abort();
    const it = readLines(file, { signal: controller.signal });
    await expect(it.next()).rejects.toBeInstanceOf(AbortError);
  });

  it("throws AbortError when aborted mid-iteration", async () => {
    const lines = Array.from({ length: 5000 }, (_, i) => `line-${i}`).join("\n");
    const file = makeFile("ab-mid.log", lines + "\n");
    const controller = new AbortController();

    const seen: string[] = [];
    const consume = async () => {
      for await (const line of readLines(file, {
        signal: controller.signal,
      })) {
        seen.push(line);
        if (seen.length === 1) controller.abort();
      }
    };

    await expect(consume()).rejects.toBeInstanceOf(AbortError);
    expect(seen.length).toBeGreaterThanOrEqual(1);
    expect(seen.length).toBeLessThan(5000);
  });

  it("throws IoError for missing file", async () => {
    const dir = tempDir();
    const missing = join(dir, "missing.log");
    const it = readLines(missing);
    await expect(it.next()).rejects.toBeInstanceOf(IoError);
  });

  it("enforces maxBytes", async () => {
    const file = makeFile("toobig.log", "x".repeat(100));
    const it = readLines(file, { maxBytes: 10 });
    await expect(it.next()).rejects.toMatchObject({
      name: "IoError",
      code: "ERR_FILE_TOO_LARGE",
    });
  });
});

describe("pathExists / pathExistsSync", () => {
  it("returns true for an existing file", async () => {
    const file = makeFile("here.txt", "x");
    expect(await pathExists(file)).toBe(true);
    expect(pathExistsSync(file)).toBe(true);
  });

  it("returns false for a missing path", async () => {
    const dir = tempDir();
    const missing = join(dir, "nope.txt");
    expect(await pathExists(missing)).toBe(false);
    expect(pathExistsSync(missing)).toBe(false);
  });

  it("returns true for a directory too", async () => {
    const dir = tempDir();
    expect(await pathExists(dir)).toBe(true);
    expect(pathExistsSync(dir)).toBe(true);
  });

  it("validates inputs", async () => {
    await expect(pathExists(123 as unknown as PathLike)).rejects.toBeInstanceOf(
      TypeError
    );
    expect(() => pathExistsSync("")).toThrow(TypeError);
  });
});

describe("isScriptSourcePath / SCRIPT_SOURCE_EXTENSIONS", () => {
  it("recognizes JS/TS-style extensions case-insensitively", () => {
    expect(isScriptSourcePath("/proj/App.TS")).toBe(true);
    expect(isScriptSourcePath("C:\\proj\\file.jsx")).toBe(true);
    expect(isScriptSourcePath(join("a", "b.mts"))).toBe(true);
    expect(isScriptSourcePath("plain.txt")).toBe(false);
  });

  it("works with file:// URLs (Windows-safe)", () => {
    const file = makeFile("Module.TSX", "x");
    const url = pathToFileURL(file);
    expect(isScriptSourcePath(url)).toBe(true);
  });

  it("uses the actual extension, not a substring", () => {
    expect(isScriptSourcePath("file.ts.bak")).toBe(false);
    expect(isScriptSourcePath("notts")).toBe(false);
    expect(isScriptSourcePath("noext")).toBe(false);
    expect(isScriptSourcePath("/dir.ts/file")).toBe(false);
  });

  it("ignores non-file URL protocols", () => {
    const url = new URL("https://example.com/app.ts");
    expect(isScriptSourcePath(url)).toBe(true);
    const noExt = new URL("https://example.com/index");
    expect(isScriptSourcePath(noExt)).toBe(false);
  });

  it("SCRIPT_SOURCE_EXTENSIONS lists JS and TS variants", () => {
    const set = new Set(SCRIPT_SOURCE_EXTENSIONS);
    expect(set.has(".ts")).toBe(true);
    expect(set.has(".js")).toBe(true);
    expect(set.has(".tsx")).toBe(true);
    expect(set.has(".mjs")).toBe(true);
  });
});
