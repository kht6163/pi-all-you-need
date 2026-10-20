// ---- the Files tile (Stage 3.1d; after pi-pocket (MIT) web/files-panel.js): the pure parts of the tree in
// public/app.d/files.js. GET /api/sessions/:id/tree?path= lists one folder (src/tree.ts); the browser keeps what it got
// per folder and shows the open ones (treeRows). The open folders are remembered per session in this browser
// (localStorage piayn.files.open.<sid>); Alt+E opens and closes the tile (filesShortcut, judged by e.code like the
// other Alt shortcuts in lib.js shortcutAction).
"use strict";
(function (root) {
  const api = root.PiaynLib;
  /** The most open folders remembered for one session (the oldest go first). */
  const FILES_OPEN_MAX = 300;
  const openKey = (sid) => `piayn.files.open.${sid}`;
  /** GET /tree for one folder of session `sid`: `path` relative to its folder ("" for the top); `all`: hidden ones too. */
  function treeUrl(sid, path, all) {
    return `/api/sessions/${encodeURIComponent(sid)}/tree?path=${encodeURIComponent(path || "")}${all ? "&all=1" : ""}`;
  }
  /** A folder's child path ("" is the top). */
  const treeJoin = (dir, name) => (dir ? `${dir}/${name}` : name);
  /** The folders above `path` (nearest the top first): "a/b/c" -> ["a", "a/b"]. */
  function treeParents(path) {
    const parts = String(path || "").split("/").filter(Boolean), out = [];
    for (let i = 1; i < parts.length; i++) out.push(parts.slice(0, i).join("/"));
    return out;
  }
  /** The open folders stored for `sid` (a Set; empty when none, unreadable or no storage). */
  function readOpenFolders(store, sid) {
    try {
      const v = JSON.parse((store && store.getItem(openKey(sid))) || "[]");
      return new Set(Array.isArray(v) ? v.filter((x) => typeof x === "string" && x && x.length <= 4096).slice(-FILES_OPEN_MAX) : []);
    } catch { return new Set(); }
  }
  /** Stores the open folders of `sid` (none: the key goes). Never throws. */
  function writeOpenFolders(store, sid, open) {
    try {
      if (!store) return;
      const list = [...(open || [])].slice(-FILES_OPEN_MAX);
      if (list.length) store.setItem(openKey(sid), JSON.stringify(list)); else store.removeItem(openKey(sid));
    } catch {}
  }
  /**
   * The rows the tree shows, top to bottom: the entries of `path` (default the top) and, under each open folder, its
   * own rows. `folders`: Map path -> { entries, truncated } once listed, { loading } while asked, { error } when it
   * failed. A row: { kind: "entry", path, name, dir, link, ignored, masked, depth, open } or, for a folder's state,
   * { kind: "loading" | "error" | "more" | "empty", path (the folder), depth, error?, count? }. A link is never opened
   * as a folder here (the viewer opens it); a masked name has no path to ask for.
   */
  function treeRows(folders, open, path = "", depth = 0, out = []) {
    const f = folders.get(path);
    if (!f || f.loading) { out.push({ kind: "loading", path, depth }); return out; }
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
  /** The open folders whose entries the tree shows but nobody has asked for yet (to list next). */
  function treeWanted(folders, open) {
    return treeRows(folders, open).filter((r) => r.kind === "loading" && !(folders.get(r.path) || {}).loading).map((r) => r.path);
  }
  /**
   * Is this keydown Alt+E (the Files tile)? By e.code, so the layout and the Alt/Option character do not matter; not
   * with AltGr, Ctrl, ⌘ or Shift, not on auto-repeat or during IME composition, and on a Mac not while typing (Option+E
   * types an accent there). env: { mac, typing, altGraph } as for shortcutAction.
   */
  function filesShortcut(e, env = {}) {
    if (!e || e.repeat || e.isComposing || e.keyCode === 229) return false;
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || env.altGraph || (env.mac && env.typing)) return false;
    return String(e.code || "") === "KeyE";
  }
  api.registerShortcut("keys.sessions", "Alt E", "keys.files");
  api.registerErrors({ not_a_folder: "err.not_a_folder" });
  Object.assign(api, { FILES_OPEN_MAX, treeUrl, treeJoin, treeParents, readOpenFolders, writeOpenFolders, treeRows, treeWanted, filesShortcut });
})(typeof window !== "undefined" ? window : globalThis);
