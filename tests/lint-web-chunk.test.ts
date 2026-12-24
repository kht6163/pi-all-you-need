// related: whole-tree web/
// Stage 9.4f: every dynamic import() under web/ goes through web/core/chunk.ts chunk() (Stage 8.8d, D435: a failed
// chunk says "a new version" once; Stage 9.4c, D447: chunksIn counts it, so the web tests' W.waitFor waits for it).
// An import() passes when, through `.then(…)` links and withCss(name, ·), it is an argument of chunk(…), or the body of
// the function given to lazyPart / settingsPane (both call chunk(load())). Anything else needs its name in ALLOWED.
// Read with the TypeScript parser: a type's `typeof import("…")` is not a call, comments and strings are not code.
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { ROOT, TREE_LINT_MS } from "./helpers/env.ts";

/** "<file>:<line>" of an import() that may skip chunk(), and why (none now). */
const ALLOWED: Record<string, string> = {};
/** Functions that call chunk() on what the function given to them returns. */
const LOADERS = new Set(["lazyPart", "settingsPane", "asideTab"]); // (asideTab: Stage 9.9a, web/features/aside/aside.ts calls chunk(load()))

const files: string[] = [];
const walk = (d: string): void => { for (const f of readdirSync(d).sort()) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (/\.tsx?$/.test(f)) files.push(p); } };
walk(join(ROOT, "web"));

const callee = (c: ts.CallExpression) => c.expression.getText().replace(/\s+/g, "");

/** Each import() in file `p` that does not go through chunk(): "<file>:<line> <the expression around it>". */
function skipping(p: string): string[] {
  const rel = relative(ROOT, p);
  const sf = ts.createSourceFile(rel, readFileSync(p, "utf8"), ts.ScriptTarget.Latest, true, p.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out: string[] = [];
  const visit = (n: ts.Node): void => {
    if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword) {
      let top: ts.Node = n;
      for (;;) {
        const up = top.parent;
        if (ts.isParenthesizedExpression(up)) top = up;
        else if (ts.isPropertyAccessExpression(up) && up.expression === top && up.name.text === "then" && ts.isCallExpression(up.parent) && up.parent.expression === up) top = up.parent;
        else if (ts.isCallExpression(up) && callee(up) === "withCss" && up.arguments[1] === top) top = up;
        else break;
      }
      const up = top.parent;
      const ok = (ts.isCallExpression(up) && callee(up) === "chunk" && up.arguments[0] === top)
        || (ts.isArrowFunction(up) && up.body === top && ts.isCallExpression(up.parent) && LOADERS.has(callee(up.parent)) && up.parent.arguments.includes(up));
      const at = `${rel}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
      if (!ok && !(at in ALLOWED)) out.push(`${at} ${up.getText().replace(/\s+/g, " ").slice(0, 100)}`);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

describe("Stage 9.4f: web/'s dynamic imports go through chunk()", () => {
  test("every import() under web/ is chunk()'s argument or a lazyPart / settingsPane loader's body", () => {
    expect(files.length).toBeGreaterThan(100);
    expect(files.flatMap(skipping)).toEqual([]);
  }, TREE_LINT_MS);
  test("the lint sees them: web/ has dynamic imports, and the names in ALLOWED still name one", () => {
    let n = 0;
    for (const p of files) n += (readFileSync(p, "utf8").match(/\bimport\(/g) ?? []).length;
    expect(n).toBeGreaterThan(50);
    for (const at of Object.keys(ALLOWED)) {
      const [f, line] = at.split(":");
      expect(readFileSync(join(ROOT, f!), "utf8").split("\n")[Number(line) - 1]).toContain("import(");
    }
  }, TREE_LINT_MS);
});
