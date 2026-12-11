// related: whole-tree tests/
// Stage 11.7k (D587): a test whose body has no statement — only comments — checks nothing and still counts as a pass.
// When the React move (wave 8.x) took a vanilla ui-* test's behavior to a web-* test, nine of them were left as
// `test("…", () => { // (now tests/web-x …) })` (tests/ui-projects.test.ts). A moved test is deleted and the commit message
// names the test that covers it (AGENTS 1b "before adding tests", D586). Read with the TypeScript parser: every
// test(…) / it(…) under tests/ (with .only, .if(…), .each(…)(…) and the like) whose function's block has no statement.
// A skip (test.skip, .todo, .skipIf) is not a pass and may be empty: the no-Chrome markers of tests/e2e*.
import { describe, expect, test } from "bun:test";
import ts from "typescript";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { treeMark } from "../scripts/related-tests.ts";
import { tsFiles } from "./helpers/ast-names.ts";
import { treeHelpers, treeScan } from "./helpers/tree-scan.ts";
import { ROOT, TREE_LINT_MS } from "./helpers/env.ts";

const SKIPS = new Set(["skip", "todo", "skipIf"]);
/** The test(…) calls of `src` (named `file`) whose function has an empty block: "<file>:<line>: <name>"; `seen` counts every test(…) with a function. */
function emptyTests(file: string, src: string, seen = { n: 0 }): string[] {
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, false, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out: string[] = [];
  /** The callee's chain (test.if(x) -> ["test", "if"]), or null when it is not test / it. */
  const chain = (e: ts.Expression): string[] | null => {
    if (ts.isIdentifier(e)) return e.text === "test" || e.text === "it" ? [e.text] : null;
    if (ts.isPropertyAccessExpression(e)) { const c = chain(e.expression); return c && [...c, e.name.text]; }
    if (ts.isCallExpression(e)) return chain(e.expression);
    return null;
  };
  const visit = (n: ts.Node): void => {
    if (ts.isCallExpression(n)) {
      const c = chain(n.expression);
      const fn = n.arguments.find((a): a is ts.ArrowFunction | ts.FunctionExpression => ts.isArrowFunction(a) || ts.isFunctionExpression(a));
      if (c && fn && !c.some((x) => SKIPS.has(x))) {
        seen.n++;
        if (ts.isBlock(fn.body) && fn.body.statements.length === 0) {
          out.push(`${file}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}: ${n.arguments[0]!.getText(sf).slice(0, 100)}`);
        }
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

// (Stage 11.8w, FX11) A test that reads a whole area of the checkout gives its time limit (TREE_LINT_MS): bun's default
// 5 s is a net for a hang, and such a lint's fixed work reached it when a run filled every core (FX9: lint-server-hooks,
// lint-source-text at load 38). Asked of the files with a `// related: whole-tree` mark of top-level areas (src/, tests/,
// ... or none: a mark on web/core/ reads tens of files): a test(…) / it(…), beforeAll or beforeEach whose function lists
// a folder of the checkout as tests/helpers/tree-scan.ts finds it (the finder of the marks' guard, Stage 11.8y).
const parse = (file: string, src: string) => ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
/** The helpers' functions that list a checkout folder (tests/helpers/*.ts: path -> text). */
const helperListers = (helpers: Map<string, string>): Set<string> => treeHelpers([...helpers].map(([f, src]) => parse(f, src)));
/** The tests and hooks of `src` (named `file`) that list a checkout folder without a time limit: "<file>:<line>: <name>". */
function untimedTreeTests(file: string, src: string, helpers: ReadonlySet<string>): string[] {
  const areas = treeMark(src);
  if (!areas || !areas.every((a) => /^[\w.-]+\/$/.test(a))) return [];
  const sf = parse(file, src);
  const { lists } = treeScan(sf, helpers);
  const chain = (e: ts.Expression): string[] | null => {
    if (ts.isIdentifier(e)) return ["test", "it", "beforeAll", "beforeEach"].includes(e.text) ? [e.text] : null;
    if (ts.isPropertyAccessExpression(e)) { const c = chain(e.expression); return c && [...c, e.name.text]; }
    if (ts.isCallExpression(e)) return chain(e.expression);
    return null;
  };
  const out: string[] = [];
  const visit = (n: ts.Node): void => {
    const c = ts.isCallExpression(n) ? chain(n.expression) : null;
    if (c && ts.isCallExpression(n) && !c.some((x) => SKIPS.has(x))) {
      const at = c[0]!.startsWith("before") ? 0 : 1; // (the function's place; the limit is the next argument)
      const fn = n.arguments[at];
      if (fn && n.arguments.length <= at + 1 && lists(fn)) out.push(`${file}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}: ${n.arguments[0]!.getText(sf).slice(0, 100)}`);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

describe("Stage 11.8w (FX11): a test that reads a whole area gives its time limit", () => {
  test("the check: a listing with ROOT / root / import.meta.dir, through the file's functions (in turn) or a helper; a limit, a skip, another folder, a subfolder's mark", () => {
    const helpers = helperListers(new Map([["tests/helpers/h.ts", 'export function tsFiles(d: string) { return readdirSync(join(ROOT, d), { recursive: true }); }\nexport const one = () => readdirSync("/tmp/x");']]));
    expect([...helpers]).toEqual(["tsFiles"]);
    const src = [
      "// related: whole-tree src/ tests/",
      'test("a", () => { expect(tsFiles("src")).toEqual([]); });',
      'const files = (root: string) => readdirSync(join(root, "tests"));\nconst lint = () => files(ROOT).length;',
      'test("b", () => { expect(lint()).toBe(1); });',
      'it("c", () => expect(readdirSync(join(import.meta.dir, "..", "web"))).toEqual([]));',
      'beforeAll(() => { all = tsFiles("tests"); });',
      'test.each([1])("d %p", () => { tsFiles("src"); });',
      'test("e", () => { tsFiles("src"); }, TREE_LINT_MS);',
      'beforeAll(() => { all = tsFiles("tests"); }, TREE_LINT_MS);',
      'test.skip("f", () => { tsFiles("src"); });',
      'test("g", () => { expect(readdirSync(tmp)).toEqual([]); one(); });',
      'test("h", () => { expect(1).toBe(1); });',
    ].join("\n");
    expect(untimedTreeTests("x.test.ts", src, helpers).map((l) => l.split(": ")[1])).toEqual(['"a"', '"b"', '"c"', "() => { all = tsFiles(\"tests\"); }", '"d %p"']);
    expect(untimedTreeTests("x.test.ts", src.replace("src/ tests/", "web/core/"), helpers)).toEqual([]);
    expect(untimedTreeTests("x.test.ts", src.replace("// related: whole-tree src/ tests/", ""), helpers)).toEqual([]);
    expect(untimedTreeTests("x.test.ts", src.replace(" src/ tests/", ""), helpers)).toHaveLength(5); // (no area: the whole checkout)
  });

  test("every such test under tests/ gives one", () => {
    const helpers = helperListers(new Map(readdirSync(join(ROOT, "tests", "helpers")).filter((f) => f.endsWith(".ts")).map((f) => [`tests/helpers/${f}`, readFileSync(join(ROOT, "tests", "helpers", f), "utf8")])));
    expect([...helpers]).toEqual(expect.arrayContaining(["tsFiles", "pageFiles", "serverFiles"])); // (the check sees the helpers)
    const files = readdirSync(join(ROOT, "tests")).filter((f) => /\.test\.tsx?$/.test(f)).sort();
    const bad = files.flatMap((f) => untimedTreeTests(`tests/${f}`, readFileSync(join(ROOT, "tests", f), "utf8"), helpers));
    expect(bad).toEqual([]);
  }, TREE_LINT_MS);
});

describe("Stage 11.7k: no empty test (D587)", () => {
  test("the check: comments only is empty; a statement, an expression body or a skip is not", () => {
    const src = [
      'test("a", () => { /* (now tests/web-x.test.tsx) */ });',
      'it("b", function () {\n  // moved\n});',
      'test.if(true)("c", () => {});',
      'test.each([1])("d %p", (n) => {});',
      'test("e", () => { expect(1).toBe(1); });',
      'test("f", () => expect(1).toBe(1));',
      'test.skip("g", () => {});',
      'test.todo("h", () => {});',
      'describe("i", () => {});',
    ].join("\n");
    const seen = { n: 0 };
    expect(emptyTests("x.test.ts", src, seen).map((l) => l.split(": ")[1])).toEqual(['"a"', '"b"', '"c"', '"d %p"']);
    expect(seen.n).toBe(6);
  });

  test("every test(…) / it(…) under tests/ has a statement", () => {
    const seen = { n: 0 };
    const bad = tsFiles("tests").flatMap((f) => emptyTests(f, readFileSync(join(ROOT, f), "utf8"), seen));
    expect(seen.n).toBeGreaterThan(3000); // (the tree is read: 5,2xx at Stage 11.7k)
    expect(bad).toEqual([]);
  }, TREE_LINT_MS); // (Stage 11.7t: the whole tree parsed once, 0.85 s alone; past 5 s under a loaded related run, JR2)
});
