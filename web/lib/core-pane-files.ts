// (Stage 8.9a, D437) web/lib/core.ts's file viewer, paths and Changes helpers the panes use: none of it is on the first
// screen (a pane's or a lazy chunk's; the bundle keeps a module whole in one chunk, so the first screen's helpers are
// in other core-*.ts modules). core.ts holds the lib's window, the export object and the i18n lookup (t); each
// core-*.ts's install puts its names on PiaynLib (web/lib/index.ts, tests only).
import { t } from "./core";
import { hlLang, highlight, langFromPath } from "./core-highlight";
import { rawTitleFromState, rawTitle } from "./core-sessions";
import { parseUnifiedDiff, capHunks } from "./core-tools";
// The file viewer shows files up to 512 KiB (src/view.ts VIEW_BYTES): a bigger budget than a chat block's, as a
// viewed file is highlighted once, not on every streaming tick; above it only the first lines are highlighted.
const VIEW_HL_CHARS = 200000, VIEW_HL_LINES = 5000;
/**
 * highlight() for the file viewer: the whole file within VIEW_HL_CHARS / VIEW_HL_LINES, else the first whole lines
 * that fit, highlighted, then the rest as one plain segment; null for an unknown language.
 */
export function highlightFile(lang: any, code: any) {
  code = String(code ?? "");
  if (!hlLang(lang)) return null;
  let cut = Math.min(code.length, VIEW_HL_CHARS), lines = 0;
  for (let k = code.indexOf("\n"); k >= 0 && k < cut; k = code.indexOf("\n", k + 1)) if (++lines >= VIEW_HL_LINES) { cut = k + 1; break; }
  if (cut < code.length) { const nl = code.lastIndexOf("\n", cut - 1); if (nl >= 0) cut = nl + 1; } // not mid-line
  const segs = highlight(lang, code.slice(0, cut), { maxChars: VIEW_HL_CHARS, maxLines: VIEW_HL_LINES + 1 });
  if (!segs || cut >= code.length) return segs;
  const last = segs[segs.length - 1];
  if (last && last[0] === "") last[1] += code.slice(cut); else segs.push(["", code.slice(cut)]);
  return segs;
}
/** "~", "~/a/b" for a path inside home, else the path itself (the server's displayPath). */
export function displayPath(path: any, home?: any) {
  const p = String(path ?? ""), h = String(home ?? "");
  if (!h || h === "/") return p;
  if (p === h) return "~";
  return p.startsWith(`${h}/`) ? `~/${p.slice(h.length + 1)}` : p;
}
/**
 * Breadcrumb buttons of the folder picker for an absolute path: from "~" when it is inside home, else from "/".
 * [{label, path}], the last one is the folder itself.
 */
export function pathCrumbs(path: any, home: any) {
  const p = String(path ?? ""), h = String(home ?? "");
  if (!p.startsWith("/")) return [];
  const inHome = h && h !== "/" && (p === h || p.startsWith(`${h}/`));
  const out = [inHome ? { label: "~", path: h } : { label: "/", path: "/" }];
  let base = inHome ? h : "";
  for (const part of (inHome ? p.slice(h.length) : p).split("/").filter(Boolean)) { base = `${base}/${part}`; out.push({ label: part, path: base }); }
  return out;
}
/** The picker's recent folders: `path` first, without duplicates, at most `max`; junk entries dropped. */
export function pushRecent(list: any, path: any, max = 8) {
  const p = String(path ?? "");
  const old = Array.isArray(list) ? list.filter((x) => typeof x === "string" && x.startsWith("/") && x.length <= 4096 && x !== p) : [];
  return p.startsWith("/") ? [p, ...old].slice(0, max) : old.slice(0, max);
}
/** Display title from a state (rawTitleFromState, or the "new session" text). */
export function titleFromState(state: any) { return rawTitleFromState(state) || t("session.new"); }
/**
 * A path written in a viewed Markdown file, as the viewer opens it: relative to that file's folder (`base`, an
 * absolute path), unless it is absolute already.
 */
export function fromBase(base: any, path: any) {
  const p = String(path ?? "");
  if (!base || p.startsWith("/")) return p;
  const parts = String(base).replace(/\/+$/, "").split("/");
  for (const part of p.split("/")) {
    if (part === "..") { if (parts.length > 1) parts.pop(); }
    else if (part !== "." && part !== "") parts.push(part);
  }
  return parts.join("/") || "/";
}
/** The folder of an absolute path ("/p/src/a.ts" -> "/p/src"). */
export const dirOf = (p: any) => { const s = String(p ?? ""); const i = s.lastIndexOf("/"); return i > 0 ? s.slice(0, i) : "/"; };
/** The viewer's highlighter for a FileView's lang (its extension): a fence id ("ts" -> "js"), else by file name. */
export function viewerLang(lang: any, path: any) { return hlLang(lang) || langFromPath(path); }
/** Whether the viewer renders the file as Markdown. */
export const isMarkdown = (lang: any) => lang === "md" || lang === "markdown" || lang === "mdx";


// ---- the Changes view (Stage 2.5a; after pi-pocket (MIT) web/diff.js DiffReview) ---------------------------------
// GET /api/sessions/:id/changes gives {git, noCommits?, files, more, piOnly} (src/changes.ts); one file's diff comes
// from GET /changes/diff?path= and is shown with parseUnifiedDiff + diffDom, capped at CHANGE_DIFF_LINES lines.
/** The most diff lines one file shows (the rest: "N more lines"). */
export const CHANGE_DIFF_LINES = 5000;
/** git's "Binary files a/x and b/x differ" (a diff without text lines). */
export const isBinaryDiff = (diff: any) => /^Binary files .* differ$/m.test(String(diff ?? "")) && !/^@@/m.test(String(diff ?? ""));
/** The hunks a file's diff shows: file headers (diff --git, index, ---, +++) dropped, at most CHANGE_DIFF_LINES lines. */
export function changeHunks(diff: any) {
  const hunks = parseUnifiedDiff(diff).map((h: any) => (h.numbered ? h : { ...h, lines: h.lines.filter((l: any) => l.t !== "meta" || /^(rename|similarity|old mode|new mode|deleted file|new file)/.test(l.s)) }))
    .filter((h: any) => h.lines.length || h.header);
  return capHunks(hunks, 0, CHANGE_DIFF_LINES);
}
/**
 * The Markdown export's file name (the same rule as src/export.ts exportFileName): the title with characters no file
 * system takes (and control characters) turned into "-", trimmed, at most 80 characters, then ".md";
 * "session-<id>.md" for an empty (or "(untitled)") title.
 */
export function exportFileName(title: any, id: any) {
  const base = rawTitle(title).replace(/[\\/:*?"<>|\u0000-\u001f\u007f]+/g, "-").replace(/\s+/g, " ").replace(/^[\s.-]+|[\s.-]+$/g, "").slice(0, 80).trim();
  return `${base || `session-${id}`}.md`;
}
/** `text` as spans with the characters at `hits` (offsets) in <mark>: built with createElement, never HTML. */
export function markedText(doc: any, text: any, hits: any) {
  const frag = doc.createDocumentFragment(), set = new Set(hits || []);
  let run = "", inHit = false;
  const flush = () => { if (!run) return; if (inHit) { const m = doc.createElement("mark"); m.textContent = run; frag.appendChild(m); } else frag.appendChild(doc.createTextNode(run)); run = ""; };
  for (let i = 0; i < text.length; i++) { const h = set.has(i); if (h !== inHit) { flush(); inHit = h; } run += text[i]; }
  flush();
  return frag;
}

export function install(root: any): void {
  const api = root.PiaynLib;
  Object.assign(api, { highlightFile });
  Object.assign(api, { displayPath, pathCrumbs, pushRecent });
  Object.assign(api, { titleFromState });
  Object.assign(api, { fromBase, dirOf, viewerLang, isMarkdown });
  Object.assign(api, { CHANGE_DIFF_LINES, isBinaryDiff, changeHunks });
  Object.assign(api, { exportFileName });
  Object.assign(api, { markedText });
}
