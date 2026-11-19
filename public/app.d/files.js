// ---- the Files tile (Stage 3.1d; after pi-pocket (MIT) web/files-panel.js): the open session's folder (its worktree
// when it has one) as a tree, read a folder at a time (GET /api/sessions/:id/tree?path=, src/tree.ts; lib.d/files.js
// treeRows), with a "Go to file" filter that ranks the @ mention list (GET /files, lib.js prepareFiles / suggestFiles).
// A file opens in the viewer (openFileViewer, a relative path from the session's folder); a folder opens and closes in
// place (the open ones are remembered per session in this browser: piayn.files.open.<sid>). Hidden and git-ignored
// entries stay out unless "Show hidden" is on (piayn.files.all). Opened from the launcher, the session ⋯ menu, the
// project header menu and Alt+E (again: closes). On wide screens a panel docked on the right (the chat keeps working
// beside it), on phones a full-screen sheet (Tab stays inside). Esc (the filter's first Esc empties it), Back and the
// close button close it; another session opened meanwhile shows that session's folder. The panel is built on first use.
// Stage 3.2d: changed files carry the Changes view's mark (M / A / R / U; GET /tree/status, one git status per tree load,
// not per folder), a folder holding a change a dot, deleted files (no row) a count that opens the Changes view; when a
// run of the open session ends (the agent's or a "!" command) or its branch changes, the open tree is listed again in
// place (ftReload: open folders, scroll and focus kept).
const { treeUrl, treeStatusUrl, readTreeMarks, treeMarksNotes, treeRunEnded, treeParents, readOpenFolders, writeOpenFolders, treeRows, treeWanted, filesShortcut } = window.PiaynLib;
const FT_FOUND_MAX = 50;
const FT_LIST_RECHECK_MS = 5000;
/** The most folder listings asked for at once (each one is a sandboxed git check-ignore on the server); the rest wait. */
const FT_TREE_PARALLEL = 4;
/** The deepest indent drawn (css.d/files.css data-depth rules; CSP: no inline styles); deeper rows stay at it. */
const FT_DEPTH_MAX = 12;
const ftPhone = matchMedia("(max-width: 599px)");
// { sid, folders: Map path -> {entries, truncated, hidden, git} | {loading} | {error}, open: Set, query, list (prepareFiles),
// listVersion, listAt, listLoading, listFailed, found (suggestFiles items), focus (the tree row path), reveal, opener,
// treeBusy (folder listings in flight, stale ones included), marks (lib.d readTreeMarks; null: none or not git),
// marksAt (0: to ask), marksBusy, marksAgain (asked again meanwhile: once more after it) }
let ft = null;
let ftAll = false;
try { ftAll = localStorage.getItem("piayn.files.all") === "1"; } catch {}
let ftDom = null;
function ftState(sid, opener) {
  return { sid, folders: new Map(), open: readOpenFolders(store(), sid), query: "", list: null, listVersion: null, listAt: 0, listLoading: false, listFailed: false, found: [], focus: null, reveal: null, opener, treeBusy: 0, marks: null, marksAt: 0, marksBusy: false, marksAgain: false };
}
/** The panel (made once, after the page's own markup). Inside #app (position:fixed, so out of its grid): a modal that
 *  makes #app inert (the viewer, the launcher, a confirmation) makes the panel inert too, so Tab cannot reach it. */
function filesDom() {
  if (ftDom) return ftDom;
  const box = el("aside", "files");
  box.id = "files";
  box.hidden = true;
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-labelledby", "ft-title");
  const head = el("div", "ft-head"), title = el("h2", "ft-title"), name = el("span", "ft-label"), sub = el("span", "ft-sub");
  title.id = "ft-title";
  title.append(name, sub);
  const btn = (id, ic) => { const b = el("button", "icon-btn"); b.type = "button"; b.id = id; b.append(icon(ic)); return b; };
  const fold = btn("ft-fold", "shrink"), refresh = btn("ft-refresh", "rotate-ccw"), close = btn("ft-close", "x");
  head.append(icon("folder", "ft-icon"), title, fold, refresh, close);
  const bar = el("div", "ft-bar"), q = el("input", "ft-q");
  q.id = "ft-q";
  q.type = "search";
  q.autocomplete = "off";
  q.spellcheck = false;
  q.maxLength = 256;
  q.setAttribute("autocapitalize", "off");
  q.setAttribute("enterkeyhint", "go");
  q.setAttribute("aria-controls", "ft-found");
  const allLabel = el("label", "ft-all"), all = el("input"), allText = el("span");
  all.type = "checkbox";
  all.id = "ft-all";
  allLabel.append(all, allText);
  bar.append(q, allLabel);
  const meta = el("div", "ft-meta");
  meta.id = "ft-meta";
  meta.setAttribute("aria-live", "polite");
  // deleted files have no row: their count (and the changes left unmarked past the cap), which opens the Changes view
  const gone = el("button", "ft-gone");
  gone.type = "button";
  gone.id = "ft-gone";
  gone.hidden = true;
  const tree = el("div", "ft-tree");
  tree.id = "ft-tree";
  tree.setAttribute("role", "tree");
  tree.setAttribute("aria-labelledby", "ft-title");
  const found = el("div", "ft-found");
  found.id = "ft-found";
  found.setAttribute("role", "listbox");
  found.hidden = true;
  box.append(head, bar, meta, gone, tree, found);
  $("app").append(box);
  ftDom = { box, name, sub, fold, refresh, close, q, all, allText, meta, gone, tree, found };
  gone.onclick = () => { if (ft) openChanges(); };
  close.onclick = () => closeFiles(true);
  fold.onclick = () => { if (!ft) return; ft.open.clear(); writeOpenFolders(store(), ft.sid, ft.open); renderTree(); };
  refresh.onclick = () => ftRefresh();
  all.onchange = () => {
    ftAll = all.checked;
    try { localStorage.setItem("piayn.files.all", ftAll ? "1" : "0"); } catch {}
    ftRefresh();
  };
  q.addEventListener("input", () => ftQuery(q.value));
  q.addEventListener("keydown", (e) => {
    if (!ft || e.isComposing) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      const first = ft.query ? found.querySelector(".ft-hit") : tree.querySelector('.ft-row[tabindex="0"]') || tree.querySelector(".ft-row");
      if (first) { if (ft.query) first.focus(); else ftFocusRow(first); }
    } else if (e.key === "Enter" && ft.query) { e.preventDefault(); ftPick(0); }
  });
  tree.addEventListener("click", (e) => { const b = e.target.closest(".ft-row"); if (b && ft) ftActivate(b.dataset.path); });
  tree.addEventListener("keydown", ftTreeKey);
  // the row that has the focus is the tree's one Tab stop (a click, the arrows, a re-render)
  tree.addEventListener("focusin", (e) => {
    const b = e.target.closest && e.target.closest(".ft-row");
    if (!b || !ft) return;
    ft.focus = b.dataset.path;
    for (const x of tree.querySelectorAll('.ft-row[tabindex="0"]')) if (x !== b) x.tabIndex = -1;
    b.tabIndex = 0;
  });
  found.addEventListener("click", (e) => { const b = e.target.closest(".ft-hit"); if (b) ftPick(Number(b.dataset.i)); });
  found.addEventListener("keydown", (e) => {
    const hits = [...found.querySelectorAll(".ft-hit")], i = hits.indexOf(document.activeElement);
    if (i < 0 || e.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const n = i + (e.key === "ArrowDown" ? 1 : -1);
      if (n < 0) q.focus(); else if (hits[n]) hits[n].focus();
    } else if (e.key === "Home" || e.key === "End") { e.preventDefault(); hits[e.key === "Home" ? 0 : hits.length - 1].focus(); }
  });
  box.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !e.isComposing) {
      e.preventDefault();
      e.stopPropagation();
      if (e.target === q && q.value) { q.value = ""; ftQuery(""); return; }
      closeFiles(true);
    } else if (e.key === "Tab" && ftPhone.matches) {
      // the full-screen sheet: Tab stays inside it, as in the viewer
      const f = [...box.querySelectorAll("button, input")].filter((x) => !x.disabled && x.tabIndex >= 0 && !x.closest("[hidden]") && x.getClientRects().length);
      if (!f.length) return;
      const i = f.indexOf(document.activeElement);
      e.preventDefault();
      f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
    }
  });
  return ftDom;
}
/** Opens the tile on the open session's folder (already open: the focus goes to it). `quiet` (Stage 5.0w: a session's
 * panels put back, app.d/panels.js): no focus and nothing recorded; else a person opened it (pnlNote). */
function openFiles({ quiet = false } = {}) {
  if (!current) return;
  const d = filesDom();
  if (ft && ft.sid === current && !d.box.hidden) { if (!quiet) focusFiles(); return; }
  const a = document.activeElement;
  App.closeOverlays("open:overlay"); // the session and project menus
  ft = ftState(current, a && a !== document.body && !d.box.contains(a) ? a : null);
  d.q.value = "";
  d.box.hidden = false;
  d.box.setAttribute("aria-modal", String(ftPhone.matches));
  document.body.classList.add("files-open");
  backStack.open("files", () => closeFiles(true));
  renderFiles();
  ftLoad();
  if (quiet) return;
  focusFiles();
  pnlNote(current, "f", 1);
}
function focusFiles() {
  const d = filesDom();
  // a phone's keyboard would cover the tree: the close button there, the filter on a desktop
  if (ftPhone.matches || coarse.matches) d.close.focus(); else d.q.focus();
}
/** Closes the tile; `refocus`: the focus goes back to what opened it (Esc, Back, the close button, Alt+E). */
function closeFiles(refocus) {
  if (!ft) return;
  const { opener } = ft;
  if (refocus === true) pnlNote(ft.sid, "f", 0); // (a person closed it: Esc, Back, the close button, Alt+E; Stage 5.0w)
  ft = null;
  backStack.close("files");
  const d = filesDom();
  const had = d.box.contains(document.activeElement);
  d.box.hidden = true;
  d.tree.replaceChildren();
  d.found.replaceChildren();
  d.q.value = "";
  document.body.classList.remove("files-open");
  if ((refocus === true || had) && opener && opener.isConnected && !opener.closest("[inert]") && opener.getClientRects().length) opener.focus();
}
App.overlay("files", { close: () => closeFiles(false), closeOn: { login: 65, settings: 30, "open:settings": 40 } });
/** Lists the folders the tree shows open but has not asked for, FT_TREE_PARALLEL at a time (each answer starts the next;
 *  the waiting ones show "Loading…"): many remembered open folders, or Refresh, never ask for hundreds at once. */
function ftLoad() {
  if (!ft) return;
  if (!ft.marksAt && !ft.marksBusy) ftMarks(ft);
  for (const p of treeWanted(ft.folders, ft.open)) { if (ft.treeBusy >= FT_TREE_PARALLEL) break; ftList(ft, p); }
}
async function ftList(st, path) {
  // (a refresh or the Hidden switch asks again meanwhile: only the newest answer for the folder is kept; a folder asked
  // for again after a run keeps showing what it had until the answer comes)
  const had = st.folders.get(path);
  const mark = had && had.entries ? { entries: had.entries, truncated: had.truncated, hidden: had.hidden, git: had.git, loading: true } : { loading: true };
  st.folders.set(path, mark);
  const stale = () => ft !== st || st.folders.get(path) !== mark;
  st.treeBusy++;
  let r, err;
  try { r = await api(treeUrl(st.sid, path, ftAll)); } catch (e) { err = e; } finally { st.treeBusy--; }
  if (stale()) { if (ft === st) ftLoad(); return; } // (its slot is free again: the next waiting folder)
  if (!err) st.folders.set(path, { entries: Array.isArray(r.entries) ? r.entries : [], truncated: !!r.truncated, hidden: Number(r.hidden) || 0, git: !!r.git });
  else {
    if (err.message === "unauthorized" && !err.code) return; // the login form closed the tile
    // a remembered folder that is gone (or is no folder now): forgotten, not an error row
    if (path && ["no_such_file", "not_a_folder", "outside_project"].includes(err.code)) {
      st.folders.delete(path);
      st.open.delete(path);
      writeOpenFolders(store(), st.sid, st.open);
    } else if (mark.entries) st.folders.set(path, { entries: mark.entries, truncated: mark.truncated, hidden: mark.hidden, git: mark.git }); // (a reload that failed: as it was)
    else st.folders.set(path, { error: () => requestErrorText(err.code, err.message, err.params) });
  }
  renderTree();
  ftLoad();
}
function ftRefresh() {
  if (!ft) return;
  ft.folders.clear();
  ft.listAt = 0;
  ftMarksStale();
  renderTree();
  ftLoad();
  if (ft.query) { ftLoadList(); renderFound(); }
}
/**
 * The open tree listed again in place (Stage 3.2d: a run of the session ended, or its branch changed): every folder it
 * has is asked for again (the shown ones now, FT_TREE_PARALLEL at a time; a closed one when it opens) and keeps its
 * rows until the answer comes, so the open folders, the scroll and the focus stay; the marks are asked for again.
 */
function ftReload() {
  if (!ft) return;
  for (const [p, f] of [...ft.folders]) {
    if (f.entries) ft.folders.set(p, { entries: f.entries, truncated: f.truncated, hidden: f.hidden, git: f.git, stale: true });
    else ft.folders.delete(p); // (still loading, or failed: asked for again)
  }
  ft.listAt = 0;
  ftMarksStale();
  ftLoad();
}
/** The marks are to be asked for again (now, or after the answer under way). */
function ftMarksStale() { if (ft.marksBusy) ft.marksAgain = true; else ft.marksAt = 0; }
/** The change marks of the session's folder (GET /tree/status): kept for the tree load, not asked per folder. */
async function ftMarks(st) {
  st.marksBusy = true;
  st.marksAgain = false;
  let marks = st.marks;
  try { marks = readTreeMarks(await api(treeStatusUrl(st.sid))); } catch {} // (a failure: the marks it had)
  st.marksBusy = false;
  if (ft !== st) return;
  st.marks = marks;
  st.marksAt = Date.now();
  if (st.marksAgain) ftMarks(st); // a run ended while it was asked: its files may be newer
  renderTree();
}
function ftRow(path) { return ftDom ? [...ftDom.tree.querySelectorAll(".ft-row")].find((b) => b.dataset.path === path) || null : null; }
function ftFocusRow(b) { b.focus(); } // (the tree's focusin makes it the Tab stop)
/** The texts that do not change with the folder, then the tree (or the matches). */
function renderFiles() {
  if (!ft) return;
  const d = filesDom();
  const p = projectById(currentProjectId());
  d.name.textContent = t("files.title");
  d.sub.textContent = p ? projectLabel(p) : "";
  d.box.title = "";
  for (const [b, key] of [[d.fold, "files.fold"], [d.refresh, "files.refresh"], [d.close, "files.close"]]) { b.title = t(key); b.setAttribute("aria-label", t(key)); }
  d.q.placeholder = t("files.goTo");
  d.q.setAttribute("aria-label", t("files.goTo"));
  d.all.checked = ftAll;
  d.allText.textContent = t("files.showHidden");
  d.found.setAttribute("aria-label", t("files.matches"));
  renderTree();
  renderFound();
}
function renderTree() {
  if (!ft || !ftDom) return;
  const d = ftDom, rows = treeRows(ft.folders, ft.open), marks = ft.marks;
  const had = d.tree.contains(document.activeElement), scrolled = d.tree.scrollTop;
  const entries = rows.filter((r) => r.kind === "entry");
  if (ft.reveal && entries.some((r) => r.path === ft.reveal)) ft.focus = ft.reveal;
  if (!entries.some((r) => r.path === ft.focus)) ft.focus = entries.length ? entries[0].path : null;
  // (the file viewer's opener is a row here: its row is built again below, so the viewer gives the focus back to the
  // new one when it closes — a late marks answer, a folder listed, a reload after a run, a language switch)
  const viewing = fv && fv.opener && d.tree.contains(fv.opener) ? fv.opener.dataset.path : null;
  d.tree.replaceChildren(...rows.map((r) => {
    if (r.kind !== "entry") {
      const text = r.kind === "loading" ? t("files.loading") : r.kind === "empty" ? t("files.empty") : r.kind === "more" ? t("files.more", { count: r.count }) : t("files.failed", { error: r.error() });
      const n = el("div", `ft-note${r.kind === "error" ? " err" : ""}`, text);
      n.dataset.depth = String(Math.min(r.depth, FT_DEPTH_MAX));
      return n;
    }
    const b = el("button", `ft-row ${r.dir ? "dir" : "file"}${r.ignored ? " ignored" : ""}`);
    b.type = "button";
    b.setAttribute("role", "treeitem");
    b.setAttribute("aria-level", String(r.depth + 1));
    b.dataset.path = r.path;
    b.dataset.depth = String(Math.min(r.depth, FT_DEPTH_MAX));
    if (r.dir && !r.masked) b.setAttribute("aria-expanded", String(r.open));
    // a name that holds a known secret comes masked (src/tree.ts): no path to ask for
    if (r.masked) { b.setAttribute("aria-disabled", "true"); b.title = t("viewer.maskedName"); } else b.title = r.path;
    b.tabIndex = r.path === ft.focus ? 0 : -1;
    b.append(r.dir ? icon("chevron-down", `ft-chev${r.open ? " open" : ""}`) : el("span", "ft-chev"), icon(r.link ? "link" : r.dir ? "folder" : "file", "ft-kind"), el("span", "ft-name", r.name));
    // its change, as the Changes view marks it (a nested repository is a folder with one); a folder holding one: a dot
    const st = marks && marks.files.get(r.path);
    if (st) {
      const m = el("span", `ft-st ${st === "??" ? "new" : st}`, st === "??" ? "U" : st);
      m.title = t(CHANGE_STATUS[st]);
      m.setAttribute("aria-label", m.title);
      b.append(m);
      b.classList.add("changed");
    } else if (r.dir && marks && marks.dirs.has(r.path)) {
      const dot = el("span", "ft-dot");
      dot.title = t("files.dirChanged");
      dot.setAttribute("aria-label", dot.title);
      b.append(dot);
    }
    return b;
  }));
  d.tree.scrollTop = scrolled; // (rows asked for again keep their place: a reload does not jump)
  if (viewing) { const r = ftRow(viewing); if (r) fv.opener = r; }
  const want = ft.reveal && ftRow(ft.reveal);
  if (want) { ft.reveal = null; ftFocusRow(want); want.scrollIntoView({ block: "nearest" }); }
  else if (had) { const f = ftRow(ft.focus); if (f) f.focus(); }
  syncFilesMeta();
}
function syncFilesMeta() {
  if (!ft || !ftDom) return;
  let text = "";
  if (ft.query) {
    if (!ft.list) text = ft.listFailed ? t("files.listFailed") : t("files.listing");
    else text = ft.found.length ? t("files.found", { count: ft.found.length }) : t("files.noMatch");
  } else {
    const top = ft.folders.get("");
    if (top && top.entries && top.hidden && !ftAll) text = t(top.git ? "files.hiddenGit" : "files.hidden", { count: top.hidden });
  }
  ftDom.meta.textContent = text;
  // deleted files, and changes left unmarked past the server's cap: a line that opens the Changes view (it lists them)
  const notes = ft.query ? [] : treeMarksNotes(ft.marks);
  ftDom.gone.hidden = !notes.length;
  ftDom.gone.textContent = notes.map(([key, params]) => t(key, params)).join(" · ");
  ftDom.gone.title = notes.length ? t("files.deletedOpen") : "";
}
/** A tree row clicked (or Enter / Space on it): a folder opens or closes, a file (or a link) opens in the viewer. */
function ftActivate(path) {
  const r = treeRows(ft.folders, ft.open).find((x) => x.kind === "entry" && x.path === path);
  if (!r || r.masked) return;
  ft.focus = path;
  if (r.dir) ftToggle(path, !r.open);
  else openFileViewer(path);
}
function ftToggle(path, open) {
  if (open) ft.open.add(path); else ft.open.delete(path);
  writeOpenFolders(store(), ft.sid, ft.open);
  renderTree();
  ftLoad();
}
/** The tree's keys, as in an editor's: ↑/↓, Home/End; → opens a folder (then goes into it), ← closes it or goes up. */
function ftTreeKey(e) {
  if (!ft || e.isComposing) return;
  const rows = [...ftDom.tree.querySelectorAll(".ft-row")], i = rows.indexOf(document.activeElement);
  if (i < 0) return;
  const r = rows[i], path = r.dataset.path, dir = r.hasAttribute("aria-expanded"), isOpen = r.getAttribute("aria-expanded") === "true";
  const go = (n) => { e.preventDefault(); const x = rows[Math.max(0, Math.min(rows.length - 1, n))]; if (x) ftFocusRow(x); };
  if (e.key === "ArrowDown") go(i + 1);
  else if (e.key === "ArrowUp") go(i - 1);
  else if (e.key === "Home") go(0);
  else if (e.key === "End") go(rows.length - 1);
  else if (e.key === "ArrowRight") { e.preventDefault(); if (dir && !isOpen) ftToggle(path, true); else if (dir) go(i + 1); }
  else if (e.key === "ArrowLeft") {
    e.preventDefault();
    if (dir && isOpen) { ftToggle(path, false); return; }
    const up = path.includes("/") ? ftRow(path.slice(0, path.lastIndexOf("/"))) : null;
    if (up) ftFocusRow(up);
  }
}
/** "Go to file": the typed text ranks the session's file list as the @ popup does. */
function ftQuery(q) {
  if (!ft) return;
  ft.query = q.trim() ? q.trim() : "";
  if (ft.query) ftLoadList();
  renderFound();
}
function ftLoadList() {
  const st = ft;
  if (!st || st.listLoading || (st.list && Date.now() - st.listAt < FT_LIST_RECHECK_MS)) return;
  st.listLoading = true;
  const since = st.listVersion ? `?since=${encodeURIComponent(st.listVersion)}` : "";
  api(`/api/sessions/${encodeURIComponent(st.sid)}/files${since}`).then((r) => {
    if (!r.same) { st.list = prepareFiles(Array.isArray(r.files) ? r.files : []); st.listVersion = r.version || null; }
    st.listFailed = false;
  }, () => { st.listFailed = !st.list; }).finally(() => {
    st.listLoading = false;
    st.listAt = Date.now();
    if (ft === st) renderFound();
  });
}
function renderFound() {
  if (!ft || !ftDom) return;
  const d = ftDom, on = !!ft.query;
  d.found.hidden = !on;
  d.tree.hidden = on;
  ft.found = on && ft.list ? suggestFiles(ft.list, ft.query, FT_FOUND_MAX) : [];
  d.found.replaceChildren(...ft.found.map((it, i) => {
    const o = el("button", "ft-hit");
    o.type = "button";
    o.setAttribute("role", "option");
    o.dataset.i = String(i);
    o.title = it.path;
    const name = el("span", "ft-name"), parent = el("span", "ft-parent");
    name.append(markedText(document, it.dir ? `${it.name}/` : it.name, it.nameHits));
    parent.append(markedText(document, it.parent, it.parentHits));
    o.append(icon(it.dir ? "folder" : "file", "ft-kind"), name, parent);
    return o;
  }));
  syncFilesMeta();
}
/** A match picked: a file opens in the viewer; a folder is shown open in the tree (its parents too), the filter emptied. */
function ftPick(i) {
  const it = ft && ft.found[i];
  if (!it) return;
  if (!it.dir) { openFileViewer(it.path); return; }
  const path = it.path.replace(/\/+$/, "");
  for (const p of [...treeParents(path), path]) ft.open.add(p);
  writeOpenFolders(store(), ft.sid, ft.open);
  ft.reveal = path;
  ftDom.q.value = "";
  ftQuery("");
  renderTree();
  ftLoad();
}
/** The open session's runs (Stage 3.2d, lib.d treeRunEnded): one ended (or its branch changed), the open tile lists its
 *  tree again in place. Tracked while the tile is closed too (a tile opened mid-run). */
const ftRun = {};
function ftAfterRun(state) { if (treeRunEnded(ftRun, state, current) && ft && ft.sid === current) ftReload(); }
App.on("state", ftAfterRun, 101);
// another session: its own folder (the tile stays open); the open session closed or deleted: the tile goes
App.on("sessionOpen", (id) => { if (ft && ft.sid !== id) { ft = ftState(id, ft.opener); ftDom.q.value = ""; renderFiles(); ftLoad(); } }, 65);
App.on("sessionClose", (id) => { if (ft && ft.sid === id) closeFiles(false); }, 155);
App.on("sessionForget", (id) => writeOpenFolders(store(), id, null), 50); // its remembered open folders
App.on("relocalize", renderFiles, 225); // the open tile, if any
App.on("launcher", (L) => { if (current) L.act(t("files.open"), "folder", () => { leaveSettings(); openFiles(); }, { keys: "Alt E", keywords: "files tree browse go to file" }); }, 45);
App.on("sessionMenu", (menu, s) => menu.item({ act: "files", icon: "folder", label: "files.open", hidden: s.id !== current, run: () => openFiles() }), 55); // (the open session's folder)
App.on("headMenu", (menu, p) => menu.item({ act: "files", icon: "folder", label: "files.open", hidden: !current || currentProjectId() !== p.id, run: () => openFiles() }), 17); // (when the open session is in this project)
// Alt+E (lib.d/files.js filesShortcut): opens the tile, or closes it when open; nothing behind a modal or the picker
addEventListener("keydown", (e) => {
  if ($("app").hidden || $("app").inert || pk || e.defaultPrevented) return;
  if (!filesShortcut(e, { mac: isMac, typing: isTyping(e.target), altGraph: !!(e.getModifierState && e.getModifierState("AltGraph")) })) return;
  if (ft) { e.preventDefault(); closeFiles(true); return; }
  if (!current || page === "settings") return;
  e.preventDefault();
  openFiles();
});
