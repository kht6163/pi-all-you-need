// (Stage 8.9a, D437) web/lib/core.ts's file paths in text and the Changes view's rows. core.ts holds the lib's window,
// the export object and the i18n lookup (t); each core-*.ts's install puts its names on PiaynLib (web/lib/index.ts,
// tests only).
import { t } from "./core";
// ---- file paths (Stage 2.4a; looksLikePath adapted from pi-pocket (MIT) web/ui.js) --------------------------------
/** File types common enough that `name.ext` alone is surely a file, not code like `store.state`. */
const FILE_TYPES = new Set("ts tsx js jsx mjs cjs json jsonc md mdx txt css scss html htm py rs go java kt rb php cs c h cc cpp hpp swift sh bash zsh fish yml yaml toml ini cfg conf env lock sql xml svg png jpg jpeg gif webp pdf vue svelte astro lua zig dart ex exs erl hs ml nix gradle csv log diff patch".split(" "));
// (Stage 9.5b; pi-pocket #485 2e798c2c, a4df0357, c57b5884, cf1d1bc7) A name's characters: letters and digits of any
// script (a Korean name; the owner's choice, wider than pi-pocket's \w), `_@.+-`, and brackets of a route
// folder (`src/(group)/page.tsx`). A spaced name also takes `&` and `,`, and single spaces between its words.
const CH = "\\p{L}\\p{M}\\p{N}_";
const LINE = "(?::\\d+(?:-\\d+)?)?";
const NAME = `[${CH}@.+()-]+`;
const SPACED = `[${CH}@.+&(),-]+(?: [${CH}@.+&(),-]+)*`;
/** [anchored at the top or here, a folder by its ending `/` after another, a file] for names without and with spaces. */
const PATH_RES = [NAME, SPACED].map((name, spaced) => [
  new RegExp(`^(?:\\.{1,2}|)\\/${name}(?:\\/${name})*(?:\\/|${LINE})$`, "u"),
  new RegExp(`^${name}(?:\\/${name})+\\/$`, "u"),
  new RegExp(`^((?:${name}\\/)*)(${spaced ? `[${CH}@+&(),-](?:[${CH}@.+&(),-]| (?! ))*` : `[${CH}@+-][${CH}@.+()-]*`}\\.([A-Za-z0-9]{1,10}))${LINE}$`, "u"),
]);
/**
 * Whether inline code names a file: `src/app.ts`, `./run.sh`, `/etc/hosts`, `app.ts:42`, `package.json`, `docs/café.md`.
 * A path with folders needs an extension of some kind or a folder's ending `/` (`reports/2026/`); a bare name needs a
 * common extension. A name can hold single spaces (`Q2 review/Site visit.md`); then the path needs a `/`, so a phrase
 * in code (`npm run build`) or a slash command (`/compact keep the plan`) stays code. In inline code (not `linked`, a
 * link's target) a command with a path after it stays code too: no word is a flag (`node --check web/app.js`), the
 * first name holds no space unless the path starts with `./` or `../` (`git diff src/app.ts`), the path ends with its
 * file's extension or a folder's `/` and a name with an extension ends it (`./run.sh prod`, `/etc/hosts (read-only)`),
 * and a spaced path at the top (`/`) needs two names. Never a URL (no ":" but a trailing line number), "~/..." (the
 * viewer opens the project's files) or "/".
 */
export function looksLikePath(text: any, linked = false) {
  const s = String(text ?? "");
  if (s.length > 300) return false;
  const spaced = s.includes(" ");
  if (spaced && !linked) {
    const first = /^\.{1,2}\//.test(s) ? "" : s.replace(/^\//, "").split("/")[0];
    if (first.includes(" ") || /(?:^| )--?\w/.test(s) || /\.[A-Za-z][A-Za-z0-9]*[,;]? /.test(s) || !/(?:\/|\.[A-Za-z0-9]{1,10}(?::\d+(?:-\d+)?)?)$/.test(s)) return false;
  }
  const [top, folder, file] = PATH_RES[spaced ? 1 : 0];
  if (top.test(s) && (!spaced || !s.startsWith("/") || s.replace(/\/$/, "").split("/").length > 2)) return true;
  if (/^(?:Makefile|Dockerfile|LICENSE|README|\.gitignore|\.env(?:\.\w+)?)$/.test(s)) return true;
  if (folder.test(s)) return true;
  const m = file.exec(s);
  return m !== null && (m[1] !== "" || (!spaced && FILE_TYPES.has(m[3].toLowerCase())));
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
