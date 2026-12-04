// ---- the Files tile (Stage 3.1d; after pi-pocket (MIT) web/files-panel.js): the pure parts of the tree in
// public/app.d/files.js. GET /api/sessions/:id/tree?path= lists one folder (src/tree.ts); the browser keeps what it got
// per folder and shows the open ones (treeRows). The open folders are remembered per session in this browser
// (localStorage piayn.files.open.<sid>); Alt+E opens and closes the tile (filesShortcut, judged by e.code like the
// other Alt shortcuts in lib.js shortcutAction). Stage 3.2d: the change marks (GET /tree/status, readTreeMarks, once per
// tree load) and a reload in place after a run (a folder asked for again keeps showing its old entries meanwhile).
import { registerShortcut } from "./core";
/** The most open folders remembered for one session (the oldest go first). */
export const FILES_OPEN_MAX = 300;
const openKey = (sid: any) => `piayn.files.open.${sid}`;
/** GET /tree for one folder of session `sid`: `path` relative to its folder ("" for the top); `all`: hidden ones too. */
export function treeUrl(sid: any, path: any, all: any) {
  return `/api/sessions/${encodeURIComponent(sid)}/tree?path=${encodeURIComponent(path || "")}${all ? "&all=1" : ""}`;
}
/** GET /tree/status (Stage 3.2d): the change marks of session `sid`'s folder. */
export const treeStatusUrl = (sid: any) => `/api/sessions/${encodeURIComponent(sid)}/tree/status`;
/** The statuses a mark shows (the Changes view's: lib.js CHANGE_STATUS; D has no row in the tree). */
const TREE_MARK_STATUS = ["M", "A", "R", "??"];
/**
 * A /tree/status answer (src/tree.ts TreeMarks) as the tree reads it: { files: Map path -> status, dirs: Set (folders
 * holding a change), deleted, more }; anything malformed left out (null for no answer, or a folder outside git).
 */
export function readTreeMarks(r: any) {
  if (!r || typeof r !== "object" || !r.git) return null;
  const files = new Map<string, string>(), dirs = new Set<string>();
  for (const f of Array.isArray(r.files) ? r.files : []) if (f && typeof f.path === "string" && f.path && TREE_MARK_STATUS.includes(f.status)) files.set(f.path, f.status);
  for (const d of Array.isArray(r.dirs) ? r.dirs : []) if (typeof d === "string" && d) dirs.add(d);
  const n = (x: any) => (Number.isInteger(x) && x > 0 ? x : 0);
  return { files, dirs, deleted: n(r.deleted), more: n(r.more) };
}
/**
 * What the line under the tree's meta says about the marks (the #ft-gone button, which opens the Changes view): the
 * deleted files (no row), and the changed paths left unmarked past the server's cap (`more`), as [i18n key, params]
 * pairs; none for no marks.
 */
export function treeMarksNotes(marks: any) {
  const out = [];
  if (marks && marks.deleted > 0) out.push(["files.deleted", { count: marks.deleted }]);
  if (marks && marks.more > 0) out.push(["files.marksMore", { count: marks.more }]);
  return out;
}
/** A folder's child path ("" is the top). */
export const treeJoin = (dir: any, name: any) => (dir ? `${dir}/${name}` : name);
/** The folders above `path` (nearest the top first): "a/b/c" -> ["a", "a/b"]. */
export function treeParents(path: any) {
  const parts = String(path || "").split("/").filter(Boolean), out = [];
  for (let i = 1; i < parts.length; i++) out.push(parts.slice(0, i).join("/"));
  return out;
}
/** The open folders stored for `sid` (a Set; empty when none, unreadable or no storage). */
export function readOpenFolders(store: any, sid: any) {
  try {
    const v = JSON.parse((store && store.getItem(openKey(sid))) || "[]");
    return new Set(Array.isArray(v) ? v.filter((x) => typeof x === "string" && x && x.length <= 4096).slice(-FILES_OPEN_MAX) : []);
  } catch { return new Set(); }
}
/** Stores the open folders of `sid` (none: the key goes). Never throws. */
export function writeOpenFolders(store: any, sid: any, open: any) {
  try {
    if (!store) return;
    const list = [...(open || [])].slice(-FILES_OPEN_MAX);
    if (list.length) store.setItem(openKey(sid), JSON.stringify(list)); else store.removeItem(openKey(sid));
  } catch {}
}
/**
 * The rows the tree shows, top to bottom: the entries of `path` (default the top) and, under each open folder, its
 * own rows. `folders`: Map path -> { entries, truncated } once listed, { loading } while asked, { error } when it
 * failed; one asked for again keeps its entries meanwhile ({ entries, loading } or, still to ask, { entries, stale }). A row: { kind: "entry", path, name, dir, link, ignored, masked, depth, open } or, for a folder's state,
 * { kind: "loading" | "error" | "more" | "empty", path (the folder), depth, error?, count? }. A link is never opened
 * as a folder here (the viewer opens it); a masked name has no path to ask for.
 */
export function treeRows(folders: any, open: any, path = "", depth = 0, out: any[] = []) {
  const f = folders.get(path);
  if (!f || (f.loading && !f.entries)) { out.push({ kind: "loading", path, depth }); return out; }
  if (f.error) { out.push({ kind: "error", path, depth, error: f.error }); return out; }
  if (!f.entries.length) out.push({ kind: "empty", path, depth });
  for (const e of f.entries) {
    const p = treeJoin(path, e.name), isOpen = !!(e.dir && !e.masked && open.has(p));
    out.push({ kind: "entry", path: p, name: e.name, dir: !!e.dir, link: !!e.link, ignored: !!e.ignored, masked: !!e.masked, depth, open: isOpen });
    if (isOpen) treeRows(folders, open, p, depth + 1, out);
  }
  if (f.truncated) out.push({ kind: "more", path, depth, count: f.entries.length });
  return out;
}
/**
 * The folders the tree shows (the top and the open ones) that nobody has asked for yet, or that are to be asked for
 * again (`stale`, a reload after a run), to list next; top first.
 */
export function treeWanted(folders: any, open: any) {
  const shown = [""];
  for (const r of treeRows(folders, open)) if (r.kind === "entry" && r.open) shown.push(r.path);
  return shown.filter((p) => { const f = folders.get(p); return !f || (f.stale && !f.loading); });
}
/**
 * Has a run of session `sid` ended since the last state (Stage 3.2d), so its files may have changed? As app.js
 * syncChangesAfter reads the states: once idle again (no answer, no "!" command running: state.shell.running) after
 * a busy state, or with a tool or command ("shell") entry newer than the last idle state's (a quick run's states can
 * all arrive idle); also when its branch or worktree changed (a branch first known after a session opens is no
 * change). `track`: the caller's object, kept between states (reset when `sid` changes).
 */
export function treeRunEnded(track: any, state: any, sid: any) {
  if (!state || typeof state !== "object") return false;
  if (track.sid !== sid) Object.assign(track, { sid, seen: null, busy: false, head: null, moved: false });
  const head = { branch: typeof state.branch === "string" ? state.branch : null, worktree: JSON.stringify(state.worktree ?? null) }, was = track.head;
  if (was && (head.worktree !== was.worktree || (was.branch !== null && head.branch !== null && head.branch !== was.branch))) track.moved = true;
  if (!was || head.branch !== null || head.worktree !== was.worktree) track.head = head;
  if (state.busy || (state.shell && state.shell.running)) { track.busy = true; return false; }
  let top = 0;
  for (const it of Array.isArray(state.items) ? state.items : []) if (it && (it.type === "tool" || it.type === "shell") && typeof it.entryId === "number") top = Math.max(top, it.entryId);
  const ran = track.moved || (track.seen !== null ? top > track.seen : track.busy);
  Object.assign(track, { seen: top, busy: false, moved: false });
  return ran;
}
/**
 * Is this keydown Alt+E (the Files tile)? By e.code, so the layout and the Alt/Option character do not matter; not
 * with AltGr, Ctrl, ⌘ or Shift, not on auto-repeat or during IME composition, and on a Mac not while typing (Option+E
 * types an accent there). env: { mac, typing, altGraph } as for shortcutAction.
 */
export function filesShortcut(e: any, env: any = {}) {
  if (!e || e.repeat || e.isComposing || e.keyCode === 229) return false;
  if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || env.altGraph || (env.mac && env.typing)) return false;
  return String(e.code || "") === "KeyE";
}

let registered = false;
/** (Stage 8.8v, D433) What this module registers in core's registries (once per module copy): install calls it, and the page
 * (web/core/lib-setup.ts) without the export object. */
export function register(): void {
  if (registered) return;
  registered = true;
  registerShortcut("keys.sessions", "Alt E", "keys.files");
}

export function install(root: any): void {
  const api = root.PiaynLib;
  register();
  Object.assign(api, { FILES_OPEN_MAX, treeUrl, treeStatusUrl, readTreeMarks, treeMarksNotes, treeRunEnded, treeJoin, treeParents, readOpenFolders, writeOpenFolders, treeRows, treeWanted, filesShortcut });
}
