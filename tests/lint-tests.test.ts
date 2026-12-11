// related: whole-tree tests/
// Stage 11.7k (D587): a test whose body has no statement — only comments — checks nothing and still counts as a pass.
// When the React move (wave 8.x) took a vanilla ui-* test's behavior to a web-* test, nine of them were left as
// `test("…", () => { // (now tests/web-x …) })` (tests/ui-projects.test.ts). A moved test is deleted and the commit message
// names the test that covers it (AGENTS 1b "before adding tests", D586). Read with the TypeScript parser: every
// test(…) / it(…) under tests/ (with .only, .if(…), .each(…)(…) and the like) whose function's block has no statement.
// A skip (test.skip, .todo, .skipIf) is not a pass and may be empty: the no-Chrome markers of tests/e2e*.
import { describe, expect, test } from "bun:test";
import ts from "typescript";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { tsFiles } from "./helpers/ast-names.ts";
import { ROOT } from "./helpers/env.ts";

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
  }, 30_000); // (Stage 11.7t: the whole tree parsed once, 0.85 s alone; past 5 s under a loaded related run, JR2)
});
