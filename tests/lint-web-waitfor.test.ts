// related: whole-tree tests/
// Stage 9.4d: the web tests take waitFor from tests/helpers/web.ts (W.waitFor: the lazy chunks on their way come before
// RTL's time limit, web/core/chunk.ts chunksIn). Testing Library's own waitFor, and its findBy* (a waitFor inside), do
// not wait for them. Read with the TypeScript parser (comments and strings are not code).
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { ROOT, TREE_LINT_MS } from "./helpers/env.ts";

const files = readdirSync(join(ROOT, "tests")).filter((f) => /^web-.*\.test\.tsx?$/.test(f)).sort();

/** What file `f` does that this lint refuses: an import of @testing-library/*, a findBy / findAllBy call. */
function refused(f: string): string[] {
  const sf = ts.createSourceFile(f, readFileSync(join(ROOT, "tests", f), "utf8"), ts.ScriptTarget.Latest, true, f.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out: string[] = [];
  const lib = (n: ts.Node | undefined) => !!n && ts.isStringLiteralLike(n) && n.text.startsWith("@testing-library/");
  const visit = (n: ts.Node): void => {
    if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && lib(n.moduleSpecifier)) out.push(`${f}: import ${(n.moduleSpecifier as ts.StringLiteral).text}`);
    if (ts.isCallExpression(n)) {
      if (n.expression.kind === ts.SyntaxKind.ImportKeyword && lib(n.arguments[0])) out.push(`${f}: import(${(n.arguments[0] as ts.StringLiteral).text})`);
      if (n.expression.kind === ts.SyntaxKind.Identifier && (n.expression as ts.Identifier).text === "require" && lib(n.arguments[0])) out.push(`${f}: require(${(n.arguments[0] as ts.StringLiteral).text})`);
      const name = ts.isPropertyAccessExpression(n.expression) ? n.expression.name.text : ts.isIdentifier(n.expression) ? n.expression.text : "";
      if (/^find(All)?By/.test(name)) out.push(`${f}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1} ${name}`);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

describe("Stage 9.4d: the web tests' waitFor is W.waitFor", () => {
  test("no tests/web-* file imports @testing-library itself or calls findBy* / findAllBy*", () => {
    expect(files.length).toBeGreaterThan(50);
    expect(files.flatMap(refused)).toEqual([]);
  }, TREE_LINT_MS);
});
