// Load-time reads before a declaration (Stage 5.7a, D302): app.js and its public/app.d fragments are one script
// (src/static.ts assetBody: the file, then the fragments in their names' byte order), so a top-level `let` / `const` /
// `class` of one part is in its temporal dead zone until that statement has run. Top-level code that reads it earlier -
// directly, or in a function it calls while the script loads - throws a ReferenceError and the page does not start.
// Moving a section of app.js into a fragment (wave 5.7 F7) moves its declarations after all of app.js and the fragments
// named before it, so app.js code that read them at load breaks; this finds that without a browser.
//
// The scope is resolved by the TypeScript checker (a name a function declares itself is not the top-level one). Load-time
// code is a top-level statement without the functions it only defines: an immediately invoked function, the callback of
// a call that runs it at once (forEach, map, ..., Array.from, new Promise) and a top-level function (or a const bound to
// a function) it calls are followed, transitively. Not seen: a function stored elsewhere and called through it (App.x =,
// a hook's handler that an emit at load runs, a method), so the fragments' rule stays: load-time references across files
// only through function calls (public/app.d/README.md).
import ts from "typescript";

export type Unit = { name: string; src: string };

/** Callbacks run during the call (the methods' names, and Array.from). */
const SYNC = new Set(["forEach", "map", "filter", "some", "every", "find", "findIndex", "findLast", "findLastIndex", "flatMap", "reduce", "reduceRight", "sort", "from"]);

const isFunctionLike = (n: ts.Node): n is ts.SignatureDeclaration =>
  ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isArrowFunction(n) || ts.isMethodDeclaration(n)
  || ts.isGetAccessorDeclaration(n) || ts.isSetAccessorDeclaration(n) || ts.isConstructorDeclaration(n);
const unparen = (e: ts.Expression): ts.Expression => (ts.isParenthesizedExpression(e) ? unparen(e.expression) : e);
const literalFn = (e: ts.Expression) => { const x = unparen(e); return ts.isFunctionExpression(x) || ts.isArrowFunction(x) ? x : null; };

/**
 * Every read of a top-level let / const / class of `units` (joined as assetBody joins a script's parts) made while the
 * script loads, before its declaration ran: "<part>: <calls> -> <name> (declared in <part>)", the calls from the
 * top-level statement that made the read ("" when it reads the name itself). [] when there is none.
 */
export function loadTimeReads(units: Unit[]): string[] {
  let text = "";
  const parts: { name: string; at: number }[] = [];
  for (const [i, u] of units.entries()) {
    if (i) text += (text.endsWith("\n") ? "" : "\n") + ";\n";
    parts.push({ name: u.name, at: text.length });
    text += u.src;
  }
  const partAt = (pos: number) => { let p = parts[0]!; for (const q of parts) if (q.at <= pos) p = q; return p.name; };
  const file = "/page.js";
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const host: ts.CompilerHost = {
    getSourceFile: (n) => (n === file ? sf : undefined), writeFile() {}, getDefaultLibFileName: () => "/lib.d.ts",
    useCaseSensitiveFileNames: () => true, getCanonicalFileName: (f) => f, getCurrentDirectory: () => "/", getNewLine: () => "\n",
    fileExists: (n) => n === file, readFile: () => undefined,
  };
  const checker = ts.createProgram([file], { allowJs: true, noLib: true, noResolve: true, types: [] }, host).getTypeChecker();

  // the top-level bindings in their dead zone until `ready` (the end of their declarator), and the callable ones
  const dead = new Map<ts.Symbol, { name: string; ready: number }>();
  const callable = new Map<ts.Symbol, { name: string; fn: ts.SignatureDeclaration }>();
  const names = (b: ts.BindingName, ready: number) => {
    if (ts.isIdentifier(b)) { const s = checker.getSymbolAtLocation(b); if (s) dead.set(s, { name: b.text, ready }); return; }
    for (const e of b.elements) if (!ts.isOmittedExpression(e)) names(e.name, ready);
  };
  for (const st of sf.statements) {
    if (ts.isVariableStatement(st)) {
      const lexical = (st.declarationList.flags & (ts.NodeFlags.Let | ts.NodeFlags.Const)) !== 0;
      for (const d of st.declarationList.declarations) {
        if (lexical) names(d.name, d.end);
        const fn = d.initializer && literalFn(d.initializer);
        if (fn && ts.isIdentifier(d.name)) { const s = checker.getSymbolAtLocation(d.name); if (s) callable.set(s, { name: d.name.text, fn }); }
      }
    } else if (ts.isClassDeclaration(st) && st.name) {
      const s = checker.getSymbolAtLocation(st.name);
      if (s) dead.set(s, { name: st.name.text, ready: st.end });
    } else if (ts.isFunctionDeclaration(st) && st.name && st.body) {
      const s = checker.getSymbolAtLocation(st.name);
      if (s) callable.set(s, { name: st.name.text, fn: st });
    }
  }
  const symbolOf = (id: ts.Identifier): ts.Symbol | undefined => {
    const p = id.parent;
    if (ts.isShorthandPropertyAssignment(p) && p.name === id) return checker.getShorthandAssignmentValueSymbol(p);
    // a declaration's own name, a property's name: not a read
    if ((ts.isVariableDeclaration(p) || ts.isBindingElement(p) || ts.isParameter(p) || ts.isFunctionDeclaration(p)
      || ts.isClassDeclaration(p) || ts.isFunctionExpression(p) || ts.isPropertyAssignment(p) || ts.isMethodDeclaration(p)
      || ts.isPropertyDeclaration(p) || ts.isGetAccessorDeclaration(p) || ts.isSetAccessorDeclaration(p)) && (p as any).name === id) return undefined;
    if ((ts.isPropertyAccessExpression(p) && p.name === id) || ts.isLabeledStatement(p) || ts.isBreakOrContinueStatement(p)) return undefined;
    return checker.getSymbolAtLocation(id);
  };

  /**
   * Walks code that runs when it is reached: `read(symbol, at, via)` for each top-level binding it reads, at its own
   * position, and each one a function it calls reads (via that function's calls), at the call's.
   */
  const reads = new Map<ts.SignatureDeclaration, Map<ts.Symbol, string[]>>();
  const walk = (node: ts.Node, read: (s: ts.Symbol, at: number, via: string[]) => void) => {
    const follow = (callee: ts.Expression, at: number) => {
      const x = unparen(callee);
      if (!ts.isIdentifier(x)) return;
      const s = symbolOf(x);
      const c = s && callable.get(s);
      if (c) for (const [r, via] of readsOf(c.fn)) read(r, at, [c.name, ...via]);
    };
    const visit = (n: ts.Node): void => {
      if (isFunctionLike(n)) return; // defined here, not run
      if (ts.isPropertyDeclaration(n) && !n.modifiers?.some((m) => m.kind === ts.SyntaxKind.StaticKeyword)) return;
      if (ts.isIdentifier(n)) { const s = symbolOf(n); if (s && dead.has(s)) read(s, n.getStart(sf), []); return; }
      if (ts.isCallExpression(n) || ts.isNewExpression(n)) {
        const callee = n.expression;
        const iife = literalFn(callee);
        if (iife) visitBody(iife);
        else follow(callee, n.getStart(sf));
        const m = unparen(callee);
        const sync = ts.isNewExpression(n) ? ts.isIdentifier(m) && m.text === "Promise" : ts.isPropertyAccessExpression(m) && SYNC.has(m.name.text);
        if (sync) for (const a of n.arguments ?? []) { const f = literalFn(a); if (f) visitBody(f); else follow(a, n.getStart(sf)); }
        // an async function's body after its first await runs later: walked whole (the guard errs on the safe side)
      }
      ts.forEachChild(n, visit);
    };
    const visitBody = (f: ts.SignatureDeclaration) => {
      for (const p of f.parameters) if (p.initializer) visit(p.initializer);
      const b = (f as ts.FunctionLikeDeclarationBase).body;
      if (b) visit(b);
    };
    if (isFunctionLike(node)) visitBody(node); else visit(node);
  };
  /** The top-level bindings a function's run reads (with the calls to each), whatever reads them first. */
  function readsOf(fn: ts.SignatureDeclaration): Map<ts.Symbol, string[]> {
    let got = reads.get(fn);
    if (got) return got;
    reads.set(fn, (got = new Map())); // a recursive call adds nothing new
    walk(fn, (s, _at, via) => { if (!got!.has(s)) got!.set(s, via); });
    return got;
  }

  const out: string[] = [];
  for (const st of sf.statements) {
    if (ts.isFunctionDeclaration(st)) continue;
    walk(st, (s, at, via) => {
      const d = dead.get(s)!;
      if (d.ready <= at) return;
      const line = `${partAt(at)}: ${[...via.map((v) => `${v}()`), d.name].join(" -> ")} (declared in ${partAt(d.ready - 1)})`;
      if (!out.includes(line)) out.push(line);
    });
  }
  return out;
}
