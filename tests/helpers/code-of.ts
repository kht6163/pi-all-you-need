// A file's code without its comments, for the word lints (tests/platform-lint.test.ts: src/ and bin/;
// tests/test-platform-lint.test.ts: the tests). The TypeScript parser splits strings, templates, regexes and JSX from the
// comments; a shell or perl script (a fixture with no extension) loses its `#` lines.
// (Stage 10.6bb) The result is kept per file in tests/helpers/ast-cache.ts's cache: the next run reads it unless the
// file (or this code, or TypeScript) changed.
import ts from "typescript";
import { cached } from "./ast-cache.ts";

/** The script kind codeOf parses `file` as. */
export const codeKind = (file: string): ts.ScriptKind =>
  file.endsWith(".tsx") ? ts.ScriptKind.TSX : /\.(m|c)?js$/.test(file) ? ts.ScriptKind.JS : ts.ScriptKind.TS;

/** `sf`'s text with every comment (and a shebang) blanked: the trivia before each node and token. `sf` parsed with codeKind and its parent links. */
export function codeOfSource(sf: ts.SourceFile): string {
  const out = sf.text.split("");
  const visit = (n: ts.Node) => {
    const s = n.getStart(sf);
    for (let i = n.pos; i < s; i++) if (out[i] !== "\n") out[i] = " ";
    for (const c of n.getChildren(sf)) visit(c);
  };
  visit(sf);
  return out.join("");
}
/** The parse codeOf uses. */
export const codeSource = (file: string, text: string): ts.SourceFile => ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, codeKind(file));
/** The cache's version of codeOf's result: the code that computes it. */
export const CODE_OF_VERSION = [codeKind, codeOfSource, codeSource].map(String).join("\n");

/** The file's text with every comment (and a shebang) blanked: the trivia before each node and token. */
export function codeOf(file: string, text: string): string {
  return cached("code-of", CODE_OF_VERSION, file, text, () => codeOfSource(codeSource(file, text)));
}

/** A shell or perl script's text with its comment lines (the first non-blank character `#`, the shebang too) blanked. */
export function scriptCodeOf(text: string): string {
  return text.split("\n").map((l) => (/^\s*#/.test(l) ? "" : l)).join("\n");
}
