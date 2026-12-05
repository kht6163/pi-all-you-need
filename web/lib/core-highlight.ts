// (Stage 8.9a, D437) web/lib/core.ts's syntax highlighting (offline, no library) and diff segments. core.ts holds the
// lib's window, the export object and the i18n lookup (t); each core-*.ts's install puts its names on PiaynLib
// (web/lib/index.ts, tests only).
import { t } from "./core";
// ---- syntax highlighting ------------------------------------------------------------------------------------------
// (Stage 9.1h, D442) The first screen's part: language names, highlight()'s caps, segments to nodes and the diff view.
// The grammars (language tables and the lexer) are core-highlight-langs.ts, a lazy chunk the page starts importing right
// after its first draw (web/core/highlight.ts loadHighlight, from web/core/boot.ts). Until it is here highlight() is
// null: what this lib fills meanwhile (codeBlock's <code>, diffDom's line bodies) is drawn plain and marked (hlWait:
// data-hl-wait="<lang>"); setLexer paints the marked nodes of the documents in place and unmarks them. The file viewer
// and Changes (lazy panes) wait for the grammars before they draw. Find's marks are ranges over the log's text nodes:
// an open find bar repaints on the log's mutations (web/features/find/logic.ts observer), so a repaint keeps them.
const HL_MAX_CHARS = 20000, HL_MAX_LINES = 1000; // above either: one plain text node (no highlighting)
// every grammar's id (core-highlight-langs.ts GRAMMARS; tests/web-highlight.test.tsx checks they agree)
const LANG_IDS = new Set("js json py sh go rust css sql yaml java kotlin c cpp csharp php ruby toml swift lua dockerfile makefile html diff".split(" "));
const ALIAS: Record<string, string> = { javascript: "js", jsx: "js", mjs: "js", cjs: "js", ts: "js", typescript: "js", tsx: "js", mts: "js", cts: "js", jsonc: "json", json5: "json", python: "py", py3: "py", bash: "sh", shell: "sh", zsh: "sh", console: "sh", shellscript: "sh", golang: "go", rs: "rust", scss: "css", less: "css", yml: "yaml", htm: "html", xml: "html", svg: "html", vue: "html", patch: "diff",
  kt: "kotlin", kts: "kotlin", h: "c", "c++": "cpp", cc: "cpp", cxx: "cpp", hpp: "cpp", hh: "cpp", hxx: "cpp", cs: "csharp", "c#": "csharp", rb: "ruby", docker: "dockerfile", containerfile: "dockerfile", make: "makefile", mk: "makefile", mak: "makefile", gnumakefile: "makefile", psql: "sql", mysql: "sql", sqlite: "sql", postgresql: "sql", plsql: "sql" };
/** Canonical highlighter id for a fence info string ("TS" -> "js"), or "" (no highlighting). Own keys only. */
export function hlLang(name: any) {
  const n = String(name || "").toLowerCase();
  const id = Object.hasOwn(ALIAS, n) ? ALIAS[n] : n;
  return LANG_IDS.has(id) ? id : "";
}
const EXT: Record<string, string> = { js: "js", jsx: "js", mjs: "js", cjs: "js", ts: "js", tsx: "js", mts: "js", cts: "js", json: "json", jsonc: "json", py: "py", sh: "sh", bash: "sh", zsh: "sh", go: "go", rs: "rust", css: "css", scss: "css", less: "css", html: "html", htm: "html", xml: "html", svg: "html", vue: "html", diff: "diff", patch: "diff", yaml: "yaml", yml: "yaml", sql: "sql",
  java: "java", kt: "kotlin", kts: "kotlin", c: "c", h: "c", cpp: "cpp", cc: "cpp", cxx: "cpp", hpp: "cpp", hh: "cpp", hxx: "cpp", cs: "csharp", php: "php", rb: "ruby", rake: "ruby", gemspec: "ruby", toml: "toml", swift: "swift", lua: "lua", dockerfile: "dockerfile", mk: "makefile", mak: "makefile" };
// files known by their name, not an extension (pi-pocket (MIT) web/highlight.js matches dockerfile the same way)
const NAMED: any[] = [[/^(?:docker|container)file(?:\.[\w.-]+)?$/i, "dockerfile"], [/^(?:gnu)?makefile$/i, "makefile"], [/^(?:gemfile|rakefile|podfile|vagrantfile)$/i, "ruby"]];
/** Highlighter id for a file path by its extension ("src/a.ts" -> "js") or its name ("Makefile"), or "". */
export function langFromPath(path: any) {
  const s = String(path || ""), name = s.slice(s.lastIndexOf("/") + 1);
  for (const [re, id] of NAMED) if (re.test(name)) return id;
  const m = /\.([A-Za-z0-9]{1,10})$/.exec(name);
  return m && Object.hasOwn(EXT, m[1].toLowerCase()) ? EXT[m[1].toLowerCase()] : "";
}
let lexer: ((id: any, code: any) => any) | null = null;
const waiting = new Set<any>(); // the documents with nodes drawn plain while the grammars load
/**
 * [cls, text] segments of `code` in language `lang` (a fence info / hlLang id), or null: unknown language, over the
 * caps (HL_MAX_*, a chat block's; `caps` {maxChars, maxLines} sets others: the file viewer's, highlightFile) or the
 * grammars not here yet (hlPending; Stage 9.1h).
 */
export function highlight(lang: any, code: any, caps?: any) {
  const id = hlLang(lang);
  code = String(code ?? "");
  const maxChars = caps && caps.maxChars > 0 ? caps.maxChars : HL_MAX_CHARS, maxLines = caps && caps.maxLines > 0 ? caps.maxLines : HL_MAX_LINES;
  if (!id || !lexer || code.length > maxChars) return null;
  let lines = 1;
  for (let k = code.indexOf("\n"); k >= 0; k = code.indexOf("\n", k + 1)) if (++lines > maxLines) return null;
  return lexer(id, code);
}
/** (Stage 9.1h) Whether `lang` is highlighted once the grammars are here and they are not yet (its node is drawn plain: hlWait). */
export function hlPending(lang: any): boolean { return !lexer && !!hlLang(lang); }
/** (Stage 9.1h) Marks `node`, drawn plain while the grammars load: setLexer unmarks it and calls `paint` (fills it highlighted). */
export function hlWait(node: any, lang: any, paint: () => void): void {
  node.setAttribute("data-hl-wait", String(lang));
  node.__hlPaint = paint;
  if (node.ownerDocument) waiting.add(node.ownerDocument);
}
/**
 * (Stage 9.1h) The grammars are here (core-highlight-langs.ts lex): highlight() colors from now on, and every marked
 * node still in its document (hlWait) is painted in place, once. A marked node not in a document then stays plain.
 * null (tests only): the grammars gone again.
 */
export function setLexer(f: ((id: any, code: any) => any) | null): void {
  lexer = f;
  const docs = [...waiting];
  waiting.clear();
  for (const doc of docs) {
    for (const n of doc.querySelectorAll("[data-hl-wait]")) {
      const paint = n.__hlPaint;
      n.removeAttribute("data-hl-wait");
      delete n.__hlPaint;
      if (paint) paint();
    }
  }
}
/** (Stage 9.1h) Whether the grammars are here. */
export function hlReady(): boolean { return !!lexer; }
/** Segments split at newlines: one segment array per line (N-1 newlines give N arrays, like text.split("\n")). */
export function splitLines(segs: any) {
  const lines: any[] = [[]];
  for (const [cls, s] of segs) {
    let a = 0;
    for (let k = s.indexOf("\n"); k >= 0; k = s.indexOf("\n", a)) { if (k > a) lines[lines.length - 1].push([cls, s.slice(a, k)]); lines.push([]); a = k + 1; }
    if (a < s.length) lines[lines.length - 1].push([cls, s.slice(a)]);
  }
  return lines;
}
// The only class names highlighting ever produces: fixed, never derived from the input.
const HL_CLASS: Record<string, string> = { kw: "hl-kw", str: "hl-str", com: "hl-com", num: "hl-num", lit: "hl-lit", fn: "hl-fn", type: "hl-type", prop: "hl-prop", tag: "hl-tag", attr: "hl-attr", var: "hl-var", meta: "hl-meta", ins: "hl-ins", del: "hl-del" };
/** Appends segments to parent: plain text as text nodes, the rest as <span class="hl-…"> with textContent. */
export function appendSegs(doc: any, parent: any, segs: any) {
  for (const [cls, s] of segs) {
    if (!cls || !Object.hasOwn(HL_CLASS, cls)) { parent.appendChild(doc.createTextNode(s)); continue; }
    const sp = doc.createElement("span"); sp.className = HL_CLASS[cls]; sp.textContent = s; parent.appendChild(sp);
  }
  return parent;
}
/**
 * Per-line segments for a write card's hunk (hunk.lang from the path), or null: one highlight pass over the shown
 * lines (at most MAX_DIFF_LINES), so strings and comments spanning lines are colored right. Edit hunks have no lang:
 * they join removed and added fragments, and a string opened in a removed line would color the added ones.
 */
export function hunkSegments(h: any) {
  if (!h || !h.lang) return null;
  const segs = highlight(h.lang, h.lines.map((l: any) => l.s).join("\n"));
  return segs ? splitLines(segs) : null;
}

/**
 * The diff view of tool cards and ```diff fences (Stage 2.4b): a .diff of rows, a hunk's header (or ⋯ where an edit
 * diff leaves lines out) above its lines. Each line is .ln.add / .del / .ctx / .meta with its old and new line numbers
 * (.no, empty on the side a line is not on; only in numbered hunks), a +/− gutter and its text (highlighted for a
 * write card: hunkSegments). Text only (textContent / appendSegs), never parsed.
 */
export function diffDom(doc: any, hunks: any) {
  const el = (tag: any, cls?: any, text?: any) => { const e = doc.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  const d = el("div", "diff");
  d.setAttribute("role", "table");
  d.setAttribute("aria-label", t("diff.label"));
  for (const h of hunks) {
    if (h.gap) d.appendChild(el("div", "hunk", "⋯"));
    if (h.header) d.appendChild(el("div", "hunk", h.header));
    const segLines = hunkSegments(h); // write cards: highlighted by file extension (one pass per card); edits: plain
    // (Stage 9.1h) the grammars not here yet: plain lines, painted when they come (one pass for the hunk's lines)
    let later: any;
    const wait = !segLines && h.lang && hlPending(h.lang);
    h.lines.forEach((l: any, k: any) => {
      const ln = el("div", `ln ${l.t}`);
      if (h.numbered) {
        for (const v of [l.o, l.n]) { const no = el("span", "no", v === undefined ? "" : String(v)); no.setAttribute("aria-hidden", "true"); ln.appendChild(no); }
      }
      const body = el("span");
      if (segLines) appendSegs(doc, body, segLines[k] || []); else body.textContent = l.s;
      if (wait) hlWait(body, h.lang, () => {
        if (later === undefined) later = hunkSegments(h);
        if (later) { body.textContent = ""; appendSegs(doc, body, later[k] || []); }
      });
      ln.appendChild(el("span", "g", l.t === "add" ? "+" : l.t === "del" ? "−" : " "));
      ln.appendChild(body);
      d.appendChild(ln);
    });
    if (h.more) d.appendChild(el("div", "hunk", t("diff.more", { count: h.more })));
  }
  return d;
}

export function install(root: any): void {
  const api = root.PiaynLib;
  Object.assign(api, { hlLang, langFromPath, highlight, splitLines, appendSegs, hunkSegments, diffDom, hlPending, hlWait, setLexer, hlReady });
}
