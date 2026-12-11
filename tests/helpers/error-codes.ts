// (Stage 11.7t, D587; a helper since Stage 11.7z) The error codes the server sends and the page's texts for them, read with
// the TypeScript parser — for tests/lint-error-texts.test.ts (every code has a text) and tests/lint-i18n-unused.test.ts
// (an err.<code> key is used when the server sends that code). The forms read: codesOf's comment.
import ts from "typescript";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { tsFiles } from "./ast-names.ts";
import { ROOT } from "./env.ts";

export const CODE = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/;
export const parse = (file: string, src: string) => ts.createSourceFile(file, src, ts.ScriptTarget.Latest, false, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
export const lits = (e: ts.Node): string[] =>
  ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e) ? [e.text]
  : ts.isConditionalExpression(e) ? [...lits(e.whenTrue), ...lits(e.whenFalse)]
  : ts.isParenthesizedExpression(e) ? lits(e.expression) : [];
export const nameOf = (n: ts.Node | undefined) => (n && (ts.isIdentifier(n) || ts.isStringLiteral(n)) ? n.text : "");

/** (Stage 11.8h, D590) src/refusal.ts's refuse(Cls, "code", message, o?): its code is the second argument, the only one read. */
export const isRefuse = (n: ts.Node): n is ts.CallExpression =>
  ts.isCallExpression(n) && nameOf(n.expression) === "refuse" && n.arguments.length >= 3 && ts.isIdentifier(n.arguments[0]!) && /^[A-Z]/.test(n.arguments[0]!.text);

/** A `*_ERRORS` table's object literal (through `as const` / `satisfies` / parentheses), else undefined. */
export const tableOf = (n: ts.Node): ts.ObjectLiteralExpression | undefined => {
  if (!ts.isVariableDeclaration(n) || !/_ERRORS$/.test(nameOf(n.name)) || !n.initializer) return undefined;
  let t: ts.Expression = n.initializer;
  while (ts.isAsExpression(t) || ts.isSatisfiesExpression(t) || ts.isParenthesizedExpression(t)) t = t.expression;
  return ts.isObjectLiteralExpression(t) ? t : undefined;
};

/**
 * The error codes `src` (a server file) makes, each with its first "<file>:<line>": (Stage 11.8v, D590) the second
 * argument of refuse(Cls, "code", …) (both sides of a ternary) and a `*_ERRORS` table's keys — the only two ways
 * tests/lint-error-makers.test.ts lets src/ make one.
 */
export function codesOf(file: string, src: string): [string, string][] {
  const sf = parse(file, src);
  const out: [string, string][] = [];
  const add = (cs: string[], n: ts.Node) => { for (const c of cs) if (CODE.test(c)) out.push([c, `${file}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}`]); };
  const visit = (n: ts.Node): void => {
    const table = tableOf(n);
    if (table) for (const p of table.properties) add([nameOf(p.name)], p);
    else if (isRefuse(n)) add(lits(n.arguments[1]!), n);
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

/** What the page names a code's text by (web/: REQUEST_ERRORS, registerErrors' entries; UPLOAD_ERRORS' codes). */
export function textsOf(files: [string, string][]): { mapped: Map<string, string>; upload: Set<string> } {
  const mapped = new Map<string, string>(), upload = new Set<string>();
  for (const [file, src] of files) {
    const visit = (n: ts.Node): void => {
      const table = ts.isCallExpression(n) && nameOf(n.expression) === "registerErrors" ? n.arguments[0]
        : ts.isVariableDeclaration(n) && nameOf(n.name) === "REQUEST_ERRORS" ? n.initializer : undefined;
      if (table && ts.isObjectLiteralExpression(table)) for (const p of table.properties) if (ts.isPropertyAssignment(p)) for (const k of lits(p.initializer)) mapped.set(nameOf(p.name), k);
      if (ts.isVariableDeclaration(n) && nameOf(n.name) === "UPLOAD_ERRORS" && n.initializer && ts.isNewExpression(n.initializer)) {
        const list = n.initializer.arguments?.[0];
        if (list && ts.isArrayLiteralExpression(list)) for (const e of list.elements) for (const c of lits(e)) upload.add(c);
      }
      ts.forEachChild(n, visit);
    };
    visit(parse(file, src));
  }
  return { mapped, upload };
}

export const read = (dir: string) => tsFiles(dir).filter((f) => !f.endsWith(".d.ts")).map((f) => [f, readFileSync(join(ROOT, f), "utf8")] as [string, string]);
/** Whether `code` has a text in `dict` the way requestErrorText looks (a mapped key, an upload code's, its err.<code>). */
export const hasText = (code: string, dict: Record<string, unknown>, t: ReturnType<typeof textsOf>) =>
  t.mapped.has(code) ? typeof dict[t.mapped.get(code)!] === "string" : t.upload.has(code) ? typeof dict[`upload.err.${code}`] === "string" : typeof dict[`err.${code}`] === "string";
