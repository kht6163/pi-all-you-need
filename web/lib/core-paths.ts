// (Stage 8.9a, D437) web/lib/core.ts's file paths in text and the Changes view's rows. core.ts holds the lib's window,
// the export object and the i18n lookup (t); each core-*.ts's install puts its names on PiaynLib (web/lib/index.ts,
// tests only).
import { t } from "./core";
// ---- file paths (Stage 2.4a; looksLikePath adapted from pi-pocket (MIT) web/ui.js) --------------------------------
/** File types common enough that `name.ext` alone is surely a file, not code like `store.state`. */
const FILE_TYPES = new Set("ts tsx js jsx mjs cjs json jsonc md mdx txt css scss html htm py rs go java kt rb php cs c h cc cpp hpp swift sh bash zsh fish yml yaml toml ini cfg conf env lock sql xml svg png jpg jpeg gif webp pdf vue svelte astro lua zig dart ex exs erl hs ml nix gradle csv log diff patch".split(" "));
/**
 * Whether inline code names a file: `src/app.ts`, `./run.sh`, `/etc/hosts`, `app.ts:42`, `package.json`. A path with
 * folders needs an extension of some kind; a bare name needs a common one. Never a URL (no ":" but a trailing line
 * number), a command (no spaces), "~/..." (the project's HOME is a scratch folder the viewer cannot open) or "/".
 */
export function looksLikePath(text: any) {
  const s = String(text ?? "");
  if (s.length > 300) return false;
  if (/^(?:\.{1,2}|)\/[\w@.+-]+(?:\/[\w@.+-]+)*\/?(?::\d+(?:-\d+)?)?$/.test(s) && !/^\/+$/.test(s)) return true;
  if (/^(?:Makefile|Dockerfile|LICENSE|README|\.gitignore|\.env(?:\.\w+)?)$/.test(s)) return true;
  const m = /^((?:[\w@.+-]+\/)*)([\w@+-][\w@.+-]*\.([A-Za-z0-9]{1,10}))(?::\d+(?:-\d+)?)?$/.exec(s);
  return m !== null && (m[1] !== "" || FILE_TYPES.has(m[3].toLowerCase()));
}
/** A path node: data-path (what the viewer opens), a button for keys and screen readers. */
export function markPath(node: any, path: any) {
  node.setAttribute("data-path", path);
  node.setAttribute("role", "button");
  node.setAttribute("tabindex", "0");
  node.setAttribute("title", t("viewer.open", { path }));
}
/** "src/a.ts:42-50" -> {path: "src/a.ts", line: 42}; no line suffix -> {path, line: 0}. */
export function splitLine(text: any) {
  const m = /^(.*?):(\d+)(?:-\d+)?$/.exec(String(text ?? ""));
  return m && m[1] ? { path: m[1], line: Number(m[2]) } : { path: String(text ?? ""), line: 0 };
}
/** The viewer's GET /view and /raw URLs for a path. */
// raw: true -> an image's bytes (/raw); "html" -> an HTML file for the sandboxed preview frame (/html, Stage 3.8o)
// (Stage 5.0p) "download" -> the file's bytes as an attachment (/download, D269)
export const viewUrl = (sid: any, path: any, raw?: any) => `/api/sessions/${encodeURIComponent(sid)}/${raw === "html" ? "html" : raw === "download" ? "download" : raw ? "raw" : "view"}?path=${encodeURIComponent(path)}`;
/** The list (no path) or one file's diff URL. */
export const changesUrl = (sid: any, path?: any) => `/api/sessions/${encodeURIComponent(sid)}/changes${path === undefined ? "" : `/diff?path=${encodeURIComponent(path)}`}`;
/** A git status letter's label key; "" for a file the agent edited that has no uncommitted change (piOnly). */
export const CHANGE_STATUS: Record<string, string> = { M: "changes.status.M", A: "changes.status.A", D: "changes.status.D", R: "changes.status.R", "??": "changes.status.new" };
/**
 * The rows the list shows: the changed files (only the agent's with `piOnly`), then the files the agent edited that
 * have no uncommitted change (status "", noChange: true; in both views: they are the agent's by definition).
 */
export function changeRows(c: any, piOnly: any) {
  const files = Array.isArray(c && c.files) ? c.files : [], mine = Array.isArray(c && c.piOnly) ? c.piOnly : [];
  return [
    ...files.filter((f: any) => !piOnly || f.byPi).map((f: any) => ({ ...f, status: Object.prototype.hasOwnProperty.call(CHANGE_STATUS, f.status) ? f.status : "M" })),
    ...mine.map((f: any) => ({ path: f.path, status: "", byPi: true, noChange: true, entryId: f.entryId, ...(f.masked ? { masked: true } : {}) })),
  ];
}
/** The header badge's count: the uncommitted changes in git (listed and not), else the files the agent edited. */
export const changeCount = (c: any) => !c ? 0 : c.git ? (Array.isArray(c.files) ? c.files.length : 0) + (Number(c.more) || 0) : Array.isArray(c.piOnly) ? c.piOnly.length : 0;

export function install(root: any): void {
  const api = root.PiaynLib;
  Object.assign(api, { looksLikePath, markPath, splitLine, viewUrl });
  Object.assign(api, { changesUrl, CHANGE_STATUS, changeRows, changeCount });
}
