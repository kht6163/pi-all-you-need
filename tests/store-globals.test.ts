// Store-backed globals (Stage 8.5a, D421; design 8.5 §2.2): app.js's STORE_VARS names are window accessors over a field
// of the page's stores (web/core/stores.ts, made by lib.js before app.js). The vanilla code reads and assigns them by
// their bare names; a change in place would bypass the store (its listeners never hear it, a React part keeps the old
// value), so this file fails on one in public/'s scripts, and on a page script that declares one of the names again.
//   bun test tests/store-globals.test.ts
import { describe, expect, test } from "bun:test";
import ts from "typescript";
import { createStores } from "../web/core/stores.ts";
import { appSource, fnBody, uiScripts } from "./helpers/source.ts";

/** STORE_VARS as app.js lists it: name -> [store, field]. */
function storeVars(src = appSource()): Record<string, [string, string]> {
  const m = /^const STORE_VARS = (\{\n[\s\S]*?\n\});$/m.exec(src);
  if (!m) throw new Error("no STORE_VARS in app.js");
  return JSON.parse(m[1]!.replace(/^(\s+)(\w+):/gm, '$1"$2":'));
}

/** A script's code with its comments and string / template / regex literals blanked (positions kept). */
function codeOnly(src: string): string {
  const sf = ts.createSourceFile("x.js", src, ts.ScriptTarget.ESNext, true, ts.ScriptKind.JS);
  const out = src.split("");
  const blank = (a: number, b: number) => { for (let i = a; i < b; i++) if (out[i] !== "\n") out[i] = " "; };
  const scan = ts.createScanner(ts.ScriptTarget.ESNext, false, ts.LanguageVariant.Standard, src);
  // comments: through the scanner's trivia; literals: through the tree (a regex needs the parser's context)
  scan.setText(src);
  for (let k = scan.scan(); k !== ts.SyntaxKind.EndOfFileToken; k = scan.scan()) {
    if (k === ts.SyntaxKind.SingleLineCommentTrivia || k === ts.SyntaxKind.MultiLineCommentTrivia) blank(scan.getTokenPos(), scan.getTextPos());
  }
  const walk = (n: ts.Node) => {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isRegularExpressionLiteral(n)) blank(n.getStart() + 1, n.getEnd() - 1);
    else if (ts.isTemplateExpression(n)) { blank(n.head.getStart() + 1, n.head.getEnd() - 2); for (const s of n.templateSpans) { walk(s.expression); blank(s.literal.getStart() + 1, s.literal.getEnd() - 1); } return; }
    ts.forEachChild(n, walk);
  };
  walk(sf);
  return out.join("");
}

/** Changes in place of a store-backed name in `src` (a script), as "line: text". */
export function inPlace(src: string, names: readonly string[]): string[] {
  const code = codeOnly(src), lines = code.split("\n"), raw = src.split("\n"), out: string[] = [];
  const n = names.join("|");
  const rules = [
    new RegExp(`(?<![\\w$.])(?:${n})\\s*\\[[^\\]]*\\]\\s*(?:[-+*/%&|^]|\\?\\?|&&|\\|\\|)?=(?!=)`), // x[k] = v, x[k] += v
    new RegExp(`(?<![\\w$.])delete\\s+(?:${n})\\s*[\\[.]`), // delete x[k]
    new RegExp(`(?<![\\w$.])(?:${n})\\s*\\.\\s*(?:add|delete|set|clear|push|pop|shift|unshift|splice|sort|reverse|fill|copyWithin)\\s*\\(`), // x.push(..)
    new RegExp(`(?<![\\w$.])(?:${n})\\s*\\.\\s*\\w+\\s*(?:[-+*/%&|^]|\\?\\?|&&|\\|\\|)?=(?!=)`), // x.k = v
    new RegExp(`(?<![\\w$.])(?:${n})\\s*(?:\\+\\+|--)|(?:\\+\\+|--)\\s*(?:${n})(?![\\w$])`), // x++
    new RegExp(`(?<![\\w$.])(?:markSeen|markUnread|applyActivity|applyTitle|Object\\.assign)\\s*\\(.*(?<![\\w$.])(?:${n})(?![\\w$])`), // lib's in-place helpers given the store's value
    new RegExp(`\\bof\\s*\\[[^\\]]*(?<![\\w$.])(?:${n})(?![\\w$])[^\\]]*\\].*\\[[^\\]]*\\]\\s*=(?!=)`), // for (const l of [x, y]) l[i] = v
  ];
  lines.forEach((l, i) => { if (rules.some((r) => r.test(l))) out.push(`${i + 1}: ${raw[i]!.trim()}`); });
  return out;
}

/** The top-level declared names of a script (function, class, let, const, var). */
function topNames(src: string): string[] {
  const sf = ts.createSourceFile("x.js", src, ts.ScriptTarget.ESNext, true, ts.ScriptKind.JS);
  const out: string[] = [];
  const bind = (b: ts.BindingName) => { if (ts.isIdentifier(b)) out.push(b.text); else for (const e of b.elements) if (!ts.isOmittedExpression(e)) bind(e.name); };
  for (const s of sf.statements) {
    if ((ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s)) && s.name) out.push(s.name.text);
    else if (ts.isVariableStatement(s)) for (const d of s.declarationList.declarations) bind(d.name);
  }
  return out;
}

describe("store-backed globals (Stage 8.5a, D421)", () => {
  const vars = storeVars(), names = Object.keys(vars);

  test("STORE_VARS: one name per line, each a field of a store the page makes", () => {
    const st = createStores() as unknown as Record<string, { getState(): Record<string, unknown> }>;
    expect(names.length).toBeGreaterThan(10);
    for (const [name, [s, field]] of Object.entries(vars)) {
      expect(st[s], `${name}: store ${s}`).toBeDefined();
      expect(field in st[s]!.getState(), `${name}: ${s}.${field}`).toBe(true);
    }
    expect(names).toContain("current");
    expect(names).toContain("sessionList");
  });

  test("storeVar: a bare name reads the store's field and an assignment writes it (strict code too), once per write", () => {
    const st = createStores();
    const win: Record<string, unknown> = {};
    // app.js's storeVar and its loop, on a stand-in window
    const make = new Function("window", "STORES", "STORE_VARS", `"use strict";\n${fnBody(appSource(), "storeVar")}\n}\nfor (const [name, [s, field]] of Object.entries(STORE_VARS)) storeVar(name, STORES[s], field);`);
    make(win, st, vars);
    const heard: unknown[] = [];
    st.list.subscribe((s) => heard.push(s.sessions));
    expect(win.sessionList).toEqual([]);
    const rows = [{ id: "1" }];
    win.sessionList = rows;
    expect(st.list.getState().sessions).toBe(rows);
    expect(win.sessionList).toBe(rows);
    expect(heard).toEqual([rows]);
    st.list.setState({ view: "projects" });
    expect(win.sideView).toBe("projects");
    win.current = "7";
    expect(st.session.getState().sid).toBe("7");
    // a classic script's bare name goes to the global object's accessor (as app.js's code does)
    const g = globalThis as Record<string, unknown>;
    try {
      Object.defineProperty(globalThis, "piaynProbeVar", { get: () => st.list.getState().since, set: (v) => st.list.setState({ since: v as number }), configurable: true });
      new Function('"use strict"; piaynProbeVar = 42;')();
      expect(st.list.getState().since).toBe(42);
      expect(new Function("return piaynProbeVar;")()).toBe(42);
    } finally { delete g.piaynProbeVar; }
  });

  test("no page script changes a store-backed name in place (x[k] = v, x.push(..), a Set's add, lib markSeen on it)", () => {
    const found: string[] = [];
    for (const { name, src } of uiScripts().filter((s) => s.name === "app.js")) for (const l of inPlace(src, names)) found.push(`${name}:${l}`); // (app.js with app.d: lib.js is web/lib, whose helpers take what they are given)
    expect(found).toEqual([]);
  });

  test("the lint itself: catches each kind of change in place, not a read, a local of the same name or a string", () => {
    const N = ["projects", "seen", "closedProjects", "sessionList", "archivedList"];
    expect(inPlace('projects[0] = p;\nprojects.push(p);\ndelete projLists.x;\nclosedProjects.add("a");\nseen.x = 1;\nmarkSeen(store(), seen, id, at);\nfor (const l of [sessionList, archivedList]) { const i = 0; l[i] = r; }\n', [...N, "projLists"]).map((l) => l.split(":")[0]))
      .toEqual(["1", "2", "3", "4", "5", "6", "7"]);
    expect(inPlace('const a = projects[0];\nif (closedProjects.has("a")) f();\nconst n = projects.length;\nx.projects.push(1);\nconst s = "projects.push(1)"; // projects.push(2)\nsessionList = sessionList.filter(f);\n', N)).toEqual([]);
  });

  test("no page script declares a store-backed name at its top level (the window accessor would be shadowed)", () => {
    const found: string[] = [];
    for (const { name, src } of uiScripts().filter((s) => s.name !== "lib.js")) for (const n of topNames(src)) if (names.includes(n)) found.push(`${name}: ${n}`);
    expect(found).toEqual([]);
  });
});
