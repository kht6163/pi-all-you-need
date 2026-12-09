// (Stage 10.6bb) tests/helpers/ast-cache.ts: the lints' per-file cache never gives an old result (a changed file, a
// changed lint, a broken entry compute again), leaves no temporary file, and its cut before parsing (mayName) is sound.
// (Stage 10.9e) tests/helpers/src-names.ts (src-modules' "every name" check through the cache): a cached pass never
// hides a name a changed file or a changed global context leaves undeclared, and a cold run gives what a warm one does.
// Run: bun test tests/ast-cache.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cached, CACHE_DIR, cacheOn, mayName, parsed, setCacheDir } from "./helpers/ast-cache.ts";
import { globalPart, missingNames, OWN_TEXT } from "./helpers/src-names.ts";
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

describe("cacheOn", () => {
  test("the checkout's cache: on off the CI, on the CI only with PIAYN_AST_CACHE=1; a test's own folder always", () => {
    setCacheDir(DEFAULT_DIR);
    const off = [cacheOn({}), cacheOn({ CI: "true" }), cacheOn({ CI: "true", PIAYN_AST_CACHE: "1" }), cacheOn({ CI: "true", PIAYN_AST_CACHE: "0" })];
    setCacheDir(join(tmp, "c0"));
    expect([...off, cacheOn({ CI: "true" })]).toEqual([true, false, true, false, true]);
  });

  test("PIAYN_AST_CACHE=1 holds after cleanEnv drops the PIAYN_ variables in a test file's body", () => {
    const code = `import { cacheOn } from ${JSON.stringify(join(ROOT, "tests/helpers/ast-cache.ts"))}; import { cleanEnv } from ${JSON.stringify(join(ROOT, "tests/helpers/env.ts"))};
      cleanEnv(); console.log(JSON.stringify([process.env.PIAYN_AST_CACHE ?? null, cacheOn()]));`;
    // (without PIAYN_AST_CACHE: cacheOn({ CI: "true" }) above)
    const env: Record<string, string> = { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: tmp, TMPDIR: tmp, CI: "true", PIAYN_AST_CACHE: "1" };
    const p = Bun.spawnSync([process.execPath, "--no-env-file", "-e", code], { cwd: ROOT, env, stdout: "pipe", stderr: "pipe" });
    expect(p.stdout.toString().trim() || p.stderr.toString()).toBe(JSON.stringify([null, true]));
  });
});

describe("src-names (Stage 10.9e)", () => {
  test("globalPart: a script's whole text, a module's top-level module blocks only, nothing for a plain module", () => {
    expect(globalPart("src/s.ts", "function f() {}\nawait g();\n")).toBe("function f() {}\nawait g();\n");
    expect(globalPart("src/m.ts", "import { x } from \"./x.ts\";\nexport const y = x;\n")).toBe("");
    expect(globalPart("src/m.ts", "export {};\nconst z = 1;\ndeclare global { function gg(): void; }\n")).toBe("declare global { function gg(): void; }");
    expect(globalPart("src/t.d.ts", "export declare const t: number;\n")).toBe("export declare const t: number;\n");
    expect(OWN_TEXT).toBe(readFileSync(join(ROOT, "tests/helpers/src-names.ts"), "utf8"));
  });

  test("a file's cached pass: a changed file, a changed script or global block, a changed check, a broken entry check again; cold = warm", () => {
    const root = join(tmp, "tree");
    mkdirSync(join(root, "src"), { recursive: true });
    const SRC: Record<string, string> = {
      "a.ts": "export const a = useG();\n",
      "b.ts": "import { q } from \"./q.ts\";\nexport const b = q + 1;\n",
      "c.ts": "export const c = () => gg();\nexport const d = Bun.version;\n",
      "g.ts": "function useG(): number { return 1; }\n", // a script: its names are global
      "m.ts": "export {};\ndeclare global { function gg(): void; }\n",
    };
    const put = (f: string, text: string) => writeFileSync(join(root, "src", f), text);
    for (const [f, t] of Object.entries(SRC)) put(f, t);
    const files = Object.keys(SRC).map((f) => join(root, "src", f));
    const run = (extra?: string) => {
      const r = missingNames({ root, files, nodeTypes: { all: [], globals: [] }, extra });
      return [r.checked, r.computed.map((f) => f.slice(4)), r.missing, r.all];
    };
    setCacheDir(join(tmp, "c3"));
    const all5 = ["a.ts", "b.ts", "c.ts", "g.ts", "m.ts"];
    const clean = [5, all5, [], ["src/c.ts:2 Bun"]];
    expect(run()).toEqual(clean);
    expect(run()).toEqual([5, [], [], ["src/c.ts:2 Bun"]]);
    // a violation planted in a file whose pass is cached: that file is checked again and the name is found
    put("b.ts", "import { q } from \"./q.ts\";\nexport const b = q + zz;\n");
    expect(run()).toEqual([5, ["b.ts"], ["src/b.ts:2 zz"], ["src/b.ts:2 zz", "src/c.ts:2 Bun"]]);
    expect(run()).toEqual([5, [], ["src/b.ts:2 zz"], ["src/b.ts:2 zz", "src/c.ts:2 Bun"]]);
    put("b.ts", SRC["b.ts"]!);
    expect(run()).toEqual([5, ["b.ts"], [], ["src/c.ts:2 Bun"]]);
    // a script's change (the global scope): every file again, and the unchanged a.ts now lacks its name
    put("g.ts", "function useH(): number { return 1; }\n");
    expect(run()).toEqual([5, all5, ["src/a.ts:1 useG"], ["src/a.ts:1 useG", "src/c.ts:2 Bun"]]);
    put("g.ts", SRC["g.ts"]!);
    expect(run()).toEqual(clean);
    // a module's declare global block went: the unchanged c.ts lacks gg
    put("m.ts", "export {};\n");
    expect(run()).toEqual([5, all5, ["src/c.ts:1 gg"], ["src/c.ts:1 gg", "src/c.ts:2 Bun"]]);
    put("m.ts", SRC["m.ts"]!);
    expect(run()).toEqual(clean);
    // a changed check (its own text, or what the caller adds to the key) reads no old result
    expect(run("another check")).toEqual(clean);
    expect(run("another check")).toEqual([5, [], [], ["src/c.ts:2 Bun"]]);
    expect(run()).toEqual(clean);
    expect(run()).toEqual([5, [], [], ["src/c.ts:2 Bun"]]);
    // broken entries (each written with this key) are computed again; no temporary file stays
    const dir = join(tmp, "c3", "src-names");
    for (const f of readdirSync(dir)) writeFileSync(join(dir, f), "{ broken");
    writeFileSync(join(dir, readdirSync(dir)[0]!), JSON.stringify({ key: "x", value: [] }));
    expect(run()).toEqual(clean);
    for (const kind of ["src-names", "src-global"]) expect(readdirSync(join(tmp, "c3", kind)).filter((f) => f.endsWith(".tmp"))).toEqual([]);
    // a cold run (an empty cache) gives what the warm one does
    setCacheDir(join(tmp, "c4"));
    expect(run()).toEqual(clean);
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
