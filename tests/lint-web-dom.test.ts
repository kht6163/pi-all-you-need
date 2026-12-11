// related: whole-tree web/ public/
// Stage 11.7t (D587): the web code writes no style attribute and asks nothing through the browser's own dialogs. Read
// with the TypeScript parser, every .ts / .tsx under web/ (features, lib, core, ui; the lazy chunks' code too) and the
// scripts public/ serves as they are (theme.js, render/frame.js; not the dictionaries):
// - no JSX `style` prop and no `setAttribute("style", …)`: the page's CSP is style-src 'self'; a look is a class of the
//   stylesheet, a continuous value an SVG attribute (the context ring, the work chip's bar) or, where the geometry is
//   computed, the CSSOM (`el.style.x =`, setProperty — not this lint's);
// - no `confirm(…)` / `alert(…)` / `prompt(…)` of the window (a bare name the file neither declares nor imports, or
//   `window.` / `globalThis.` / `self.`): a question is the app's own dialog (#confirm, Stage 2.5q).
// The feature tests checked these per feature (and ui-archive's confirm scan read web/lib only); this one reads the tree.
// (tests/web-build.test.ts forbiddenIn: no HTML parsing, eval, <script> / <style>.)
import { describe, expect, test } from "bun:test";
import ts from "typescript";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tsFiles } from "./helpers/ast-names.ts";
import { ROOT } from "./helpers/env.ts";

const DIALOGS = new Set(["confirm", "alert", "prompt"]);
const GLOBALS = new Set(["window", "globalThis", "self"]);
/**
 * What the lint finds in a file today and leaves, each "<file>: <what>" — only goes down (a line whose use went fails).
 * - the working row's retry bar (Stage 11.0g, web/features/transcript/more.tsx LiveWait): its width and its animation's
 *   duration and delay through React's style prop (React writes them with the CSSOM, which the CSP allows); the rule
 *   asks for an SVG attribute (as the context ring) — an app change, not a test's.
 */
const KNOWN = ["web/features/transcript/more.tsx: style="];

/** The style writes and window dialogs in `src` (named `file`), as "<file>: <what>". */
export function domUses(file: string, src: string): string[] {
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, false, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const bound = new Set<string>(); // (every name the file declares or imports, in any scope: such a confirm is the app's)
  const bind = (n: ts.Node): void => {
    if ((ts.isImportSpecifier(n) || ts.isImportClause(n) || ts.isNamespaceImport(n) || ts.isFunctionDeclaration(n) || ts.isVariableDeclaration(n) || ts.isParameter(n) || ts.isBindingElement(n)) && n.name && ts.isIdentifier(n.name)) bound.add(n.name.text);
    ts.forEachChild(n, bind);
  };
  bind(sf);
  const out: string[] = [];
  const visit = (n: ts.Node): void => {
    if (ts.isJsxAttribute(n) && n.name.getText(sf) === "style") out.push(`${file}: style=`);
    if (ts.isCallExpression(n)) {
      const c = n.expression;
      if (ts.isPropertyAccessExpression(c) && c.name.text === "setAttribute" && n.arguments[0] && ts.isStringLiteralLike(n.arguments[0]) && n.arguments[0].text.toLowerCase() === "style") out.push(`${file}: setAttribute("style")`);
      if (ts.isIdentifier(c) && DIALOGS.has(c.text) && !bound.has(c.text)) out.push(`${file}: ${c.text}()`);
      if (ts.isPropertyAccessExpression(c) && DIALOGS.has(c.name.text) && ts.isIdentifier(c.expression) && GLOBALS.has(c.expression.text)) out.push(`${file}: ${c.expression.text}.${c.name.text}()`);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

describe("Stage 11.7t: no style attribute, no window dialog in web/ (D587)", () => {
  test("the check: a style prop, a style set as an attribute, the window's dialogs; not the app's confirm, not the CSSOM, not a word", () => {
    const src = `const a = <i style={{ width: 1 }} />; el.setAttribute("STYLE", "x"); confirm("sure?"); window.alert("x"); globalThis.prompt("y");
      el.style.width = "1px"; el.style.setProperty("--x", "1"); el.setAttribute("title", "style"); const s = "confirm(x)"; // alert("x")
      x.confirm(); obj.alert = 1;`;
    expect(domUses("a.tsx", src)).toEqual(["a.tsx: style=", 'a.tsx: setAttribute("style")', "a.tsx: confirm()", "a.tsx: window.alert()", "a.tsx: globalThis.prompt()"]);
    expect(domUses("b.ts", `import { confirm } from "./dialog";\nawait confirm({ title: () => "t" });`)).toEqual([]);
    expect(domUses("c.ts", `function f(confirm: () => void) { confirm(); }`)).toEqual([]);
  });

  test("web/: none, but the ones listed (which only go down)", () => {
    const scripts = (readdirSync(join(ROOT, "public"), { recursive: true }) as string[]).filter((f) => f.endsWith(".js") && !f.startsWith("i18n")).map((f) => `public/${f}`);
    const files = [...tsFiles("web").filter((f) => !f.endsWith(".d.ts")), ...scripts];
    expect(files).toEqual(expect.arrayContaining(["web/core/Shell.tsx", "web/lib/core.ts", "web/features/mcp/actions.ts", "public/theme.js"]));
    const found = files.flatMap((f) => domUses(f, readFileSync(join(ROOT, f), "utf8")));
    expect(found.filter((u) => !KNOWN.includes(u))).toEqual([]);
    expect(found.filter((u) => KNOWN.includes(u))).toEqual(KNOWN); // (one each: a second one is new; its use went: take the line out)
  }, 30_000); // (web/ parsed once, 0.4 s alone; a whole-tree lint under load, JR2)
});
