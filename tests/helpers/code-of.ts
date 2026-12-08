// A file's code without its comments, for the word lints (tests/platform-lint.test.ts: src/ and bin/;
// tests/test-platform-lint.test.ts: the tests). The TypeScript parser splits strings, templates, regexes and JSX from the
// comments; a shell or perl script (a fixture with no extension) loses its `#` lines.
import ts from "typescript";

/** The file's text with every comment (and a shebang) blanked: the trivia before each node and token. */
export function codeOf(file: string, text: string): string {
  const kind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : /\.(m|c)?js$/.test(file) ? ts.ScriptKind.JS : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const out = text.split("");
  const visit = (n: ts.Node) => {
    const s = n.getStart(sf);
    for (let i = n.pos; i < s; i++) if (out[i] !== "\n") out[i] = " ";
    for (const c of n.getChildren(sf)) visit(c);
  };
  visit(sf);
  return out.join("");
}

/** A shell or perl script's text with its comment lines (the first non-blank character `#`, the shebang too) blanked. */
export function scriptCodeOf(text: string): string {
  return text.split("\n").map((l) => (/^\s*#/.test(l) ? "" : l)).join("\n");
}
