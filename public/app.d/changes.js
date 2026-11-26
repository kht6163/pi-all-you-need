// ---- the Changes view (Stage 2.5a; after pi-pocket (MIT) web/diff.js DiffReview): GET /api/sessions/:id/changes
// lists the session folder's uncommitted changes (git status, +/- counts) and the files the agent edited in the session
// (byPi; piOnly: no uncommitted change, or no git at all). A row opens its diff (GET /changes/diff, parseUnifiedDiff +
// diffDom) with Revert (#confirm first; POST /changes/revert, 409 session_busy while the agent works; the agent is told
// with a transcript note); a row without a change opens the file viewer. "π only" shows the agent's files; the choice is
// remembered. #changes is a modal like #viewer (Esc / the backdrop / Close close it, Tab stays inside), opened from the
// header button (its badge: the count of changed files, fetched when a session opens and when its run ends) and the
// session ⋯ menu. #confirm and #viewer open over it (they come after it in the page).
const { changesUrl, CHANGE_STATUS, changeRows, changeCount, isBinaryDiff, changeHunks } = window.PiaynLib;
let ch = null; // { sid, data, error, loading, filter: "all" | "pi", file (a row) | null, diff, diffError, msg, opener }
const changeCounts = new Map(); // sid -> the badge's count (the newest list seen)
const changeLooks = new Map(); // sid -> the count request under way ({again}: asked again meanwhile: once more after it)
let chFilter = "all";
try { if (localStorage.getItem("piayn.changesFilter") === "pi") chFilter = "pi"; } catch {}
/** The header button: shown with a session open; its badge counts that session's changed files. */
function syncChangesBtn() {
  const b = $("changes-btn"), n = current ? changeCounts.get(current) || 0 : 0;
  b.hidden = !current;
  $("changes-count").hidden = !n;
  $("changes-count").textContent = n > 99 ? "99+" : String(n);
  const label = n ? t("changes.openCount", { count: n }) : t("changes.open");
  if (b.title !== label) { b.title = label; b.setAttribute("aria-label", label); }
}
/**
 * After a state of the open session: when it is idle and holds a tool call newer than the last idle state did, its
 * files may have changed: the badge (or the open list) is counted again. (Not on busy -> idle alone: a quick run's
 * states can all arrive idle.) changesSeen: the newest entry of the last idle state; null right after a session opens.
 * changesBusy: a busy state came since the last idle one (a session opened mid-run: its first idle state counts again).
 */
let changesSeen = null, changesBusy = false;
function syncChangesAfter(state) {
  if (state.busy) { changesBusy = true; return; }
  let top = 0, tool = 0;
  for (const it of state.items) if (typeof it.entryId === "number") { top = Math.max(top, it.entryId); if (it.type === "tool") tool = Math.max(tool, it.entryId); }
  if (changesSeen !== null ? tool > changesSeen : changesBusy) refreshChangeCount(current);
  changesSeen = top;
  changesBusy = false;
}
App.on("state", syncChangesAfter, 100);
function setChangeCount(sid, n) { changeCounts.set(sid, n); if (sid === current) syncChangesBtn(); }
/** The badge's count again (quietly: a failure leaves it as it was); the open panel's own list when it shows the session. */
function refreshChangeCount(sid) {
  if (!sid) return;
  if (ch && ch.sid === sid && !ch.file) { loadChanges(); return; }
  const under = changeLooks.get(sid);
  if (under) { under.again = true; return; } // a run that ended while the last look ran: its files may be newer
  const look = { again: false, gone: false };
  changeLooks.set(sid, look);
  api(changesUrl(sid)).then((c) => { if (!look.gone) setChangeCount(sid, changeCount(c)); }, () => {}).finally(() => {
    if (changeLooks.get(sid) === look) changeLooks.delete(sid);
    if (look.again && !look.gone) refreshChangeCount(sid);
  });
}
// (Stage 4.8f, D242) a deleted session: its look under way asks nothing again (a 404) and counts nothing; its panel closes
App.on("sessionForget", (id) => { const look = changeLooks.get(id); if (look) { look.gone = true; changeLooks.delete(id); } changeCounts.delete(id); if (ch && ch.sid === id) closeChanges(); }, 41);
App.on("sessionOpen", (id) => { if (ch && ch.sid !== id) closeChanges(); changesSeen = null; changesBusy = false; syncChangesBtn(); refreshChangeCount(id); }, 40); // another session's changes; the badge: this one's changed files
App.on("sessionClose", (id) => { changeCounts.delete(id); if (ch && ch.sid === id) closeChanges(); syncChangesBtn(); }, 160);
function openChanges(sid = current) {
  if (!sid) return;
  App.closeOverlays("open:overlay");
  const was = ch, a = document.activeElement;
  ch = { sid, data: was && was.sid === sid ? was.data : null, error: null, loading: false, filter: chFilter, file: null, diff: null, diffError: null, msg: null, opener: was ? was.opener : a && a !== document.body ? a : null };
  $("changes").hidden = false;
  backStack.open("changes", closeChanges);
  $("app").inert = true;
  renderChanges();
  $("ch-close").focus();
  loadChanges();
}
App.on("sessionMenu", (menu) => menu.item({ act: "changes", icon: "file-diff", label: "changes.open", run: (s) => openChanges(s.id) }), 50);
App.on("launcher", (L) => { if (current) L.act(t("changes.open"), "file-diff", () => { leaveSettings(); openChanges(current); }, { keywords: "diff git" }); }, 40);
async function loadChanges() {
  const st = ch;
  if (!st) return;
  st.loading = true;
  renderChanges();
  try {
    const c = await api(changesUrl(st.sid));
    setChangeCount(st.sid, changeCount(c));
    if (ch !== st) return;
    st.data = c; st.error = null;
    // the open file: its row again (its counts may have moved); gone (reverted, committed): back to the list
    if (st.file) {
      const row = changeRows(c, false).find((r) => r.path === st.file.path && !!r.noChange === !!st.file.noChange);
      if (row) st.file = row; else { st.file = null; st.diff = null; }
    }
  } catch (err) {
    if (ch !== st) return;
    if (loggedOut(err)) return; // the login form closed the panel
    st.error = () => t("changes.failed", { error: requestErrorText(err.code, err.message, err.params) });
  }
  st.loading = false;
  renderChanges();
}
function closeChanges() {
  if (!ch) return;
  const { opener } = ch;
  ch = null;
  backStack.close("changes");
  $("changes").hidden = true;
  $("ch-body").replaceChildren();
  $("app").inert = false;
  syncInert();
  focusBack(opener);
}
App.overlay("changes", { close: closeChanges, closeOn: { login: 70, hashchange: 30 } });
/** One file's diff: a row of the list (noChange rows open the file viewer instead). */
async function openChangeFile(row) {
  const st = ch;
  if (!st || !row || row.masked) return;
  if (row.noChange) { if (st.sid === current) openFileViewer(row.path); return; }
  Object.assign(st, { file: row, diff: null, diffError: null, msg: null });
  renderChanges();
  $("ch-body").scrollTop = 0;
  $("ch-body").focus();
  try {
    const d = await api(changesUrl(st.sid, row.path));
    if (ch !== st || st.file !== row) return;
    st.diff = d;
  } catch (err) {
    if (ch !== st || st.file !== row) return;
    if (loggedOut(err)) return;
    st.diffError = () => t("changes.diffFailed", { error: requestErrorText(err.code, err.message, err.params) });
  }
  renderChanges();
}
function backToChangeList() {
  if (!ch || !ch.file) return;
  const path = ch.file.path;
  Object.assign(ch, { file: null, diff: null, diffError: null, msg: null });
  renderChanges();
  const row = [...$("ch-body").querySelectorAll(".ch-row")].find((b) => b.__path === path);
  (row || $("ch-body")).focus();
}
async function revertChange() {
  const st = ch, f = st && st.file;
  if (!f || f.noChange || f.masked) return;
  const fresh = f.status === "??" || f.status === "A";
  const ok = await confirmDanger({
    title: () => t("changes.revertTitle", { path: f.path }),
    body: () => [["", t(fresh ? "changes.revertBodyNew" : "changes.revertBody")], ["cf-note", t("changes.revertNote")]],
    ok: () => t("changes.revertYes"),
    cancel: () => t("changes.revertCancel"),
  });
  if (!ok || ch !== st || st.file !== f) return;
  $("ch-revert").disabled = true;
  try {
    const r = await api(`/api/sessions/${encodeURIComponent(st.sid)}/changes/revert`, { method: "POST", body: JSON.stringify({ path: f.path }) });
    if (ch !== st) return;
    Object.assign(st, { file: null, diff: null, diffError: null, msg: { text: () => t(r.kind === "deleted" ? "changes.revertedDeleted" : "changes.reverted", { path: f.path }), ok: true } });
    loadChanges();
    $("ch-body").focus();
  } catch (err) {
    if (ch !== st) return;
    if (loggedOut(err)) return;
    st.msg = { text: () => t("changes.revertFailed", { error: requestErrorText(err.code, err.message, err.params) }), ok: false };
    renderChanges();
  } finally { $("ch-revert").disabled = false; }
}
/** A file's +/- counts (none: binary or not counted). */
function changeNums(f) {
  const n = el("span", "ch-n");
  if (typeof f.added !== "number") { n.classList.add("none"); n.textContent = f.noChange ? t("changes.noChange") : ""; return n; }
  n.append(el("span", "a", `+${f.added}`), el("span", "d", `−${f.removed}`));
  return n;
}
function changeListBody(st) {
  const c = st.data;
  if (!c) return [];
  const rows = changeRows(c, st.filter === "pi");
  const notes = [];
  if (!c.git) notes.push(el("p", "fv-note", t("changes.notGit")));
  else if (c.noCommits) notes.push(el("p", "fv-note", t("changes.noCommits")));
  if (!rows.length) return [...notes, el("p", "fv-note", t(st.filter === "pi" || !c.git ? "changes.nonePi" : "changes.none"))];
  const ul = el("ul", "ch-list");
  for (const f of rows) {
    const b = el("button", "ch-row");
    b.type = "button";
    b.__path = f.path;
    b.__row = f;
    const cls = f.status ? (f.status === "??" ? "new" : f.status) : "none";
    const mark = el("span", `ch-st ${cls}`, f.status ? (f.status === "??" ? "U" : f.status) : "·");
    mark.title = f.status ? t(CHANGE_STATUS[f.status]) : t("changes.noChange");
    mark.setAttribute("aria-label", mark.title);
    const path = el("span", "ch-path", f.from ? `${f.from} → ${f.path}` : f.path);
    b.append(mark, path);
    if (f.byPi) { const pi = el("span", "ch-pi", "π"); pi.title = t("changes.byPi"); pi.setAttribute("aria-label", pi.title); b.append(pi); }
    b.append(changeNums(f));
    // a path that holds a known secret comes masked: it cannot be asked for
    if (f.masked) { b.disabled = true; b.title = t("changes.masked"); }
    // a file without a change opens in the viewer, which shows the current session's files only
    else if (f.noChange && st.sid !== current) { b.disabled = true; b.title = t("changes.otherSession"); }
    const li = el("li");
    li.append(b);
    ul.append(li);
  }
  return c.more ? [...notes, ul, el("p", "fv-note", t("changes.more", { count: c.more }))] : [...notes, ul];
}
function changeFileBody(st) {
  if (st.diffError) return [el("p", "fv-error", st.diffError())];
  const d = st.diff;
  if (!d) return [];
  if (isBinaryDiff(d.diff)) return [el("p", "fv-note", t("changes.binary"))];
  const hunks = changeHunks(d.diff);
  if (!hunks.some((h) => h.lines.some((l) => l.t !== "meta"))) return [...(hunks.length ? [diffDom(document, hunks)] : []), el("p", "fv-note", t("changes.noDiff"))];
  const out = [diffDom(document, hunks)];
  if (d.truncated) out.push(el("p", "fv-note", t("changes.truncated")));
  return out;
}
function renderChanges() {
  const st = ch;
  if (!st) return;
  const f = st.file;
  $("ch-title").textContent = f ? f.path : t("changes.title");
  $("ch-title").title = f ? (f.from ? `${f.from} → ${f.path}` : f.path) : "";
  $("ch-back").hidden = !f;
  $("ch-filter").hidden = !!f;
  for (const b of $("ch-filter").querySelectorAll(".seg-btn")) {
    const on = b.dataset.filter === st.filter;
    b.setAttribute("aria-checked", String(on));
    b.tabIndex = on ? 0 : -1;
  }
  $("ch-open").hidden = !f || f.status === "D" || st.sid !== current;
  // the server refuses a renamed file and a merge conflict (not_revertible): no button that can only fail
  $("ch-revert").hidden = !f || !!f.noChange || !!f.masked || f.status === "R" || !!f.conflict;
  const c = st.data;
  let meta = "";
  if (st.msg) meta = st.msg.text();
  else if (f) meta = [t(CHANGE_STATUS[f.status] || "changes.status.M"), typeof f.added === "number" ? `+${f.added} −${f.removed}` : "", f.from ? t("changes.renamedFrom", { path: f.from }) : "", f.conflict ? t("deny.conflict") : ""].filter(Boolean).join(" · ");
  else if (st.loading && !c) meta = t("changes.loading");
  else if (c) meta = c.git ? t("changes.count", { count: c.files.length + (Number(c.more) || 0) }) : t("changes.countPi", { count: c.piOnly.length });
  $("ch-meta").textContent = meta;
  $("ch-meta").classList.toggle("ch-ok", !!(st.msg && st.msg.ok));
  $("ch-meta").classList.toggle("ch-err", !!(st.msg && !st.msg.ok));
  const body = f ? (st.diff || st.diffError ? changeFileBody(st) : [el("p", "fv-note", t("changes.loading"))])
    : st.error ? [el("p", "fv-error", st.error())] : changeListBody(st);
  $("ch-body").replaceChildren(...body);
}
App.on("relocalize", () => { renderChanges(); syncChangesBtn(); }, 230); // the Changes view, if open, and the header button's label
$("changes-btn").onclick = () => openChanges();
$("ch-close").onclick = () => closeChanges();
$("ch-backdrop").onclick = () => closeChanges();
$("ch-back").onclick = () => backToChangeList();
$("ch-refresh").onclick = () => { if (!ch) return; ch.msg = null; if (ch.file) { const row = ch.file; ch.file = null; loadChanges().then(() => { if (ch && !ch.file) { const again = changeRows(ch.data, false).find((r) => r.path === row.path && !r.noChange); if (again) openChangeFile(again); } }); } else loadChanges(); };
$("ch-revert").onclick = () => revertChange();
$("ch-open").onclick = () => { if (ch && ch.file && ch.sid === current) openFileViewer(ch.file.path); };
$("ch-filter").addEventListener("click", (e) => {
  const b = e.target.closest(".seg-btn");
  if (!b || !ch) return;
  ch.filter = chFilter = b.dataset.filter === "pi" ? "pi" : "all";
  try { localStorage.setItem("piayn.changesFilter", chFilter); } catch {}
  ch.msg = null;
  renderChanges();
  b.focus();
});
$("ch-filter").addEventListener("keydown", (e) => {
  if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
  e.preventDefault();
  const other = [...$("ch-filter").querySelectorAll(".seg-btn")].find((b) => b.getAttribute("aria-checked") !== "true");
  if (other) other.click();
});
$("ch-body").addEventListener("click", (e) => {
  const b = e.target.closest(".ch-row");
  if (b && !b.disabled) openChangeFile(b.__row);
});
$("changes").addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); closeChanges(); }
  else if (e.key === "Backspace" && ch && ch.file && !/^(INPUT|TEXTAREA)$/.test(e.target.tagName)) { e.preventDefault(); backToChangeList(); }
  else if (e.key === "Tab") cycleTab(e, [...$("ch-panel").querySelectorAll("button, a[href], input, select, textarea, [tabindex]")].filter((x) => !x.disabled && !x.closest("[hidden]") && x.tabIndex >= 0 && x.getClientRects().length));
});
