"use strict";
// ---- the preview of a linked session (Stage 5.8s, D320; user's decision 2026-11-27: "Open" changed the whole screen):
// a subagent's, a team member's (app.d/subagents.js cards) or a workflow node's Open shows that session in a modal over
// the page instead of opening it. Its conversation as PiP's panel draws its own (lib.d/peek.js peekRows: pipRows' rows;
// answers through fillMarkdown, the renderer of every answer, with that session's folder for images), live while it works
// (its own aux stream, App.auxStream "peek": ?delta=2, merged into whole states), a box under it that sends that session a
// message as a person in its own composer does (POST /messages with the busy mode: steer or queue, ⌘/Ctrl+Shift+Enter
// the other; one request id per message, lib.d/send-id.js), and Go to session (the page's route: the preview and what it
// opened over close first, then the session opens, so no layer's history entry stays between them). A link opens it with
// data-peek="<id>" (data-peek-name, data-peek-kind: "subagent" | "team" | "workflow" | "session"): its plain click only (lib.d/peek.js
// plainClick); Ctrl/⌘/Shift/Alt/middle clicks and "open in a new tab" keep the link's href. Esc, Back, the backdrop and
// Close close it, the focus goes back to the link. Opened over another sheet (a board, Stage 5.8u) it is one layer more:
// that sheet stays (inert behind it) and shows again when it closes. A deleted session (or one the stream cannot open)
// says so and takes no message. The sheet's frame, layer, focus and Tab are app.js's (sheetFrame, sheetShow / sheetHide,
// focusBack, trapTab); a code block's buttons are handled here (outside #log: setFold, app.d/pip-rows.js pipCopy).
let peek = null; // while it shows: { id, label, kind, opener, under (sheets made inert behind it), h (aux handle), last (state), conn, gone, sending, err }
const peekDrafts = new Map(); // session id -> the box's unsent words (this page)

function buildPeek() {
  const { box, back, panel } = sheetFrame({ id: "peek", box: "peek", panel: "peek-panel", tag: "section", title: "peek-title", backdrop: "peek-backdrop" });
  const head = el("div", "peek-head");
  const title = el("h2", "cf-title peek-title");
  title.id = "peek-title";
  title.append(icon("sparkle"), el("span", "peek-name"));
  const state = el("span", "peek-state");
  state.id = "peek-state";
  state.hidden = true;
  const go = el("a", "btn btn-outline btn-sm peek-go");
  go.id = "peek-go";
  go.append(icon("external"), el("span", "peek-go-text"));
  const close = el("button", "icon-btn peek-close");
  close.id = "peek-close";
  close.type = "button";
  close.append(icon("x"));
  head.append(title, state, go, close);
  const log = el("div", "peek-log");
  log.id = "peek-log";
  log.tabIndex = 0; // (a long conversation scrolls from the keyboard)
  log.setAttribute("role", "log");
  const line = el("p", "peek-line");
  line.id = "peek-line";
  line.setAttribute("role", "status");
  line.hidden = true;
  const form = el("form", "peek-form");
  form.id = "peek-form";
  const text = el("textarea", "peek-text");
  text.id = "peek-text";
  text.rows = 2;
  text.setAttribute("enterkeyhint", "enter");
  const send = el("button", "send peek-send");
  send.id = "peek-send";
  send.type = "submit";
  send.append(icon("arrow-up"));
  form.append(text, send);
  panel.append(head, log, line, form);
  document.body.append(box);
  back.onclick = () => peekClose(true);
  close.onclick = () => peekClose(true);
  go.addEventListener("click", (e) => { if (peek && window.PiaynLib.plainClick(e)) { e.preventDefault(); peekGo(peek.id); } }); // (a new tab: the browser's)
  form.onsubmit = (e) => { e.preventDefault(); peekSend(false); };
  text.addEventListener("keydown", (e) => {
    // as the session's composer (Stage 4.8j): Enter is a new line, ⌘/Ctrl+Enter sends, with Shift the other of Steer and Queue
    const s = window.PiaynLib.sendKey(e, { mac: isMac, touch: coarse.matches });
    if (s) { e.preventDefault(); peekSend(s === "other"); }
  });
  text.addEventListener("input", () => { if (!peek) return; peekDrafts.set(peek.id, text.value); peekSyncForm(); window.PiaynLib.sendIdDrop(store(), peek.id); }); // (Stage 4.9d: edited words end a kept request id)
  log.addEventListener("click", (e) => {
    // a code block's buttons (lib codeBlock's markup in an answer: the main log's delegate on #log never sees these)
    const fold = e.target.closest(".cb-fold");
    if (fold) { const w = fold.closest(".codeblock"); setFold(w, w.dataset.fold !== "open", true); return; }
    const copy = e.target.closest(".cb-copy");
    if (copy) pipCopy(copy);
  });
  box.addEventListener("keydown", (e) => {
    if (!peek || e.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); peekClose(true); } // (never the main view's Esc-Esc stop)
    else if (e.key === "Tab") trapTab(e, [...panel.querySelectorAll("a[href], button, textarea, [tabindex='0']")].filter((n) => !n.disabled && n.getClientRects().length));
  });
}
buildPeek();
function labelPeek() {
  $("peek-close").setAttribute("aria-label", t("peek.close"));
  $("peek-close").title = t("peek.close");
  $("peek-go").title = t("peek.goTitle");
  $("peek-go").querySelector(".peek-go-text").textContent = t("peek.go");
  $("peek-log").setAttribute("aria-label", t("peek.log"));
  $("peek-text").setAttribute("aria-label", t("peek.textLabel"));
  $("peek-send").setAttribute("aria-label", t("peek.send"));
  $("peek-send").title = t("peek.send");
}
labelPeek();

/** Its name in the head: what the link named it (a child's name), else its listed title, else its number. */
function peekName() {
  const row = knownSessions().find((s) => s && s.id === peek.id);
  return peek.label || (row ? sessionTitle(row.title) : `#${peek.id}`);
}
/**
 * Opens the preview of session `id` (another one's while it shows: that one in its place). `label`: its name; `kind`:
 * the icon ("team": users, "workflow": activity, else a subagent's); `opener`: where the focus goes back to.
 */
function peekOpen(id, { label = "", kind = "", opener = null } = {}) {
  const sid = String(id || "");
  if (!/^\d{1,15}$/.test(sid) || sid === current) return;
  if (peek) { if (peek.id !== sid) peekSwitch(sid, label, kind); return; }
  // over another sheet (a board): that one stays, inert behind this one; else what a sheet's opening closes closes
  const box = $("peek"), under = [...document.querySelectorAll("body > .confirm:not([hidden])")].filter((b) => b !== box);
  const was = under.length ? document.activeElement : sheetOpener();
  for (const b of under) b.inert = true;
  document.body.append(box); // (after every sheet: it shows above the one it opened over)
  peek = { id: sid, label: String(label || ""), kind: String(kind || ""), opener: opener || (was && was !== document.body ? was : null), under, h: null, last: null, conn: "connecting", gone: false, sending: false, err: null };
  peekStart();
  sheetShow(box, "peek", () => peekClose(true));
  // (a phone's keyboard comes up only when asked for: there the focus is on Close)
  (desktop() ? $("peek-text") : $("peek-close")).focus();
}
/** Another session in the open preview (a link inside it): the stream, the box and the log are that one's. */
function peekSwitch(sid, label, kind) {
  if (peek.h) { const h = peek.h; peek.h = null; h.close(); }
  Object.assign(peek, { id: sid, label: String(label || ""), kind: String(kind || ""), last: null, conn: "connecting", gone: false, sending: false, err: null });
  peekStart();
}
/** The open preview's session is drawn from nothing and streamed. */
function peekStart() {
  $("peek-log").replaceChildren();
  $("peek-text").value = peekDrafts.get(peek.id) || "";
  const use = document.querySelector("#peek-title .i use");
  if (use) use.setAttribute("href", `#i-${peek.kind === "team" ? "users" : peek.kind === "workflow" ? "activity" : peek.kind === "session" ? "message" : "sparkle"}`);
  $("peek-go").href = `#${peek.id}`;
  try { peek.h = App.openAux("peek", peek.id); }
  catch (err) { peek.h = null; peek.conn = ""; peek.err = () => (err.code === "aux_full" ? t("pip.full") : t("peek.failed", { error: err.message })); }
  peekRender();
}
/** Closes it; refocus: the focus goes back to where it was opened from. Resolves once its Back has landed. */
function peekClose(refocus) {
  if (!peek) return Promise.resolve();
  const p = peek;
  peek = null;
  if (p.h) p.h.close();
  const done = backStack.close("peek");
  // (a sheet it opened over that is still there keeps #app inert)
  sheetHide($("peek"), "peek", () => { $("peek-log").replaceChildren(); $("peek-line").hidden = true; }, p.under.some((b) => !b.hidden));
  for (const b of p.under) b.inert = false;
  if (refocus) focusBack(p.opener);
  return done;
}
App.overlay("peek", { close: () => peekClose(false), closeOn: { login: 49, hashchange: 49, "open:overlay": 49, "open:launcher": 49, "open:settings": 49, settings: 59 } });
/** Go to session: the preview and the sheets under it close (the route changes), then, once their Back has landed, the session opens. */
function peekGo(id) {
  const done = backStack.close("peek");
  App.closeOverlays("hashchange");
  done.then(() => { location.hash = `#${id}`; });
}
// a link's plain click opens the preview (any other click, a new tab: its href, the browser's)
document.addEventListener("click", (e) => {
  const a = e.target.closest && e.target.closest("a[data-peek]");
  if (!a || e.defaultPrevented || !window.PiaynLib.plainClick(e) || a.dataset.peek === current) return;
  e.preventDefault();
  peekOpen(a.dataset.peek, { label: a.dataset.peekName || "", kind: a.dataset.peekKind || "", opener: a });
});

/** Its stream: a whole state each time something changed. */
function peekState(state, h) {
  if (!peek || h !== peek.h) return;
  peek.last = state;
  peekRender();
}
/** Its stream ended for good: deleted (or not found: "gone"); a logout or the login form closes the preview anyway. */
function peekClosed(h, why) {
  if (!peek || h !== peek.h) return;
  peek.h = null;
  peek.conn = "";
  if (why === "gone") peek.gone = true;
  peekRender();
}
App.auxStream("peek", { state: peekState, open: () => peekConn(""), down: () => peekConn("reconnecting"), closed: peekClosed });
function peekConn(k) { if (!peek) return; peek.conn = k; peekRender(); }

function peekMakeRow(row) {
  const n = el(row.kind === "reports" ? "details" : "div");
  peekFillRow(n, row);
  return n;
}
/** Who sent a bubble that is not the person's (lib peekMore's `from`): the parent, the team's lead or a member. */
function peekFrom(f) { return f.kind === "parent" ? t("sa.fromParent") : f.kind === "lead" ? t("team.fromLead") : t("team.from", { name: f.name || "?" }); }
/** One row: a person's bubble, a message from the parent or the team (its sender, the text as Markdown), an answer, a report batch; the rest as PiP's (pipFillRow). */
function peekFillRow(n, row) {
  if (n.dataset.kind !== row.kind) { n.replaceChildren(); n.dataset.kind = row.kind; }
  if (row.kind === "user" && row.from) {
    n.className = "tm-msg peek-from";
    const head = el("div", "tm-head");
    head.append(icon(row.from.kind === "parent" ? "sparkle" : "message"), el("span", "tm-from", peekFrom(row.from)));
    const when = timeNode(row.at);
    if (when) head.append(when);
    const body = el("div", "md tm-body");
    n.replaceChildren(head, body);
    fillMarkdown(body, row.text, peek ? peek.id : undefined);
  } else if (row.kind === "user") {
    n.className = row.queued ? "pip-msg pip-user queued" : "pip-msg pip-user";
    const kids = [];
    if (row.scheduled) kids.push(el("div", "pip-mark", t("sched.mark")));
    kids.push(el("div", "pip-bubble", row.text || (row.attachments ? t("pip.attachments", { count: row.attachments }) : "")));
    const when = row.queued ? null : timeNode(row.at);
    if (when) kids.push(when);
    if (row.queued) kids.push(el("div", "pip-mark", t(row.mode === "steer" ? "queue.metaSteer" : row.mode === "followUp" ? "queue.metaFollowUp" : "queue.metaOther")));
    n.replaceChildren(...kids);
  } else if (row.kind === "answer") {
    // (the markdown node stays in place: a streaming tick replaces only the blocks that changed, as in the main log)
    n.className = "pip-msg pip-answer";
    let body = n.firstElementChild;
    if (!body) n.append((body = el("div", "pip-md")));
    fillMarkdown(body, row.text, peek ? peek.id : undefined);
    const old = n.querySelector(":scope > .msg-time");
    if (old) old.remove();
    const when = row.live ? null : timeNode(row.at);
    if (when) n.append(when);
  } else if (row.kind === "reports") {
    n.className = "pip-report";
    n.replaceChildren(el("summary", "", `${t("sa.report", { count: row.names.length || 1 })} · ${row.names.join(", ")}`), el("div", "pip-report-text", row.text));
  } else pipFillRow(n, row);
}
/** Draws the open preview from its last state (the rows reconciled by key: an opened report stays open). */
function peekRender() {
  if (!peek) return;
  const s = peek.last, log = $("peek-log");
  $("peek-title").querySelector(".peek-name").textContent = peekName();
  const st = $("peek-state");
  const word = peek.conn === "reconnecting" ? t("status.reconnecting") : s && s.compacting ? t("status.compacting") : s && s.busy ? t("status.working") : "";
  st.hidden = !word;
  if (st.textContent !== word) st.textContent = word;
  if (s && s.busy) st.dataset.busy = "1"; else delete st.dataset.busy;
  const note = (key) => [{ kind: "note", key, text: t(`peek.${key}`), code: "", params: {} }];
  const rows = peek.gone ? note("gone") : !s ? (peek.err ? [] : note("loading")) : window.PiaynLib.peekRows(s);
  if (s && !peek.gone && !rows.length) rows.push(...note("empty"));
  const stick = atBottom(log.scrollHeight, log.scrollTop, log.clientHeight);
  const loc = I18N.locale();
  reconcile(log, rows.map((r) => r.key), rows, rows.map((r) => loc + (r.at ? msgTime(r.at) : "") + JSON.stringify(r)), peekMakeRow, peekFillRow);
  if (stick) log.scrollTop = log.scrollHeight;
  const line = $("peek-line"), err = peek.err ? peek.err() : "";
  line.hidden = !err;
  if (line.textContent !== err) line.textContent = err;
  peekSyncForm();
}
/** The box and Send: no message to a deleted session; read-only while its message is on its way; the placeholder says what a message does while it works. */
function peekSyncForm() {
  if (!peek) return;
  const text = $("peek-text"), busy = !!(peek.last && peek.last.busy);
  const had = peek.gone && !text.disabled && document.activeElement === text;
  text.disabled = peek.gone;
  if (had) $("peek-close").focus(); // (a box that goes disabled drops the focus to the page: it stays in the preview)
  text.readOnly = peek.sending;
  const name = peekName();
  const ph = busy ? t("peek.placeholderBusy", { name, mode: t(busyMode === "followUp" ? "queue.followUp" : "queue.steer") }) : t("peek.placeholder", { name });
  if (text.placeholder !== ph) text.placeholder = ph;
  $("peek-send").disabled = peek.gone || peek.sending || !text.value.trim();
  $("peek-form").toggleAttribute("data-sending", peek.sending);
}
/**
 * Sends the box's words to the previewed session, as its own composer does (app.js form onsubmit): while it works, as
 * the app's busy mode says (steer by default; `other`: the other one), one request id per message until it is taken.
 */
async function peekSend(other) {
  if (!peek || peek.sending || peek.gone) return;
  const p = peek, sid = p.id, box = $("peek-text"), value = box.value;
  if (!value.trim()) return;
  p.sending = true;
  p.err = null;
  peekRender();
  try {
    const L = window.PiaynLib;
    const body = { text: value, whenBusy: other ? L.otherMode(busyMode) : busyMode };
    body.requestId = L.sendIdFor(store(), sid, L.sendFingerprint(["messages", body.text, [], body.whenBusy]), uuid);
    await api(`/api/sessions/${sid}/messages`, { method: "POST", body: JSON.stringify(body) });
    L.sendIdDrop(store(), sid, body.requestId);
    rememberSent(store(), value);
    if (peekDrafts.get(sid) === value || !peekDrafts.has(sid)) peekDrafts.delete(sid);
    if (peek === p && box.value === value) { box.value = ""; const log = $("peek-log"); log.scrollTop = log.scrollHeight; }
  } catch (err) {
    if (peek === p && !loggedOut(err)) p.err = () => t("send.failed", { error: requestErrorText(err.code, err.message, err.params) });
  } finally {
    p.sending = false;
    if (peek === p) peekRender();
  }
}
App.on("relocalize", () => { labelPeek(); if (peek) { $("peek-log").replaceChildren(); peekRender(); } }, 309);
