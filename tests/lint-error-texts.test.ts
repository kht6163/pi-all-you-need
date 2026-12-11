// related: whole-tree src/ web/ public/i18n/
// Stage 11.7t (D587): every error code the server sends has a text on the page. Read with the TypeScript parser:
// - the codes: under src/, the keys of a `*_ERRORS` table (MCP_ERRORS, SSH_ERRORS), a `code: "x"` property (the routes'
//   json(…, {error, code})), a class's `code = "x"` field, and the literal arguments (both sides of a ternary) of
//   `new <X>Error | <X>Refused | <X>Refusal | <X>Invalid(…)`, `refuse(…)`, `refusal(…)`, `fail(…)` and `objectRequired(…)` (src/refusal.ts's
//   400 for a body that is no object) — those that look like a code (`a_b`);
// - its text, as web/lib/core-errors.ts requestErrorText finds it: a `REQUEST_ERRORS` / `registerErrors({…})` entry under
//   web/ (a lazy chunk's too) naming a key of public/i18n/ko.js, else an UPLOAD_ERRORS code's `upload.err.<code>`, else
//   `err.<code>` in ko. Every language has ko's keys: tests/unit-ui-lib.test.ts "parity".
// A code with no such text — a note's or a tool result's code, a helper frame's, a feature that says it with a function
// of its own (commit.err.*, pv.err.*, …), or a refusal the page shows as the server's words — is in
// lint-error-texts.known.json. That list only goes down: a new code gets its text (err.<code>, or registerErrors next
// to the feature's code), or its line there with the commit saying why; a listed code that got a text leaves it.
// The feature tests listed their codes by hand ("the server's codes have texts", TA2a); this one replaced them.
import { describe, expect, test } from "bun:test";
import ts from "typescript";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readDict } from "../src/web-build.ts";
import { tsFiles } from "./helpers/ast-names.ts";
import { ROOT } from "./helpers/env.ts";

const KNOWN_FILE = join(ROOT, "tests/lint-error-texts.known.json");
const CODE = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/;
const RAISERS = /(?:Error|Refused|Refusal|Invalid)$|^(?:refuse|refusal|fail|objectRequired)$/;
const parse = (file: string, src: string) => ts.createSourceFile(file, src, ts.ScriptTarget.Latest, false, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
const lits = (e: ts.Node): string[] =>
  ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e) ? [e.text]
  : ts.isConditionalExpression(e) ? [...lits(e.whenTrue), ...lits(e.whenFalse)]
  : ts.isParenthesizedExpression(e) ? lits(e.expression) : [];
const nameOf = (n: ts.Node | undefined) => (n && (ts.isIdentifier(n) || ts.isStringLiteral(n)) ? n.text : "");

/** The error codes `src` (a server file) sends, each with its first "<file>:<line>". */
export function codesOf(file: string, src: string): [string, string][] {
  const sf = parse(file, src);
  const out: [string, string][] = [];
  const add = (cs: string[], n: ts.Node) => { for (const c of cs) if (CODE.test(c)) out.push([c, `${file}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}`]); };
  const visit = (n: ts.Node): void => {
    if ((ts.isPropertyAssignment(n) || ts.isPropertyDeclaration(n)) && nameOf(n.name) === "code" && n.initializer) add(lits(n.initializer), n);
    else if (ts.isVariableDeclaration(n) && /_ERRORS$/.test(nameOf(n.name)) && n.initializer) {
      let table: ts.Expression = n.initializer;
      while (ts.isAsExpression(table) || ts.isSatisfiesExpression(table) || ts.isParenthesizedExpression(table)) table = table.expression;
      if (ts.isObjectLiteralExpression(table)) for (const p of table.properties) add([nameOf(p.name)], p);
    } else if ((ts.isNewExpression(n) || ts.isCallExpression(n)) && RAISERS.test(ts.isPropertyAccessExpression(n.expression) ? n.expression.name.text : nameOf(n.expression))) {
      for (const a of n.arguments ?? []) add(lits(a), n);
    }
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

const read = (dir: string) => tsFiles(dir).filter((f) => !f.endsWith(".d.ts")).map((f) => [f, readFileSync(join(ROOT, f), "utf8")] as [string, string]);
/** Whether `code` has a text in `dict` the way requestErrorText looks (a mapped key, an upload code's, its err.<code>). */
const hasText = (code: string, dict: Record<string, unknown>, t: ReturnType<typeof textsOf>) =>
  t.mapped.has(code) ? typeof dict[t.mapped.get(code)!] === "string" : t.upload.has(code) ? typeof dict[`upload.err.${code}`] === "string" : typeof dict[`err.${code}`] === "string";

describe("Stage 11.7t: every error code the server sends has a text on the page (D587)", () => {
  test("the check: the codes' forms, the texts' forms", () => {
    const src = `
      export const X_ERRORS = { x_one: c400(), "x_two": c400() } as const satisfies Record<string, unknown>;
      json(409, { error: "the words", code: on ? "a_on" : "a_off" });
      class E extends Error { readonly code = "e_field"; }
      throw new PushError(409, "push_x", "a message with words");
      refuse("words", "r_x", 409); fail("f_x", 400, "m"); this.refusal = new BgRefused("m", "bg_x"); throw new TagsInvalid("m", "t_x"); json(400, objectRequired("o_x"));
      other("not_a_code"); const code = "plain"; x.code = "busy"; new Error("one_word_is_no_code yet");`;
    expect(codesOf("src/a.ts", src).map(([c]) => c)).toEqual(["x_one", "x_two", "a_on", "a_off", "e_field", "push_x", "r_x", "f_x", "bg_x", "t_x", "o_x"]);
    const t = textsOf([["web/a.ts", `export const REQUEST_ERRORS = { a_on: "send.x" };\nregisterErrors({ a_off: "y.err", f_x: "nope" });\nexport const UPLOAD_ERRORS = new Set(["too_large", "up_x"]);`]]);
    const dict = { "send.x": "", "y.err": "", "err.x_one": "", "upload.err.up_x": "", "err.f_x": "" };
    expect(["a_on", "a_off", "x_one", "up_x", "f_x", "x_two"].filter((c) => hasText(c, dict, t))).toEqual(["a_on", "a_off", "x_one", "up_x"]); // (f_x: its entry names no key)
  });

  test("src/: every code has its text, or is listed in lint-error-texts.known.json (which only goes down)", () => {
    const codes = new Map<string, string>();
    for (const [f, src] of read("src")) for (const [c, at] of codesOf(f, src)) if (!codes.has(c)) codes.set(c, at);
    expect(codes.size).toBeGreaterThan(500); // (the tree is read: 708 at Stage 11.7t)
    for (const c of ["mcp_bad_name", "ssh_dns", "held_gone", "background_limit", "prw_which", "ep_bad_url", "push_off", "when_passed"]) expect([c, codes.has(c)]).toEqual([c, true]);
    const t = textsOf(read("web"));
    expect([t.mapped.get("queue_changing"), t.mapped.get("update_off"), t.upload.has("not_plain")]).toEqual(["queue.moveChanging", "update.err.off", true]); // (core-errors, a lazy chunk's)
    const KO = readDict(ROOT, "ko");
    const known: string[] = JSON.parse(readFileSync(KNOWN_FILE, "utf8"));
    const missing = [...codes].filter(([c]) => !hasText(c, KO, t) && !known.includes(c)).map(([c, at]) => `${at}: ${c}`);
    if (missing.length) throw new Error(`An error code the server sends has no text on the page: give it err.<code> in public/i18n/*.js (or registerErrors next to the feature's code), or — not an answer the page shows as one — list it in tests/lint-error-texts.known.json with the commit saying why.\n${missing.join("\n")}`);
    const stale = known.filter((c) => !codes.has(c) || hasText(c, KO, t));
    expect(stale).toEqual([]); // (gone from src/, or has a text now: take its line out)
    expect(known).toEqual([...known].sort());
  }, 30_000); // (src/ and web/ parsed once each, 0.75 s alone; a whole-tree lint under load, JR2)
});
