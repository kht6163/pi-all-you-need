// related: whole-tree tests/
// (Stage 11.6v, D583: D439 widened) No test asserts on the text of an app file: a test that reads a file of src/, web/,
// bin/ or public/ (from the checkout: join(ROOT | import.meta.dir + "..", …), new URL("../…", import.meta.url), or a
// root-relative "src/…") and puts that text in expect() with a string matcher (toContain, toMatch, …) or a string search
// (.includes, .match, .indexOf, regex .test, …) pins code as written — a refactor fails it, a behaviour change need not.
// What stands instead: the behaviour at run time (component, HTTP, unit), "X is gone" with the parser
// (tests/helpers/code-ast.ts). Outside the rule (its edge, by the form): a whole-tree lint that loops over files and parses
// them or searches their text for what must not be there (no expect() around the read), and a size check (.length,
// gzip bytes of the build). Read with the TypeScript parser: comments and strings are not code.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { tsFiles } from "./helpers/ast-names.ts";
import { ROOT } from "./helpers/env.ts";

const APP = /^(?:src|web|bin|public)(?:\/|$)/;
const MATCHERS = new Set(["toContain", "toMatch", "toInclude", "toStartWith", "toEndWith", "toMatchSnapshot", "toMatchInlineSnapshot"]);
const SEARCH = new Set(["includes", "match", "matchAll", "indexOf", "lastIndexOf", "search", "startsWith", "endsWith", "test", "exec"]);
/** A string's text; a template's up to its first ${} (enough for the folder). */
const lit = (n: ts.Node | undefined): string | undefined =>
  !n ? undefined : ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) ? n.text : ts.isTemplateExpression(n) ? n.head.text : undefined;
const isMetaDir = (n: ts.Node) => ts.isPropertyAccessExpression(n) && n.name.text === "dir" && ts.isMetaProperty(n.expression);

/** Whether `p` (a read's path argument) names a file of the checkout's src/, web/, bin/ or public/. */
function appPath(p: ts.Expression): boolean {
  if (lit(p) !== undefined) return APP.test(lit(p)!); // root-relative (the tests run from the checkout)
  if (ts.isNewExpression(p) && ts.isIdentifier(p.expression) && p.expression.text === "URL") return /^\.\.\/(?:src|web|bin|public)\//.test(lit(p.arguments?.[0]) ?? "");
  if (!ts.isCallExpression(p) || !/^(?:join|resolve)$/.test(p.expression.getText())) return false;
  const [base, ...rest] = p.arguments;
  if (!base) return false;
  const parts = rest.map(lit);
  if (ts.isIdentifier(base) && base.text === "ROOT") return APP.test(parts.join("/"));
  if (isMetaDir(base) && parts[0] === "..") return APP.test(parts.slice(1).join("/"));
  return false;
}
/** A call that reads an app file's text: readFileSync(<app path>) or Bun.file(<app path>) (its .text() then). */
const isRead = (n: ts.Node): boolean =>
  ts.isCallExpression(n) && /(?:^|\.)(?:readFileSync|file)$/.test(n.expression.getText()) && !!n.arguments[0] && appPath(n.arguments[0]);
const holdsRead = (n: ts.Node): boolean => isRead(n) || !!ts.forEachChild(n, (c) => holdsRead(c) || undefined);

/** The lines of `text` (a test file) where an app file's text goes into an assertion, as "line: code". */
export function sourceTextAsserts(file: string, text: string): string[] {
  if (!text.includes("expect(")) return [];
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out: string[] = [];
  const hit = (n: ts.Node) => out.push(`${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}: ${n.getText().split("\n")[0]!.slice(0, 120)}`);
  const visit = (n: ts.Node): void => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "expect" && n.arguments[0]) {
      const arg = n.arguments[0];
      let m: ts.Node = n.parent;
      if (ts.isPropertyAccessExpression(m) && m.name.text === "not") m = m.parent;
      const matcher = ts.isPropertyAccessExpression(m) ? m.name.text : "";
      const searched = (x: ts.Node): boolean =>
        (ts.isCallExpression(x) && ts.isPropertyAccessExpression(x.expression) && SEARCH.has(x.expression.name.text) && (holdsRead(x.expression.expression) || x.arguments.some(holdsRead))) ||
        !!ts.forEachChild(x, (c) => searched(c) || undefined);
      if ((MATCHERS.has(matcher) && holdsRead(arg)) || searched(arg)) hit(n);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

describe("Stage 11.6v (D583): no test asserts on an app file's text", () => {
  test("the rule's cases", () => {
    const at = (code: string) => sourceTextAsserts("x.test.ts", code).length;
    expect(at(`expect(readFileSync(join(ROOT, "web/features/a.tsx"), "utf8")).toContain("x");`)).toBe(1);
    expect(at(`expect(readFileSync(join(ROOT, "src", "a.ts"), "utf8")).not.toMatch(/x/);`)).toBe(1);
    expect(at(`expect(readFileSync(join(import.meta.dir, "..", "bin/piayn.ts"), "utf8").slice(0, 9)).toContain("x");`)).toBe(1);
    expect(at(`expect(readFileSync(new URL("../public/index.html", import.meta.url), "utf8").includes("x")).toBe(true);`)).toBe(1);
    expect(at(`expect(/x/.test(fs.readFileSync("src/a.ts", "utf8"))).toBe(false);`)).toBe(1);
    expect(at(`expect(await Bun.file(join(ROOT, "web/a.ts")).text()).toMatch(/x/);`)).toBe(1);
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
  });
});
