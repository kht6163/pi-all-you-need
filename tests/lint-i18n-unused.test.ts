// related: whole-tree web/ public/i18n/ src/
// Stage 11.7z (D587): every key of the dictionary is used by some code — the other way round from
// tests/lint-i18n-keys.test.ts (every key the code asks for is in the dictionary). ko is the source dictionary; that every
// language has exactly ko's keys is tests/unit-ui-lib.test.ts "parity", so a key gone from ko goes from all four.
// Read with the TypeScript parser, under web/ and src/ (the server sends keys too: a note's, a tool's) and the page's
// scripts public/theme.js and public/render/frame.js, a key is used when the code names it:
// - as a string literal anywhere (t("k"), tt(…), a table of keys, a prop, `k`) — more than the translators' calls, so a
//   key passed around as data counts;
// - as a template literal that starts like a key ("x." before the first ${…}): every key it can make (each ${…} any
//   name), `x.${k}` all of x.*, `ext.${id}.title` all of ext.*.title — the values are not collected (broad, never a
//   false failure);
// - err.<code> / upload.err.<code> (the page's text of a request error, web/lib/core-errors.ts requestErrorText, which
//   builds `err.${code}`): when the server sends that code — a code tests/helpers/error-codes.ts codesOf reads in src/
//   (lint-error-texts.test.ts) or any string literal of src/ or web/ (a code made by another helper, a code of the page's
//   own); a REQUEST_ERRORS / registerErrors entry names its key as a literal (above).
// A template whose start is no key (`${ns}.card`) is not read: write the key's start in it. A key used in a way this
// cannot see goes into KNOWN with why; KNOWN only goes down (a listed key that is used, or gone, fails).
import { describe, expect, test } from "bun:test";
import ts from "typescript";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readDict } from "../src/web-build.ts";
import { tsFiles } from "./helpers/ast-names.ts";
import { ROOT } from "./helpers/env.ts";
import { codesOf } from "./helpers/error-codes.ts";

/** Keys used in a way the check cannot see, each with why (none at Stage 11.7z). */
const KNOWN: Record<string, string> = {};
const KEYISH = /^[A-Za-z][\w-]*\./;
const ERR_ONLY = /^(?:upload\.)?err\.$/;

/** What `src` (named `file`) names: its string literals, and the patterns of its templates that start like a key. */
export function namesOf(file: string, src: string): { strings: Set<string>; made: RegExp[]; err: boolean } {
  const kind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : file.endsWith(".js") ? ts.ScriptKind.JS : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, false, kind);
  const strings = new Set<string>(), made: RegExp[] = [];
  let err = false;
  const visit = (n: ts.Node): void => {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) strings.add(n.text);
    else if (ts.isTemplateExpression(n) && KEYISH.test(n.head.text)) {
      const parts = [n.head.text, ...n.templateSpans.map((s) => s.literal.text)];
      if (parts.length === 2 && ERR_ONLY.test(parts[0]!) && !parts[1]) err = true; // (err.<code>: by the codes, below)
      else made.push(new RegExp(`^${parts.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[\\w.-]+")}$`));
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return { strings, made, err };
}

/** The keys of `keys` no code names (`files`: [name, text]; `codes`: the error codes the server sends). */
export function unusedKeys(keys: string[], files: [string, string][], codes: Set<string>): string[] {
  const strings = new Set<string>(), made: RegExp[] = [];
  for (const [f, src] of files) {
    const n = namesOf(f, src);
    for (const s of n.strings) strings.add(s);
    made.push(...n.made);
  }
  const code = (k: string) => /^(?:upload\.)?err\.(.+)$/.exec(k)?.[1];
  return keys.filter((k) => !strings.has(k) && !made.some((r) => r.test(k)) && !(code(k) && (codes.has(code(k)!) || strings.has(code(k)!))));
}

describe("Stage 11.7z: every key of the dictionary is used by some code (D587)", () => {
  test("the check: literals anywhere, a template that starts like a key, err.<code> by the server's codes", () => {
    const src = 'const K = ["a.lit"]; t(`b.${x}`); t(`c.${id}.title`); t(`err.${code}`); f(`${ns}.card`); g(`file.${n}.tmp`);';
    const keys = ["a.lit", "a.not", "b.one", "b.two.deep", "c.x.title", "c.x.desc", "err.sent", "err.said_here", "err.gone", "upload.err.big", "x.card"];
    expect(unusedKeys(keys, [["web/x.tsx", src], ["src/y.ts", 'json(409, { code: "said_here" }); const c = "big";']], new Set(["sent"])))
      .toEqual(["a.not", "c.x.desc", "err.gone", "x.card"]);
  });

  test("web/, src/: every key of public/i18n/ko.js is used, or is in KNOWN with why", () => {
    const KO = readDict(ROOT, "ko");
    const read = (f: string): [string, string] => [f, readFileSync(join(ROOT, f), "utf8")];
    const files = [...tsFiles("web"), ...tsFiles("src")].filter((f) => !f.endsWith(".d.ts")).map(read);
    files.push(read("public/theme.js"), read("public/render/frame.js"));
    expect(files.length).toBeGreaterThan(500); // (the trees are read)
    const codes = new Set<string>();
    for (const [f, src] of files) if (f.startsWith("src/")) for (const [c] of codesOf(f, src)) codes.add(c);
    const unused = unusedKeys(Object.keys(KO), files, codes);
    const missing = unused.filter((k) => !(k in KNOWN));
    if (missing.length) throw new Error(`A key of public/i18n/ko.js no code uses: take it out of all four dictionaries (check with git log -S that the code that used it is gone), or — used in a way this check cannot see — list it in KNOWN in tests/lint-i18n-unused.test.ts with why.\n${missing.join("\n")}`);
    expect(Object.keys(KNOWN).filter((k) => !unused.includes(k))).toEqual([]); // (used now, or gone: take its line out)
  }, 30_000); // (a whole-tree lint under load, JR2)
});
