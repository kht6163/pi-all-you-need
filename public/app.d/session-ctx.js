// ---- a session row's right-click / long-press menu (Stage 4.1f, D194; after pi-pocket (MIT) 0.27.0 #193 9148c4a /
// ab336ff: web/sheets/session.js places the row's actions at the pointer, a finger's long press shows the same items).
// A right-click on a sidebar row opens the session menu (#session-menu, the row's ⋯ menu: the same entries) at the
// pointer (placeMenu's point, m.__at); Shift+right-click keeps the browser's own menu, and so does a right-click in the
// row's rename box. A finger (or pen) held still on a row for ROW_PRESS_MS opens it there too and the tap that ends
// the press does not open the session. The context-menu key or Shift+F10 on a focused row opens it under the row.
// Its opener stays the row's ⋯ (Esc / Tab give it the focus back, as for the ⋯ itself).
// The menu's own entries here: Copy link (the session's #id address in this app), Copy folder path (GET
// /api/sessions/<id>/folder: its worktree or folder, else the project's root; asked when the menu opens, so the copy
// runs in the click), Mark unread / Mark read (this browser: lib.js readUnread / markUnread, app.js `marked`; cleared
// when the session is opened).
const ROW_PRESS_MS = 500, ROW_PRESS_SLOP = 8;
let ctxQuiet = false; // a long press or a key opened it: the contextmenu event the same gesture may raise stays quiet (the next pointer down ends it)
const ctxFolders = new Map(); // session id -> the promise of its folder path (asked when its menu opened)

/** Opens the session menu for row `row` (session `s`) at the point x, y (`quiet`: a long press or a key, whose own
 * contextmenu event, if the browser raises one, only stays quiet). */
function ctxOpen(s, row, x, y, quiet) {
  // (a list refresh may have drawn the rows again under a held finger: the session's row now)
  if (!row.isConnected) row = [...$("sessions").querySelectorAll(":scope > .s-row")].find((r) => r.dataset.id === s.id) || row;
  const more = row.querySelector(".s-more");
  if (!more || !row.isConnected) return;
  ctxQuiet = !!quiet;
  openMenu(s, more, { x: Math.round(x), y: Math.round(y) });
}
/** The row's handlers (hook sessionRow): right-click, a long press, the context-menu key. */
function ctxRow(s, line, row) {
  let press = null;
  const cancel = () => { if (press) { clearTimeout(press.timer); press = null; } };
  row.addEventListener("contextmenu", (e) => {
    if (e.shiftKey || (e.target.closest && e.target.closest("input, textarea"))) return; // the browser's own menu
    e.preventDefault();
    cancel(); // (a browser that raises it for a held finger before ROW_PRESS_MS: opened here, not again)
    if (ctxQuiet) { ctxQuiet = false; return; } // (the long press or the key that raised it opened the menu)
    ctxOpen(s, row, e.clientX, e.clientY);
  });
  row.addEventListener("keydown", (e) => {
    if (!(e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) || !e.target.closest || !e.target.closest("a.session")) return;
    e.preventDefault();
    const r = e.target.getBoundingClientRect();
    ctxOpen(s, row, r.left + Math.min(24, r.width / 2), r.bottom, true);
  });
  row.addEventListener("pointerdown", (e) => {
    cancel();
    delete row.dataset.pressed; // (a press that ended without a click: this tap is a new one)
    if ((e.pointerType !== "touch" && e.pointerType !== "pen") || !e.isPrimary || (e.target.closest && e.target.closest("input, textarea, .s-more"))) return;
    const x = e.clientX, y = e.clientY;
    press = { x, y, timer: setTimeout(() => { press = null; row.dataset.pressed = "1"; ctxOpen(s, row, x, y, true); }, ROW_PRESS_MS) };
  });
  row.addEventListener("pointermove", (e) => { if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > ROW_PRESS_SLOP) cancel(); });
  row.addEventListener("pointerup", cancel);
  row.addEventListener("pointercancel", cancel);
  // the tap that ends a long press does not open the session (capture: before the link's own click)
  row.addEventListener("click", (e) => {
    if (row.dataset.pressed !== "1") return;
    delete row.dataset.pressed;
    e.preventDefault();
    e.stopPropagation();
  }, true);
}
App.on("sessionRow", ctxRow, 19);
addEventListener("pointerdown", () => { ctxQuiet = false; }, true);

/** The session's address in this app (the page's own, with its #id). */
const ctxLink = (s) => `${location.origin}${location.pathname}#${s.id}`;
/** Copy `text` and say so (or why not). */
async function ctxCopy(text, done) {
  let ok = false;
  try { ok = await copyText(text); } catch { ok = false; }
  notice(() => ok ? t(done) : t("sessions.copyFailed", { error: t("code.copyFailed") }), ok ? "info" : undefined);
}
/** The session's folder path (asked once per menu opening; a failure is asked again next time). */
function ctxFolder(id) {
  let p = ctxFolders.get(id);
  if (!p) {
    p = api(`/api/sessions/${id}/folder`).then((r) => (typeof r.path === "string" ? r.path : ""));
    p.catch(() => ctxFolders.delete(id));
    ctxFolders.set(id, p);
  }
  return p;
}
async function ctxCopyFolder(s) {
  let path;
  try { path = await ctxFolder(s.id); } catch (err) { notice(() => t("sessions.copyFailed", { error: requestErrorText(err.code, err.message, err.params) })); return; }
  if (!path) { notice(() => t("sessions.copyFailed", { error: t("code.copyFailed") })); return; }
  await ctxCopy(path, "sessions.pathCopied");
}
/** Unread now (a finished run not seen, or marked by hand): the menu offers Mark read. rowStatus, not rowMark (Stage
 * 4.6e, D216): the marks are about the session's own answer, which its linked sessions at work do not change. */
const ctxUnread = (s) => rowStatus(knownSessions().find((r) => r.id === s.id) || s, seen, since, marked) === "unread";
/** Mark session `s` unread (by hand) or read (its last run seen and the hand mark gone). */
function ctxSetUnread(s, on) {
  if (on) markUnread(store(), marked, s.id, true);
  else {
    markUnread(store(), marked, s.id, false);
    const r = knownSessions().find((x) => x.id === s.id);
    if (r && typeof r.endedAt === "number") markSeen(store(), seen, s.id, r.endedAt);
  }
  syncRowStates();
  if (sideView === "priority") renderSessions(); // (Stage 4.6e) the row moves to or from Ready to read now, not at the next event
}
App.on("sessionMenu", (menu, s) => menu.item({ act: "unread", icon: ctxUnread(s) ? "eye" : "eye-off", text: t(ctxUnread(s) ? "menu.markRead" : "menu.markUnread"), hidden: !!s.rowless, run: (s) => ctxSetUnread(s, !ctxUnread(s)) }), 19); // (a card's ⋯ — no list row — has none)
App.on("sessionMenu", (menu) => menu.item({ act: "copy-link", icon: "link", label: "menu.copyLink", run: (s) => ctxCopy(ctxLink(s), "sessions.linkCopied") }), 49);
App.on("sessionMenu", (menu, s) => { ctxFolders.delete(s.id); ctxFolder(s.id).catch(() => {}); menu.item({ act: "copy-path", icon: "copy", label: "menu.copyPath", run: (s) => ctxCopyFolder(s) }); }, 59); // (asked now: the copy runs in the click)
/** Opening a session reads it: its hand mark goes (the session opened from another tab: that tab's mark stays until it opens it). */
App.on("sessionOpen", (id) => { if (markUnread(store(), marked, id, false)) syncRowStates(); }, 197);
