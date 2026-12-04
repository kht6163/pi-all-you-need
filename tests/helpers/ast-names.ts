// (Stage 8.9c, D439) The names a piece of web code uses, read with the TypeScript parser: comments and string literals
// never count. For the "X is gone" lints that replaced the source-text checks (the source-text shims) - not for
// pinning code as written.
import ts from "typescript";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./env.ts";

/** Every .ts / .tsx file under `dir` (root-relative), as root-relative paths, in name order. */
export function tsFiles(dir: string): string[] {
  return (readdirSync(join(ROOT, dir), { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f)).sort().map((f) => `${dir}/${f}`);
}
/** What was app.js with its app.d fragments: web/core/page/*.ts, the page head, the boot and window.__piayn. */
export const pageFiles = (): string[] => [...tsFiles("web/core/page"), "web/core/page-head.ts", "web/core/boot.ts", "web/core/boot-run.ts", "web/core/test-window.ts"];

export type Names = {
  /** identifiers and property names */
  ids: Set<string>;
  /** property accesses as written without spaces ("App.itemType", "history.pushState") */
  chains: Set<string>;
  /** the callees of every call, without spaces ("history.back", "fetch") */
  calls: string[];
  /** the same with the first argument when it is a string literal (else null) */
  callArgs: { callee: string; arg: string | null }[];
  /** the constructors of every `new X(...)` ("EventSource") */
  news: string[];
  /** every call as written, without spaces ("render(state,true)") */
  callTexts: string[];
  /** string literals' values */
  strings: Set<string>;
  /** declared functions (function f, const f = () => / function) */
  fns: Set<string>;
};
const cache = new Map<string, Names>();
/** The names of `files` (root-relative), one set for all. */
export function names(files: readonly string[]): Names {
  const key = files.join("\n");
  const hit = cache.get(key);
  if (hit) return hit;
  const out: Names = { ids: new Set(), chains: new Set(), calls: [], callArgs: [], news: [], callTexts: [], strings: new Set(), fns: new Set() };
  for (const f of files) {
    const sf = ts.createSourceFile(f, readFileSync(join(ROOT, f), "utf8"), ts.ScriptTarget.Latest, true, f.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const visit = (n: ts.Node): void => {
      if (ts.isIdentifier(n) || ts.isPrivateIdentifier(n)) out.ids.add(n.text);
      if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) out.strings.add(n.text);
      if (ts.isPropertyAccessExpression(n)) out.chains.add(n.getText(sf).replace(/\s+/g, ""));
      if (ts.isCallExpression(n)) {
        const callee = n.expression.getText(sf).replace(/\s+/g, ""), a = n.arguments[0];
        out.calls.push(callee);
        out.callTexts.push(n.getText(sf).replace(/\s+/g, ""));
        out.callArgs.push({ callee, arg: a && (ts.isStringLiteral(a) || ts.isNoSubstitutionTemplateLiteral(a)) ? a.text : null });
      }
      if (ts.isNewExpression(n)) out.news.push(n.expression.getText(sf));
      if (ts.isFunctionDeclaration(n) && n.name) out.fns.add(n.name.text);
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer))) out.fns.add(n.name.text);
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  cache.set(key, out);
  return out;
}
/** How many calls of `callee` (as written, e.g. "history.pushState") `files` make. */
export const callCount = (files: readonly string[], callee: string | RegExp): number =>
  names(files).calls.filter((c) => (typeof callee === "string" ? c === callee : callee.test(c))).length;
/** How many calls `files` make of `name` (the callee's last name: "addEventListener") with `arg` (a string literal) first. */
export const callWith = (files: readonly string[], name: string, arg: string): number =>
  names(files).callArgs.filter((c) => c.callee.slice(c.callee.lastIndexOf(".") + 1) === name && c.arg === arg).length;
/** Whether `files` name `word`: an identifier, property name or string literal that holds it (comments never count). */
export const mentions = (files: readonly string[], word: string): boolean => {
  const n = names(files);
  return [...n.ids, ...n.strings].some((s) => s.includes(word));
};
