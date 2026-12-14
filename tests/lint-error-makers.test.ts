// related: whole-tree src/
// Stage 11.8h (D590): the server makes an error code one way — src/refusal.ts's refuse(Cls, "code", message,
// {status, params, extra}), or a key of a `*_ERRORS` table — and answers it with json(...refusalReply(e)). Read with
// the TypeScript parser, under src/:
// 1. `new Refusal(…)` or `new <a Refusal subclass>(…)` only in src/refusal.ts (refuse makes them); objectRequired(code)
//    is gone too (refuse(Refusal, code, OBJECT_REQUIRED, {status: 400}));
// 2. a class that extends Refusal (by name, through any chain of subclasses) has no constructor: a marker with static
//    statuses / status / mask and optional fields (refuse's `extra`);
// 3. a class that extends Error has no `code` field and no `code` constructor parameter (make it a Refusal);
// 4. no json(<status>, {…, code, …}): the answer is json(...refusalReply(e));
// 5. a code-shaped literal (`a_b`) as a `code` property's value, a `code =` field's, or an `error` / `reason` / `why`
//    value in an object with an `error` / `message` / `text` key (not a request_id, not a prompt's `type`) is a code
//    refuse or a table makes (state, SSE, a tool's text included) — or a transcript note's code (Stage 11.8v): one the
//    entry views declare in their `notes` (src/transcript.ts noteCodes(), each with its note.<code> text,
//    tests/entry-views.test.ts), read from the registry itself, so a note needs no `*_ERRORS` table and an error code
//    cannot pass as a note without being declared one;
// 6. a function outside src/refusal.ts that passes a parameter on as refuse's code or a `code` property (of an object
//    with an error / message / text key) types it by a table (`keyof typeof X_ERRORS`, or an alias named *ErrorCode)
//    — else call refuse at the site.
// Not here: a note's template code (goal_${…}, prw_${…}) — entryViews.register's `notes` (tests/fixtures/view-items.json).
// Every file of src/ is read (Stage 11.8v: the areas' todo lists of 11.8h–11.8q are gone).
import { describe, expect, test } from "bun:test";
import ts from "typescript";
import { noteCodes } from "../src/transcript.ts";
import { CODE, isRefuse, lits, nameOf, read, tableOf } from "./helpers/error-codes.ts";

const HOME = "src/refusal.ts";
/**
 * (Stage 11.8k) Rule 3's few: classes inside the SSH remote helper bundle (src/ssh/remote-main.ts and what it imports)
 * that keep their code field — making them Refusal subclasses would change the helper's bytes (every host uploads it
 * again); their codes are typed by src/ssh/helper-codes.ts HELPER_ERRORS (or a literal union), declared outside the bundle.
 * (Stage 12.3m) The bg mode's BgOpError likewise: a Refusal would bring src/refusal.ts and its mask.ts into the bundle.
 */
const WIRE = new Set(["src/ssh/frames.ts FrameError", "src/ssh/remote-keys.ts KeyError", "src/ssh/remote-mcp.ts McpOpError", "src/ssh/remote-bg.ts BgOpError"]);

const extendsOf = (c: ts.ClassLikeDeclaration): string => {
  const h = c.heritageClauses?.find((h) => h.token === ts.SyntaxKind.ExtendsKeyword)?.types[0]?.expression;
  return !h ? "" : ts.isIdentifier(h) ? h.text : ts.isPropertyAccessExpression(h) ? h.name.text : "";
};
/** an object that reads as an error: it has an error / message / text key */
const errorish = (o: ts.Node) => ts.isObjectLiteralExpression(o) && o.properties.some((p) => /^(?:error|message|text)$/.test(nameOf(p.name)));
const lineOf = (sf: ts.SourceFile, n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
const tableTyped = (t: ts.TypeNode | undefined) =>
  !!t && (ts.isTypeReferenceNode(t) && /ErrorCode$/.test(t.typeName.getText())
    || ts.isTypeOperatorNode(t) && t.operator === ts.SyntaxKind.KeyOfKeyword && ts.isTypeQueryNode(t.type) && /_ERRORS$/.test(t.type.exprName.getText()));

/** Every rule's breaks in `files`, as "<file>:<line>: <rule>: <what>" (`notes`: the transcript's note codes, rule 5). */
function breaks(files: [string, string][], notes: ReadonlySet<string> = new Set()): string[] {
  const sfs = files.map(([f, src]) => [f, ts.createSourceFile(f, src, ts.ScriptTarget.Latest, true, f.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS)] as const);
  // the Refusal classes, by name, through every file's `class X extends Y`
  const parent = new Map<string, string>();
  const made = new Set<string>(); // refuse's codes and the tables' keys: what rule 5 accepts
  for (const [f, sf] of sfs) {
    const visit = (n: ts.Node): void => {
      if (ts.isClassLike(n) && n.name) parent.set(n.name.text, extendsOf(n));
      ts.forEachChild(n, visit);
    };
    visit(sf);
    const collect = (n: ts.Node): void => {
      const table = tableOf(n);
      if (table) for (const p of table.properties) made.add(nameOf(p.name));
      else if (isRefuse(n)) for (const c of lits(n.arguments[1]!)) made.add(c);
      ts.forEachChild(n, collect);
    };
    collect(sf);
  }
  const isRefusal = (name: string): boolean => {
    for (let n = name, i = 0; n && i < 20; n = parent.get(n) ?? "", i++) if (n === "Refusal") return true;
    return false;
  };
  const out: string[] = [];
  for (const [f, sf] of sfs) {
    const at = (n: ts.Node, rule: number, what: string) => out.push(`${f}:${lineOf(sf, n)}: rule ${rule}: ${what}`);
    const visit = (n: ts.Node): void => {
      // 1
      if (f !== HOME && ts.isNewExpression(n) && ts.isIdentifier(n.expression) && isRefusal(n.expression.text)) at(n, 1, `new ${n.expression.text}(…): make it with refuse(${n.expression.text}, code, message, {status, params, extra})`);
      if (f !== HOME && ts.isCallExpression(n) && nameOf(n.expression) === "objectRequired") at(n, 1, "objectRequired(…): refuse(Refusal, code, OBJECT_REQUIRED, {status: 400})");
      // 2, 3
      if (ts.isClassLike(n) && n.name) {
        const base = extendsOf(n), ctor = n.members.find(ts.isConstructorDeclaration);
        if (n.name.text !== "Refusal" && isRefusal(n.name.text) && ctor) at(ctor, 2, `${n.name.text} has a constructor: a Refusal subclass is a marker (static statuses / status / mask, fields set by refuse's extra)`);
        if (base === "Error" && !(f === HOME && n.name.text === "Refusal") && !WIRE.has(`${f} ${n.name.text}`)) {
          const field = n.members.find((m) => ts.isPropertyDeclaration(m) && nameOf(m.name) === "code");
          const param = ctor?.parameters.find((p) => nameOf(p.name) === "code");
          if (field || param) at(field ?? param!, 3, `${n.name.text} extends Error with a code: make it a Refusal subclass`);
        }
      }
      // 4
      if (ts.isCallExpression(n) && nameOf(n.expression) === "json" && n.arguments.length >= 2) {
        const body = n.arguments[1]!;
        if (ts.isObjectLiteralExpression(body) && body.properties.some((p) => nameOf(p.name) === "code")) at(n, 4, "json(status, {…, code}): answer json(...refusalReply(e))");
      }
      // 5
      const check = (e: ts.Expression | undefined, where: ts.Node) => { if (e) for (const c of lits(e)) if (CODE.test(c) && !made.has(c) && !notes.has(c)) at(where, 5, `the code "${c}" is made here: refuse(Cls, "${c}", …), a *_ERRORS table's key, or a note code an entry view declares`); };
      if ((ts.isPropertyAssignment(n) || ts.isPropertyDeclaration(n)) && nameOf(n.name) === "code") check(n.initializer, n);
      else if (ts.isPropertyAssignment(n) && /^(?:error|reason|why)$/.test(nameOf(n.name)) && errorish(n.parent)) check(n.initializer, n);
      // 6
      if (f !== HOME && ts.isFunctionLike(n) && "body" in n && n.body) {
        const params = new Map<string, ts.ParameterDeclaration>();
        for (const p of n.parameters) if (ts.isIdentifier(p.name)) params.set(p.name.text, p);
        const passed = new Set<string>();
        const walk = (m: ts.Node): void => {
          if (isRefuse(m) && ts.isIdentifier(m.arguments[1]!)) passed.add(m.arguments[1]!.text);
          if (ts.isPropertyAssignment(m) && nameOf(m.name) === "code" && ts.isIdentifier(m.initializer) && errorish(m.parent)) passed.add(m.initializer.text);
          if (ts.isShorthandPropertyAssignment(m) && m.name.text === "code" && errorish(m.parent)) passed.add("code");
          ts.forEachChild(m, walk);
        };
        walk(n.body);
        for (const name of passed) {
          const p = params.get(name);
          if (p && !tableTyped(p.type)) at(p, 6, `${name} is passed on as a code: call refuse at the site, or type the code by its table (keyof typeof X_ERRORS / an *ErrorCode alias)`);
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  return out;
}

describe("Stage 11.8h: the server makes an error code only with refuse or a table (D590)", () => {
  test("the check: each rule catches its form", () => {
    const fileOf = (src: string) => breaks([["src/refusal.ts", "export class Refusal extends Error {}"], ["src/a.ts", src]]).map((b) => b.replace(/^src\/a\.ts:\d+: /, "").replace(/:.*$/, ""));
    expect(fileOf(`class McpRefused extends Refusal {}\nthrow new McpRefused("m", "x_y", 409);`)).toEqual(["rule 1"]);
    expect(fileOf(`json(400, objectRequired("bad_x"));`)).toEqual(["rule 1"]);
    expect(fileOf(`class A extends Refusal { static mask = "none"; }\nclass B extends A { constructor() { super("a_b", 400, "m"); } }`)).toEqual(["rule 2"]);
    expect(fileOf(`class E extends Error { readonly code = "e_f"; }`)).toEqual(["rule 3", "rule 5"]);
    expect(fileOf(`class E extends Error { constructor(readonly code: string) { super(code); } }`)).toEqual(["rule 3"]);
    expect(fileOf(`json(409, { error: "m", code: "x_y" });`)).toEqual(["rule 4", "rule 5"]);
    expect(fileOf(`push({ code: "x_y" }); state.err = { text: "m", reason: "r_s" };`)).toEqual(["rule 5", "rule 5"]);
    // a transcript note's code passes only when an entry view declares it (Stage 11.8v)
    const noted = (src: string) => breaks([["src/a.ts", src]], new Set(["n_made"])).map((b) => b.replace(/^src\/a\.ts:\d+: /, "").replace(/:.*$/, ""));
    expect(noted(`const a = { code: "n_made", params: {}, text: "m" }; const b = { code: "n_other", text: "m" };`)).toEqual(["rule 5"]);
    expect(fileOf(`const f = (code: string) => refuse(Refusal, code, "m", { status: 409 });\nconst g = (code: string) => ({ code, message: "m" });
const exit = (code: number, signal: string) => ({ code, signal });`)).toEqual(["rule 6", "rule 6"]);
    // the way that passes: refuse, a table's key, a table-typed helper, refusalReply
    expect(fileOf(`export const X_ERRORS = { x_t: {} } as const;\ntype XErrorCode = keyof typeof X_ERRORS;
      class A extends Refusal { static statuses = X_ERRORS; until?: number; }
      throw refuse(A, "a_b", "m", { status: 409, extra: { until: 1 } });
      const f = (code: XErrorCode) => refuse(A, code, "m"); const g = (code: keyof typeof X_ERRORS, m: string) => ({ code, message: m });
      push({ code: "x_t", text: "m" }); json(...refusalReply(e)); const ok = { error: "m", code: e.code };`)).toEqual([]);
  });

  test("src/: every file makes its codes one way", () => {
    const notes = new Set(noteCodes());
    expect(["commit_made", "goal_failed", "branch_created"].filter((c) => notes.has(c))).toHaveLength(3); // (the registry is read)
    const found = breaks(read("src"), notes);
    if (found.length) throw new Error(`An error code is made past src/refusal.ts's refuse (D590):\n${found.join("\n")}`);
  }, 30_000);
});
