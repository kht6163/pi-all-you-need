"use strict";
// ---- math and diagrams in Markdown (Stage 4.7p, D228; the delimiter rules adapted from pi-pocket (MIT) web/math.js,
// #253 5a5cf5ff and its fixes 3a8c7590, a831963d, 6bd9fe9d): where math starts and ends in an answer's Markdown, and
// which fences are drawn (renderKind). lib.js's inline() asks mathAt at each "$", "\(" and "\[" of a paragraph, its
// blocks() asks blockMath at each line and renderKind for each closed fence; the drawing is app.d/render.js's. The
// rules are pandoc's, so that prices stay text: "$5 and $10" holds no math (the second "$" has a space before it), and
// "$HOME/bin:$PATH" none either (a letter after a closing "$" keeps it open, unless the letter is of a script written
// without spaces: "设$z$为实数", "$x$です").
(function (root) {
  const api = root.PiaynLib;
  /** The longest math taken as math (characters between the delimiters): a longer one stays as written. */
  const MATH_LIMIT = 20_000;
  /** The longest ```mermaid source drawn: a longer one stays a code block. */
  const DIAGRAM_LIMIT = 50_000;
  // A letter or digit after a closing $ keeps it open, but not one of a script written without spaces (设$x$为).
  const WORD_AFTER = /(?![\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}])[\p{L}\p{N}]/u;
  const SPACE = /\s/;
  /**
   * `$…$` or `$$…$$` starting at text[at] (a "$"): { raw, text, display } or null. The opening "$" has no space (and,
   * for a single one, no "$") after it; the closing single "$" has no space before it and no letter or digit after it;
   * "\$" never closes; a blank line ends the search. Scans to the next "$" at most (or MATH_LIMIT): linear over a line of
   * many "$".
   */
  function dollarMath(text, at) {
    if (text[at] !== "$") return null;
    const display = text[at + 1] === "$";
    const open = at + (display ? 2 : 1);
    const first = text[open];
    if (first === undefined || SPACE.test(first) || first === "$") return null;
    for (let k = open; k < text.length && k <= open + MATH_LIMIT; k++) {
      const c = text[k];
      if (c === "\\") k++;
      else if (c === "\n" && text[k + 1] === "\n") return null;
      else if (c === "$") {
        if (!display) {
          if (SPACE.test(text[k - 1]) || WORD_AFTER.test(text[k + 1] ?? "")) return null;
          return { raw: text.slice(at, k + 1), text: text.slice(open, k), display: false };
        }
        if (text[k + 1] === "$") {
          const tex = text.slice(open, k).trim();
          return tex ? { raw: text.slice(at, k + 2), text: tex, display: true } : null;
        }
      }
    }
    return null;
  }
  /**
   * Math at text[at]: `$…$`, `$$…$$`, `\(…\)` or `\[…\]` (display: `$$` and `\[`), as { raw, text, display }, or null.
   * `cache` (one object per scanned text, e.g. {}) keeps where the next "\)" / "\]" is, so a text of many unclosed
   * "\(" is scanned once, not once per opener.
   */
  function mathAt(text, at, cache) {
    const c = text[at];
    if (c === "$") return dollarMath(text, at);
    if (c !== "\\") return null;
    const kind = text[at + 1];
    if (kind !== "(" && kind !== "[") return null;
    const closer = kind === "(" ? "\\)" : "\\]";
    const memo = cache || {};
    let j = memo[closer];
    if (j === undefined || (j >= 0 && j < at + 2)) j = memo[closer] = text.indexOf(closer, at + 2);
    if (j < 0 || j - at - 2 > MATH_LIMIT) return null;
    const body = text.slice(at + 2, j);
    if (body.includes("\n\n")) return null;
    const tex = body.trim();
    return tex ? { raw: text.slice(at, j + 2), text: tex, display: kind === "[" } : null;
  }
  const DOLLARS = /^ {0,3}\$\$[ \t]*$/, BRACKET_OPEN = /^ {0,3}\\\[[ \t]*$/, BRACKET_CLOSE = /^ {0,3}\\\][ \t]*$/;
  const DOLLAR_LINE = /^ {0,3}\$\$(?!\$)(.+?)\$\$[ \t]*$/, BRACKET_LINE = /^ {0,3}\\\[(.+?)\\\][ \t]*$/;
  /**
   * Display math on lines of its own at lines[i] (only at the start of a line: "echo $$ is the PID" is text): `$$x$$` or
   * `\[x\]` alone on the line, or a `$$` / `\[` line, the math, and a `$$` / `\]` line. { end, text } (end: the line
   * after it), or null: an unclosed one (an answer still streaming) stays text until its closing line comes.
   */
  function blockMath(lines, i) {
    const line = lines[i];
    if (line === undefined) return null;
    const one = DOLLAR_LINE.exec(line) || BRACKET_LINE.exec(line);
    if (one) { const tex = one[1].trim(); return tex && tex.length <= MATH_LIMIT ? { end: i + 1, text: tex } : null; }
    const close = DOLLARS.test(line) ? DOLLARS : BRACKET_OPEN.test(line) ? BRACKET_CLOSE : null;
    if (!close) return null;
    let size = 0;
    for (let j = i + 1; j < lines.length; j++) {
      if (close.test(lines[j])) {
        const tex = lines.slice(i + 1, j).join("\n").trim();
        return tex ? { end: j + 1, text: tex } : null;
      }
      size += lines[j].length + 1;
      if (size > MATH_LIMIT) return null;
    }
    return null;
  }
  /** What a closed fence of language `lang` is drawn as: "mermaid", "math", or "" (a code block). */
  function renderKind(lang) {
    const l = String(lang ?? "").toLowerCase();
    return l === "mermaid" ? "mermaid" : l === "math" ? "math" : "";
  }
  Object.assign(api, { MATH_LIMIT, DIAGRAM_LIMIT, mathAt, blockMath, renderKind });
})(typeof window !== "undefined" ? window : globalThis);
