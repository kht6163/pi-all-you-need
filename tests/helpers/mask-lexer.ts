// (Stage 11.7b, D585: moved from tests/unit-mask.test.ts, which tests it on samples and runs it over src/)
// Stage 5.6q (D297): no raw cut inside a masking call in src/ (mask.ts itself cuts where it is safe): cutting first
// showed the end of a secret the cut split (maskAll(x.slice(-N)): design/check.ts, lsp/manager.ts, ssh/remote.ts) or
// needed cutTail after (maskAll(x.slice(0, N)): mcp/stdio.ts); maskClip masks whole first. A small lexer finds the calls
// in code only (comments, strings, template text and regular expressions blanked; a template's \${} kept).
/** The source with comments and the insides of string, template and regex literals blanked (a template's ${} kept). */
export function codeOnly(src: string): string {
  const out = src.split("");
  const blank = (a: number, b: number) => { for (let k = a; k < b && k < out.length; k++) if (out[k] !== "\n") out[k] = " "; };
  const KW = new Set(["return", "typeof", "case", "in", "of", "void", "delete", "throw", "yield", "await", "else", "do"]);
  const code = (i: number, inExpr: boolean): number => {
    let depth = 0, prev = "";
    while (i < src.length) {
      const c = src[i]!;
      if (c === "/" && src[i + 1] === "/") { const e = src.indexOf("\n", i); const end = e < 0 ? src.length : e; blank(i, end); i = end; continue; }
      if (c === "/" && src[i + 1] === "*") { const e = src.indexOf("*/", i + 2); const end = e < 0 ? src.length : e + 2; blank(i, end); i = end; continue; }
      if (c === '"' || c === "'") { let j = i + 1; while (j < src.length && src[j] !== c && src[j] !== "\n") j += src[j] === "\\" ? 2 : 1; blank(i + 1, j); i = j + 1; prev = c; continue; }
      if (c === "`") { i = tpl(i + 1); prev = "`"; continue; }
      if (c === "/") {
        const word = /([A-Za-z_$][\w$]*)\s*$/.exec(src.slice(Math.max(0, i - 12), i))?.[1];
        if (prev === "" || "(,=:[!&|?{};+-*%<>~^".includes(prev) || (word !== undefined && KW.has(word) && /[A-Za-z_$]/.test(prev))) {
          let j = i + 1, cls = false;
          while (j < src.length && src[j] !== "\n") { if (src[j] === "\\") { j += 2; continue; } if (src[j] === "[") cls = true; else if (src[j] === "]") cls = false; else if (src[j] === "/" && !cls) break; j++; }
          blank(i + 1, j); i = j + 1; prev = "/"; continue;
        }
      }
      if (c === "{") depth++;
      else if (c === "}") { if (inExpr && depth === 0) return i + 1; depth--; }
      if (!/\s/.test(c)) prev = c;
      i++;
    }
    return i;
  };
  const tpl = (i: number): number => {
    while (i < src.length) {
      if (src[i] === "\\") { blank(i, i + 2); i += 2; continue; }
      if (src[i] === "`") return i + 1;
      if (src[i] === "$" && src[i + 1] === "{") { i = code(i + 2, true); continue; }
      blank(i, i + 1); i++;
    }
    return i;
  };
  code(0, false);
  return out.join("");
}
/** Each maskAll / maskExec call in code: its line, its arguments' code, the code right after it. */
export function maskCalls(src: string): { at: number; line: number; fn: string; args: string; after: string; text: string }[] {
  const code = codeOnly(src);
  const out: { at: number; line: number; fn: string; args: string; after: string; text: string }[] = [];
  for (const m of code.matchAll(/\b(maskAll|maskExec)\(/g)) {
    let depth = 0, j = m.index! + m[0].length - 1;
    for (; j < code.length; j++) { if (code[j] === "(") depth++; else if (code[j] === ")" && --depth === 0) break; }
    out.push({ at: m.index!, line: code.slice(0, m.index).split("\n").length, fn: m[1]!, args: code.slice(m.index! + m[0].length, j), after: code.slice(j + 1, j + 400), text: src.slice(m.index!, j + 1) });
  }
  return out;
}
/** The chain right after a call: .replace(...), .trim() and the like, then whether .slice( follows. */
export function slicedAfter(after: string): boolean {
  let s = after;
  for (;;) {
    const m = /^\s*\.(replace|replaceAll|trim|trimStart|trimEnd)\(/.exec(s);
    if (!m) break;
    let depth = 0, j = m[0].length - 1;
    for (; j < s.length; j++) { if (s[j] === "(") depth++; else if (s[j] === ")" && --depth === 0) break; }
    s = s.slice(j + 1);
  }
  return /^\s*\.slice\(/.test(s);
}
