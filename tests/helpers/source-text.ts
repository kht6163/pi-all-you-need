// (Stage 11.6v, D583; Stage 11.7a, D585) The scanners of tests/lint-source-text.test.ts: where a test asserts on an app
// file's text (the rule and its edges are in that file).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { parsed } from "./ast-cache.ts";
import { tsFiles } from "./ast-names.ts";
import { ROOT } from "./env.ts";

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
  if (!ts.isCallExpression(p) || !/(?:^|\.)(?:join|resolve)$/.test(p.expression.getText())) return false; // (path.join, require("node:path").join too)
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
  const sf = parsed(`/${file}`, text); // (textAsserts' program takes the same parse: FX11)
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

// (Stage 11.7a, D585) The rest of D439's debt: an app file's text kept in a variable, a local function (its parameters,
// a callback's) or got from a tests/helpers/source.ts reader, then asserted on. Counted per file and capped
// (lint-source-text.caps.json): a file may not go over its cap, a file not in the list may not start; a track that
// lowers a count lowers its line in the same commit. The edges are sourceTextAsserts': a read whose path is computed
// (a loop over a tree) is not followed, nor a size; a parser's result is structure, not text (CSSOM, DOM, AST, JSON, run).
/** The readers of tests/helpers/source.ts that hand back app source text, by what they read (AREA bits). */
export const SERVER = 1, WEB = 2, MARKUP = 4;
const HELPERS: Record<string, number> = {
  serverSource: SERVER,
  uiSources: WEB, uiCode: WEB, uiScripts: WEB, pageSource: WEB, itemsSource: WEB, lentSource: WEB, headSource: WEB, libSource: WEB,
  libText: WEB, topbarSource: WEB, sessionsSource: WEB,
  cssSource: MARKUP, cssFile: MARKUP, htmlSource: MARKUP, templateSource: MARKUP, spriteSource: MARKUP,
};
/** Calls whose result is the text parsed or run: what comes out is not the text any more. */
// (reprinted: tests/static-minify.test.ts's — the text a transpiler prints for a program, compared program to program)
const PARSERS = /(?:^|\.)(?:createSourceFile|codeSource|parsed|parseFromString|parse|Function|reprinted)$/;
const areaOf = (path: string): number =>
  /\.(?:css|html|svg)$/.test(path) ? MARKUP : /^(?:src|bin)(?:\/|$)/.test(path) ? SERVER : WEB;
/** The root-relative path an app read names (appPath's forms), for its area. */
function readPath(p: ts.Expression): string {
  if (lit(p) !== undefined) return lit(p)!;
  if (ts.isNewExpression(p)) return (lit(p.arguments?.[0]) ?? "").replace(/^\.\.\//, "");
  const parts = (p as ts.CallExpression).arguments.slice(1).map((a) => lit(a) ?? "");
  return (parts[0] === ".." ? parts.slice(1) : parts).join("/");
}
export type Hit = { file: string; line: number; area: number; code: string };
/**
 * Every expect() in `files` (root-relative path → text) whose argument holds an app file's text — read from the
 * checkout or got from a source.ts reader, directly or through a variable, a local function, a parameter or a callback
 * — other than its length. One TypeScript program for all of them (no lib, no imports followed): names by scope.
 */
export function textAsserts(files: Map<string, string>): Hit[] {
  const options: ts.CompilerOptions = { noResolve: true, noLib: true, types: [], target: ts.ScriptTarget.Latest, jsx: ts.JsxEmit.Preserve, allowJs: false };
  const host = ts.createCompilerHost(options);
  const own = (f: string) => files.get(f.replace(/^\//, ""));
  // (one parse per file and text in this process: sourceTextAsserts' of the same file is the same SourceFile — FX11)
  host.getSourceFile = (f) => (own(f) === undefined ? undefined : parsed(f, own(f)!));
  host.fileExists = (f) => own(f) !== undefined;
  host.readFile = own;
  host.getCurrentDirectory = () => "";
  const program = ts.createProgram([...files.keys()].map((f) => `/${f}`), options, host);
  const checker = program.getTypeChecker();
  const out: Hit[] = [];
  for (const sf of program.getSourceFiles()) {
    const tainted = new Map<ts.Symbol, number>(), names = new Set<string>(); // (names: only these are looked up)
    const sym = (n: ts.Node) => (ts.isShorthandPropertyAssignment(n.parent) && n.parent.name === n ? checker.getShorthandAssignmentValueSymbol(n.parent) : checker.getSymbolAtLocation(n));
    const isFn = (x: ts.Node): x is ts.ArrowFunction | ts.FunctionExpression => ts.isArrowFunction(x) || ts.isFunctionExpression(x);
    let memo = [new Map<ts.Node, number>(), new Map<ts.Node, number>()]; // one pass's (a pass that marks nothing more leaves it right)
    const isParam = (d: ts.Node | undefined): boolean => !!d && (ts.isParameter(d) || (ts.isBindingElement(d) && isParam(d.parent.parent)));
    /**
     * The areas whose app text `n` holds (0: none). `own`: a function's own text, what it returns whatever it is called
     * with — its parameters count as none (a call with text holds the text by its arguments; a helper called once with
     * text, a t() wrapper, does not make every call of it text).
     */
    const area = (n: ts.Node, own = false): number => {
      const m = memo[+own]!;
      let a = m.get(n);
      if (a !== undefined) return a;
      a = 0;
      const callee = ts.isCallExpression(n) || ts.isNewExpression(n) ? n.expression : undefined;
      const name = callee && (ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : "");
      if (name && PARSERS.test(name)) a = 0;
      else if (name && isRead(n)) a = areaOf(readPath((n as ts.CallExpression).arguments[0]!));
      else if (name && ts.isIdentifier(callee!) && Object.hasOwn(HELPERS, name)) a = HELPERS[name]!;
      else if (name === "publicSource" && ts.isIdentifier(callee!)) a = /\.(?:css|html)$/.test(lit((n as ts.CallExpression).arguments[0]) ?? "") ? MARKUP : WEB;
      else if (ts.isPropertyAccessExpression(n) && n.name.text === "name") a = 0; // (Stage 11.7t: a source's name, uiSources()'s {name, src}, is not its text)
      else if (name && /^(?:map|flatMap)$/.test(name) && ts.isPropertyAccessExpression(callee!) && (n as ts.CallExpression).arguments.length === 1 && isFn((n as ts.CallExpression).arguments[0]!)) {
        // (Stage 11.7t) a list mapped: what its callback returns (its parameter holds the list's text, so `s.src` still counts;
        // in a function's own text, the callback's parameter counts when the list is that function's own text)
        const fn = (n as ts.CallExpression).arguments[0] as ts.ArrowFunction | ts.FunctionExpression;
        const list = area((callee as ts.PropertyAccessExpression).expression, own);
        const of = (x: ts.Expression) => area(x, own) | (own && list ? area(x, false) : 0);
        const ret = (x: ts.Node): void => {
          if (ts.isReturnStatement(x) && x.expression) a! |= of(x.expression);
          else if (!ts.isFunctionLike(x)) ts.forEachChild(x, ret);
        };
        if (ts.isBlock(fn.body)) ts.forEachChild(fn.body, ret); else a = of(fn.body);
      }
      else if (ts.isIdentifier(n)) { // a name (not a property's: that would type the object)
        const s = !names.has(n.text) || (ts.isPropertyAccessExpression(n.parent) && n.parent.name === n) ? undefined : sym(n);
        a = (s && !(own && isParam(s.valueDeclaration)) && tainted.get(s)) || 0;
      }
      else if (ts.isFunctionLike(n)) { // a function: what it returns (a read for its side, a fixture's, is not its text)
        const body = (n as ts.FunctionLikeDeclaration).body;
        const ret = (x: ts.Node): void => {
          if (ts.isReturnStatement(x) && x.expression) a! |= area(x.expression, true);
          else if (!ts.isFunctionLike(x)) ts.forEachChild(x, ret);
        };
        if (body && ts.isBlock(body)) ts.forEachChild(body, ret); else if (body) a = area(body, true);
      }
      else ts.forEachChild(n, (c) => { a! |= area(c, own); });
      m.set(n, a);
      return a;
    };
    let changed = true;
    const mark = (name: ts.BindingName, a: number) => {
      if (!a) return;
      if (ts.isIdentifier(name)) {
        const s = checker.getSymbolAtLocation(name);
        if (s && ((tainted.get(s) ?? 0) | a) !== tainted.get(s)) { tainted.set(s, (tainted.get(s) ?? 0) | a); names.add(name.text); changed = true; }
      } else for (const e of name.elements) {
        const key = ts.isObjectBindingPattern(name) && !ts.isOmittedExpression(e) ? (e.propertyName ?? e.name) : undefined;
        if (!ts.isOmittedExpression(e) && !(key && ts.isIdentifier(key) && key.text === "name")) mark(e.name, a); // ({ name }: not text, as .name)
      }
    };
    const fnOf = (callee: ts.Expression): ts.SignatureDeclaration | undefined => {
      if (!ts.isIdentifier(callee)) return undefined;
      const d = checker.getSymbolAtLocation(callee)?.valueDeclaration;
      if (d && ts.isFunctionDeclaration(d)) return d;
      if (d && ts.isVariableDeclaration(d) && d.initializer && (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer))) return d.initializer;
      return undefined;
    };
    const spread = (n: ts.Node): void => {
      if (ts.isVariableDeclaration(n) && n.initializer) mark(n.name, area(n.initializer));
      else if (ts.isFunctionDeclaration(n) && n.name) mark(n.name, area(n));
      else if (ts.isBinaryExpression(n) && ts.isIdentifier(n.left) && /^(?:=|\+=)$/.test(n.operatorToken.getText())) mark(n.left, area(n.right));
      else if ((ts.isForOfStatement(n) || ts.isForInStatement(n)) && ts.isVariableDeclarationList(n.initializer)) for (const d of n.initializer.declarations) mark(d.name, area(n.expression));
      else if (ts.isCallExpression(n)) {
        const fn = n.arguments.some((x) => area(x)) && fnOf(n.expression); // a local function: its parameters take its arguments' text
        if (fn) n.arguments.forEach((x, i) => fn.parameters[i] && mark(fn.parameters[i]!.name, area(x)));
        if (ts.isPropertyAccessExpression(n.expression)) { // a callback of a method on text: its parameters take the text
          const a = area(n.expression.expression);
          for (const x of n.arguments) if (ts.isArrowFunction(x) || ts.isFunctionExpression(x)) for (const p of x.parameters) mark(p.name, a);
        }
      }
      ts.forEachChild(n, spread);
    };
    for (let i = 0; changed && i < 20; i++) { changed = false; memo = [new Map(), new Map()]; spread(sf); }
    const visit = (n: ts.Node): void => {
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "expect" && n.arguments[0]) {
        let arg: ts.Expression = n.arguments[0];
        const a = area(arg);
        while (ts.isParenthesizedExpression(arg) || ts.isNonNullExpression(arg)) arg = arg.expression;
        const size = ts.isPropertyAccessExpression(arg) && /^(?:length|size|byteLength)$/.test(arg.name.text) && !searchedIn(arg, area);
        if (a && !size) out.push({ file: sf.fileName.slice(1), line: sf.getLineAndCharacterOfPosition(n.getStart()).line + 1, area: a, code: n.getText().split("\n")[0]!.slice(0, 120) });
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  return out;
}
/** Whether `n` searches text (`.includes`, `.match`, regex `.test`, …) that `area` says is an app file's. */
const searchedIn = (n: ts.Node, area: (n: ts.Node) => number): boolean =>
  (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && SEARCH.has(n.expression.name.text) && (!!area(n.expression.expression) || n.arguments.some((x) => !!area(x)))) ||
  !!ts.forEachChild(n, (c) => searchedIn(c, area) || undefined);

export const CAPS_FILE = join(ROOT, "tests/lint-source-text.caps.json");
/** The test files' texts that may hold such an assertion (an expect() and a read or a source.ts reader). */
export function testTexts(): Map<string, string> {
  const words = new RegExp(`readFileSync|Bun\\.file|\\b(?:publicSource|${Object.keys(HELPERS).join("|")})\\(`);
  const out = new Map<string, string>();
  for (const f of tsFiles("tests")) {
    if (f.includes("node_modules") || f.startsWith("tests/helpers/")) continue;
    const text = readFileSync(join(ROOT, f), "utf8");
    if (text.includes("expect(") && words.test(text)) out.set(f, text);
  }
  return out;
}
/** Hits per file, in name order. */
export const countsOf = (hits: Hit[]): Record<string, number> =>
  Object.fromEntries(Object.entries(Object.groupBy(hits, (h) => h.file)).map(([f, h]) => [f, h!.length] as const).sort(([a], [b]) => (a < b ? -1 : 1)));
