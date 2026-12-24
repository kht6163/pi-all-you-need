// (Stage 8.9a, D437) web/lib/core.ts's Markdown renderer: inline marks, links, images, GFM tables, code blocks. core.ts holds the i18n lookup (t).
import { api, t } from "./core";
import { hlLang, diffDom, highlight, appendSegs, hlPending, hlWait } from "./core-highlight";
import { looksLikePath, markPath } from "./core-paths";
import { parseUnifiedDiff } from "./core-tools";
// ---- markdown ------------------------------------------------------------------------------------------------------
// A deliberately small renderer for model answers: paragraphs, headings, **bold**/*italic*/~~strike~~, `code`, fenced
// code blocks (with a copy button and syntax highlighting; longer than FOLD_OVER lines folded behind a "show all N lines" button; an
// unclosed fence while streaming runs to the end), lists, links, blockquotes, hr.
// It only ever creates elements and text nodes (no HTML string is ever parsed), and links are http(s) only. Display-masked text
// such as "[REDACTED]" is plain text like any other: brackets form a link only as "[label](http(s)://…)".
const SVG_NS = "http://www.w3.org/2000/svg";
/**
 * A Lucide icon from the icons' sprite file, built as DOM nodes (<svg class="i"><use href="/assets/icons.<hash>.svg#i-name">;
 * Stage 8.8h, D430: the URL is the page's #icons preload link's, as web/core/icons.ts iconHref; no link: "#i-name").
 */
export function icon(doc: any, name: any, cls?: any) {
  const s = doc.createElementNS(SVG_NS, "svg");
  s.setAttribute("class", cls ? `i ${cls}` : "i");
  s.setAttribute("aria-hidden", "true");
  const u = doc.createElementNS(SVG_NS, "use");
  u.setAttribute("href", `${doc.getElementById?.("icons")?.getAttribute("href") ?? ""}#i-${name}`);
  s.appendChild(u);
  return s;
}
/** The URL as a string if it is an absolute http(s) URL without whitespace/control characters, else undefined. */
export function safeHref(u: any) {
  if (!/^https?:\/\/[^\s\x00-\x1f\x7f<>"]+$/i.test(u)) return undefined;
  try { const p = new URL(u); return p.protocol === "http:" || p.protocol === "https:" ? p.href : undefined; } catch { return undefined; }
}
const PUNCT = "!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~";
const isWord = (c: any) => c !== undefined && /[\p{L}\p{N}]/u.test(c);
const isSpace = (c: any) => c === undefined || /\s/.test(c);
const AUTO = /https?:\/\/[^\s<>"]{1,2048}/iy, ANGLE = /<(https?:\/\/[^\s<>]+)>/iy; // a bare URL links at most 2048 characters
const URL_TRAIL = ".,;:!?'\"*_~";
/**
 * A bare URL without trailing sentence punctuation or an unbalanced closing parenthesis. Linear: the parentheses are
 * counted once and the end only moves left (re-counting per trimmed ")" was quadratic on "x))))…").
 */
function trimUrl(u: any) {
  let open = 0, close = 0;
  for (let k = 0; k < u.length; k++) { if (u[k] === "(") open++; else if (u[k] === ")") close++; }
  let end = u.length;
  for (;;) {
    while (end > 0 && URL_TRAIL.includes(u[end - 1])) end--;
    if (end > 0 && u[end - 1] === ")" && open < close) { end--; close--; continue; }
    return u.slice(0, end);
  }
}
/** <a href target=_blank rel="noopener noreferrer"> around kids; href must already have passed safeHref. */
function link(doc: any, href: any, kids: any) {
  const a = doc.createElement("a");
  a.setAttribute("href", href);
  a.setAttribute("target", "_blank");
  a.setAttribute("rel", "noopener noreferrer");
  for (const k of kids) a.appendChild(k);
  return a;
}
const SEARCH_WINDOW = 4000, MAX_CANDIDATES = 64; // bounded closer search: no quadratic blowup on stray * or _

function findCloser(text: any, delim: any, from: any) {
  let at = from, tries = 0;
  while (tries++ < MAX_CANDIDATES) {
    const j = text.indexOf(delim, at);
    if (j < 0 || j - from > SEARCH_WINDOW) return -1;
    const before = text[j - 1], after = text[j + delim.length];
    const ok = j > from && !isSpace(before) && !(delim[0] === "_" && isWord(after)) && after !== delim[0];
    if (ok) return j;
    at = j + 1;
  }
  return -1;
}

function inline(doc: any, text: any, depth = 0): any {
  const out = [];
  let buf = "";
  const flush = () => { if (buf) { out.push(doc.createTextNode(buf)); buf = ""; } };
  const el = (tag: any, kids: any) => { const n = doc.createElement(tag); for (const k of kids) n.appendChild(k); return n; };
  let i = 0;
  // Link search results cached across "[" positions (-2 = not searched yet, -1 = none ahead): rescanning for "](",
  // the newline and ")" from every "[" was quadratic on "[[[[…" (400K "[" took seconds).
  let closeAt = -2, nlAt = -2, parenAt = -2, openAt = -2;
  const ahead = (cached: any, needle: any, from: any) => (cached !== -1 && cached < from ? text.indexOf(needle, from) : cached);
  const mathCache = {}; // (Stage 4.7p: where the next "\)" / "\]" is, lib.d/math.js mathAt)
  while (i < text.length) {
    const c = text[i];
    // math (Stage 4.7p, D228): $…$, $$…$$, \(…\), \[…\] (lib.d/math.js mathAt), before "\(" is read as an escaped "("
    if ((c === "$" || (c === "\\" && (text[i + 1] === "(" || text[i + 1] === "["))) && api.mathAt) {
      const m = api.mathAt(text, i, mathCache);
      if (m) { flush(); out.push(mathNode(doc, m.text, m.display, m.raw)); i += m.raw.length; continue; }
    }
    if (c === "\\" && i + 1 < text.length && PUNCT.includes(text[i + 1])) { buf += text[i + 1]; i += 2; continue; }
    if (c === "`") {
      let n = 1; while (text[i + n] === "`") n++;
      const ticks = "`".repeat(n);
      let j = text.indexOf(ticks, i + n);
      while (j >= 0 && text[j + n] === "`") { let k = j; while (text[k] === "`") k++; j = text.indexOf(ticks, k); }
      if (j < 0) { buf += ticks; i += n; continue; }
      let code = text.slice(i + n, j).replace(/\n/g, " ");
      if (code.length > 2 && code[0] === " " && code[code.length - 1] === " " && code.trim()) code = code.slice(1, -1);
      flush();
      const k = doc.createElement("code"); k.textContent = code;
      if (looksLikePath(code)) markPath(k, code); // a file name opens the viewer (app.js: delegated click on #log)
      out.push(k);
      i = j + n; continue;
    }
    // ![alt](src) (Stage 2.5m): a local image path renders inline (mdImage), anything else as a link or text
    if (c === "!" && text[i + 1] === "[" && depth < 4) {
      const close = closeAt = ahead(closeAt, "](", i + 2);
      const nl = nlAt = ahead(nlAt, "\n", i);
      const open = openAt = ahead(openAt, "[", i + 2);
      if (close > i && (nl < 0 || nl > close) && (open < 0 || open >= close)) {
        const end = parenAt = ahead(parenAt, ")", close + 2);
        if (end > 0 && (nl < 0 || nl > end)) {
          flush();
          out.push(mdImage(doc, text.slice(i + 2, close), text.slice(close + 2, end).trim().replace(/\s+"[^"]*"$/, "").replace(/^<|>$/g, "")));
          i = end + 1; continue;
        }
      }
    }
    if (c === "[" && depth < 4) {
      const close = closeAt = ahead(closeAt, "](", i + 1);
      const nl = nlAt = ahead(nlAt, "\n", i);
      if (close > i && (nl < 0 || nl > close)) {
        const end = parenAt = ahead(parenAt, ")", close + 2);
        const raw = end > 0 ? text.slice(close + 2, end).trim().replace(/\s+"[^"]*"$/, "") : "";
        const href = end > 0 ? safeHref(raw.replace(/^<|>$/g, "")) : undefined;
        // [title](/abs/page.html) (Stage 3.8o; Archify answers so): a local path opens the viewer, as a path chip
        const local = end > 0 && !href ? localLinkPath(raw.replace(/^<|>$/g, "")) : undefined;
        const open = openAt = ahead(openAt, "[", i + 1); // a "[" inside the label: not a link (checked without slicing)
        const label = (href || local) && close > i + 1 && (open < 0 || open >= close) ? text.slice(i + 1, close) : "";
        if ((href || local) && label) {
          flush();
          out.push(href ? link(doc, href, inline(doc, label, depth + 1)) : pathChip(doc, label, local));
          i = end + 1; continue;
        }
      }
    }
    if (depth < 4 && (((c === "h" || c === "H") && !isWord(text[i - 1])) || c === "<")) {
      const re = c === "<" ? ANGLE : AUTO;
      re.lastIndex = i;
      const m = re.exec(text);
      if (m) {
        const url = c === "<" ? m[1] : trimUrl(m[0]);
        const href = safeHref(url);
        if (href) {
          flush();
          out.push(link(doc, href, [doc.createTextNode(url)]));
          i += c === "<" ? m[0].length : url.length;
          continue;
        }
      }
    }
    if ((c === "*" || c === "_" || c === "~") && depth < 6) {
      const two = text[i + 1] === c;
      if (c === "~" && !two) { buf += c; i++; continue; }
      const delim = two ? c + c : c;
      const after = text[i + delim.length];
      const leftOk = !isSpace(after) && !(c === "_" && isWord(text[i - 1]));
      if (leftOk) {
        const j = findCloser(text, delim, i + delim.length);
        if (j > 0) {
          flush();
          const tag = c === "~" ? "del" : two ? "strong" : "em";
          out.push(el(tag, inline(doc, text.slice(i + delim.length, j), depth + 1)));
          i = j + delim.length; continue;
        }
      }
      buf += delim; i += delim.length; continue;
    }
    if (c === "\n") { flush(); out.push(doc.createElement("br")); i++; continue; }
    buf += c; i++;
  }
  flush();
  return out;
}
/**
 * Math in an answer (Stage 4.7p, D228): <span class="md-math" data-tex> (a <div> for display math on lines of its own,
 * `block`) showing its source as written (`raw`) until app.d/render.js sets it with KaTeX; also what stays when it
 * cannot.
 */
function mathNode(doc: any, tex: any, display: any, raw: any, block?: any) {
  const n = doc.createElement(block ? "div" : "span");
  n.className = display ? "md-math md-math-display" : "md-math";
  n.setAttribute("data-tex", tex);
  if (display) n.setAttribute("data-display", "1");
  n.textContent = raw;
  return n;
}


// ---- images in Markdown (Stage 2.5m; after pi-pocket (MIT) web/ui.js imageSource / Thumb) --------------------------
// Only a local file of the project shows inline, through the viewer's raw route (GET /raw?path=: confined to the project,
// sniffed png/jpeg/gif/webp, never SVG): the page's CSP (img-src 'self' data:) would block a web image anyway, and an
// answer must not make the browser fetch a URL (no tracking pixel, no data sent out in a query). A web image shows as a
// link, a data: or other URL as its alt text. renderMarkdown's opts.image maps a path to the URL (answers: the session's
// folder; a viewed Markdown file: its own folder); without it an image path shows as a path chip that opens the viewer.
/** Extensions shown as an inline image (the raw route's types). */
const MD_IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp"]);
/** The path of a local image source (relative, absolute or file://), decoded; undefined for a URL, "~", "" or junk. */
export function localImagePath(src: any) {
  let v = String(src ?? "").trim();
  if (/^file:\/\//i.test(v)) v = v.replace(/^file:\/\/(localhost)?/i, "");
  else if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(v)) return undefined;
  try { v = decodeURIComponent(v); } catch { /* keep it as written */ }
  if (!v || v.length > 1024 || v.startsWith("~") || /[\x00-\x1f\x7f]/.test(v) || !/[^/]/.test(v)) return undefined;
  return v;
}
/**
 * A link target that names a local file (Stage 3.8o): as localImagePath, and absolute, ./ or ../, path-like, or a
 * folder path with an extension (spaces allowed: [t](<.archify/a b/d.html>)).
 */
function localLinkPath(src: any) {
  const v = localImagePath(src);
  return v && (/^(\/|\.\.?\/)/.test(v) || looksLikePath(v, true) || /^[^/]+(\/[^/]+)+\.[A-Za-z0-9]{1,10}$/.test(v)) ? v : undefined;
}
let mdImageUrl: any; // renderMarkdown's opts.image while it renders (synchronous)
/** One ![alt](src): <img data-path> (a click opens the viewer), a path chip if it cannot load, else a link / text. */
function mdImage(doc: any, alt: any, src: any) {
  const path = localImagePath(src);
  const ext = path ? (/\.([A-Za-z0-9]+)$/.exec(path)?.[1] ?? "").toLowerCase() : "";
  const url = path && MD_IMAGE_EXTS.has(ext) && mdImageUrl ? mdImageUrl(path) : undefined;
  const label = alt.trim();
  if (url) {
    const img = doc.createElement("img");
    img.className = "md-img";
    img.setAttribute("src", url);
    img.setAttribute("alt", label || path);
    img.setAttribute("loading", "lazy");
    img.setAttribute("decoding", "async");
    markPath(img, path);
    // a file that is gone or not an image: its path instead, still opening the viewer (which says what it is)
    img.addEventListener("error", () => { if (!img.parentNode) return; const chip = pathChip(doc, label || path, path); chip.__imgSrc = url; img.replaceWith(chip); }, { once: true });
    return img;
  }
  if (path) return pathChip(doc, label || path, path);
  const href = safeHref(String(src ?? "").trim().replace(/^<|>$/g, ""));
  if (href) return link(doc, href, [doc.createTextNode(label || href)]);
  return doc.createTextNode(label);
}
function pathChip(doc: any, label: any, path: any) {
  const k = doc.createElement("code");
  k.className = "md-img-path";
  k.textContent = label;
  markPath(k, path);
  return k;
}

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)[^`]*$/;
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const HR = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const QUOTE = /^ {0,3}> ?/;
const ITEM = /^( {0,3})([-*+]|\d{1,9}[.)])([ \t]+|$)(.*)$/;
const startsBlock = (l: any) => FENCE.test(l) || HEADING.test(l) || HR.test(l) || QUOTE.test(l) || ITEM.test(l);


// ---- GFM tables: a header row, a delimiter row (---, :---, ---:, :---:) with the same cell count, then body rows up
// to a blank line or another block. Linear: every row is split once by a single scan (capped at MAX_COLS + 1 cells).
const MAX_COLS = 128; // wider "tables" (e.g. a 1 MB line of pipes) stay paragraphs
const DELIM_CHARS = /^[ \t|:-]+$/, DELIM_CELL = /^:?-+:?$/;
/** Cells of one row: optional leading/trailing pipe, split at unescaped "|", "\|" kept as a literal "|", trimmed. */
function splitRow(line: any, max = MAX_COLS + 1) {
  let a = 0, b = line.length;
  while (a < b && (line[a] === " " || line[a] === "\t")) a++;
  while (b > a && (line[b - 1] === " " || line[b - 1] === "\t")) b--;
  if (line[a] === "|") a++;
  if (b > a && line[b - 1] === "|" && line[b - 2] !== "\\") b--;
  const cells = [];
  let start = a;
  for (let k = a; k < b; k++) {
    if (line[k] === "\\") { k++; continue; } // an escaped character (incl. "\|") never splits
    if (line[k] === "|") { cells.push(line.slice(start, k)); start = k + 1; if (cells.length >= max) return cells.map(cleanCell); }
  }
  cells.push(line.slice(start, b));
  return cells.map(cleanCell);
}
const cleanCell = (c: any) => c.replace(/\\\|/g, "|").trim();
/** Alignments if lines[i] / lines[i + 1] start a table (header with a "|", matching delimiter row), else null. */
function tableStart(lines: any, i: any) {
  const head = lines[i], delim = lines[i + 1];
  if (delim === undefined || head.indexOf("|") < 0 || delim.indexOf("-") < 0 || !DELIM_CHARS.test(delim)) return null;
  if (delim.indexOf("|") < 0 && !/^\s*\|/.test(head)) return null;
  const d = splitRow(delim);
  if (d.length > MAX_COLS || !d.every((c) => DELIM_CELL.test(c))) return null;
  const h = splitRow(head);
  if (h.length !== d.length) return null;
  return { head: h, align: d.map((c) => (c[0] === ":" ? (c[c.length - 1] === ":" ? "center" : "left") : c[c.length - 1] === ":" ? "right" : "")) };
}
/** <div class="table-wrap"><table> (horizontally scrollable); body rows padded/truncated to the header's cell count. */
function tableBlock(doc: any, t: any, rows: any) {
  const wrap = doc.createElement("div"); wrap.className = "table-wrap";
  const table = doc.createElement("table");
  const row = (cells: any, tag: any) => {
    const tr = doc.createElement("tr");
    for (let c = 0; c < t.head.length; c++) {
      const cell = doc.createElement(tag);
      if (t.align[c]) cell.className = `ta-${t.align[c]}`;
      for (const k of inline(doc, cells[c] ?? "")) cell.appendChild(k);
      tr.appendChild(cell);
    }
    return tr;
  };
  const thead = doc.createElement("thead"); thead.appendChild(row(t.head, "th")); table.appendChild(thead);
  if (rows.length) { const tbody = doc.createElement("tbody"); for (const r of rows) tbody.appendChild(row(splitRow(r, t.head.length), "td")); table.appendChild(tbody); }
  wrap.appendChild(table);
  return wrap;
}

// Code blocks longer than FOLD_OVER lines show their first 20 lines (the height is CSS: .codeblock[data-fold=closed]
// pre, 20 x 13px x 1.6) behind a "show all N lines" button. A streaming (unclosed) block is NOT folded: folded, it would jump
// from 40 visible lines to 20 at line 41 and then show no progress while the model keeps writing (only the label's
// number would change). It gets the button in its open state ("collapse"), and folds once when its fence closes. A fold the
// user set by hand (f.user, set by the click handler) wins: carryFold keeps it through every tick and the close.
const FOLD_OVER = 40;
/** Longest ```diff fence drawn as a diff view (lines); a longer one is a highlighted code block. */
const MAX_FENCE_DIFF = 2000;
/**
 * Opens / closes a folded code block (wrap.__fold set by codeBlock); false for a block that does not fold. Only
 * dataset, setAttribute, textContent and expandos: testable with the fake DOM, and no layout read.
 */
export function setFold(wrap: any, open: any, user?: any) {
  const f = wrap && wrap.__fold;
  if (!f) return false;
  if (user) f.user = true;
  wrap.dataset.fold = open ? "open" : "closed";
  f.button.setAttribute("aria-expanded", String(open));
  f.label.textContent = open ? t("code.fold") : t("code.expand", { count: f.lines });
  return true;
}
/** A block replaced by a re-render (its source changed) keeps a fold the user set by hand (open or closed). */
export function carryFold(oldNode: any, newNode: any) {
  if (oldNode && newNode && oldNode.__fold && oldNode.__fold.user && newNode.__fold && oldNode.dataset) setFold(newNode, oldNode.dataset.fold === "open", true);
}
/**
 * A rebuilt Markdown block (a streaming answer's paragraph, every tick) keeps the images it already showed (Stage
 * 2.5m): each new img.md-img whose src an image of the old block had takes that node's place (loaded, loading, or the
 * path chip it became when it failed: `__imgSrc`), so the image is neither requested again (the raw route is no-store)
 * nor flickers.
 */
export function carryImages(oldNode: any, newNode: any) {
  if (!oldNode || !newNode || !oldNode.querySelectorAll || !newNode.querySelectorAll) return;
  const had = new Map();
  for (const n of oldNode.querySelectorAll("img.md-img, code.md-img-path")) {
    const src = n.nodeName === "IMG" ? n.getAttribute("src") : n.__imgSrc;
    if (src && !had.has(src)) had.set(src, n);
  }
  if (!had.size) return;
  for (const img of newNode.querySelectorAll("img.md-img")) {
    const src = img.getAttribute("src"), keep = had.get(src);
    if (keep) { had.delete(src); img.replaceWith(keep); }
  }
}
/**
 * Code block: header with the language and a copy button (app.js handles .cb-copy clicks), then <pre><code> with
 * highlight() spans (plain text for unknown languages or above the caps; copy uses textContent = the source exactly),
 * then a fold button for long blocks (open while the block still streams). A diff fence has a .cb-diff (diffDom) in
 * place of the <pre>, and its source as wrap.__code.
 */
export function codeBlock(doc: any, lang: any, code: any, streaming: any) {
  const wrap = doc.createElement("div"); wrap.className = "codeblock";
  const head = doc.createElement("div"); head.className = "cb-head";
  const l = doc.createElement("span"); l.className = "cb-lang"; l.textContent = lang || "text";
  const b = doc.createElement("button"); b.className = "cb-copy"; b.setAttribute("type", "button"); b.setAttribute("aria-label", t("code.copyLabel"));
  b.appendChild(icon(doc, "copy")); const lbl = doc.createElement("span"); lbl.textContent = t("code.copy"); b.appendChild(lbl);
  head.appendChild(l); head.appendChild(b);
  // a ```diff / ```patch fence is drawn as the tool cards' diff view (Stage 2.4b), up to MAX_FENCE_DIFF lines (it is
  // rebuilt on every tick while it streams); the source stays on wrap.__code for the copy button
  const hunks = hlLang(lang) === "diff" && code.split("\n").length <= MAX_FENCE_DIFF ? parseUnifiedDiff(code) : [];
  if (hunks.length) {
    const body = doc.createElement("div"); body.className = "cb-diff";
    body.appendChild(diffDom(doc, hunks));
    wrap.__code = code;
    wrap.appendChild(head); wrap.appendChild(body);
  } else {
    const pre = doc.createElement("pre"); const c = doc.createElement("code");
    const segs = highlight(lang, code);
    if (segs) appendSegs(doc, c, segs); else c.textContent = code;
    // (Stage 9.1h) the grammars not here yet: plain now, painted in place when they come (the same <code>)
    if (!segs && hlPending(lang)) hlWait(c, lang, () => { const s = highlight(lang, code); if (s) { c.textContent = ""; appendSegs(doc, c, s); } });
    pre.appendChild(c);
    wrap.appendChild(head); wrap.appendChild(pre);
  }
  const lines = code.split("\n").length;
  if (lines > FOLD_OVER) {
    const fb = doc.createElement("button"); fb.className = "cb-fold"; fb.setAttribute("type", "button");
    const label = doc.createElement("span");
    fb.appendChild(icon(doc, "chevron")); fb.appendChild(label);
    wrap.appendChild(fb);
    wrap.__fold = { button: fb, label, lines }; // an expando like __src
    setFold(wrap, !!streaming);
  }
  return wrap;
}

/**
 * Block-level parse of lines -> array of top-level nodes; each carries __src (its source) for in-place updates.
 * prev (top level only): the __src of the blocks already shown, by index. A block whose source equals the shown one at
 * its index is not built at all: a {__src, __same: true} stand-in is returned, which the caller keeps the shown node
 * for. Without this, every 80 ms tick of a streaming answer rebuilt every FINISHED block in it (thousands of nodes
 * thrown away per tick); now only the one still growing is. A block's lines are found first, and its node is made of
 * them alone (no text after it, no link definitions elsewhere): the same source is the same node. What the text after it
 * does change (an item after a blank line, a table's delimiter row, a closing fence) changes its lines, so its source.
 */
function blocks(doc: any, lines: any, depth: any, prev?: any) {
  const out: any[] = [];
  const push = (src: any, build: () => any) => {
    if (prev && prev[out.length] === src) { out.push({ __src: src, __same: true }); return; }
    const node = build();
    node.__src = src; out.push(node);
  };
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    let m;
    if ((m = FENCE.exec(line))) {
      const fence = m[1], lang = m[2], body: any[] = [];
      const closing = new RegExp(`^ {0,3}${fence[0] === "`" ? "`" : "~"}{${fence.length},}[ \\t]*$`);
      let j = i + 1;
      while (j < lines.length && !closing.test(lines[j])) body.push(lines[j++]);
      const closed = j < lines.length;
      const src = lines.slice(i, closed ? j + 1 : j).join("\n") + (closed ? "" : "\u0000open");
      push(src, () => {
        const cb = codeBlock(doc, lang, body.join("\n"), !closed);
        // a closed ```mermaid / ```math fence (Stage 4.7p, D228) is drawn by app.d/render.js; it stays this code block
        // while it streams, and when drawing it fails
        const kind = closed && api.renderKind ? api.renderKind(lang) : "";
        if (kind) cb.setAttribute("data-render", kind);
        return cb;
      });
      i = closed ? j + 1 : j; continue;
    }
    const bm = api.blockMath ? api.blockMath(lines, i) : null; // $$ … $$ / \[ … \] on lines of their own (Stage 4.7p)
    if (bm) { const src = lines.slice(i, bm.end).join("\n"); push(src, () => mathNode(doc, bm.text, true, src, true)); i = bm.end; continue; }
    if ((m = HEADING.exec(line)) && (m[2] !== undefined || /^ {0,3}#{1,6}\s*$/.test(line))) {
      const tag = `h${m[1].length}`, words = (m[2] || "").trim();
      push(line, () => { const h = doc.createElement(tag); for (const k of inline(doc, words)) h.appendChild(k); return h; });
      i++; continue;
    }
    if (HR.test(line)) { push(line, () => doc.createElement("hr")); i++; continue; }
    if (QUOTE.test(line) && depth < 8) {
      const body: any[] = [];
      let j = i;
      while (j < lines.length && QUOTE.test(lines[j])) body.push(lines[j++].replace(QUOTE, ""));
      push(lines.slice(i, j).join("\n"), () => { const q = doc.createElement("blockquote"); for (const k of blocks(doc, body, depth + 1)) q.appendChild(k); return q; });
      i = j; continue;
    }
    if ((m = ITEM.exec(line)) && depth < 8) {
      const ordered = /\d/.test(m[2]), from = parseInt(m[2], 10);
      const baseIndent = m[1].length;
      let j = i, loose = false;
      const items: any[] = [];
      while (j < lines.length) {
        const im = ITEM.exec(lines[j]);
        if (!im || im[1].length !== baseIndent || /\d/.test(im[2]) !== ordered) break;
        const contentIndent = im[1].length + im[2].length + Math.max(1, Math.min(4, im[3].length || 1));
        const body = [im[4]];
        j++;
        while (j < lines.length) {
          const l = lines[j];
          if (!l.trim()) {
            // a blank line continues the item only if indented content follows
            let k = j; while (k < lines.length && !lines[k].trim()) k++;
            if (k < lines.length && /^\s+/.test(lines[k]) && lines[k].search(/\S/) >= Math.min(contentIndent, baseIndent + 2)) { for (; j < k; j++) body.push(""); loose = true; continue; }
            const next = k < lines.length ? ITEM.exec(lines[k]) : null;
            if (next && next[1].length === baseIndent && /\d/.test(next[2]) === ordered) { loose = true; j = k; }
            break;
          }
          const ind = l.search(/\S/);
          if (ind >= Math.min(contentIndent, baseIndent + 2)) { body.push(l.slice(Math.min(ind, contentIndent))); j++; continue; }
          if (startsBlock(l)) break;
          body.push(l.trim()); j++; // lazy continuation of the item's paragraph
        }
        items.push(body);
      }
      push(lines.slice(i, j).join("\n"), () => {
        const list = doc.createElement(ordered ? "ol" : "ul");
        if (ordered && from !== 1) list.setAttribute("start", String(from));
        for (const body of items) {
          const li = doc.createElement("li");
          const kids: any = blocks(doc, body, depth + 1);
          if (!loose && kids.length && kids[0].nodeName === "P") { // tight list: the first paragraph's inline content directly in <li>
            for (const k of Array.from(kids[0].childNodes)) li.appendChild(k);
            kids.shift();
          }
          for (const k of kids) li.appendChild(k);
          list.appendChild(li);
        }
        return list;
      });
      i = j; continue;
    }
    const table = tableStart(lines, i);
    if (table) {
      let j = i + 2;
      while (j < lines.length && lines[j].trim() && !startsBlock(lines[j])) j++;
      const rows = lines.slice(i + 2, j);
      push(lines.slice(i, j).join("\n"), () => tableBlock(doc, table, rows)); i = j; continue;
    }
    const para = [line];
    let j = i + 1;
    while (j < lines.length && lines[j].trim() && !startsBlock(lines[j]) && !tableStart(lines, j)) para.push(lines[j++]);
    push(para.join("\n"), () => { const p = doc.createElement("p"); for (const k of inline(doc, para.map((l) => l.trim()).join("\n"))) p.appendChild(k); return p; });
    i = j;
  }
  return out;
}
/**
 * Markdown text -> array of block nodes (each with __src). prev: optional array of the __src values already shown
 * (fillMarkdown); an entry {__src, __same: true} then means "keep the shown node at this index" (see blocks()).
 */
export function renderMarkdown(doc: any, text: any, prev: any, opts: any) {
  // opts.image(path) -> the URL an image path loads from (see mdImage); set only while this call renders
  const was = mdImageUrl;
  mdImageUrl = typeof opts?.image === "function" ? opts.image : undefined;
  try { return blocks(doc, String(text ?? "").replace(/\r\n?/g, "\n").split("\n"), 0, Array.isArray(prev) ? prev : undefined); }
  finally { mdImageUrl = was; }
}
