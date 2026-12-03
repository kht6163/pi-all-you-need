// (Stage 8.1i, D416) The browser e2e steps stay independent of how the page is built: what they run in the page (the
// string and template literals of tests/e2e.d/*.ts and tests/helpers/e2e.ts, read with the TypeScript compiler, a
// template's substitutions standing in as one name) never puts a field's value by assigning `.value` (React's
// controlled input does not see it: setValue / setValueAt in tests/helpers/e2e.ts).
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

const ROOT = join(import.meta.dir, "..");
/** The files whose strings run in the page: the e2e modules and their helper (not tests/e2e.test.ts, kept as it is). */
const FILES = [...readdirSync(join(ROOT, "tests/e2e.d")).filter((f) => /^[a-z0-9][a-z0-9-]*\.ts$/.test(f)).sort().map((f) => `tests/e2e.d/${f}`), "tests/helpers/e2e.ts"];

/** One string of a file as page code: its text, `__S__` for each substitution, and the line it starts on. */
type Code = { file: string; line: number; code: string };
function codes(file: string): Code[] {
  const sf = ts.createSourceFile(file, readFileSync(join(ROOT, file), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const out: Code[] = [];
  const at = (n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
  const visit = (n: ts.Node): void => {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) out.push({ file, line: at(n), code: n.text });
    else if (ts.isTemplateExpression(n)) {
      out.push({ file, line: at(n), code: n.head.text + n.templateSpans.map((s) => " __S__ " + s.literal.text).join("") });
      for (const s of n.templateSpans) visit(s.expression);
    } else ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}
const ALL = FILES.flatMap(codes);

/** The tokens of `code` (scanned as JS: strings, comments and regular expressions in it stay single tokens). */
function tokens(code: string): { kind: ts.SyntaxKind; text: string }[] {
  const sc = ts.createScanner(ts.ScriptTarget.Latest, true, ts.LanguageVariant.Standard, code);
  const out: { kind: ts.SyntaxKind; text: string }[] = [];
  for (let k = sc.scan(), guard = 0; k !== ts.SyntaxKind.EndOfFileToken && guard < 100000; k = sc.scan(), guard++) out.push({ kind: k, text: sc.getTokenText() });
  return out;
}

describe("e2e page code (D416)", () => {
  test("the modules' strings are read (the scan is not empty)", () => {
    expect(FILES.length).toBeGreaterThan(50);
    expect(ALL.some((c) => c.code.includes("document.getElementById"))).toBe(true);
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

  test("the check sees an assignment (the scan works on a known bad string)", () => {
    const t = tokens(`(() => { const x = document.getElementById("text"); x.value = "a"; })()`);
    expect(t.some((x, i) => x.text === "value" && t[i - 1]?.kind === ts.SyntaxKind.DotToken && t[i + 1]?.kind === ts.SyntaxKind.EqualsToken)).toBe(true);
  });
});
