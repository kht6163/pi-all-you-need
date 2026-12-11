// related: whole-tree tests/e2e.d/
// (Stages 8.1i-8.1j, D416) The browser e2e steps stay independent of how the page is built. What they run in the page
// (the string and template literals of tests/e2e.d/*.ts and tests/helpers/e2e.ts, read with the TypeScript compiler, a
// template's substitutions standing in as same-length names) never
//  - puts a field's value by assigning `.value` (React's controlled input does not see it: setValue / setValueAt in
//    tests/helpers/e2e.ts), nor
//  - names one of the page's own names (web/core/page/app.ts's page object; was public/app.js and app.d, a classic
//    script's shared scope, until Stage 8.8m) other than through window.__piayn (web/core/test-window.ts), the steps' one window.
// tests/e2e.test.ts is kept as it is and not read; the test feature tests/fixtures/web-feature is app code, not steps.
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

const ROOT = join(import.meta.dir, "..");
/** The files whose strings run in the page: the e2e modules and their helper. */
const FILES = [...readdirSync(join(ROOT, "tests/e2e.d")).filter((f) => /^[a-z0-9][a-z0-9-]*\.ts$/.test(f)).sort().map((f) => `tests/e2e.d/${f}`), "tests/helpers/e2e.ts"];

/**
 * One string of a file as page code: its raw text (a template's `${...}` replaced by a name of the same length), the
 * line it starts on, and whether it is the page expression itself (the first argument of `.eval(` / `.until(`).
 */
type Code = { file: string; line: number; code: string; direct: boolean };
function codes(file: string, src = readFileSync(join(ROOT, file), "utf8")): Code[] {
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const out: Code[] = [];
  const direct = (n: ts.Node) => ts.isCallExpression(n.parent) && n.parent.arguments[0] === n && ts.isPropertyAccessExpression(n.parent.expression) && ["eval", "until"].includes(n.parent.expression.name.text);
  const visit = (n: ts.Node): void => {
    const line = sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) out.push({ file, line, code: n.getText(sf).slice(1, -1), direct: direct(n) });
    else if (ts.isTemplateExpression(n)) {
      const start = n.getStart(sf) + 1;
      let code = src.slice(start, n.getEnd() - 1);
      for (const s of n.templateSpans) {
        const a = s.expression.getFullStart() - 2 - start, b = s.literal.getStart(sf) + 1 - start;
        code = code.slice(0, a) + "__S" + "_".repeat(Math.max(0, b - a - 3)) + code.slice(b);
      }
      out.push({ file, line, code, direct: direct(n) });
      for (const s of n.templateSpans) visit(s.expression);
    } else ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}
const ALL = FILES.flatMap((f) => codes(f));

/** The tokens of `code` (scanned as JS: strings, comments and regular expressions in it stay single tokens). */
function tokens(code: string): { kind: ts.SyntaxKind; text: string }[] {
  const sc = ts.createScanner(ts.ScriptTarget.Latest, true, ts.LanguageVariant.Standard, code);
  const out: { kind: ts.SyntaxKind; text: string }[] = [];
  for (let k = sc.scan(), guard = 0; k !== ts.SyntaxKind.EndOfFileToken && guard < 100000; k = sc.scan(), guard++) out.push({ kind: k, text: sc.getTokenText() });
  return out;
}

/** The top-level names an app script declares (functions, classes, let/const/var with their destructured names). */
function topNames(src: string): string[] {
  const sf = ts.createSourceFile("x.js", src, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const out: string[] = [];
  const add = (n: ts.BindingName) => { if (ts.isIdentifier(n)) out.push(n.text); else for (const e of n.elements) if (!ts.isOmittedExpression(e)) add(e.name); };
  for (const st of sf.statements) {
    if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st)) && st.name) out.push(st.name.text);
    else if (ts.isVariableStatement(st)) for (const d of st.declarationList.declarations) add(d.name);
  }
  return out;
}
const WINDOW = "web/core/test-window-late.ts"; // (its getters; Stage 11.4i: a lazy chunk, expose() stays in test-window.ts)
/** window.__piayn's keys (its getters). */
const KEYS = [...readFileSync(join(ROOT, WINDOW), "utf8").matchAll(/^ {2}get ([A-Za-z_$][\w$]*)\(\)/gm)].map((m) => m[1]!);
/** (Stage 8.2d) The keys a React feature lends (their getter reads PiaynBridge.provided: pv()), and the hub's, the device cache's and the list's own objects: not the page's names. */
const PROVIDED = new Set([...readFileSync(join(ROOT, WINDOW), "utf8").matchAll(/^ {2}get ([A-Za-z_$][\w$]*)\(\).*(pv\(\)|return P\(\)\.(?:hub|DC|LIST)\.|P\(\)\.(?:DC|LIST)\.)/gm)].map((m) => m[1]!));
/**
 * (Stage 8.8m, D429) The page object's names (web/core/page/app.ts): STORE_VARS, the names object, its own accessors
 * (render, creating) and /api/me's values (web/core/page/me.ts ME_VARS on it).
 */
function pageNames(): string[] {
  // (Stage 11.7g, D585: parsed, not matched as text) STORE_VARS' keys; `names`' properties; defineProperty(P, "x") and
  // the names a `for (const k of [...])` loop defines on P
  const sf = ts.createSourceFile("app.ts", readFileSync(join(ROOT, "web/core/page/app.ts"), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const out: string[] = [];
  const isDefineOnP = (x: ts.Node): x is ts.CallExpression => ts.isCallExpression(x) && x.expression.getText(sf) === "Object.defineProperty" && x.arguments[0]?.getText(sf) === "P";
  const definesOnP = (n: ts.Node): boolean => isDefineOnP(n) || !!ts.forEachChild(n, (c) => definesOnP(c) || undefined);
  const visit = (n: ts.Node): void => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && ["STORE_VARS", "names"].includes(n.name.text) && n.initializer && ts.isObjectLiteralExpression(n.initializer)) {
      for (const p of n.initializer.properties) if (p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))) out.push(p.name.text);
    } else if (isDefineOnP(n) && n.arguments[1] && ts.isStringLiteral(n.arguments[1])) out.push(n.arguments[1].text);
    else if (ts.isForOfStatement(n) && ts.isArrayLiteralExpression(n.expression) && definesOnP(n.statement)) for (const e of n.expression.elements) if (ts.isStringLiteral(e)) out.push(e.text);
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}
const PAGE = pageNames();
/** The names a step must not use bare: the page's names and __piayn's keys. */
const NAMES = new Set([...PAGE, ...KEYS]);

/**
 * The app names `code` uses as free references, when it parses as JS (a fragment that does not parse is not read).
 * Not counted: a property name, a name declared in the code itself, a word inside a CSS selector or a path
 * (`#pip-text`, `${base}/api/projects`), a lowercase word that is the whole code of a string that is not itself the
 * page expression (an id, a dictionary key, an action: "text", "stop.withQueue"), a lowercase word assigned to a
 * property (`user.name=t`, a git option). camelCase names always count.
 */
function bare(c: Pick<Code, "code" | "direct">, names: Set<string> = NAMES): string[] {
  const js = ts.createSourceFile("x.js", c.code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  if ((js as any).parseDiagnostics?.length) return [];
  const local = new Set<string>();
  const decl = (b: ts.BindingName) => { if (ts.isIdentifier(b)) local.add(b.text); else for (const e of b.elements) if (!ts.isOmittedExpression(e)) decl(e.name); };
  const w1 = (x: ts.Node) => { if (ts.isVariableDeclaration(x) || ts.isParameter(x)) decl(x.name); if ((ts.isFunctionDeclaration(x) || ts.isFunctionExpression(x)) && x.name) local.add(x.name.text); ts.forEachChild(x, w1); };
  w1(js);
  const out: string[] = [];
  const w2 = (x: ts.Node) => {
    if (ts.isIdentifier(x) && names.has(x.text) && !local.has(x.text)) {
      const p = x.parent;
      const isName = (ts.isPropertyAccessExpression(p) && p.name === x) || (ts.isPropertyAssignment(p) && p.name === x) || (ts.isMethodDeclaration(p) && p.name === x) || ts.isLabeledStatement(p) || ts.isBreakOrContinueStatement(p);
      if (!isName && countable(x, js, c.direct)) out.push(x.text);
    }
    ts.forEachChild(x, w2);
  };
  w2(js);
  return out;
}
function countable(x: ts.Identifier, js: ts.SourceFile, direct: boolean): boolean {
  let top: ts.Node = x; // x, or the x.y / x[...] chain it heads
  while ((ts.isPropertyAccessExpression(top.parent) || ts.isElementAccessExpression(top.parent)) && top.parent.expression === top) top = top.parent;
  for (let n: ts.Node = x; n !== js; n = n.parent) if (ts.isBinaryExpression(n) && [ts.SyntaxKind.MinusToken, ts.SyntaxKind.SlashToken].includes(n.operatorToken.kind)) return false;
  if (/[A-Z]/.test(x.text)) return true;
  const st = js.statements;
  if (!direct && st.length === 1 && ts.isExpressionStatement(st[0]!) && st[0]!.expression === top && /^[\w$.]+$/.test(top.getText(js))) return false;
  const p = top.parent;
  if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.EqualsToken && p.right === top && ts.isPropertyAccessExpression(p.left)) return false;
  return true;
}

describe("e2e page code (D416)", () => {
  test("the modules' strings are read (the scan is not empty)", () => {
    expect(FILES.length).toBeGreaterThan(50);
    expect(ALL.some((c) => c.code.includes("document.getElementById"))).toBe(true);
    expect(ALL.filter((c) => c.direct).length).toBeGreaterThan(500);
  });

  test("no field value is put by assigning .value (setValue / setValueAt)", () => {
    const bad: string[] = [];
    for (const c of ALL) {
      const t = tokens(c.code);
      for (let i = 0; i + 2 < t.length; i++) {
        if ((t[i]!.kind === ts.SyntaxKind.DotToken || t[i]!.kind === ts.SyntaxKind.QuestionDotToken) && t[i + 1]!.text === "value" && t[i + 2]!.kind === ts.SyntaxKind.EqualsToken) bad.push(`${c.file}:${c.line}`);
      }
    }
    expect(bad).toEqual([]);
  });

  test("no app name is used bare: only through window.__piayn", () => {
    expect(NAMES.size).toBeGreaterThan(KEYS.length);
    const bad = ALL.flatMap((c) => bare(c).map((n) => `${c.file}:${c.line} ${n}`));
    expect(bad).toEqual([]);
  });

  test("window.__piayn holds what the steps use and nothing else: each key used as __piayn.<key>, each a name the app declares", () => {
    const used = new Set(ALL.flatMap((c) => [...c.code.matchAll(/\b__piayn\.([A-Za-z_$][\w$]*)/g)].map((m) => m[1]!)));
    // (Stage 8.7c) tests/e2e.test.ts is not read for bare names, but the keys it reads through __piayn count as used
    for (const m of readFileSync(join(ROOT, "tests", "e2e.test.ts"), "utf8").matchAll(/\b__piayn\.([A-Za-z_$][\w$]*)/g)) used.add(m[1]!);
    expect(KEYS.length).toBeGreaterThan(20);
    expect(KEYS.filter((k) => !used.has(k))).toEqual([]);
    expect([...used].filter((k) => !KEYS.includes(k))).toEqual([]);
    // (Stage 8.8m, D429) each key not lent by a feature reads the page object's name of the same name
    expect(PAGE.length).toBeGreaterThan(100);
    for (const n of ["current", "lastMe", "render", "sessionInfo", "openSession", "App"]) expect([n, PAGE.includes(n)]).toEqual([n, true]);
    expect(KEYS.filter((k) => !PROVIDED.has(k) && !PAGE.includes(k))).toEqual([]);
  });

  test("the checks see what they look for (known strings)", () => {
    const t = tokens(`(() => { const x = document.getElementById("text"); x.value = "a"; })()`);
    expect(t.some((x, i) => x.text === "value" && t[i - 1]?.kind === ts.SyntaxKind.DotToken && t[i + 1]?.kind === ts.SyntaxKind.EqualsToken)).toBe(true);
    const names = new Set(["current", "refreshSessions", "busy", "text", "t", "projects", "lastState"]);
    const seen = (code: string, direct = false) => bare({ code, direct }, names);
    expect(seen(`(() => { refreshSessions(); return current === "x"; })()`)).toEqual(["refreshSessions", "current"]);
    expect(seen(`busy`, true)).toEqual(["busy"]);
    expect(seen(`lastState`)).toEqual(["lastState"]);
    expect(seen(`!busy && lastState.items.length`)).toEqual(["busy", "lastState"]);
    expect(seen(`({ current })`)).toEqual(["current"]);
    expect(seen(`t("hook.saved")`)).toEqual(["t"]);
    // not counted
    expect(seen(`__piayn.current === "x" && __piayn.refreshSessions()`)).toEqual([]);
    expect(seen(`text`)).toEqual([]);
    expect(seen(`#pip-text`)).toEqual([]);
    expect(seen(`__S__/api/projects`)).toEqual([]);
    expect(seen(`user.name=t`)).toEqual([]);
    expect(seen(`(() => { const current = 1; return current; })()`)).toEqual([]);
    expect(seen(`document.querySelector("[aria-current]").current`)).toEqual([]);
    expect(seen(`the current session`)).toEqual([]); // (does not parse: a step's name)
    // a template's substitutions keep the positions: the names after them are found
    const [c] = codes("x.ts", "const a = 1; page.eval(`${a} && current`);");
    expect([c!.direct, bare(c!, names)]).toEqual([true, ["current"]]);
  });
});
