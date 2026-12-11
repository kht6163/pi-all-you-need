// related: whole-tree web/ public/i18n/
// Stage 11.7k (D587): every key the web code asks a text for is in the dictionary. Read with the TypeScript parser:
// every call under web/ (features, lib, core; the lazy chunks' code too) of the translators — t, tt, tr, tNow (the
// names the code gives them: useT(), I18N.t, env.t, …) — whose first argument is a literal, or a ternary of literals,
// names a key of public/i18n/ko.js. ko is the source dictionary; that every language has exactly ko's keys, as text,
// with the same placeholders and plurals is tests/unit-ui-lib.test.ts "parity"; the build splits that one dictionary
// into a first part and the rest (tests/web-i18n-split.test.ts), so a lazy chunk's keys are checked here too.
// The web-* tests compare tt(key) with tt(key) and pass with a missing key, so each feature kept a test of its own keys
// (TA2a, TA2b); this one replaced them. A key made at run time (`think.hint.${level}`) is not a literal: its own test.
import { describe, expect, test } from "bun:test";
import ts from "typescript";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readDict } from "../src/web-build.ts";
import { tsFiles } from "./helpers/ast-names.ts";
import { ROOT, TREE_LINT_MS } from "./helpers/env.ts";

const TRANSLATORS = new Set(["t", "tt", "tr", "tNow"]);
/** The literal keys `src` (named `file`) asks the translators for: [key, "<file>:<line>"]. */
function keysOf(file: string, src: string): [string, string][] {
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, false, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out: [string, string][] = [];
  const lits = (e: ts.Expression): string[] => {
    if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return [e.text];
    if (ts.isParenthesizedExpression(e)) return lits(e.expression);
    if (ts.isConditionalExpression(e)) return [...lits(e.whenTrue), ...lits(e.whenFalse)];
    return [];
  };
  const visit = (n: ts.Node): void => {
    if (ts.isCallExpression(n) && n.arguments.length) {
      const c = n.expression;
      const name = ts.isIdentifier(c) ? c.text : ts.isPropertyAccessExpression(c) ? c.name.text : "";
      if (TRANSLATORS.has(name)) {
        const at = `${file}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}`;
        for (const k of lits(n.arguments[0]!)) out.push([k, at]);
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

describe("Stage 11.7k: every key web/ asks a text for is in the dictionary (D587)", () => {
  test("the check: t, tt, tr, tNow and a method of that name; a literal or both sides of a ternary; not a key made at run time", () => {
    const src = 't("a.x"); tt(`a.y`); I18N.t("a.z", { n: 1 }); env.t(on ? "b.on" : "b.off"); tNow(("c.x")); t(`d.${k}`); t(k); other("e.x");';
    expect(keysOf("x.tsx", src).map(([k]) => k)).toEqual(["a.x", "a.y", "a.z", "b.on", "b.off", "c.x"]);
  });

  test("web/: every literal key is in public/i18n/ko.js", () => {
    const KO = readDict(ROOT, "ko");
    const files = tsFiles("web").filter((f) => !f.endsWith(".d.ts"));
    expect(files).toEqual(expect.arrayContaining(["web/core/Shell.tsx", "web/lib/core.ts", "web/features/spend/index.ts"]));
    const keys = files.flatMap((f) => keysOf(f, readFileSync(join(ROOT, f), "utf8")));
    expect(keys.length).toBeGreaterThan(2000); // (the tree is read: 3,7xx at Stage 11.7k)
    expect(keys.filter(([k]) => typeof KO[k] !== "string").map(([k, at]) => `${at}: ${k}`)).toEqual([]);
  }, TREE_LINT_MS); // (Stage 11.7t: web/ parsed once, 0.35 s alone; a whole-tree lint under load, JR2)
});
