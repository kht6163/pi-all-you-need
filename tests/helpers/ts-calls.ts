// (Stage 11.7b, D585) What a server file calls, imports and writes as literals, read with TypeScript's parser: for the
// structure lints that replaced asserting on its text (D439) - a call's callee and its arguments as nodes, an object
// literal's keys, the module names it loads at run time. Comments are never code; a literal is its value, not how the
// line is written (spaces, quotes, wrapping, the order of an object's keys do not matter).
import ts from "typescript";
import { fileNode } from "./fn-ast.ts";

/** A call: `callee` as written without spaces or `?.` ("registry.uninstall", "Bun.spawn"), its arguments as nodes. */
export type Site = { callee: string; node: ts.CallExpression; args: readonly ts.Expression[] };
const flat = (n: ts.Node): string => n.getText().replace(/\s+/g, "").replace(/\?\./g, ".");
const root = (at: string | ts.Node): ts.Node => (typeof at === "string" ? fileNode(at) : at);

/** Every node under `at` (a root-relative file, or a node) that `is` takes, in source order. */
export function nodesIn<T extends ts.Node>(at: string | ts.Node, is: (n: ts.Node) => n is T): T[] {
  const out: T[] = [];
  const visit = (n: ts.Node): void => { if (is(n)) out.push(n); ts.forEachChild(n, visit); };
  visit(root(at));
  return out;
}
/** Every call under `at`, in source order. */
export const callSites = (at: string | ts.Node): Site[] =>
  nodesIn(at, ts.isCallExpression).map((node) => ({ callee: flat(node.expression), node, args: node.arguments }));
/** A string literal's (or a template without `${}`'s) value; undefined for any other node. */
export const lit = (n: ts.Node | undefined): string | undefined =>
  n && (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) ? n.text : undefined;
/** An object literal's property names in order (shorthands too); [] when `n` is not one. */
export const keysOf = (n: ts.Node | undefined): string[] =>
  n && ts.isObjectLiteralExpression(n) ? n.properties.map((p) => (p.name ? p.name.getText().replace(/^["']|["']$/g, "") : "...")) : [];
/** An object literal's property `name`: its value (a shorthand's name), or undefined. */
export function propOf(n: ts.Node | undefined, name: string): ts.Expression | undefined {
  if (!n || !ts.isObjectLiteralExpression(n)) return undefined;
  for (const p of n.properties) {
    if (!p.name || p.name.getText().replace(/^["']|["']$/g, "") !== name) continue;
    if (ts.isPropertyAssignment(p)) return p.initializer;
    if (ts.isShorthandPropertyAssignment(p)) return p.name;
  }
  return undefined;
}
/** A node as written without spaces or `?.` (an argument's expression: "req.signal", "ghRunners.gh"). */
export const shape = (n: ts.Node | undefined): string | undefined => (n ? flat(n) : undefined);
/** The literal text under `at`: strings, templates' literal parts (a `${}`'s neighbours), each on its own. */
export const literalsIn = (at: string | ts.Node): string[] =>
  nodesIn(at, (n): n is ts.StringLiteral | ts.NoSubstitutionTemplateLiteral | ts.TemplateLiteralLikeNode =>
    ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)).map((n) => n.text);
/** The regular expression literals under `at`, as written ("/^\\/api\\/x/"). */
export const regexesIn = (at: string | ts.Node): string[] => nodesIn(at, (n): n is ts.RegularExpressionLiteral => n.kind === ts.SyntaxKind.RegularExpressionLiteral).map((n) => n.text);
/** A file's static imports: the module and the names it binds (`import type` and `{ type X }` marked type). */
export function importsOf(at: string | ts.Node): { from: string; names: string[]; type: boolean }[] {
  return nodesIn(at, ts.isImportDeclaration).map((d) => {
    const c = d.importClause, b = c?.namedBindings;
    const names = [...(c?.name ? [c.name.text] : []), ...(b && ts.isNamedImports(b) ? b.elements.map((e) => e.name.text) : b ? [b.name.text] : [])];
    const allTypes = !!b && ts.isNamedImports(b) && b.elements.length > 0 && b.elements.every((e) => e.isTypeOnly) && !c?.name;
    return { from: lit(d.moduleSpecifier)!, names, type: !!c && (c.isTypeOnly || allTypes) };
  });
}
/**
 * The modules `at` loads at run time: a value import (not `import type`, nor one of types only), a side-effect import,
 * a value `export … from`, `import(…)` and `require(…)` (their argument as written when not a literal).
 */
export function runtimeImports(at: string | ts.Node): string[] {
  const n = root(at), out: string[] = [];
  for (const i of importsOf(n)) if (!i.type) out.push(i.from);
  for (const e of nodesIn(n, ts.isExportDeclaration)) if (e.moduleSpecifier && !e.isTypeOnly) out.push(lit(e.moduleSpecifier)!);
  for (const c of callSites(n)) if (c.node.expression.kind === ts.SyntaxKind.ImportKeyword || c.callee === "require") out.push(lit(c.args[0]) ?? shape(c.args[0]) ?? "");
  return out;
}
