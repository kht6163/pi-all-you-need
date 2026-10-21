// ---- the PiP panel (Stage 3.3i, D99; after pi-pocket (MIT) web/pip.js and web/pip-window.js). PiP (Stage 3.3h,
// src/pip.ts, docs/pip.md) is one session on the server, the owner's assistant over every session; this panel is its
// only UI. It streams PiP's session beside the open one on an auxiliary stream (App.auxStream "pip", lib.d/aux-streams.js:
// its states reach only pipStreamState, never render or the "state" hook) and draws its own short view of them (lib.d
// pipRows: bubbles, answers as markdown with #12 session links, one line per run of tool calls, PiP's reports folded).
// Wide screens: a floating window in the bottom-right corner that stays while sessions change (no history entry); below
// 900px a bottom sheet over a scrim, closed by Back. Opened by the header button (#pip-btn: a dot while PiP works or
// has an unread answer), Alt+A (again: closes), the launcher, a session's ⋯ "Ask PiP about this" (its #id in PiP's box)
// and "/pip <text>" (opens it and sends the text). Esc and file drops inside it stay in it (the main Esc-Esc stop and
// the main composer's drop never see them). The "pip" switch off: the button and the panel go. PiP is never shown as
// a page: #<PiP's id> opens the panel instead (pipRoute; pipNotAPage after a reload on it). Messages PiP sent to a
// session show "via PiP" above their bubble in the main log (the userCard hook). The window's size (Stage 3.4n, D110):
// a grip in its top-left corner, dragged or moved by the arrow keys, in 40 px steps that <body>'s data-pip-w / data-pip-h
// carry to css.d/pip.css (no inline style: the CSP), remembered per browser (localStorage piayn.pip.size); the sheet
// never takes it.
const { pipRows, pipRefs, pipUnread, pipInfo, pipSwitch, pipShortcut, pipToolKey, PIP_SIZE, pipSizeRead, pipSizeStep, pipSizeKey } = window.PiaynLib;
/** Waits this long after a `gone` before making a new PiP again (no loop if a new one goes at once). */
const PIP_REMAKE_MS = 5000;
// what the server said about PiP (GET /api/pip, the `extensions` and `sessions` events): { enabled, id, busy, endedAt? }
let pipNow = { enabled: false, id: null, busy: false };
let pipDom = null; // the panel's nodes, made on first open (pipBuild)
let pipShown = null; // while the panel shows: { opener, sheet (the bottom-sheet form, below 900px) }
let pipSource = null; // its auxiliary stream's handle while open (App.openAux)
let pipLast = null; // the last state PiP's stream sent
let pipConn = ""; // "" or "reconnecting" (the stream is down)
let pipErr = null; // the panel's error line: a function giving its text, or null
let pipSeq = 0, pipSending = false, pipRemadeAt = 0;
const pipStore = (kind) => { try { return kind === "session" ? sessionStorage : localStorage; } catch { return null; } };
const pipGet = (kind, key) => { try { return pipStore(kind)?.getItem(key) ?? null; } catch { return null; } };
const pipPut = (kind, key, v) => { try { const s = pipStore(kind); if (!s) return; if (v === null) s.removeItem(key); else s.setItem(key, v); } catch {} };
/** PiP's id as this browser last knew it (null: none), for the load's route check below. */
const pipRemember = (id) => pipPut("local", "piayn.pip.id", id || null);
// the window's size: the step on each axis (lib.d PIP_SIZE), on <body> from the load on (before the first open)
let pipSize = pipSizeRead(pipGet("local", "piayn.pip.size"));
let pipDrag = null; // while the grip is dragged: { id (the pointer), x, y, w, h (the step's px at the start), moved }
/** <body>'s data-pip-w / data-pip-h follow pipSize (none at the default: pip.css's own 400 x 600). */
function pipApplySize() {
  const b = document.body.dataset;
  if (pipSize.w === PIP_SIZE.w.def) delete b.pipW; else b.pipW = String(pipSize.w);
  if (pipSize.h === PIP_SIZE.h.def) delete b.pipH; else b.pipH = String(pipSize.h);
}
pipApplySize();
/** Remembers the size in this browser (the default: the key goes). */
function pipSaveSize() {
  const def = pipSize.w === PIP_SIZE.w.def && pipSize.h === PIP_SIZE.h.def;
  pipPut("local", "piayn.pip.size", def ? null : JSON.stringify({ w: pipSize.w, h: pipSize.h }));
}
/** A new size (steps); true when it changed. */
function pipSetSize(next) {
  if (next.w === pipSize.w && next.h === pipSize.h) return false;
  pipSize = { w: next.w, h: next.h };
  pipApplySize();
  return true;
}
/** The grip pressed: a drag from the current steps' px (never the drawn rect: --pip-max may clamp it). */
function pipGripDown(e) {
  if (e.button !== 0 || !pipShown || pipShown.sheet) return;
  e.preventDefault();
  pipGripStop();
  const g = e.currentTarget;
  pipDrag = { id: e.pointerId, x: e.clientX, y: e.clientY, w: PIP_SIZE.w.min + pipSize.w * PIP_SIZE.w.step, h: PIP_SIZE.h.min + pipSize.h * PIP_SIZE.h.step, moved: false };
  try { g.setPointerCapture(e.pointerId); } catch {}
  document.body.classList.add("pip-resizing");
  g.focus();
}
/** Dragging: left / up = wider / taller (the window sits in the bottom-right corner). */
function pipGripMove(e) {
  if (!pipDrag || e.pointerId !== pipDrag.id) return;
  const next = { w: pipSizeStep("w", pipDrag.w + (pipDrag.x - e.clientX)), h: pipSizeStep("h", pipDrag.h + (pipDrag.y - e.clientY)) };
  if (pipSetSize(next)) pipDrag.moved = true;
}
/** The drag ends (the button up, a cancel, the capture lost, the window resized, the panel closed): saved if it moved. */
function pipGripStop() {
  if (!pipDrag) return;
  const { id, moved } = pipDrag;
  pipDrag = null;
  document.body.classList.remove("pip-resizing");
  if (pipDom) { try { if (pipDom.grip.hasPointerCapture(id)) pipDom.grip.releasePointerCapture(id); } catch {} }
  if (moved) pipSaveSize();
}
addEventListener("resize", pipGripStop);
/** The grip's keys (lib.d pipSizeKey): arrows one step, Home the default. Esc goes on to the panel (closes it). */
function pipGripKey(e) {
  const k = pipSizeKey(e, pipSize);
  if (!k) return;
  e.preventDefault();
  if (pipSetSize(k === "reset" ? { w: PIP_SIZE.w.def, h: PIP_SIZE.h.def } : k)) pipSaveSize();
}
/** A double click on the grip: the default size again. */
function pipGripReset() {
  pipGripStop();
  if (pipSetSize({ w: PIP_SIZE.w.def, h: PIP_SIZE.h.def })) pipSaveSize();
}
// A load on #<PiP's id> (a reload on it, a bookmark): PiP is not a page. This runs before boot reads the route (boot is a
// microtask queued by app.js; the fragments' top level comes first), so the address drops it here (syncHash: nothing is
// open yet) and the panel opens once GET /api/pip has answered (pipSync, as after a reload with the panel open): no
// session view and none of its project requests (GET /changes: 409) start for PiP. A browser that has not seen PiP's id
// yet: pipNotAPage closes the view after the fact.
if (pipGet("local", "piayn.pip.id") && location.hash === `#${pipGet("local", "piayn.pip.id")}`) { pipPut("session", "piayn.pip.open", "1"); syncHash(); }
/** PiP's answers this browser has seen: its endedAt when the panel last showed it. */
function pipSeeNow() {
  if (pipShown && !document.hidden && typeof pipNow.endedAt === "number") pipPut("local", "piayn.pip.seen", String(pipNow.endedAt));
}
/** The header's PiP button (made once, before the status pill): hidden while the switch is off. */
function pipButton() {
  let b = $("pip-btn");
  if (b) return b;
  b = el("button", "icon-btn pip-btn");
  b.id = "pip-btn";
  b.type = "button";
  b.hidden = true;
  b.setAttribute("aria-haspopup", "dialog");
  b.setAttribute("aria-controls", "pip");
  b.append(icon("message"), el("span", "pip-dot"));
  b.onclick = () => togglePip();
  const pill = document.querySelector(".topbar .status-pill");
  pill.parentNode.insertBefore(b, pill);
  return b;
}
/** The button follows the switch, the panel and PiP's work: data-state busy / unread (its dot), its label. */
function pipSyncButton() {
  const b = pipButton(), open = !!pipShown;
  b.hidden = !pipNow.enabled;
  const st = pipNow.busy ? "busy" : pipUnread(pipNow, pipGet("local", "piayn.pip.seen"), open) ? "unread" : "";
  if (st) b.dataset.state = st; else delete b.dataset.state;
  b.setAttribute("aria-expanded", String(open));
  const label = t(open ? "pip.close" : "pip.open") + (st ? ` · ${t(st === "busy" ? "pip.working" : "pip.unread")}` : "");
  b.title = label;
  b.setAttribute("aria-label", label);
}
/** GET /api/pip: whether PiP is on and, once it exists, its id (a stream opened or came back: events may be missed). */
async function pipSync() {
  let r;
  try { r = pipInfo(await api("/api/pip")); } catch { return; }
  const was = pipNow.id;
  pipNow = r; // (no id: none yet, or deleted elsewhere; an open in flight is pipConnect's, guarded by pipSeq)
  pipRemember(pipNow.id);
  if (pipNow.id) unknownBusy.add(pipNow.id); // (its busy id is in no list: never a list refresh for it)
  if (was && pipNow.id !== was) pipLast = null;
  if (!pipNow.enabled) { closePip(false); pipPut("session", "piayn.pip.open", null); }
  else if (!pipShown && pipGet("session", "piayn.pip.open") === "1") openPip({ focus: false }); // (a reload keeps it open)
  else if (pipShown && pipNow.id !== was) { pipRender(); pipConnect(); } // (another PiP meanwhile: its stream)
  pipSyncButton();
  pipNotAPage(current);
}
App.onSse("open", () => { pipSync(); }, { stream: "both", order: 94 }); // a stream (re)opened (the first one after a load too)
/** `event: extensions`: the "pip" switch turned off hides the button and closes the panel; on shows the button. */
function onPipSwitch(ev) {
  let on;
  try { on = pipSwitch(JSON.parse(ev.data)); } catch { return; }
  if (on === undefined || on === pipNow.enabled) return;
  pipNow = { ...pipNow, enabled: on };
  if (!on) { closePip(false); pipPut("session", "piayn.pip.open", null); }
  pipSyncButton();
}
App.onSse("extensions", onPipSwitch, { stream: "both", order: 104 }); // the "pip" switch (Stage 3.3i)
/** `event: sessions`: PiP works / its last run's end, for the button's dot while the panel is closed. */
function onPipActivity(ev) {
  if (!pipNow.id) return;
  let a;
  try { a = JSON.parse(ev.data); } catch { return; }
  const busy = Array.isArray(a.busy) && a.busy.map(String).includes(pipNow.id);
  const at = a.ended && typeof a.ended[pipNow.id] === "number" ? a.ended[pipNow.id] : undefined;
  pipNow = { ...pipNow, busy, ...(at !== undefined && !(pipNow.endedAt >= at) ? { endedAt: at } : {}) };
  pipSeeNow();
  pipSyncButton();
}
App.onSse("sessions", onPipActivity, { stream: "both", order: 114 }); // PiP's busy / ended (Stage 3.3i)
/** The panel (made once): inside #app (a modal's #app.inert covers it), its scrim beside it for the sheet form. */
function pipBuild() {
  if (pipDom) return pipDom;
  const box = el("aside", "pip");
  box.id = "pip";
  box.hidden = true;
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-labelledby", "pip-title");
  const scrim = el("div", "pip-scrim");
  scrim.id = "pip-scrim";
  scrim.hidden = true;
  const head = el("div", "pip-head"), title = el("h2", "pip-title"), state = el("span", "pip-state");
  title.id = "pip-title";
  state.id = "pip-state";
  state.setAttribute("aria-live", "polite");
  const btn = (id, ic) => { const b = el("button", "icon-btn"); b.type = "button"; b.id = id; b.append(icon(ic)); return b; };
  const fresh = btn("pip-fresh", "rotate-ccw"), close = btn("pip-close", "x");
  head.append(icon("message", "pip-icon"), title, state, fresh, close);
  const log = el("div", "pip-log");
  log.id = "pip-log";
  log.setAttribute("role", "log");
  const err = el("div", "pip-err");
  err.id = "pip-err";
  err.setAttribute("role", "alert");
  err.hidden = true;
  const form = el("form", "pip-form"), text = el("textarea", "pip-text");
  form.id = "pip-form";
  text.id = "pip-text";
  text.rows = 1;
  text.maxLength = 100000;
  text.setAttribute("enterkeyhint", "send");
  const stop = btn("pip-stop", "circle-stop"), send = btn("pip-send", "arrow-up");
  stop.hidden = true;
  send.type = "submit";
  send.classList.add("pip-send");
  form.append(text, stop, send);
  const grip = el("button", "pip-grip");
  grip.id = "pip-grip";
  grip.type = "button";
  box.append(head, log, err, form, grip);
  $("app").append(scrim, box);
  pipDom = { box, scrim, title, state, fresh, close, log, err, form, text, stop, send, grip };
  text.value = pipGet("local", "piayn.pip.draft") || "";
  close.onclick = () => closePip(true);
  scrim.onclick = () => closePip(true);
  fresh.onclick = () => pipFresh();
  grip.addEventListener("pointerdown", pipGripDown);
  grip.addEventListener("pointermove", pipGripMove);
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) grip.addEventListener(type, pipGripStop);
  grip.addEventListener("keydown", pipGripKey);
  grip.addEventListener("dblclick", pipGripReset);
  stop.onclick = () => pipStop();
  form.onsubmit = (e) => { e.preventDefault(); pipSend(); };
  text.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); pipSend(); }
  });
  text.addEventListener("input", () => { pipPut("local", "piayn.pip.draft", text.value || null); pipSyncForm(); });
  log.addEventListener("click", (e) => {
    const sug = e.target.closest(".pip-suggest");
    if (sug) { text.value = sug.dataset.text || ""; pipPut("local", "piayn.pip.draft", text.value); pipSyncForm(); text.focus(); return; }
    // a code block's buttons (lib codeBlock's markup in an answer: the main log's delegate on #log never sees these)
    const fold = e.target.closest(".cb-fold");
    if (fold) { const w = fold.closest(".codeblock"); setFold(w, w.dataset.fold !== "open", true); return; }
    const copy = e.target.closest(".cb-copy");
    if (copy) { pipCopy(copy); return; }
    const a = e.target.closest("a.pip-ref");
    if (!a || !pipShown || !pipShown.sheet) return; // (the window stays: the link opens the session beside it)
    e.preventDefault();
    const id = a.dataset.sid;
    closePip(false).then(() => { location.hash = `#${id}`; }); // (after the sheet's Back has landed)
  });
  // Esc closes it (and never counts as the main view's Esc-Esc stop); the sheet keeps Tab inside it
  box.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); e.stopPropagation(); closePip(true); }
    else if (e.key === "Tab" && pipShown && pipShown.sheet) {
      const f = [...box.querySelectorAll("button, textarea, a[href], summary")].filter((x) => !x.disabled && x.tabIndex >= 0 && !x.closest("[hidden]") && x.getClientRects().length);
      if (!f.length) return;
      const i = f.indexOf(document.activeElement);
      e.preventDefault();
      f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
    }
  });
  // a file dropped on the panel is not for the main composer (PiP takes no attachments: it has no project)
  for (const type of ["dragover", "drop"]) box.addEventListener(type, (e) => { e.preventDefault(); e.stopPropagation(); if (e.dataTransfer) e.dataTransfer.dropEffect = "none"; $("form").classList.remove("dragover"); });
  pipTexts();
  return pipDom;
}
/** A code block's Copy in the panel: its source copied, the label says so for a moment (as in the main log). */
async function pipCopy(b) {
  const w = b.closest(".codeblock");
  const ok = await copyText(typeof w.__code === "string" ? w.__code : w.querySelector("pre code").textContent);
  const label = b.querySelector("span");
  b.replaceChildren(icon(ok ? "check" : "alert"), label);
  label.textContent = t(ok ? "code.copied" : "code.copyFailed");
  clearTimeout(b.__t);
  b.__t = setTimeout(() => { b.replaceChildren(icon("copy"), label); label.textContent = t("code.copy"); }, 1500);
}
/** The panel's fixed texts (again on a language switch). */
function pipTexts() {
  if (!pipDom) return;
  const d = pipDom, label = (b, key) => { b.title = t(key); b.setAttribute("aria-label", t(key)); };
  d.title.textContent = t("pip.title");
  label(d.fresh, "pip.fresh");
  label(d.close, "pip.close");
  label(d.grip, "pip.resize");
  label(d.stop, "pip.stop");
  label(d.send, "pip.send");
  d.text.placeholder = t("pip.ask");
  d.text.setAttribute("aria-label", t("pip.ask"));
}
/** Opens the panel (the switch on); already open: the focus goes to its box. `focus: false` for a reload's reopening. */
async function openPip({ focus = true } = {}) {
  if (!pipNow.enabled) return;
  const d = pipBuild();
  if (pipShown) { if (focus) d.text.focus(); return; }
  const a = document.activeElement, sheet = mobile.matches;
  pipShown = { opener: a && a !== document.body && !d.box.contains(a) ? a : null, sheet };
  d.box.dataset.form = sheet ? "sheet" : "window";
  document.body.classList.toggle("pip-window", !sheet); // (the main column keeps its composer clear of it: pip.css)
  d.box.setAttribute("aria-modal", String(sheet));
  d.box.hidden = false;
  d.scrim.hidden = !sheet;
  if (sheet && document.body.classList.contains("drawer-open")) setDrawer(false); // (a row's ⋯ in the drawer opened it)
  if (sheet) backStack.open("pip", () => closePip(true));
  pipPut("session", "piayn.pip.open", "1");
  pipSeeNow();
  pipSetErr(null);
  pipSyncButton();
  pipRender();
  if (focus) (sheet && coarse.matches ? d.close : d.text).focus(); // (a phone's keyboard would cover the panel)
  await pipConnect();
}
/** Makes sure PiP exists (POST /api/pip/open) and its stream is open, while the panel shows. */
async function pipConnect() {
  const seq = ++pipSeq;
  let id = pipNow.id;
  if (!id) {
    try { id = (await api("/api/pip/open", { method: "POST", body: "{}" })).id; }
    catch (err) {
      if (seq !== pipSeq || !pipShown) return;
      if (err.code === "pip_off") { pipNow = { ...pipNow, enabled: false }; closePip(false); pipSyncButton(); return; }
      if (err.message !== "unauthorized" || err.code) pipSetErr(() => requestErrorText(err.code, err.message, err.params));
      return;
    }
    if (seq !== pipSeq || !pipShown) return;
    pipNow = { ...pipNow, id: String(id) };
    pipRemember(pipNow.id);
    unknownBusy.add(pipNow.id);
  }
  if (pipSource && pipSource.id === pipNow.id) return;
  if (pipSource) pipSource.close();
  try { pipSource = App.openAux("pip", pipNow.id); }
  catch (err) { pipSource = null; pipSetErr(() => t(err.code === "aux_full" ? "pip.full" : "pip.failed", { error: err.message })); }
}
/** Closes the panel; `refocus`: the focus goes back to what opened it. Resolves once the sheet's Back has landed. */
function closePip(refocus) {
  if (!pipShown) return Promise.resolve();
  const { opener } = pipShown;
  pipShown = null;
  pipGripStop();
  pipSeq++; // (an open request in flight opens nothing now)
  if (pipSource) { const s = pipSource; pipSource = null; s.close(); }
  const d = pipBuild(), had = d.box.contains(document.activeElement);
  d.box.hidden = true;
  d.scrim.hidden = true;
  document.body.classList.remove("pip-window");
  pipPut("session", "piayn.pip.open", null);
  pipConn = "";
  const done = backStack.close("pip");
  pipSyncButton();
  if ((refocus === true || had) && opener && opener.isConnected && !opener.closest("[inert]") && opener.getClientRects().length) opener.focus();
  return done;
}
App.overlay("pip", { close: () => closePip(false), closeOn: { login: 64, settings: 34, "open:settings": 44 } });
/** The header button, Alt+A: opens it, or closes it when open. */
function togglePip() { if (pipShown) closePip(true); else { leaveSettings(); openPip(); } }
// a window turning into a phone (or back): the panel closes (the sheet's Back entry is only for the sheet form); one
// opened after the width changed, before this event came, already has the new form and stays
mobile.addEventListener("change", () => { if (pipShown && pipShown.sheet !== mobile.matches) closePip(false); });
/** PiP's stream: a full state each time something changed. */
function pipStreamState(state, h) {
  if (!pipShown || h.id !== pipNow.id) return;
  pipLast = state;
  pipNow = { ...pipNow, busy: !!state.busy };
  pipSeeNow();
  pipRender();
  pipSyncButton();
}
/** The stream ended for good: PiP deleted (`gone`: a new one is made while the panel shows), logged out or closed. */
function pipStreamClosed(h, why) {
  if (pipSource === h) pipSource = null;
  if (why !== "gone" || h.id !== pipNow.id) return;
  pipNow = { ...pipNow, id: null, busy: false };
  pipRemember(null);
  pipLast = null;
  if (!pipShown) return;
  pipRender();
  if (Date.now() - pipRemadeAt < PIP_REMAKE_MS) { pipSetErr(() => t("pip.gone")); return; }
  pipRemadeAt = Date.now();
  pipConnect();
}
const pipMark = (k) => { pipConn = k; pipRender(); };
App.auxStream("pip", { state: pipStreamState, open: () => pipMark(""), down: () => pipMark("reconnecting"), closed: pipStreamClosed });
function pipSetErr(fn) {
  pipErr = fn;
  if (!pipDom) return;
  pipDom.err.hidden = !fn;
  pipDom.err.textContent = fn ? fn() : "";
}
/** The send / stop buttons follow PiP's work and the box. */
function pipSyncForm() {
  if (!pipDom) return;
  const busy = !!(pipLast && (pipLast.busy || pipLast.compacting));
  pipDom.stop.hidden = !busy;
  pipDom.send.disabled = pipSending || !pipDom.text.value.trim();
}
/** Draws the open panel from the last state (the rows reconciled by key: an opened report stays open). */
function pipRender() {
  if (!pipDom || !pipShown) return;
  const d = pipDom, s = pipLast;
  d.state.textContent = pipConn ? t("status.reconnecting") : s && s.compacting ? t("status.compacting") : s && s.busy ? t("status.working") : "";
  const rows = !s ? [{ kind: "loading", key: "loading" }] : pipRows(s);
  if (s && !rows.length) rows.push({ kind: "welcome", key: "welcome" });
  const stick = atBottom(d.log.scrollHeight, d.log.scrollTop, d.log.clientHeight);
  const loc = I18N.locale();
  reconcile(d.log, rows.map((r) => r.key), rows, rows.map((r) => loc + JSON.stringify(r)), pipMakeRow, pipFillRow);
  if (stick) d.log.scrollTop = d.log.scrollHeight;
  pipSyncForm();
}
App.on("relocalize", () => { pipTexts(); pipRender(); pipSetErr(pipErr); pipSyncButton(); }, 284);
function pipMakeRow(row) {
  const n = el(row.kind === "report" ? "details" : "div");
  pipFillRow(n, row);
  return n;
}
/** One row of the panel (lib.d pipRows), filled again when it changed. */
function pipFillRow(n, row) {
  if (n.dataset.kind !== row.kind) { n.replaceChildren(); n.dataset.kind = row.kind; }
  if (row.kind === "user") {
    n.className = row.queued ? "pip-msg pip-user queued" : "pip-msg pip-user";
    const kids = [];
    if (row.scheduled) kids.push(el("div", "pip-mark", t("sched.mark")));
    kids.push(el("div", "pip-bubble", row.text || (row.attachments ? t("pip.attachments", { count: row.attachments }) : "")));
    if (row.queued) kids.push(el("div", "pip-mark", t(row.mode === "steer" ? "queue.metaSteer" : row.mode === "followUp" ? "queue.metaFollowUp" : "queue.metaOther")));
    n.replaceChildren(...kids);
  } else if (row.kind === "answer") {
    n.className = "pip-msg pip-answer";
    let body = n.firstElementChild;
    if (!body) n.append((body = el("div", "pip-md")));
    fillMarkdown(body, row.text, undefined); // (PiP has no folder: no image path loads)
    pipLinkify(body);
  } else if (row.kind === "steps") {
    n.className = row.running ? "pip-steps running" : "pip-steps";
    const key = pipToolKey(row.name), parts = [t("pip.steps", { count: row.count })];
    if (row.name) parts.push(key ? t(key) : row.name);
    if (row.failed) parts.push(t("pip.stepsFailed", { count: row.failed }));
    n.replaceChildren(icon(row.running ? "loader" : "wrench"), el("span", "", parts.join(" · ")));
  } else if (row.kind === "report") {
    n.className = "pip-report";
    const list = el("ul", "pip-report-list");
    for (const r of row.reports) {
      const li = el("li"), a = pipRef(r.sessionId);
      a.textContent = r.title ? `${r.title} (#${r.sessionId})` : `#${r.sessionId}`;
      li.append(a, el("span", `pip-status ${r.status}`, t(`pip.status.${r.status}`)));
      list.append(li);
    }
    const text = el("div", "pip-report-text", row.text);
    pipLinkify(text);
    n.replaceChildren(el("summary", "", t("pip.reports", { count: row.reports.length })), list, text);
  } else if (row.kind === "note") {
    n.className = "pip-note";
    const key = row.code ? `note.${row.code}` : "";
    n.textContent = key && I18N.has(key) ? t(key, row.params) : row.text;
  } else if (row.kind === "working") {
    n.className = "pip-working";
    n.replaceChildren(icon("loader"), el("span", "", t(row.compacting ? "live.compacting" : "pip.working")));
  } else if (row.kind === "welcome") {
    n.className = "pip-welcome";
    const kids = [el("p", "", t("pip.welcome"))];
    for (const k of ["pip.suggest.status", "pip.suggest.start", "pip.suggest.follow"]) {
      const b = el("button", "pip-suggest", t(k));
      b.type = "button";
      b.dataset.text = t(k);
      kids.push(b);
    }
    n.replaceChildren(...kids);
  } else {
    n.className = "pip-note";
    n.textContent = t("pip.loading");
  }
}
/** A link to session `id` (its main view; the panel's own class, never the log's delegated ones). */
function pipRef(id) {
  const a = el("a", "pip-ref");
  a.href = `#${id}`;
  a.dataset.sid = id;
  return a;
}
/** Turns the session references in `node`'s text into links, outside links and code (lib.d pipRefs): "#12" reads
 *  "#12", "[its title](#12)" (left as text by renderMarkdown) reads "its title". Again on a refill: a link already made
 *  is left as it is. (A title with markdown in it is split into several nodes: then only its #12 is linked.) */
function pipLinkify(node) {
  for (const c of [...node.childNodes]) {
    if (c.nodeType === 1) { if (!/^(A|CODE|PRE)$/.test(c.tagName)) pipLinkify(c); continue; }
    if (c.nodeType !== 3 || !c.nodeValue.includes("#")) continue;
    const parts = pipRefs(c.nodeValue);
    if (!parts.some((p) => typeof p !== "string")) continue;
    const frag = document.createDocumentFragment();
    for (const p of parts) {
      if (typeof p === "string") frag.append(p);
      else { const a = pipRef(p.id); a.textContent = p.label || `#${p.id}`; if (p.label) a.title = `#${p.id}`; frag.append(a); }
    }
    c.replaceWith(frag);
  }
}
/** Sends the box's text to PiP (while it works: as the app's busy mode says, steer by default). */
async function pipSend(textIn) {
  const d = pipBuild();
  const value = (textIn ?? d.text.value).trim();
  if (!value || pipSending) return false;
  if (!pipNow.id) await pipConnect();
  if (!pipNow.id) return false;
  pipSending = true;
  pipSetErr(null);
  pipSyncForm();
  try {
    await api(`/api/sessions/${pipNow.id}/messages`, { method: "POST", body: JSON.stringify({ text: value, requestId: uuid(), whenBusy: busyMode }) });
    if (textIn === undefined || d.text.value.trim() === value) { d.text.value = ""; pipPut("local", "piayn.pip.draft", null); }
    return true;
  } catch (err) {
    if (err.message !== "unauthorized" || err.code) pipSetErr(() => requestErrorText(err.code, err.message, err.params));
    return false;
  } finally { pipSending = false; pipSyncForm(); }
}
/** Stop: PiP's run ends (its queued messages withdrawn, as the main Stop). */
async function pipStop() {
  if (!pipNow.id) return;
  try { await api(`/api/sessions/${pipNow.id}/abort`, { method: "POST" }); }
  catch (err) { if (err.message !== "unauthorized" || err.code) pipSetErr(() => t("pip.failed", { error: err.code ? requestErrorText(err.code, err.message, err.params) : err.message })); }
}
/** Start fresh: PiP's context is cleared (POST /reset) after a confirmation; its transcript stays above the mark. */
async function pipFresh() {
  if (!pipNow.id) return;
  const yes = await confirmDanger({ title: () => t("pip.freshTitle"), body: () => [["", t("pip.freshBody")]], ok: () => t("pip.fresh"), cancel: () => t("pip.cancel") });
  if (!yes || !pipNow.id) return;
  try { await api(`/api/sessions/${pipNow.id}/reset`, { method: "POST", body: "{}" }); }
  catch (err) { if (err.message !== "unauthorized" || err.code) pipSetErr(() => t("pip.failed", { error: err.code ? requestErrorText(err.code, err.message, err.params) : err.message })); }
}
/** A session's ⋯ "Ask PiP about this": the panel opens with the session's #id in its box. */
async function pipAskAbout(s) {
  await openPip();
  if (!pipShown) return;
  const d = pipBuild(), ref = `#${s.id} `;
  if (!d.text.value.includes(ref.trim())) d.text.value = d.text.value.trim() ? `${d.text.value.trimEnd()} ${ref}` : ref;
  pipPut("local", "piayn.pip.draft", d.text.value);
  pipSyncForm();
  d.text.focus();
  d.text.setSelectionRange(d.text.value.length, d.text.value.length);
}
/**
 * PiP's id as the route (a typed or followed #<its id>): PiP is not a page. Runs first in the app's hashchange (its
 * "hashchange" occasion, before the route is read): the address goes back to the open session's (syncHash) and the
 * panel opens, so no session view (and none of its project requests) starts for PiP.
 */
function pipRoute() {
  if (!pipNow.id || location.hash !== `#${pipNow.id}`) return;
  syncHash(); // (the open session's #id again, or none; once a Back of ours has landed: then pipNotAPage closes it)
  openPip();
}
App.overlay("pip-route", { close: pipRoute, closeOn: { hashchange: 24 } }); // (not a layer: the route's guard)
/** PiP's own session opened as a page another way (a reload on #<its id>, before its id was known): the main view
 *  closes and the panel opens instead. */
function pipNotAPage(id) {
  if (!pipNow.id || String(id) !== pipNow.id) return;
  queueMicrotask(() => {
    if (current !== pipNow.id) return;
    App.emit("sessionClose", current); // (as a deleted open session closes: no stream, no #id, the empty view)
    openPip();
  });
}
App.on("sessionOpen", pipNotAPage, 34);
App.on("sessionForget", (id) => { if (id === pipNow.id) { pipNow = { ...pipNow, id: null, busy: false }; pipRemember(null); pipLast = null; closePip(false); pipSyncButton(); } }, 54); // PiP deleted here
App.on("launcher", (L) => { if (pipNow.enabled) L.act(t("pip.title"), "message", () => { leaveSettings(); openPip(); }, { keys: "Alt A", keywords: "pip assistant pocket ask" }); }, 46);
App.on("sessionMenu", (menu, s) => menu.item({ act: "pip", icon: "message", label: "pip.askAbout", hidden: !pipNow.enabled, run: (s) => pipAskAbout(s) }), 56);
/** A message PiP sent to a session: "via PiP" above its bubble (Stage 3.3h stores via: "pip"). */
function pipUserCard(n, item) {
  if (item.via !== "pip") return;
  const mk = el("div", "pip-via");
  mk.append(icon("message"), el("span", "", t("pip.via")));
  n.insertBefore(mk, n.querySelector(":scope > .bubble, :scope > .cmd-msg") || n.firstChild);
}
App.on("userCard", pipUserCard, 54);
App.command("pip", async (arg) => {
  if (!pipNow.enabled) return () => t("err.pip_off");
  leaveSettings();
  await openPip();
  if (arg && !(await pipSend(arg))) return () => t("pip.notSent");
});
// Alt+A (lib.d pipShortcut): opens the panel, or closes it when open; nothing behind a modal or the picker
addEventListener("keydown", (e) => {
  if ($("app").hidden || $("app").inert || pk || e.defaultPrevented || !pipNow.enabled) return;
  if (!pipShortcut(e, { mac: isMac, typing: isTyping(e.target), altGraph: !!(e.getModifierState && e.getModifierState("AltGraph")) })) return;
  e.preventDefault();
  togglePip();
});
