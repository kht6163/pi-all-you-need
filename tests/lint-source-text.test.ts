// related: whole-tree tests/
// (Stage 11.6v, D583: D439 widened) No test asserts on the text of an app file: a test that reads a file of src/, web/,
// bin/ or public/ (from the checkout: join(ROOT | import.meta.dir + "..", …), new URL("../…", import.meta.url), or a
// root-relative "src/…") and puts that text in expect() with a string matcher (toContain, toMatch, …) or a string search
// (.includes, .match, .indexOf, regex .test, …) pins code as written — a refactor fails it, a behaviour change need not.
// What stands instead: the behaviour at run time (component, HTTP, unit), "X is gone" with the parser
// (tests/helpers/code-ast.ts). Outside the rule (its edge, by the form): a whole-tree lint that loops over files and parses
// them or searches their text for what must not be there (no expect() around the read), and a size check (.length,
// gzip bytes of the build). Read with the TypeScript parser: comments and strings are not code.
// (Stage 11.7a, D585) The same text kept in a variable, a local function or got from a tests/helpers/source.ts reader is
// the debt left: counted per file (tests/helpers/source-text.ts textAsserts) and capped by lint-source-text.caps.json,
// one line a file in name order. Over its cap or a file not listed fails; a track that lowers a count lowers its line.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CAPS_FILE, countsOf, MARKUP, SERVER, sourceTextAsserts, testTexts, textAsserts, WEB } from "./helpers/source-text.ts";
import { tsFiles } from "./helpers/ast-names.ts";
import { ROOT, TREE_LINT_MS } from "./helpers/env.ts";

describe("Stage 11.6v (D583): no test asserts on an app file's text", () => {
  test("the rule's cases", () => {
    const at = (code: string) => sourceTextAsserts("x.test.ts", code).length;
    expect(at(`expect(readFileSync(join(ROOT, "web/features/a.tsx"), "utf8")).toContain("x");`)).toBe(1);
    expect(at(`expect(readFileSync(join(ROOT, "src", "a.ts"), "utf8")).not.toMatch(/x/);`)).toBe(1);
    expect(at(`expect(readFileSync(join(import.meta.dir, "..", "bin/piayn.ts"), "utf8").slice(0, 9)).toContain("x");`)).toBe(1);
    expect(at(`expect(readFileSync(new URL("../public/index.html", import.meta.url), "utf8").includes("x")).toBe(true);`)).toBe(1);
    expect(at(`expect(/x/.test(fs.readFileSync("src/a.ts", "utf8"))).toBe(false);`)).toBe(1);
    expect(at(`expect(await Bun.file(join(ROOT, "web/a.ts")).text()).toMatch(/x/);`)).toBe(1);
    expect(at(`expect(require("node:fs").readFileSync(require("node:path").join(import.meta.dir, "..", "web", "a.ts"), "utf8")).toContain("x");`)).toBe(1);
    // not the checkout's app files, or not their text
    expect(at(`expect(readFileSync(join(root, "src", "a.ts"), "utf8")).toContain("x");`)).toBe(0); // a temporary project
    expect(at(`expect(readFileSync(join(ROOT, "tests/fixtures/a.json"), "utf8")).toContain("x");`)).toBe(0);
    expect(at(`expect(readFileSync(join(ROOT, "web/a.ts"), "utf8").length).toBeLessThan(9000);`)).toBe(0); // a size
    expect(at(`expect(readFileSync(join(dir, "out.txt"), "utf8")).toContain("x");`)).toBe(0);
    expect(at(`// expect(readFileSync(join(ROOT, "web/a.ts"), "utf8")).toContain("x");\nconst s = "expect(readFileSync(join(ROOT, 'web/a.ts'))).toContain('x')";`)).toBe(0);
  });

  test("no test file does it", () => {
    const files = tsFiles("tests").filter((f) => !f.includes("node_modules"));
    expect(files.length).toBeGreaterThan(300);
    const bad = files.flatMap((f) => {
      const text = readFileSync(join(ROOT, f), "utf8");
      return /readFileSync|Bun\.file/.test(text) ? sourceTextAsserts(f, text).map((l) => `${f}:${l}`) : [];
    });
    expect(bad).toEqual([]);
  }, TREE_LINT_MS);
});

describe("Stage 11.7a (D585): the rest, through variables and source.ts, only goes down", () => {
  test("what counts", () => {
    const at = (code: string) => textAsserts(new Map([["x.test.ts", code]])).map((h) => h.area);
    expect(at(`const s = readFileSync(join(ROOT, "src/a.ts"), "utf8");\nexpect(s).toContain("x");`)).toEqual([SERVER]);
    expect(at(`const css = cssSource();\nconst rule = (sel: string) => css.slice(css.indexOf(sel));\nexpect(rule(".a")).toContain("b");`)).toEqual([MARKUP]);
    expect(at(`function check(src: string) { expect(src.includes("x")).toBe(true); }\ncheck(itemsSource());`)).toEqual([WEB]);
    expect(at(`let src = "";\nbeforeAll(() => { src = pageSource(); });\ntest("t", () => expect(src).not.toMatch(/x/));`)).toEqual([WEB]);
    expect(at(`for (const { name, src } of uiSources()) expect([name, /x/.test(src)]).toEqual([name, false]);`)).toEqual([WEB]);
    expect(at(`uiCode().forEach((s) => expect(s.src).not.toContain("x"));`)).toEqual([WEB]);
    expect(at(`const m = /a=(\\d)/.exec(publicSource("theme.js"));\nexpect(m![1]).toBe("1");`)).toEqual([WEB]);
    expect(at(`expect((spriteSource().match(/id="i"/g) ?? []).length).toBe(1);`)).toEqual([MARKUP]);
    expect(at(`const a = readFileSync(join(ROOT, "web/a.css"), "utf8"), b = serverSource();\nexpect(a + b).toContain("x");`)).toEqual([MARKUP | SERVER]);
    // a size, a parse, a computed path (a whole-tree lint), a temporary project, the same name in another scope
    expect(at(`const s = cssSource();\nexpect(s.length).toBeLessThan(9);`)).toEqual([]);
    expect(at(`const sf = ts.createSourceFile("a.ts", readFileSync(join(ROOT, "web/a.ts"), "utf8"), 99);\nexpect(sf.statements.length).toBe(1);\nexpect(JSON.parse(readFileSync(join(ROOT, "src/a.json"), "utf8")).x).toBe(1);`)).toEqual([]);
    expect(at(`document.body.innerHTML = htmlSource();\nexpect(document.querySelector("#a")!.textContent).toBe("x");`)).toEqual([]);
    expect(at(`const bad = tsFiles("web").filter((f) => readFileSync(join(ROOT, f), "utf8").includes("x"));\nexpect(bad).toEqual([]);`)).toEqual([]);
    expect(at(`const s = readFileSync(join(dir, "src/a.ts"), "utf8");\nexpect(s).toContain("x");`)).toEqual([]);
    expect(at(`const tt = (k: string) => I18N.t(k);\nfor (const k of keysIn(cssSource())) expect(tt(k)).toBeTruthy();\nexpect(tt("a")).toBe("b");`)).toEqual([MARKUP]); // a wrapper called once with text
    expect(at(`const fx = () => { writeFileSync("/t/a", readFileSync(join(ROOT, "src/a.ts"), "utf8")); return "/t"; };\nexpect(build(fx())).toBe(1);`)).toEqual([]); // read for its side
    expect(at(`{ const src = cssSource(); void src; }\n{ const src = render(); expect(src).toContain("x"); }`)).toEqual([]);
    // (Stage 11.7t) a source's name is not its text: .name, { name }, { name: f }
    expect(at(`expect(uiSources().map((s) => s.name)).toEqual(["a"]);\nfor (const { name } of uiCode()) expect(name).toMatch(/x/);\nfor (const { name: f, src } of uiCode()) { expect(f).toMatch(/x/); expect([f, /x/.test(src)]).toEqual([f, false]); }`)).toEqual([WEB]);
    expect(at(`expect([uiSources(), uiCode()].map((l) => l.map((s) => s.name))).toEqual([]);\nconst srcs = () => uiCode().map((s) => s.src);\nexpect(srcs()).toContain("x");\nexpect(uiCode().flatMap((s) => { return [s.src]; })).toContain("x");`)).toEqual([WEB, WEB]);
  });

  test("no file goes over its cap, no file starts", () => {
    const hits = textAsserts(testTexts());
    const caps: Record<string, number> = JSON.parse(readFileSync(CAPS_FILE, "utf8"));
    const over = Object.entries(countsOf(hits)).filter(([f, n]) => n > (caps[f] ?? 0));
    const lines = over.map(([f, n]) => `${f}: ${n} (cap ${caps[f] ?? "none"})\n${hits.filter((h) => h.file === f).map((h) => `  ${h.line}: ${h.code}`).join("\n")}`);
    if (over.length) throw new Error(
      `A test asserts on an app file's text (src/, web/, bin/, public/, or a tests/helpers/source.ts reader), through a variable or a function: more than tests/lint-source-text.caps.json allows (D439, D585).\n` +
      `Assert on what the code does instead: run it (a unit, an HTTP or a component test — tests/helpers/web.ts); "X is gone" with the parser (tests/helpers/code-ast.ts); a style with the browser's CSSOM (tests/helpers/css-rules.ts); markup by its DOM (parse it, query the element). ` +
      `A count that went down: lower its line in the caps file in the same commit.\n${lines.join("\n")}`);
  }, TREE_LINT_MS); // (one program over every test file, sharing the parses of "no test file does it": 0.9 s alone, past 5 s with 35 files beside it)
});
