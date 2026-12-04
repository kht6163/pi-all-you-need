// (Stage 8.9b, D439) A function's code as TypeScript's parser reads it, for the lints that replaced the source-text checks
// (a function body, the text between two marks): the calls it makes in source order and the names it uses, comments and string contents left out.
// A lint says what a function calls, in which order, or what it never uses — not how a line is written.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { ROOT } from "./env.ts";

/**
 * The function `name` in `file` (a path under the repository): `function name(`, `const name = (…) =>` / `function`, or an
 * object property / method `name: …` / `name(…) {…}` holding one. Throws when there is none (a renamed function fails the lint).
 */
export function fnNode(file: string, name: string): ts.Node {
  const src = ts.createSourceFile(file, readFileSync(join(ROOT, file), "utf8"), ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  let found: ts.Node | undefined;
  const isFn = (n: ts.Node | undefined): n is ts.Node => !!n && (ts.isArrowFunction(n) || ts.isFunctionExpression(n));
  const visit = (n: ts.Node): void => {
    if (found) return;
    if (ts.isFunctionDeclaration(n) && n.name?.text === name) found = n;
    else if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === name && isFn(n.initializer)) found = n.initializer;
    else if (ts.isPropertyAssignment(n) && n.name.getText() === name && isFn(n.initializer)) found = n.initializer;
    else if (ts.isMethodDeclaration(n) && n.name.getText() === name) found = n;
    else ts.forEachChild(n, visit);
  };
  visit(src);
  if (!found) throw new Error(`fnNode: no function ${name} in ${file}`);
  return found;
}

/** Each call's callee under `node`, in source order, spaces and `?.` left out: "toolGuards.list", "api.snapshot". */
export function callsIn(node: ts.Node): string[] {
  const out: string[] = [];
  const visit = (n: ts.Node): void => {
    if (ts.isCallExpression(n)) out.push(n.expression.getText().replace(/\s+/g, "").replace(/\?\./g, "."));
    ts.forEachChild(n, visit);
  };
  visit(node);
  return out;
}

/** The identifiers under `node` (code only: comments and the insides of strings are not identifiers). */
export function namesIn(node: ts.Node): Set<string> {
  const out = new Set<string>();
  const visit = (n: ts.Node): void => { if (ts.isIdentifier(n)) out.add(n.text); ts.forEachChild(n, visit); };
  visit(node);
  return out;
}

/** The functions (arrow or function expressions) passed to a call of `callee` under `node`. */
export function callbacksOf(node: ts.Node, callee: string): ts.Node[] {
  const out: ts.Node[] = [];
  const visit = (n: ts.Node): void => {
    if (ts.isCallExpression(n) && n.expression.getText().replace(/\s+/g, "") === callee) for (const a of n.arguments) if (ts.isArrowFunction(a) || ts.isFunctionExpression(a)) out.push(a);
    ts.forEachChild(n, visit);
  };
  visit(node);
  return out;
}

/** The property `name` is taken from in a destructuring in `file` (`const { sync: name } = X` gives "sync"), or undefined. */
export function aliasOf(file: string, name: string): string | undefined {
  const src = ts.createSourceFile(file, readFileSync(join(ROOT, file), "utf8"), ts.ScriptTarget.Latest, true);
  let out: string | undefined;
  const visit = (n: ts.Node): void => {
    if (out) return;
    if (ts.isBindingElement(n) && ts.isIdentifier(n.name) && n.name.text === name && n.propertyName) out = n.propertyName.getText();
    else ts.forEachChild(n, visit);
  };
  visit(src);
  return out;
}

/** A function node's parameters as written, types left out: "", "state", "{ value, full }". */
export const paramsOf = (fn: ts.Node): string => ((fn as ts.SignatureDeclaration).parameters ?? []).map((p) => p.name.getText()).join(", ");

/** A whole file as the parser reads it (for callsIn / namesIn over every function in it). */
export const fileNode = (file: string): ts.Node => ts.createSourceFile(file, readFileSync(join(ROOT, file), "utf8"), ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
