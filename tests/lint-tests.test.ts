// related: whole-tree tests/
// Stage 11.7k (D587): a test whose body has no statement — only comments — checks nothing and still counts as a pass.
// When the React move (wave 8.x) took a vanilla ui-* test's behavior to a web-* test, nine of them were left as
// `test("…", () => { // (now tests/web-x …) })` (tests/ui-projects.test.ts). A moved test is deleted and the commit message
// names the test that covers it (AGENTS 1b "before adding tests", D586). Read with the TypeScript parser: every
// test(…) / it(…) under tests/ (with .only, .if(…), .each(…)(…) and the like) whose function's block has no statement.
// A skip (test.skip, .todo, .skipIf) is not a pass and may be empty: the no-Chrome markers of tests/e2e*.
import { describe, expect, test } from "bun:test";
import ts from "typescript";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { treeMark } from "../scripts/related-tests.ts";
import { tsFiles } from "./helpers/ast-names.ts";
import { treeHelpers, treeScan } from "./helpers/tree-scan.ts";
import { ROOT, TREE_LINT_MS } from "./helpers/env.ts";

const SKIPS = new Set(["skip", "todo", "skipIf"]);
/** The test(…) calls of `src` (named `file`) whose function has an empty block: "<file>:<line>: <name>"; `seen` counts every test(…) with a function. */
function emptyTests(file: string, src: string, seen = { n: 0 }): string[] {
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, false, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out: string[] = [];
  /** The callee's chain (test.if(x) -> ["test", "if"]), or null when it is not test / it. */
  const chain = (e: ts.Expression): string[] | null => {
    if (ts.isIdentifier(e)) return e.text === "test" || e.text === "it" ? [e.text] : null;
    if (ts.isPropertyAccessExpression(e)) { const c = chain(e.expression); return c && [...c, e.name.text]; }
    if (ts.isCallExpression(e)) return chain(e.expression);
    return null;
  };
  const visit = (n: ts.Node): void => {
    if (ts.isCallExpression(n)) {
      const c = chain(n.expression);
      const fn = n.arguments.find((a): a is ts.ArrowFunction | ts.FunctionExpression => ts.isArrowFunction(a) || ts.isFunctionExpression(a));
      if (c && fn && !c.some((x) => SKIPS.has(x))) {
        seen.n++;
        if (ts.isBlock(fn.body) && fn.body.statements.length === 0) {
          out.push(`${file}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}: ${n.arguments[0]!.getText(sf).slice(0, 100)}`);
        }
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

// (Stage 11.8w, FX11) A test that reads a whole area of the checkout gives its time limit (TREE_LINT_MS): bun's default
// 5 s is a net for a hang, and such a lint's fixed work reached it when a run filled every core (FX9: lint-server-hooks,
// lint-source-text at load 38). Asked of the files with a `// related: whole-tree` mark of top-level areas (src/, tests/,
// ... or none: a mark on web/core/ reads tens of files): a test(…) / it(…), beforeAll or beforeEach whose function lists
// a folder of the checkout as tests/helpers/tree-scan.ts finds it (the finder of the marks' guard, Stage 11.8y).
const parse = (file: string, src: string) => ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
/** The helpers' functions that list a checkout folder (tests/helpers/*.ts: path -> text). */
const helperListers = (helpers: Map<string, string>): Set<string> => treeHelpers([...helpers].map(([f, src]) => parse(f, src)));
/** The tests and hooks of `src` (named `file`) that list a checkout folder without a time limit: "<file>:<line>: <name>". */
function untimedTreeTests(file: string, src: string, helpers: ReadonlySet<string>): string[] {
  const areas = treeMark(src);
  if (!areas || !areas.every((a) => /^[\w.-]+\/$/.test(a))) return [];
  const sf = parse(file, src);
  const { lists } = treeScan(sf, helpers);
  const chain = (e: ts.Expression): string[] | null => {
    if (ts.isIdentifier(e)) return ["test", "it", "beforeAll", "beforeEach"].includes(e.text) ? [e.text] : null;
    if (ts.isPropertyAccessExpression(e)) { const c = chain(e.expression); return c && [...c, e.name.text]; }
    if (ts.isCallExpression(e)) return chain(e.expression);
    return null;
  };
  const out: string[] = [];
  const visit = (n: ts.Node): void => {
    const c = ts.isCallExpression(n) ? chain(n.expression) : null;
    if (c && ts.isCallExpression(n) && !c.some((x) => SKIPS.has(x))) {
      const at = c[0]!.startsWith("before") ? 0 : 1; // (the function's place; the limit is the next argument)
      const fn = n.arguments[at];
      if (fn && n.arguments.length <= at + 1 && lists(fn)) out.push(`${file}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}: ${n.arguments[0]!.getText(sf).slice(0, 100)}`);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

describe("Stage 11.8w (FX11): a test that reads a whole area gives its time limit", () => {
  test("the check: a listing with ROOT / root / import.meta.dir, through the file's functions (in turn) or a helper; a limit, a skip, another folder, a subfolder's mark", () => {
    const helpers = helperListers(new Map([["tests/helpers/h.ts", 'export function tsFiles(d: string) { return readdirSync(join(ROOT, d), { recursive: true }); }\nexport const one = () => readdirSync("/tmp/x");']]));
    expect([...helpers]).toEqual(["tsFiles"]);
    const src = [
      "// related: whole-tree src/ tests/",
      'test("a", () => { expect(tsFiles("src")).toEqual([]); });',
      'const files = (root: string) => readdirSync(join(root, "tests"));\nconst lint = () => files(ROOT).length;',
      'test("b", () => { expect(lint()).toBe(1); });',
      'it("c", () => expect(readdirSync(join(import.meta.dir, "..", "web"))).toEqual([]));',
      'beforeAll(() => { all = tsFiles("tests"); });',
      'test.each([1])("d %p", () => { tsFiles("src"); });',
      'test("e", () => { tsFiles("src"); }, TREE_LINT_MS);',
      'beforeAll(() => { all = tsFiles("tests"); }, TREE_LINT_MS);',
      'test.skip("f", () => { tsFiles("src"); });',
      'test("g", () => { expect(readdirSync(tmp)).toEqual([]); one(); });',
      'test("h", () => { expect(1).toBe(1); });',
    ].join("\n");
    expect(untimedTreeTests("x.test.ts", src, helpers).map((l) => l.split(": ")[1])).toEqual(['"a"', '"b"', '"c"', "() => { all = tsFiles(\"tests\"); }", '"d %p"']);
    expect(untimedTreeTests("x.test.ts", src.replace("src/ tests/", "web/core/"), helpers)).toEqual([]);
    expect(untimedTreeTests("x.test.ts", src.replace("// related: whole-tree src/ tests/", ""), helpers)).toEqual([]);
    expect(untimedTreeTests("x.test.ts", src.replace(" src/ tests/", ""), helpers)).toHaveLength(5); // (no area: the whole checkout)
  });

  test("every such test under tests/ gives one", () => {
    const helpers = helperListers(new Map(readdirSync(join(ROOT, "tests", "helpers")).filter((f) => f.endsWith(".ts")).map((f) => [`tests/helpers/${f}`, readFileSync(join(ROOT, "tests", "helpers", f), "utf8")])));
    expect([...helpers]).toEqual(expect.arrayContaining(["tsFiles", "pageFiles", "serverFiles"])); // (the check sees the helpers)
    const files = readdirSync(join(ROOT, "tests")).filter((f) => /\.test\.tsx?$/.test(f)).sort();
    const bad = files.flatMap((f) => untimedTreeTests(`tests/${f}`, readFileSync(join(ROOT, "tests", f), "utf8"), helpers));
    expect(bad).toEqual([]);
  }, TREE_LINT_MS);
});

describe("Stage 11.7k: no empty test (D587)", () => {
  test("the check: comments only is empty; a statement, an expression body or a skip is not", () => {
    const src = [
      'test("a", () => { /* (now tests/web-x.test.tsx) */ });',
      'it("b", function () {\n  // moved\n});',
      'test.if(true)("c", () => {});',
      'test.each([1])("d %p", (n) => {});',
      'test("e", () => { expect(1).toBe(1); });',
      'test("f", () => expect(1).toBe(1));',
      'test.skip("g", () => {});',
      'test.todo("h", () => {});',
      'describe("i", () => {});',
    ].join("\n");
    const seen = { n: 0 };
    expect(emptyTests("x.test.ts", src, seen).map((l) => l.split(": ")[1])).toEqual(['"a"', '"b"', '"c"', '"d %p"']);
    expect(seen.n).toBe(6);
  });

  test("every test(…) / it(…) under tests/ has a statement", () => {
    const seen = { n: 0 };
    const bad = tsFiles("tests").flatMap((f) => emptyTests(f, readFileSync(join(ROOT, f), "utf8"), seen));
    expect(seen.n).toBeGreaterThan(3000); // (the tree is read: 5,2xx at Stage 11.7k)
    expect(bad).toEqual([]);
  }, TREE_LINT_MS); // (Stage 11.7t: the whole tree parsed once, 0.85 s alone; past 5 s under a loaded related run, JR2)
});

// (Stage 12.3x) A wait's cap stays under the time limit of the test it runs in. When a test runs out of time bun ends
// every process the file started (beforeAll's shared test server too: 12.3t, tests/ssh-routes.test.ts — a 10 s poll in a
// 5 s test): the slow step does not fail with its own message, and the file's later tests meet a stopping server (503
// server_starting, phase stop). The waits: those of tests/helpers below (imported from there; a local function of the
// same name is not one) and the methods until(…, …, ms) (a page's, tests/helpers/browser.ts; a stream's, http.ts) and
// paused(n, ms) (a request hold's). The limit: the test's / it's / hook's own (a number or { timeout }), else the file's
// setDefaultTimeout, else bun's 5 s; an e2e step's `timeout`, else E2E_STEP_MS (E2E_SLOW is on both sides: read as 1).
// Numbers are read when they are literals, arithmetic, a const of the file (declared once) or an `export const` of
// tests/helpers; anything else (a parameter, a cap left to the helper's default) is not judged. One cap at a time: the
// sum of a test's waits is not checked.
/** The waits of tests/helpers: their file (tests/helpers/<from>.ts), the cap's argument place, its key in an options object there. */
const WAITS: Record<string, { from: string; at: number; key?: string }> = {
  poll: { from: "poll", at: 2, key: "ms" }, steady: { from: "poll", at: 2 },
  pollState: { from: "http", at: 3, key: "ms" }, waitReply: { from: "http", at: 3 }, runTools: { from: "http", at: 3 }, sseState: { from: "http", at: 3 },
  waitFor: { from: "mcp", at: 1 }, waitLog: { from: "server", at: 2 },
  seenSettled: { from: "e2e", at: 2 }, manifestFetched: { from: "e2e", at: 1 }, viewport: { from: "e2e", at: 2, key: "ms" }, serverActivity: { from: "e2e", at: 1 },
};
const WAIT_METHODS: Record<string, { at: number; key?: string }> = { until: { at: 2 }, paused: { at: 1 } };
/** bun's default limit of a test and a hook; an e2e step's (tests/helpers/e2e.ts E2E_STEP_MS, checked below). */
const BUN_MS = 5000, STEP_MS = 20_000;

/** A reader of `sf`'s numbers: literals, + - * /, a const of the file declared once, a name of `outside`; E2E_SLOW is 1. */
function numbers(sf: ts.SourceFile, outside: ReadonlyMap<string, number>): (e: ts.Expression) => number | null {
  const decl = new Map<string, ts.Expression | null>();
  const each = (n: ts.Node): void => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && ts.isVariableDeclarationList(n.parent) && n.parent.flags & ts.NodeFlags.Const) {
      decl.set(n.name.text, decl.has(n.name.text) ? null : n.initializer);
    }
    n.forEachChild(each);
  };
  each(sf);
  const num = (e: ts.Expression, depth = 0): number | null => {
    if (depth > 20) return null;
    if (ts.isNumericLiteral(e)) return Number(e.text);
    if (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e)) return num(e.expression, depth + 1);
    if (ts.isBinaryExpression(e)) {
      const a = num(e.left, depth + 1), b = num(e.right, depth + 1), k = e.operatorToken.kind;
      if (a === null || b === null) return null;
      return k === ts.SyntaxKind.AsteriskToken ? a * b : k === ts.SyntaxKind.PlusToken ? a + b : k === ts.SyntaxKind.MinusToken ? a - b : k === ts.SyntaxKind.SlashToken ? a / b : null;
    }
    if (ts.isIdentifier(e)) {
      if (e.text === "E2E_SLOW") return 1;
      const d = decl.get(e.text);
      return d ? num(d, depth + 1) : d === null ? null : outside.get(e.text) ?? null;
    }
    return null;
  };
  return num;
}

/** The numbers the `export const`s of tests/helpers' files (path -> text) give: POLL_MS, E2E_STEP_MS, ... */
function helperNumbers(helpers: Map<string, string>): Map<string, number> {
  const out = new Map<string, number>();
  for (const [f, src] of helpers) {
    const sf = parse(f, src), num = numbers(sf, new Map());
    for (const s of sf.statements) if (ts.isVariableStatement(s) && s.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) {
      for (const d of s.declarationList.declarations) if (ts.isIdentifier(d.name)) { const v = num(d.name); if (v !== null) out.set(d.name.text, v); }
    }
  }
  return out;
}

/** The waits of `src` (named `file`) whose cap is at or past the limit of the test, hook or e2e step they run in: "<file>:<line>: <wait> <cap> ms >= <limit> ms (<whose>)". */
function slowWaits(file: string, src: string, helpers: ReadonlyMap<string, number>): string[] {
  const sf = parse(file, src), num = numbers(sf, helpers);
  const local = new Map<string, string>(); // (a local name -> the helper's)
  for (const s of sf.statements) {
    if (!ts.isImportDeclaration(s) || !ts.isStringLiteral(s.moduleSpecifier) || !s.importClause?.namedBindings || !ts.isNamedImports(s.importClause.namedBindings)) continue;
    const from = /(?:^|\/)helpers\/([\w-]+)(?:\.tsx?)?$/.exec(s.moduleSpecifier.text)?.[1];
    for (const el of s.importClause.namedBindings.elements) if (from && WAITS[(el.propertyName ?? el.name).text]?.from === from) local.set(el.name.text, (el.propertyName ?? el.name).text);
  }
  let fileMs: number | null = BUN_MS, set = false; // (setDefaultTimeout: two different ones, or one not read, is not known)
  const each = (n: ts.Node): void => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "setDefaultTimeout" && n.arguments[0]) {
      const v = num(n.arguments[0]);
      fileMs = v === null || (set && v !== fileMs) ? null : v;
      set = true;
    }
    n.forEachChild(each);
  };
  each(sf);
  const chain = (e: ts.Expression): string[] | null => {
    if (ts.isIdentifier(e)) return ["test", "it", "beforeAll", "beforeEach", "afterAll", "afterEach"].includes(e.text) ? [e.text] : null;
    if (ts.isPropertyAccessExpression(e)) { const c = chain(e.expression); return c && [...c, e.name.text]; }
    if (ts.isCallExpression(e)) return chain(e.expression);
    return null;
  };
  const prop = (o: ts.ObjectLiteralExpression, k: string) => o.properties.find((q): q is ts.PropertyAssignment => ts.isPropertyAssignment(q) && ts.isIdentifier(q.name) && q.name.text === k);
  /** The limit of what `n` runs in; null when not known (outside a test, a skip, a limit not read). */
  const limitOf = (n: ts.Node): { ms: number; of: string } | null => {
    for (let c: ts.Node = n; c.parent; c = c.parent) {
      const p = c.parent;
      if (ts.isPropertyAssignment(c) && ts.isIdentifier(c.name) && c.name.text === "run" && ts.isObjectLiteralExpression(p) && prop(p, "name")) { // (an e2e step)
        const t = prop(p, "timeout"), ms = t ? num(t.initializer) : STEP_MS;
        return ms === null ? null : { ms, of: "e2e step" };
      }
      const ch = ts.isCallExpression(p) ? chain(p.expression) : null;
      if (!ch || !ts.isCallExpression(p)) continue;
      const at = /^(before|after)/.test(ch[0]!) ? 0 : 1;
      if (p.arguments[at] !== c) continue;
      if (ch.some((x) => SKIPS.has(x))) return null;
      const lim = p.arguments[at + 1];
      if (!lim) return fileMs === null ? null : { ms: fileMs, of: set ? "setDefaultTimeout" : "bun's default" };
      const t = ts.isObjectLiteralExpression(lim) ? prop(lim, "timeout") : null;
      const ms = ts.isObjectLiteralExpression(lim) ? (t ? num(t.initializer) : fileMs) : num(lim);
      return ms === null ? null : { ms, of: ch[0]! };
    }
    return null;
  };
  const out: string[] = [];
  const visit = (n: ts.Node): void => {
    if (ts.isCallExpression(n)) {
      const e = n.expression;
      const w = ts.isIdentifier(e) && local.has(e.text) ? { name: e.text, ...WAITS[local.get(e.text)!]! }
        : ts.isPropertyAccessExpression(e) && WAIT_METHODS[e.name.text] ? { name: `.${e.name.text}`, ...WAIT_METHODS[e.name.text]! } : null;
      let arg = w ? n.arguments[w.at] : undefined;
      if (arg && w?.key) arg = ts.isObjectLiteralExpression(arg) ? prop(arg, w.key)?.initializer : undefined;
      const cap = arg ? num(arg) : null, lim = cap === null ? null : limitOf(n);
      if (w && cap !== null && lim && cap >= lim.ms) out.push(`${file}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}: ${w.name} ${cap} ms >= ${lim.ms} ms (${lim.of})`);
    }
    n.forEachChild(visit);
  };
  visit(sf);
  return out;
}

describe("Stage 12.3x: a wait's cap is under its test's time limit", () => {
  test("the check: the waits of tests/helpers and until / paused against a test's, a hook's, setDefaultTimeout's, bun's or an e2e step's limit", () => {
    const head = [
      'import { poll } from "./helpers/poll.ts";',
      'import { waitLog } from "../helpers/server.ts";',
      'import { waitFor as wf } from "./helpers/mcp.ts";',
      "const CAP = 2 * 5000;",
    ];
    const src = [...head,
      'test("add", async () => { await poll("ready", f, { ms: 10_000 }); });', // (tests/ssh-routes.test.ts before 12.3t: 10 s in bun's 5 s)
      'test("a", async () => { await poll("ready", f, { ms: 10_000 }); }, 20_000);',
      'test("b", async () => { await waitLog(s, "x", CAP); }, CAP);',
      "beforeAll(async () => { await wf(f, 8000); });",
      'it("c", async () => { await Promise.all([1].map(async () => page.until("x", "y", 9000))); }, { timeout: 8000 });',
      'const steps = [{ name: "d", run: async ({ page }) => { await page.until("x", "y", 25_000 * E2E_SLOW); } },',
      '  { name: "e", timeout: 30_000, run: async ({ page }) => { await page.until("x", "y", 25_000); await hold.paused(1, 30_000); } }];',
      'test.skip("f", async () => { await poll("x", f, { ms: 10_000 }); });',
      'test("g", async () => { await poll("x", f); await poll("x", f, { ms }); await poll("x", f, { ...o }); await waitLog(s, "x", 4999); }, 5000);',
      'test("h", async () => { await poll("x", f, { ms: 9000 }); }, LIMIT);',
      'const later = () => poll("x", f, { ms: 60_000 });',
    ].join("\n");
    const at = (s: string) => slowWaits("x.test.ts", s, new Map()).map((l) => l.split(": ")[1]);
    expect(at(src)).toEqual(["poll 10000 ms >= 5000 ms (bun's default)", "waitLog 10000 ms >= 10000 ms (test)", "wf 8000 ms >= 5000 ms (bun's default)",
      ".until 9000 ms >= 8000 ms (it)", ".until 25000 ms >= 20000 ms (e2e step)", ".paused 30000 ms >= 30000 ms (e2e step)"]);
    expect(at(`setDefaultTimeout(20_000);\n${src}`)).toEqual(["waitLog 10000 ms >= 10000 ms (test)", ".until 9000 ms >= 8000 ms (it)", ".until 25000 ms >= 20000 ms (e2e step)", ".paused 30000 ms >= 30000 ms (e2e step)"]);
    expect(at(src.replace(/^import .*\n/gm, ""))).toEqual([".until 9000 ms >= 8000 ms (it)", ".until 25000 ms >= 20000 ms (e2e step)", ".paused 30000 ms >= 30000 ms (e2e step)"]); // (a local poll is not the helper)
    expect(slowWaits("x.test.ts", src.replace("LIMIT", "SLOW_MS"), new Map([["SLOW_MS", 9000]])).map((l) => l.split(": ")[1])).toContain("poll 9000 ms >= 9000 ms (test)"); // (a helper's const)
  });

  test("every wait under tests/ has a cap under its limit", () => {
    const sources = new Map(readdirSync(join(ROOT, "tests", "helpers")).filter((f) => f.endsWith(".ts")).map((f) => [`tests/helpers/${f}`, readFileSync(join(ROOT, "tests", "helpers", f), "utf8")]));
    const helpers = helperNumbers(sources);
    expect([helpers.get("POLL_MS"), helpers.get("E2E_STEP_MS")]).toEqual([10_000, STEP_MS]); // (the helpers are read; a step's default is E2E_STEP_MS)
    const waits = /\b(poll|waitLog|waitFor|until)\(/;
    const files = tsFiles("tests").filter((f) => !f.startsWith("tests/helpers/"));
    const read = files.map((f) => [f, readFileSync(join(ROOT, f), "utf8")] as const);
    expect(read.filter(([, s]) => waits.test(s)).length).toBeGreaterThan(200); // (the tree is read)
    expect(read.flatMap(([f, s]) => slowWaits(f, s, helpers))).toEqual([]);
  }, TREE_LINT_MS);
});
