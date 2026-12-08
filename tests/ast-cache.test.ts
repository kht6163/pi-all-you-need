// (Stage 10.6bb) tests/helpers/ast-cache.ts: the lints' per-file cache never gives an old result (a changed file, a
// changed lint, a broken entry compute again), leaves no temporary file, and its cut before parsing (mayName) is sound.
// Run: bun test tests/ast-cache.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cached, CACHE_DIR, mayName, parsed, setCacheDir } from "./helpers/ast-cache.ts";
import { codeOf, codeOfSource, codeSource } from "./helpers/code-of.ts";
import { ROOT, tmpHome } from "./helpers/env.ts";

const tmp = tmpHome("piayn-ast-cache-");
// (a serial `bun test` runs the next files in this process: they use the checkout's cache again)
const DEFAULT_DIR = CACHE_DIR;
afterAll(() => setCacheDir(DEFAULT_DIR));

describe("cached", () => {
  test("the checkout's node_modules/.cache/piayn-ast by default (not TMPDIR, which each run makes anew)", () => {
    expect(CACHE_DIR).toBe(join(ROOT, "node_modules", ".cache", "piayn-ast"));
  });

  test("computes once per file and text; a changed text, a changed version or a broken entry computes again; no temporary file stays", () => {
    setCacheDir(join(tmp, "c1"));
    let n = 0;
    const get = (version: string, file: string, text: string) => cached("k", version, file, text, () => { n++; return { len: text.length, text }; });
    expect([get("v1", "src/a.ts", "abc"), get("v1", "src/a.ts", "abc"), n]).toEqual([{ len: 3, text: "abc" }, { len: 3, text: "abc" }, 1]);
    expect([get("v1", "src/a.ts", "abcd"), n]).toEqual([{ len: 4, text: "abcd" }, 2]); // the file changed
    expect([get("v1", "src/a.ts", "abcd"), n]).toEqual([{ len: 4, text: "abcd" }, 2]);
    expect([get("v2", "src/a.ts", "abcd"), n]).toEqual([{ len: 4, text: "abcd" }, 3]); // the lint changed
    expect([get("v2", "src/a.ts", "abc"), n]).toEqual([{ len: 3, text: "abc" }, 4]); // back to the old text: not the v1 entry
    // two files whose names map to one entry name: each gets its own result
    expect([get("v2", "src/a_b.ts", "x"), get("v2", "src/a/b.ts", "yy"), get("v2", "src/a_b.ts", "x"), n]).toEqual([{ len: 1, text: "x" }, { len: 2, text: "yy" }, { len: 1, text: "x" }, 7]);
    const dir = join(tmp, "c1", "k");
    for (const f of readdirSync(dir)) writeFileSync(join(dir, f), "{ broken");
    expect([get("v2", "src/a.ts", "abc"), n]).toEqual([{ len: 3, text: "abc" }, 8]);
    writeFileSync(join(dir, "src_a.ts.json"), JSON.stringify({ key: "other", value: { len: 99 } }));
    expect([get("v2", "src/a.ts", "abc"), n]).toEqual([{ len: 3, text: "abc" }, 9]);
    expect(readdirSync(dir).filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });

  test("codeOf through the cache: the parser's result, and a file's new text gives its new code", () => {
    setCacheDir(join(tmp, "c2"));
    const a = "const x = \"/alpha\"; // beta\n";
    const b = "const x = 1; /* /alpha */ beta();\n";
    expect(codeOf("tests/x.ts", a)).toBe(codeOfSource(codeSource("tests/x.ts", a)));
    expect(codeOf("tests/x.ts", a)).toBe(`const x = "/alpha";${" ".repeat(8)}\n`);
    const bCode = `const x = 1;${" ".repeat(14)}beta();\n`;
    expect(codeOf("tests/x.ts", b)).toBe(bCode);
    expect(readdirSync(join(tmp, "c2", "code-of"))).toEqual(["tests_x.ts.json"]);
    expect(JSON.parse(readFileSync(join(tmp, "c2", "code-of", "tests_x.ts.json"), "utf8")).value).toBe(bCode);
  });
});

describe("mayName and parsed", () => {
  test("mayName: false only when neither the word nor a \\u escape is in the text", () => {
    expect([mayName("process.execPath", ["execPath"]), mayName("process.exec\\u0050ath", ["execPath"]), mayName("process.argv", ["execPath", "Bun.which"]),
      mayName("Bun.which(\"bun\")", ["execPath", "Bun.which"])]).toEqual([true, true, false, true]);
  });
  test("parsed: one parse per file and text in a process; a new text parses again", () => {
    const one = parsed("src/p.ts", "const a = 1;\n");
    expect([parsed("src/p.ts", "const a = 1;\n") === one, parsed("src/p.ts", "const a = 2;\n") === one, parsed("src/p.ts", "const a = 2;\n").text]).toEqual([true, false, "const a = 2;\n"]);
  });
});
