// ---- the PiP panel (Stage 3.3i, D99; after pi-pocket (MIT) web/pip.js and web/pip-window.js). PiP (Stage 3.3h,
// src/pip.ts, docs/pip.md) is one session on the server, the owner's assistant over every session; this panel is its
// only UI. It streams PiP's session beside the open one on an auxiliary stream (App.auxStream "pip", lib.d/aux-streams.js:
// its states reach only pipStreamState, never render or the "state" hook) and draws its own short view of them (lib.d
// pipRows: bubbles, answers as markdown with #12 session links, one line per run of tool calls, PiP's reports folded).
// Wide screens: a floating window in the bottom-right corner that stays while sessions change (no history entry); below
// 900px a bottom sheet over a scrim, closed by Back. Opened by the header button (#pip-btn: a dot while PiP works or
// has an unread answer), Alt+A (again: closes), the launcher, a session's ⋯ "Send to PiP" (its #id in PiP's box; "Ask PiP about this" before Stage 5.6n)
// and "/pip <text>" (opens it and sends the text). Esc and file drops inside it stay in it (the main Esc-Esc stop and
// the main composer's drop never see them). The "pip" switch off: the button and the panel go. PiP is never shown as
// a page: #<PiP's id> opens the panel instead (pipRoute; the "notAPage" hook, Stage 4.7z: before any of a page's
// requests, by the server's /state when this browser does not know PiP's id yet; pipNotAPage as the last net). Messages PiP sent to a
// session show "via PiP" above their bubble in the main log (the userCard hook). The window's geometry (Stage 3.6b,
// D126; 3.4n's steps before): its head moves it, its edges, corners and the top-left grip resize it in px (the arrow
// keys, Shift+arrows, Home on the grip), docked bottom-right by default (the main column keeps clear of it) or floating
// where a person put it (a double click on its head or #pip-dock puts it back); the values reach css.d/pip.css only as
// custom properties in the panel's own adopted stylesheets (no inline style: the CSP), remembered per browser
// (localStorage piayn.pip.geo; 3.4n's piayn.pip.size migrated once), other tabs follow at once; the sheet never takes
// it. PiP's model (Stage 3.4o, D110): a chip under its box (the model its next message uses) opens PiP's own
// model menu inside the panel, on PiP's GET / POST /api/sessions/<id>/model (the composer's model menu stays the open
// session's); the change applies to PiP's next message. PiP's context (Stage 3.4p, D110): a meter at the foot's right end
// (how full PiP's context is, app.js meterView) is its compact button: the context dialog (app.d/ctx-dialog.js openCtxDialog) on PiP's
// POST /api/sessions/<id>/compact, and "/compact [what to keep]" typed in PiP's box does the same without the dialog
// (PiP's context, never the open session's); the outcome, a summary still running, and later a failed one (its own
// summary declined: state pipCompact, Stage 3.4m; or pi-durable's compactionFailure) are lines under PiP's log. Stage
// 3.4q: a message's time (app.js timeNode) under PiP's bubbles and finished answers, which also get a Copy button (the
// panel's own .pip-copy, its own delegate); opening the panel closes the app's open menus first (the "open:overlay"
// occasion, as the Files tile). Stage 3.5f (D118): images attached to PiP (the paperclip, a drop on the panel, a paste
// in its box; at most 4 a message): uploaded at once through app.js's own enqueueUpload / upload (one at a time per tab)
// into PiP's folder on the server, shown as the composer's chips (.att-chip) under PiP's log, sent with the next
// message, then thumbnails in PiP's bubble; any other file gets a line (PiP takes images only).
const { pipRows, pipRefs, pipUnread, pipInfo, pipSwitch, pipShortcut, pipToolKey, PIP_GEO, pipGeoRead, pipGeoText, pipGeoCss, pipRiseCss, pipGeoDrag, pipGeoKey, pipModelLabel, pipModelOptions, pipCompactCmd, pipCompactNews, PIP_MAX_IMAGES, pipImageFiles, pipDragKind, pipQuoteItem, pipQuoteKey, PIP_QUOTES_KEY, PIP_OLD_QUOTE_KEY, readPipQuotes, writePipQuotes, pipQuotesMigrate, aboutSessions } = window.PiaynLib;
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
let pipErrKind = ""; // "" (an error) or "info" (a compaction's outcome: not an alert)
let pipSeq = 0, pipSending = false, pipRemadeAt = 0;
// (Stage 4.9d, D248) the box's own words on their way (not "/pip <text>"): the box holds still until the send ended
let pipBoxGoing = false;
// the images attached to PiP's next message (Stage 3.5f; this tab's memory only), each app.d/attachments.js upload()'s entry:
// { key, sid, file, uploadName, display, size, status: reading | uploading | done | error, progress, name, image, code, detail, xhr, removed, li, meta }
let pipAtts = [];
// (Stage 5.0r) the chips on their way with the message being sent: their ✕ does nothing until the send ended (a retry
// after a failure must carry the same files, so its fingerprint and request id are the same: D248, as app.js sendHold)
let pipGoing = new Set();
// (Stage 5.0u; 5.6n, D296) Send to PiP (below pipQuoteOffer): the pill, its passage, PiP's quotes and their box, the
// composer strips' button
let pipAsk = null; // the pill, made on the first offer
let pipAskText = ""; // the passage it offers now
let pipQuoteDom = null; // the quotes over PiP's box, made on first use
let pipQuoteList = null; // PiP's quotes (localStorage piayn.pip.quotes), read on first use and after another tab's change
let pipToPip = null; // the composer strips' Send to PiP (hook quoteStrips), made on the first draw
let pipAttsTimer = 0; // while one reads or uploads: the chips follow it every 250 ms (upload() redraws only the open session's)
const pipStore = (kind) => { try { return kind === "session" ? sessionStorage : localStorage; } catch { return null; } };
const pipGet = (kind, key) => { try { return pipStore(kind)?.getItem(key) ?? null; } catch { return null; } };
const pipPut = (kind, key, v) => { try { const s = pipStore(kind); if (!s) return; if (v === null) s.removeItem(key); else s.setItem(key, v); } catch {} };
/** (Stage 5.6n) PiP's quotes now (lib.d readPipQuotes, read once; another tab's change reads them again). */
function pipQuotes() {
  if (!pipQuoteList) pipQuoteList = readPipQuotes(pipStore("local"));
  return pipQuoteList;
}
/** They are now `list`: kept (this tab, localStorage) and drawn. */
function pipQuotesSet(list) {
  writePipQuotes(pipStore("local"), list);
  pipQuoteList = window.PiaynLib.cleanQuotes(list, pipQuoteKey);
  pipQuoteShow();
}
/**
 * (Stage 5.6n) This tab's quote from before (5.0u: one in sessionStorage piayn.pip.quote) goes in front of the list once
 * (lib.d pipQuotesMigrate: the same once, QUOTES_MAX), and that key goes. Each tab moves its own (sessionStorage is the tab's).
 */
function pipQuotesMoveOld() {
  const old = pipGet("session", PIP_OLD_QUOTE_KEY);
  if (old === null) return;
  const r = pipQuotesMigrate(old, readPipQuotes(pipStore("local")));
  if (r.moved) writePipQuotes(pipStore("local"), r.list);
  pipPut("session", PIP_OLD_QUOTE_KEY, null);
  pipQuoteList = null;
}
pipQuotesMoveOld();
// another tab changed PiP's quotes (or cleared the storage): read again, drawn
addEventListener("storage", (e) => { if (e.key === null || e.key === PIP_QUOTES_KEY) { pipQuoteList = null; pipQuoteShow(); } });
/** PiP's id as this browser last knew it (null: none), for the load's route check below. */
const pipRemember = (id) => pipPut("local", "piayn.pip.id", id || null);
// the window's geometry (Stage 3.6b, D126; lib.d PIP_GEO): pipGeoRest is what this browser keeps (localStorage
// piayn.pip.geo), pipGeoLive what is drawn (the same, or a drag's frame). Both reach css.d/pip.css only through
// pipGeoApply: <body>'s data-pip-ax / data-pip-ay (floating) and the panel's two adopted stylesheets (pipGeoSheet; their
// text only from lib.d pipGeoCss: integers). The window's values every frame of a drag, the main column's room
// (--pip-pw) only when it ends: the column never reflows under a drag.
const PIP_GEO_KEY = "piayn.pip.geo";
let pipGeoRest = pipGeoRead(pipGet("local", PIP_GEO_KEY), pipGet("local", "piayn.pip.size"));
let pipGeoLive = pipGeoRest;
let pipGeoGrab = null; // while a handle is held: { id (the pointer), node (the handle it captured), kind, x, y, rect (drawn at the press), geo (pipGeoRest then), docked, moved }
let pipGeoQueued = 0; // a frame asked for (one sheet write per frame)
// (Stage 5.0s, #22) while the window shows: the px from the main composer's top to the viewport's bottom (null: none
// measured), written with the main column's room as --pip-rise (lib.d pipRiseCss); css.d/pip.css keeps a docked window
// above it (a floating one is where a person put it)
let pipRise = null, pipRiseObs = null, pipRiseQueued = 0;
const pipGeoWrite = pipGeoSheet();
/** The panel's two constructable stylesheets, adopted once (appended: another adopted sheet stays); an old browser
    without them gets writers that do nothing (the docked default). No other place adopts or rewrites a stylesheet. */
function pipGeoSheet() {
  try {
    const root = new CSSStyleSheet(), box = new CSSStyleSheet();
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, root, box];
    return { root: (text) => root.replaceSync(text), box: (text) => box.replaceSync(text) };
  } catch {
    return { root: () => {}, box: () => {} };
  }
}
/** <body>'s placement and the window's sheet follow pipGeoLive; `commit`: the main column's room follows pipGeoRest. */
function pipGeoApply(commit) {
  const css = pipGeoCss(pipGeoLive), b = document.body.dataset;
  if (css.ax) { b.pipAx = css.ax; b.pipAy = css.ay; } else { delete b.pipAx; delete b.pipAy; }
  try {
    pipGeoWrite.box(css.box);
    if (commit) pipGeoWrite.root(pipGeoCss(pipGeoRest).root + pipRiseCss(pipRise));
  } catch {}
}
/** (Stage 5.0s; after pi-pocket (MIT) 83fb4e14) The composer's height from the viewport's bottom, measured: the root
 *  sheet written again only when its 8 px step changed (so typing rewrites nothing until the box grows a step). */
function pipRiseMeasure() {
  const w = pipShown && !pipShown.sheet ? document.querySelector(".main > .composer-wrap") : null;
  const next = w && w.getClientRects().length ? Math.max(0, Math.min(4000, Math.ceil(innerHeight - w.getBoundingClientRect().top))) : null;
  if (pipRiseCss(next) === pipRiseCss(pipRise)) { pipRise = next; return; }
  pipRise = next;
  pipGeoApply(true);
}
/** One measure per frame (the observer and a resize may both ask). */
function pipRiseFrame() {
  if (pipRiseQueued) return;
  pipRiseQueued = requestAnimationFrame(() => { pipRiseQueued = 0; pipRiseMeasure(); });
}
/** While the window shows (`on`), the composer is watched (its size: a draft grows or shrinks it); off: the lift goes. */
function pipRiseWatch(on) {
  if (pipRiseObs) { pipRiseObs.disconnect(); pipRiseObs = null; }
  const w = on ? document.querySelector(".main > .composer-wrap") : null;
  if (w && typeof ResizeObserver === "function") { pipRiseObs = new ResizeObserver(pipRiseFrame); pipRiseObs.observe(w); }
  pipRiseMeasure();
}
pipGeoApply(true);
if (pipGet("local", "piayn.pip.size") !== null) { // (3.4n's steps, once: the new key from them unless there is one)
  if (pipGet("local", PIP_GEO_KEY) === null) pipGeoSave();
  pipPut("local", "piayn.pip.size", null);
}
/** Remembers the geometry in this browser (the default: the key goes). */
function pipGeoSave() {
  pipPut("local", PIP_GEO_KEY, pipGeoText(pipGeoRest));
}
/** A new geometry kept and drawn at once (keys, double clicks, the dock button, another tab); `save`: remembered. */
function pipGeoSet(next, save) {
  pipGeoRest = pipGeoLive = next;
  pipGeoApply(true);
  if (save) pipGeoSave();
}
/** One sheet write per frame while dragging. */
function pipGeoFrame() {
  if (pipGeoQueued) return;
  pipGeoQueued = requestAnimationFrame(() => { pipGeoQueued = 0; pipGeoApply(false); });
}
/** A press in the window: the head (not its buttons) moves it, a strip or the grip resizes it. The handle captures the
    pointer (never the box: a box capture sends the click and dblclick to the box and the resets never fire). */
function pipGeoDown(e) {
  if (e.button !== 0 || !pipShown || pipShown.sheet || pipGeoGrab) return;
  const node = e.target.closest(".pip-grip, .pip-edge, .pip-head");
  if (!node || (node.classList.contains("pip-head") && e.target.closest("button, a, input, textarea, select"))) return;
  e.preventDefault(); // (no text selection, no focus move; the click and dblclick still come)
  const kind = node.classList.contains("pip-grip") ? "nw" : node.classList.contains("pip-edge") ? node.dataset.edge : "move";
  const b = pipDom.box.getBoundingClientRect();
  pipGeoGrab = { id: e.pointerId, node, kind, x: e.clientX, y: e.clientY, rect: { left: b.left, top: b.top, width: b.width, height: b.height }, geo: pipGeoRest, docked: !pipGeoRest.ax, moved: false };
  try { node.setPointerCapture(e.pointerId); } catch {}
  // the focus in the panel, so an Esc during the drag reaches its keydown (the grip keeps its own)
  if (kind === "nw") pipDom.grip.focus();
  else if (!pipDom.box.contains(document.activeElement)) pipDom.text.focus({ preventScroll: true });
}
/** The held handle moves: nothing before the threshold (24 px to take a docked window from its place), then a frame. */
function pipGeoMove(e) {
  const g = pipGeoGrab;
  if (!g || e.pointerId !== g.id) return;
  const dx = e.clientX - g.x, dy = e.clientY - g.y;
  if (!g.moved) {
    if (Math.hypot(dx, dy) < (g.kind === "move" && g.docked ? PIP_GEO.dockSlop : PIP_GEO.slop)) return;
    g.moved = true;
    document.body.classList.add("pip-dragging");
    if (g.docked) document.body.classList.add("pip-hold"); // (the main column keeps its room until the drag ends)
    document.body.dataset.pipDrag = g.kind;
  }
  pipGeoLive = pipGeoDrag({ rect: g.rect, geo: g.geo }, g.kind, dx, dy, { w: innerWidth, h: innerHeight });
  pipGeoFrame();
}
/** A drag's marks go and its handle lets the pointer go. */
function pipGeoEnd(g) {
  cancelAnimationFrame(pipGeoQueued);
  pipGeoQueued = 0;
  document.body.classList.remove("pip-dragging", "pip-hold");
  delete document.body.dataset.pipDrag;
  try { if (g.node.hasPointerCapture(g.id)) g.node.releasePointerCapture(g.id); } catch {}
}
/** The drag ends (the button up, the capture lost, the window resized): kept and remembered when it moved. */
function pipGeoStop() {
  const g = pipGeoGrab;
  if (!g) return;
  pipGeoGrab = null; // (before the release: it fires lostpointercapture, which comes back here)
  pipGeoEnd(g);
  if (!g.moved) return;
  pipGeoRest = pipGeoLive;
  pipGeoApply(true);
  pipGeoSave();
}
/** The drag is called off (Esc, a pointercancel, the panel closed): back to where it was, nothing stored. */
function pipGeoCancel() {
  const g = pipGeoGrab;
  if (!g) return;
  pipGeoGrab = null;
  pipGeoEnd(g);
  pipGeoLive = pipGeoRest;
  pipGeoApply(true);
}
onViewportResize(pipGeoStop); // (Stage 4.8g: only a resize that changed the window's size, app.js D241 — Chrome also sends ones that do not)
onViewportResize(() => { if (pipRiseObs) pipRiseFrame(); }); // (Stage 5.0s: the composer's top moves with the viewport's height)
addEventListener("storage", pipGeoSync); // another tab moved or resized it (null: that tab cleared its storage)
/** The grip's keys (lib.d pipGeoKey): arrows move the free edge, Shift+arrows the window, Home all back. Esc goes on to the panel. */
function pipGeoKeyDown(e) {
  if (!pipShown || pipShown.sheet || pipGeoGrab) return;
  const k = pipGeoKey(e, pipGeoRest);
  if (!k) return;
  e.preventDefault();
  if (k === "reset") { pipGeoSet({}, true); return; }
  const b = pipDom.box.getBoundingClientRect();
  pipGeoSet(pipGeoDrag({ rect: { left: b.left, top: b.top, width: b.width, height: b.height }, geo: pipGeoRest }, k.kind, k.dx, k.dy, { w: innerWidth, h: innerHeight }), true);
}
/** A double click: on the grip the default size (the place kept), on the head (not its buttons) back in place. */
function pipGeoDbl(e) {
  if (!pipShown || pipShown.sheet || pipGeoGrab) return;
  if (e.target.closest(".pip-grip")) {
    const r = pipGeoRest;
    pipGeoSet(r.ax ? { x: r.x, y: r.y, ax: r.ax, ay: r.ay } : {}, true);
  } else if (e.target.closest(".pip-head") && !e.target.closest("button, a, input, textarea, select")) pipGeoDock();
}
/** Back in its place (docked bottom-right), the size kept: the head's double click and #pip-dock. */
function pipGeoDock() {
  if (!pipShown || pipShown.sheet) return;
  const g = {};
  if (pipGeoRest.w) g.w = pipGeoRest.w;
  if (pipGeoRest.h) g.h = pipGeoRest.h;
  pipGeoSet(g, true);
}
/** Another tab changed or cleared it (`storage`): read again from the store; ignored while this tab holds a handle (its commit wins). */
function pipGeoSync(e) {
  if ((e.key !== PIP_GEO_KEY && e.key !== null) || pipGeoGrab) return;
  pipGeoSet(pipGeoRead(pipGet("local", PIP_GEO_KEY), null), false);
}
// A load on #<PiP's id> (a reload on it, a bookmark): PiP is not a page. This runs before boot reads the route (boot is a
// microtask queued by app.js; the fragments' top level comes first), so the address drops it here (syncHash: nothing is
// open yet) and the panel opens once GET /api/pip has answered (pipSync, as after a reload with the panel open): no
// session view and none of its project requests (GET /changes: 409) start for PiP. A browser that has not seen PiP's id
// yet (or keeps another one): the route's /state check says it is PiP (pipElsewhere, below) before anything opens.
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
  pipToPipSync(); // (Stage 5.6n: Send to PiP beside the composer's quotes follows the switch and PiP's id)
}
/** GET /api/pip: whether PiP is on and, once it exists, its id (a stream opened or came back: events may be missed). */
// (Stage 4.8g, D243) The answers are taken in the order asked (pipSyncSeq), and what the events said while one was on its
// way stays: the newest `sessions` event's busy / end for PiP (app.js lastActivity, listOrder.events) and the switch's
// `extensions` event (pipSwitchN) — else an answer the server made before them takes the button's dot or the switch back.
let pipSyncSeq = 0, pipSwitchN = 0;
async function pipSync() {
  const seq = ++pipSyncSeq, heard = listOrder.events, sw = pipSwitchN;
  let r;
  try { r = pipInfo(await api("/api/pip")); } catch { return; }
  if (seq !== pipSyncSeq) return; // (a newer answer is coming)
  if (r.id && lastActivity && listOrder.events > heard) r = pipActivity(r, lastActivity);
  if (pipSwitchN > sw) r = { ...r, enabled: pipNow.enabled };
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
  try { on = pipSwitch(extEventBody(ev)); } catch { return; }
  if (on === undefined) return;
  pipSwitchN++;
  if (on === pipNow.enabled) return;
  pipNow = { ...pipNow, enabled: on };
  if (!on) { closePip(false); pipPut("session", "piayn.pip.open", null); }
  pipSyncButton();
}
App.onSse("extensions", onPipSwitch, { stream: "both", order: 104 }); // the "pip" switch (Stage 3.3i)
/** `event: sessions`: PiP works / its last run's end, for the button's dot while the panel is closed. */
/** `now` (pipNow's shape, with an id) as a `sessions` event `a` says: PiP's busy and its last run's end. */
function pipActivity(now, a) {
  const busy = !!a && Array.isArray(a.busy) && a.busy.map(String).includes(now.id);
  const at = a && a.ended && typeof a.ended[now.id] === "number" ? a.ended[now.id] : undefined;
  return { ...now, busy, ...(at !== undefined && !(now.endedAt >= at) ? { endedAt: at } : {}) };
}
function onPipActivity(ev) {
  if (!pipNow.id) return;
  let a;
  try { a = JSON.parse(ev.data); } catch { return; }
  pipNow = pipActivity(pipNow, a);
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
  const dock = btn("pip-dock", "home"), fresh = btn("pip-fresh", "rotate-ccw"), close = btn("pip-close", "x");
  dock.classList.add("pip-dock");
  head.append(icon("message", "pip-icon"), title, state, dock, fresh, close);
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
  text.setAttribute("enterkeyhint", "enter"); // (Stage 4.8j: the return key is a new line)
  const stop = btn("pip-stop", "circle-stop"), send = btn("pip-send", "arrow-up");
  stop.hidden = true;
  send.type = "submit";
  send.classList.add("pip-send");
  // images for PiP (Stage 3.5f): the paperclip opens the file picker (a hidden file input, as the composer's #attach);
  // the chips above the box
  const attach = btn("pip-attach", "paperclip"), file = el("input");
  file.id = "pip-file";
  file.type = "file";
  file.accept = "image/png,image/jpeg,image/gif,image/webp";
  file.multiple = true;
  file.hidden = true;
  form.append(attach, text, stop, send, file);
  const atts = el("ul", "attachments pip-atts");
  atts.id = "pip-atts";
  atts.hidden = true;
  const grip = el("button", "pip-grip");
  grip.id = "pip-grip";
  grip.type = "button";
  grip.setAttribute("aria-keyshortcuts", "ArrowLeft ArrowRight ArrowUp ArrowDown Shift+ArrowLeft Shift+ArrowRight Shift+ArrowUp Shift+ArrowDown Home");
  // seven strips inside the edge resize it too (the pointer only: the grip's keys are the keyboard's way)
  const edges = ["n", "s", "e", "w", "ne", "se", "sw"].map((k) => { const s = el("span", "pip-edge"); s.dataset.edge = k; s.setAttribute("aria-hidden", "true"); return s; });
  // the foot under the box: PiP's model chip; its menu opens above it, inside the panel
  const foot = el("div", "pip-foot"), model = el("button", "pip-model"), modelName = el("span", "pip-model-label"), modelLevel = el("span", "pip-model-lv");
  model.id = "pip-model";
  model.type = "button";
  model.hidden = true;
  model.setAttribute("aria-haspopup", "dialog");
  model.setAttribute("aria-controls", "pip-model-menu");
  model.setAttribute("aria-expanded", "false");
  modelLevel.hidden = true;
  model.append(icon("box"), modelName, modelLevel, icon("chevron-down"));
  // PiP's context: the meter at the foot's right end, a button that compacts it (Stage 3.4p)
  const meter = el("button", "pip-meter"), meterPct = el("span", "pip-meter-pct");
  meter.id = "pip-meter";
  meter.type = "button";
  meter.hidden = true;
  meter.setAttribute("aria-haspopup", "dialog");
  meter.append(icon("shrink"), meterPct);
  foot.append(model, meter);
  const menu = el("div", "pip-model-menu"), lock = el("p", "pip-model-note"), search = el("label", "search pip-model-search"), q = el("input"), list = el("div", "pip-model-list"), msg = el("p", "pip-model-note");
  menu.id = "pip-model-menu";
  menu.hidden = true;
  menu.setAttribute("role", "dialog");
  lock.hidden = true;
  search.hidden = true;
  q.id = "pip-model-q";
  q.type = "search";
  q.autocomplete = "off";
  q.setAttribute("enterkeyhint", "go");
  search.append(icon("search"), q);
  list.id = "pip-model-list";
  list.setAttribute("role", "listbox");
  msg.setAttribute("role", "status");
  msg.hidden = true;
  menu.append(lock, search, list, msg);
  box.append(head, log, err, atts, form, foot, menu, ...edges, grip);
  $("app").append(scrim, box);
  pipDom = { box, scrim, head, title, state, dock, fresh, close, log, err, atts, form, attach, file, text, stop, send, grip, edges, model, modelName, modelLevel, meter, meterPct, menu, lock, search, q, list, msg };
  text.value = pipGet("local", "piayn.pip.draft") || "";
  close.onclick = () => closePip(true);
  scrim.onclick = () => closePip(true);
  fresh.onclick = () => pipFresh();
  // the window's geometry (Stage 3.6b): presses on its handles, delegated here (a captured pointer's events bubble too)
  box.addEventListener("pointerdown", pipGeoDown);
  box.addEventListener("pointermove", pipGeoMove);
  for (const type of ["pointerup", "lostpointercapture"]) box.addEventListener(type, (e) => { if (pipGeoGrab && e.pointerId === pipGeoGrab.id) pipGeoStop(); });
  box.addEventListener("pointercancel", (e) => { if (pipGeoGrab && e.pointerId === pipGeoGrab.id) pipGeoCancel(); });
  box.addEventListener("dblclick", pipGeoDbl);
  grip.addEventListener("keydown", pipGeoKeyDown);
  dock.onclick = () => { pipGeoDock(); grip.focus(); }; // (docked hides the button: the focus stays in the panel, on the grip)
  model.onclick = () => pipModelMenu();
  meter.onclick = () => pipCompactDialog();
  q.addEventListener("input", () => pipModelFill());
  list.addEventListener("click", pipModelClick);
  menu.addEventListener("keydown", pipModelKeys);
  // Tab (or a click elsewhere that takes the focus) out of the menu closes it; a null relatedTarget (a refill removing
  // the focused node, the window losing focus) keeps it
  // the chip counts as inside (Shift+Tab from the first option lands there), so a Tab on out of the chip closes it too
  const tabOut = (e) => { const to = e.relatedTarget; if (pipModelOpen && to && !menu.contains(to) && !model.contains(to)) pipModelClose(false); };
  menu.addEventListener("focusout", tabOut);
  model.addEventListener("focusout", tabOut);
  stop.onclick = () => pipStop();
  attach.onclick = () => file.click();
  file.onchange = () => { const files = [...file.files]; file.value = ""; pipAddFiles(files, false); };
  form.onsubmit = (e) => { e.preventDefault(); pipSend(); };
  text.addEventListener("keydown", (e) => {
    // (Stage 4.8j, D245) as the session's composer: Enter is a new line, ⌘/Ctrl+Enter sends (with Shift too: PiP has no
    // Steer / Queue to swap), a touch screen sends only with the button
    if (window.PiaynLib.sendKey(e, { mac: isMac, touch: coarse.matches })) { e.preventDefault(); pipSend(); }
  });
  text.addEventListener("input", () => { pipPut("local", "piayn.pip.draft", text.value || null); pipSyncForm(); if (pipNow.id) window.PiaynLib.sendIdDrop(pipStore("local"), pipNow.id); }); // (Stage 4.9d: edited words end a kept request id)
  // a pasted image (a screenshot) is attached; another file gets the line (any text pasted with it goes in)
  text.addEventListener("paste", (e) => { const files = [...((e.clipboardData && e.clipboardData.files) || [])]; if (!files.length) return; if (pipImageFiles(files).images.length && ![...(e.clipboardData.types || [])].includes("text/plain")) e.preventDefault(); pipAddFiles(files, true); });
  log.addEventListener("click", (e) => {
    const sug = e.target.closest(".pip-suggest");
    if (sug) { text.value = sug.dataset.text || ""; pipPut("local", "piayn.pip.draft", text.value); pipSyncForm(); text.focus(); return; }
    // a code block's buttons (lib codeBlock's markup in an answer: the main log's delegate on #log never sees these)
    const fold = e.target.closest(".cb-fold");
    if (fold) { const w = fold.closest(".codeblock"); setFold(w, w.dataset.fold !== "open", true); return; }
    const copy = e.target.closest(".cb-copy");
    if (copy) { pipCopy(copy); return; }
    // an answer's Copy (Stage 3.4q): its markdown source, as the main log's .ans-copy (never that class: #log's delegate)
    const ans = e.target.closest(".pip-copy");
    if (ans) { pipCopyAnswer(ans); return; }
    const a = e.target.closest("a.pip-ref");
    if (!a || !pipShown || !pipShown.sheet) return; // (the window stays: the link opens the session beside it)
    e.preventDefault();
    const id = a.dataset.sid;
    closePip(false).then(() => { location.hash = `#${id}`; }); // (after the sheet's Back has landed)
  });
  // Esc closes it (and never counts as the main view's Esc-Esc stop), or only its model menu while that shows, or only
  // calls off a drag of the window (Stage 3.6b); the sheet keeps Tab inside it
  box.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); e.stopPropagation(); if (pipGeoGrab) pipGeoCancel(); else if (pipModelOpen) pipModelClose(true); else closePip(true); }
    else if (e.key === "Tab" && pipShown && pipShown.sheet) cycleTab(e, [...box.querySelectorAll("button, textarea, input, a[href], summary")].filter((x) => !x.disabled && x.tabIndex >= 0 && !x.closest("[hidden]") && x.getClientRects().length));
  });
  // a file dropped on the panel is never the main composer's: an image's drag is taken (Stage 3.5f: the drop effect
  // "copy", the panel marked); any other file's is refused (the effect "none": a browser fires no "drop" then, a
  // "dragleave" instead), so its line comes as the drag enters
  for (const type of ["dragenter", "dragover", "dragleave", "drop"]) box.addEventListener(type, (e) => pipDrag(e, type));
  pipTexts();
  return pipDom;
}
/** A code block's Copy in the panel: its source copied, the label says so for a moment (as in the main log). */
async function pipCopy(b) {
  const w = b.closest(".codeblock");
  const ok = await copyText(typeof w.__code === "string" ? w.__code : w.querySelector("pre code").textContent);
  pipCopied(b, ok);
}
/** An answer's Copy (Stage 3.4q): the answer's text as PiP wrote it (its markdown), the same feedback. */
async function pipCopyAnswer(b) {
  const ok = await copyText(b.closest(".pip-answer").__text || "");
  pipCopied(b, ok);
}
/** A Copy button's label says it copied (or could not) for a moment: its icon and its <span>. */
function pipCopied(b, ok) {
  const label = b.querySelector("span");
  b.replaceChildren(icon(ok ? "check" : "alert"), label);
  label.textContent = t(ok ? "code.copied" : "code.copyFailed");
  clearTimeout(b.__t);
  b.__t = setTimeout(() => { b.replaceChildren(icon("copy"), label); label.textContent = t("code.copy"); }, 1500);
}
/** A drag over the panel (Stage 3.5f): an image's is taken (lib.d pipDragKind), another file's refused with the line. */
function pipDrag(e, type) {
  e.preventDefault();
  e.stopPropagation(); // (never the main composer's)
  $("form").classList.remove("dragover");
  const dt = e.dataTransfer, box = pipDom.box;
  if (type === "dragleave") { if (!box.contains(e.relatedTarget)) box.classList.remove("pip-drop"); return; }
  if (type === "drop") { box.classList.remove("pip-drop"); if (dt && dt.files && dt.files.length) pipAddFiles([...dt.files], false); return; }
  const kind = pipDragKind(dt);
  if (dt) dt.dropEffect = kind === "images" ? "copy" : "none";
  if (kind === "images") box.classList.add("pip-drop");
  else if (kind && type === "dragenter") pipImagesOnly();
}
/** PiP takes images only (it has no folder and nothing to read a file with): the line under its log says so. */
function pipImagesOnly() {
  if (pipErr !== pipImagesOnlyText) pipSetErr(pipImagesOnlyText, "info"); // once while it shows (a drag enters each child)
}
/** The images-only line's text (one function, so pipImagesOnly knows the line already shows). */
function pipImagesOnlyText() {
  return t("pip.imagesOnly");
}
/**
 * Files for PiP's next message (the paperclip, a drop, a paste): its images are uploaded at once into PiP's folder
 * through app.d/attachments.js's enqueueUpload / upload (the composer's queue: one at a time per tab), at most PIP_MAX_IMAGES; any
 * other file gets the line. PiP is made first when it does not exist yet.
 */
async function pipAddFiles(files, pasted) {
  const { images, others } = pipImageFiles(files);
  if (others.length) pipImagesOnly();
  if (!images.length) return;
  if (!pipNow.id) await pipConnect();
  const sid = pipNow.id;
  if (!sid) return;
  for (const file of images) {
    if (pipAtts.length >= PIP_MAX_IMAGES) { pipSetErr(() => t("pip.maxImages", { max: PIP_MAX_IMAGES }), "info"); break; }
    const name = pasted ? pasteName(file.name, file.type, new Date()) : file.name || "image";
    const a = { key: ++attKey, sid, file, uploadName: name, display: name, size: file.size, status: "reading", progress: 0 };
    pipAtts.push(a);
    if (file.size > uploadMax) { Object.assign(a, { status: "error", code: "too_large", file: null }); continue; }
    enqueueUpload(sid, a);
  }
  pipAttsTick();
}
/** The chips follow the uploads: drawn now, then every 250 ms while one reads or uploads. */
function pipAttsTick() {
  pipAttsRender();
  const busy = pipAtts.some((a) => a.status === "reading" || a.status === "uploading");
  if (busy && !pipAttsTimer) pipAttsTimer = setInterval(pipAttsTick, 250);
  else if (!busy && pipAttsTimer) { clearInterval(pipAttsTimer); pipAttsTimer = 0; }
}
/** The chips above PiP's box (hidden without any); the send button follows. Re-attached only when the chips changed:
 *  a chip taken out and put back every tick would lose its focus and a held press on its ✕ (a chip rebuilt for a new
 *  status that held the focus gives it to its new ✕). */
function pipAttsRender() {
  if (!pipDom) return;
  pipDom.atts.hidden = !pipAtts.length;
  const lis = pipAtts.map(pipAttChip), now = pipDom.atts.children;
  if (lis.length !== now.length || lis.some((li, i) => li !== now[i])) pipDom.atts.replaceChildren(...lis);
  for (const a of pipAtts) if (a.refocus) { const b = a.refocus; a.refocus = null; b.focus(); }
  pipSyncForm();
}
/** PiP changed (a new one, deleted): its attachments go (an upload in flight is called off). */
function pipAttsClear() {
  for (const a of pipAtts) { a.removed = true; if (a.xhr) a.xhr.abort(); }
  pipAtts = [];
  pipAttsTick();
}
/** A chip's second line: its state, its size, or what went wrong (requestErrorText: pip_images_only is a request error). */
function pipAttMeta(a) {
  if (a.status !== "error") return attMeta(a);
  return a.code === "login" ? t("att.loginRequired") : requestErrorText(a.code, a.detail);
}
/** One chip, the composer's markup (.att-chip; app.d/attachments.js chipFor): rebuilt when its status changes, else its meta only. */
function pipAttChip(a) {
  if (a.li && a.li.__st === a.status) { a.meta.textContent = pipAttMeta(a); return a.li; }
  const refocus = !!a.li && typeof a.li.matches === "function" && a.li.matches(":focus-within");
  // (Stage 5.5z) the composer's chip (app.d/attachments.js attachmentChip): PiP's images, its own list and send
  const { li, x } = attachmentChip(a, { sid: a.sid, meta: pipAttMeta, doneIcon: "image", retry: a.status === "error" && !!a.file && (RETRYABLE.has(a.code) || a.code === "login"), after: pipAttsTick, remove: () => {
    if (pipGoing.has(a)) return; // on its way with the message (Stage 5.0r)
    a.removed = true;
    if (a.xhr) a.xhr.abort();
    pipAtts = pipAtts.filter((b) => b !== a);
    pipAttsTick();
    if (!mobile.matches) pipDom.text.focus();
  } });
  if (refocus) a.refocus = x;
  return li;
}
/** The paperclip's label: PiP's model may not see images (GET /model's vision; they are still sent, as the composer's). */
function pipAttachLabel() {
  if (!pipDom) return;
  const info = pipModelNow(), key = info && info.vision === false ? "pip.attachNoVision" : "pip.attach";
  pipDom.attach.title = t(key);
  pipDom.attach.setAttribute("aria-label", t(key));
}
/** The panel's fixed texts (again on a language switch). */
function pipTexts() {
  if (!pipDom) return;
  const d = pipDom, label = (b, key) => { b.title = t(key); b.setAttribute("aria-label", t(key)); };
  d.title.textContent = t("pip.title");
  label(d.fresh, "pip.fresh");
  label(d.close, "pip.close");
  d.grip.setAttribute("aria-label", t("pip.resize"));
  d.grip.title = t("pip.resizeHelp");
  label(d.dock, "pip.dock");
  label(d.stop, "pip.stop");
  label(d.send, "pip.send");
  d.text.placeholder = t("pip.ask");
  d.text.setAttribute("aria-label", t("pip.ask"));
  d.menu.setAttribute("aria-label", t("pip.modelMenu"));
  d.list.setAttribute("aria-label", t("pip.modelMenu"));
  d.q.placeholder = t("pip.modelSearch");
  d.q.setAttribute("aria-label", t("pip.modelSearch"));
  pipModelChip();
  if (pipModelOpen) { pipModelFill(); pipModelSetMsg(pipModelMsg && pipModelMsg.fn, pipModelMsg && pipModelMsg.kind); }
}
/** Opens the panel (the switch on); already open: the focus goes to its box. `focus: false` for a reload's reopening. */
async function openPip({ focus = true } = {}) {
  if (!pipNow.enabled) return;
  const d = pipBuild();
  if (pipShown) { if (focus) d.text.focus(); return; }
  const a = document.activeElement, sheet = mobile.matches;
  App.closeOverlays("open:overlay"); // the session, project and fork menus (Alt+A leaves them open otherwise; the modals already block it), as openFiles
  pipShown = { opener: a && a !== document.body && !d.box.contains(a) ? a : null, sheet };
  d.box.dataset.form = sheet ? "sheet" : "window";
  document.body.classList.toggle("pip-window", !sheet); // (the main column keeps its composer clear of it: pip.css)
  d.box.setAttribute("aria-modal", String(sheet));
  d.box.hidden = false;
  d.scrim.hidden = !sheet;
  if (sheet && document.body.classList.contains("drawer-open")) setDrawer(false); // (a row's ⋯ in the drawer opened it)
  if (sheet) backStack.open("pip", () => closePip(true));
  pipRiseWatch(!sheet);
  pipPut("session", "piayn.pip.open", "1");
  pipSeeNow();
  pipSetErr(null);
  pipSyncButton();
  pipRender();
  if (pipModelTick) pipModelTick();
  pipModelTick = App.tick(pipModelFollow);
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
      if (!loggedOut(err)) pipSetErr(() => requestErrorText(err.code, err.message, err.params));
      return;
    }
    if (seq !== pipSeq || !pipShown) return;
    pipNow = { ...pipNow, id: String(id) };
    pipRemember(pipNow.id);
    if (pipAtts.some((a) => a.sid !== pipNow.id)) pipAttsClear(); // (another PiP's)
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
  pipGeoCancel();
  pipModelClose(false);
  pipModelSig = ""; // (opened again: PiP's model is read again)
  if (pipModelTick) pipModelTick();
  pipModelTick = 0;
  pipSeq++; // (an open request in flight opens nothing now)
  if (pipSource) { const s = pipSource; pipSource = null; s.close(); }
  const d = pipBuild(), had = d.box.contains(document.activeElement);
  d.box.hidden = true;
  d.scrim.hidden = true;
  document.body.classList.remove("pip-window");
  pipRiseWatch(false);
  pipPut("session", "piayn.pip.open", null);
  pipConn = "";
  const done = backStack.close("pip");
  pipSyncButton();
  if (refocus === true || had) focusBack(opener);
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
  pipCompactWatch(state);
  // PiP's model or level changed (here, in another tab, the first state after an open): GET /model again
  const sig = `${state.model || ""}|${state.thinking || ""}`;
  if (sig !== pipModelSig) { pipModelSig = sig; pipModelLoad(); }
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
  pipAttsClear();
  pipModelInfo = null;
  pipModelSig = "";
  if (!pipShown) return;
  pipModelClose(false);
  pipRender();
  if (Date.now() - pipRemadeAt < PIP_REMAKE_MS) { pipSetErr(() => t("pip.gone")); return; }
  pipRemadeAt = Date.now();
  pipConnect();
}
const pipMark = (k) => { pipConn = k; pipRender(); };
App.auxStream("pip", { state: pipStreamState, open: () => pipMark(""), down: () => pipMark("reconnecting"), closed: pipStreamClosed });
/** The line under PiP's log: an error (`kind` none), or a compaction's outcome (`kind` "info": muted, a status, not an alert); null clears it. */
function pipSetErr(fn, kind) {
  pipErr = fn;
  pipErrKind = fn && kind === "info" ? "info" : "";
  if (!pipDom) return;
  const e = pipDom.err;
  e.hidden = !fn;
  e.textContent = fn ? fn() : "";
  if (pipErrKind) e.dataset.kind = pipErrKind; else delete e.dataset.kind;
  e.setAttribute("role", pipErrKind ? "status" : "alert");
}
/** The send / stop buttons follow PiP's work and the box. */
function pipSyncForm() {
  if (!pipDom) return;
  const busy = !!(pipLast && (pipLast.busy || pipLast.compacting));
  pipDom.stop.hidden = !busy;
  pipDom.send.disabled = pipSending || (!pipDom.text.value.trim() && !pipAtts.some((a) => a.status === "done"));
  // (Stage 4.9d, D248; after pi-pocket (MIT) 923676c8) a send of the box's own words: read-only until it ended, as the
  // composer's (4.6b), so words typed meanwhile are not wiped by the send's end
  if (pipDom.text.readOnly !== pipBoxGoing) pipDom.text.readOnly = pipBoxGoing;
  pipDom.form.toggleAttribute("data-sending", pipBoxGoing);
  pipQuoteShow(); // (Stage 5.0u: their x off while sending)
  for (const a of pipAtts) if (a.li) a.li.toggleAttribute("data-going", pipGoing.has(a)); // (Stage 5.0r; app.css dims it)
}
/** Draws the open panel from the last state (the rows reconciled by key: an opened report stays open). */
function pipRender() {
  if (!pipDom || !pipShown) return;
  const d = pipDom, s = pipLast;
  d.state.textContent = pipConn ? t("status.reconnecting") : s && s.compacting ? t("status.compacting") : s && s.busy && s.limit ? t("limits.row") : s && s.busy ? t("status.working") : "";
  const rows = !s ? [{ kind: "loading", key: "loading" }] : pipRows(s);
  if (s && !rows.length) rows.push({ kind: "welcome", key: "welcome" });
  const stick = atBottom(d.log.scrollHeight, d.log.scrollTop, d.log.clientHeight);
  const loc = I18N.locale();
  // (the time's text in the signature: "8:05" becomes "yesterday at 8:05" on a new day)
  reconcile(d.log, rows.map((r) => r.key), rows, rows.map((r) => loc + (r.at ? msgTime(r.at) : "") + JSON.stringify(r)), pipMakeRow, pipFillRow);
  if (stick) d.log.scrollTop = d.log.scrollHeight;
  pipSyncForm();
  pipModelFollow();
  pipModelChip();
  pipSyncMeter();
}
App.on("relocalize", () => { pipTexts(); pipRender(); pipSetErr(pipErr, pipErrKind); pipSyncButton(); for (const a of pipAtts) a.li = null; pipAttsRender(); }, 284);
// ---- PiP's model (Stage 3.4o, D110): the chip and PiP's own model menu (lib.d pipModelLabel / pipModelOptions; the
// models' list and the stars are app.js's loadModels / modelRows / favoritesState, shared with the main menu)
let pipModelInfo = null; // GET / POST /api/sessions/<PiP>/model's answer, with PiP's id: { id, model, thinkingLevel, modelSet, pinned, state }
let pipModelOpen = false; // the menu shows
let pipModelSig = ""; // the stream's last "model|thinking": a change reads pipModelInfo again
let pipModelGen = 0; // drops an answer a newer request overtook
let pipModelMsg = null; // the menu's line: { fn, kind } or null
let pipModelMeSeq = null; // app.js's meSeq (the /api/me answers applied) when PiP's model was last read (null: not yet: the stream's first state reads it)
let pipModelTick = 0; // while the panel shows: pipModelFollow every second
/**
 * The default may have changed (applyMe's meSeq: this tab's /api/me after a save, a sign-in, a focus's catch-up): a
 * PiP that follows the default runs on the new one, though its own stream state stays the same until it runs, so GET
 * /model again. After every answer, not only one whose meSig changed (Stage 7.9a): a read made for another reason
 * (the stream's state, the menu) may have seen a default newer than meSig, and the default can go back before the
 * next /api/me, which then looks unchanged. Called on each render and every second while the panel shows (no hook of
 * app.js runs after /api/me).
 */
function pipModelFollow() { if (pipShown && pipNow.id && pipModelMeSeq !== null && meSeq !== pipModelMeSeq) pipModelLoad(); }
/** PiP's model as GET /model says it, for PiP as it is now (null: not read yet). */
const pipModelNow = () => (pipModelInfo && pipModelInfo.id === pipNow.id ? pipModelInfo : null);
/** Reads PiP's next model (GET /model) and the models' names (the shared 30 s cache); the chip and an open menu follow. */
async function pipModelLoad() {
  const id = pipNow.id, gen = ++pipModelGen;
  if (!id) return;
  pipModelMeSeq = meSeq; // (an answer applied while this request runs: read again on the next check)
  loadModels().then(() => { pipModelChip(); if (pipModelOpen) pipModelFill(); }).catch(() => {}); // (the names only: the chip shows ids without them)
  let r;
  try { r = await api(`/api/sessions/${id}/model`); }
  catch (err) {
    if (gen === pipModelGen && pipModelOpen && !loggedOut(err)) pipModelSetMsg(() => t("model.load_failed", { error: requestErrorText(err.code, err.message, err.params) }), "error");
    return;
  }
  if (gen !== pipModelGen || id !== pipNow.id) return;
  pipModelInfo = { id, ...r };
  pipModelChip();
  if (pipModelOpen) pipModelFill();
}
/** The chip: the model PiP's next message uses (GET /model's, else the stream's), its thinking level, a warning when it cannot be sent. */
function pipModelChip() {
  if (!pipDom) return;
  const d = pipDom, info = pipModelNow(), s = pipLast;
  const ref = info ? info.model : s && s.model ? s.model : null;
  d.model.hidden = !info && !s;
  const name = pipModelLabel(ref, modelRows) || t("model.unset");
  const full = !ref ? name : typeof ref === "string" ? ref : modelKey(ref.provider, ref.modelId);
  const m = ref ? (modelRows || []).find((x) => modelKey(x.provider, x.id) === full) : undefined;
  const level = info ? info.thinkingLevel : s ? s.thinking : "";
  d.modelName.textContent = name;
  d.modelLevel.hidden = !level || level === "off" || (m ? !m.reasoning : false);
  d.modelLevel.textContent = d.modelLevel.hidden ? "" : thinkingLabel(level);
  const warn = !!info && typeof info.state === "string" && info.state !== "ok";
  d.model.classList.toggle("warn", warn);
  d.model.classList.toggle("own", !!info && info.modelSet === true);
  const title = t("pip.model", { model: full }) + (info && info.modelSet !== true ? ` · ${t("model.following")}` : "") + (warn ? ` · ${requestErrorText(info.state)}` : "");
  d.model.title = title;
  d.model.setAttribute("aria-label", title);
  d.model.setAttribute("aria-expanded", String(pipModelOpen));
  pipAttachLabel(); // (the paperclip says when PiP's model takes no images)
}
function pipModelSetMsg(fn, kind) {
  pipModelMsg = fn ? { fn, kind } : null;
  if (pipDom) msgLine(pipDom.msg, fn, kind, "pip-model-note");
}
/** Opens PiP's model menu above the chip (open: closes it); the app's other menus close first. */
function pipModelMenu() {
  if (pipModelOpen) { pipModelClose(true); return; }
  if (!pipShown || !pipNow.id || !pipDom) return;
  App.closeOverlays("open:menu");
  pipModelOpen = true;
  pipDom.menu.hidden = false;
  pipDom.q.value = "";
  pipModelSetMsg(null);
  pipModelFill();
  addEventListener("pointerdown", pipModelOutside, true);
  pipModelFocus();
  pipModelChip();
  pipModelLoad();
}
/** The focus into the menu: its search field (not on a phone: its keyboard), else the chosen option, else the first. */
function pipModelFocus() {
  const d = pipDom;
  if (!d.search.hidden && !mobile.matches) { d.q.focus(); return; }
  const n = d.list.querySelector('.pip-model-opt[aria-selected="true"]') || d.list.querySelector(".pip-model-opt");
  if (n) n.focus();
}
/** Closes the menu; `refocus` (or the focus was in it while the panel stays): the focus goes back to the chip. */
function pipModelClose(refocus) {
  if (!pipModelOpen) return;
  pipModelOpen = false;
  removeEventListener("pointerdown", pipModelOutside, true);
  if (!pipDom) return;
  const had = pipDom.menu.contains(document.activeElement);
  pipDom.menu.hidden = true;
  pipModelChip();
  if ((refocus === true || had) && pipShown) pipDom.model.focus();
}
App.overlay("pip-model", { close: () => pipModelClose(false), closeOn: { "open:overlay": 14, "open:menu": 14, "open:launcher": 34 } }); // (closePip closes it too: no login / settings / hashchange of its own)
function pipModelOutside(e) { if (pipDom && !pipDom.menu.contains(e.target) && !pipDom.model.contains(e.target)) pipModelClose(false); }
/** Fills the menu (lib.d pipModelOptions): follow the default, the starred models, then by provider; the levels of the current reasoning model. */
function pipModelFill() {
  if (!pipDom) return;
  const d = pipDom, rows = modelRows || [], info = pipModelNow() || {}, locked = info.pinned === true;
  d.search.hidden = rows.length <= 8;
  d.lock.hidden = !locked;
  d.lock.textContent = locked ? t("model.pinned", { model: info.model ? modelKey(info.model.provider, info.model.modelId) : "" }) : "";
  const q = d.search.hidden ? "" : d.q.value;
  const a = document.activeElement, had = d.menu.contains(a) && a !== d.q;
  const focusKey = had && a.dataset ? a.dataset.key : null, focusLevel = had && a.dataset ? a.dataset.level : null;
  // "Follow the default": the default PiP follows now (GET /model's model while it follows), else the global one
  const def = info.model && info.modelSet !== true ? pipModelLabel(info.model, rows) : meDefault ? pipModelLabel({ provider: meDefault.provider, modelId: meDefault.modelId }, rows) : t("model.unset");
  const kids = [];
  let group = null, models = 0;
  for (const o of pipModelOptions(rows, info, favoritesState, q)) {
    if (o.kind === "group") {
      group = el("div", "pip-model-group");
      group.setAttribute("role", "group");
      group.setAttribute("aria-label", o.label);
      group.append(el("div", "pip-model-group-h", o.label));
      kids.push(group);
      continue;
    }
    const b = el("button", o.selected ? "pip-model-opt selected" : "pip-model-opt"), txt = el("span", "pip-model-text");
    b.type = "button";
    b.dataset.key = o.key;
    b.setAttribute("role", "option");
    b.setAttribute("aria-selected", String(o.selected));
    if (o.locked) b.setAttribute("aria-disabled", "true");
    b.append(txt);
    if (o.kind === "follow") {
      b.dataset.follow = "1";
      txt.append(el("span", "pip-model-name", t("pip.modelFollow", { model: def })));
      b.append(icon("check", "pip-model-check"));
      kids.push(b);
      continue;
    }
    models++;
    txt.append(el("span", "pip-model-name", o.label));
    if (o.sub) txt.append(el("span", "pip-model-id", o.sub));
    if (o.needsSignIn) b.append(el("span", "tag warn", t("prov.needs_sign_in")));
    b.append(icon("check", "pip-model-check"));
    group.append(b);
    if (o.levels.length) {
      const row = el("div", "pip-model-think");
      row.setAttribute("role", "group");
      row.setAttribute("aria-label", t("model.thinking"));
      row.append(el("span", "pip-model-think-h", t("model.thinking")));
      for (const lv of o.levels) {
        const lb = el("button", "seg-btn pip-model-level", thinkingLabel(lv));
        lb.type = "button";
        lb.dataset.level = lv;
        lb.setAttribute("aria-pressed", String(lv === (info.thinkingLevel || "off")));
        lb.disabled = o.locked;
        row.append(lb);
      }
      group.append(row);
    }
  }
  if (!rows.length) kids.push(el("p", "pip-model-empty", t(modelsLoading ? "pip.loading" : "model.empty")));
  else if (q.trim() && !models) kids.push(el("p", "pip-model-empty", t("model.no_match", { query: q.trim() })));
  d.list.replaceChildren(...kids);
  // the keyboard stays in the menu across a refill: the same level or option, else the chosen one
  if (had && pipModelOpen) {
    const n = (focusLevel && [...d.list.querySelectorAll(".pip-model-level")].find((x) => x.dataset.level === focusLevel && !x.disabled))
      || (focusKey && [...d.list.querySelectorAll(".pip-model-opt")].find((x) => x.dataset.key === focusKey));
    if (n) n.focus(); else pipModelFocus();
  }
}
/** A click in the menu: an option picks that model (or the default), a level PiP's current model at that level. */
function pipModelClick(e) {
  const lv = e.target.closest(".pip-model-level");
  if (lv) {
    const info = pipModelNow();
    if (info && info.model && !lv.disabled) pipModelChoose({ provider: info.model.provider, modelId: info.model.modelId, thinkingLevel: lv.dataset.level }, false);
    return;
  }
  const o = e.target.closest(".pip-model-opt");
  if (!o || o.getAttribute("aria-disabled") === "true") return;
  if (o.dataset.follow) { pipModelChoose({ follow: true }, true); return; }
  const m = (modelRows || []).find((x) => modelKey(x.provider, x.id) === o.dataset.key);
  if (m) pipModelChoose({ provider: m.provider, modelId: m.id }, true);
}
/** POST PiP's model (the server keeps PiP out of code mode); the answer is PiP's model now. `close`: the menu closes. */
async function pipModelChoose(body, close) {
  const id = pipNow.id, info = pipModelNow();
  if (!id || (info && info.pinned === true)) return;
  const gen = ++pipModelGen;
  try {
    const r = await api(`/api/sessions/${id}/model`, { method: "POST", body: JSON.stringify(body) });
    if (id !== pipNow.id) return;
    pipModelInfo = { id, ...r };
    pipModelSetMsg(null);
    pipModelChip();
    if (close) pipModelClose(true); else if (pipModelOpen) pipModelFill();
  } catch (err) {
    if (loggedOut(err)) return;
    pipModelSetMsg(() => t("model.change_failed", { error: requestErrorText(err.code, err.message, err.params) }), "error");
    if (gen === pipModelGen) pipModelLoad();
  }
}
/** The menu's keys: Esc closes it (a search text first: cleared), never the panel; arrows / Home / End move between options; Enter in the search picks the first model. */
function pipModelKeys(e) {
  const d = pipDom;
  if (e.isComposing || e.keyCode === 229) return;
  if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation(); // (the panel's own Esc would close the panel)
    if (e.target === d.q && d.q.value) { d.q.value = ""; pipModelFill(); return; }
    pipModelClose(true);
    return;
  }
  const opts = [...d.list.querySelectorAll(".pip-model-opt")], inSearch = e.target === d.q;
  if (e.key === "ArrowDown" || e.key === "ArrowUp" || (!inSearch && (e.key === "Home" || e.key === "End"))) {
    e.preventDefault();
    const j = stepIndex(opts.length, opts.indexOf(document.activeElement), e.key);
    if (j >= 0) { opts[j].focus(); opts[j].scrollIntoView({ block: "nearest" }); }
  } else if (e.key === "Enter" && inSearch) {
    e.preventDefault();
    const first = opts.find((o) => !o.dataset.follow && o.getAttribute("aria-disabled") !== "true");
    if (first) first.click();
  }
}
// ---- PiP's context (Stage 3.4p, D110): the meter, its compact dialog, "/compact" in PiP's box, the outcome lines
// (lib.d pipCompactCmd / pipCompactNews; the dialog is app.d/ctx-dialog.js openCtxDialog, the request PiP's own POST /compact: never
// app.d/ctx-dialog.js compactDialog / runCompact, which follow the open session)
let pipCompactFor = null; // the PiP id the two below belong to (another PiP: they start again)
let pipCompactSeen; // the newest failed compaction task this panel knows (undefined: none learned yet; the first state only learns it)
let pipCompactPending = null; // the panel's manual compaction: null, "post", "told" or a task id still summarizing (lib.d pipCompactNews)
/** The tracking above for PiP as it is now (a new PiP: from the start). */
function pipCompactTrack() {
  if (pipCompactFor === pipNow.id) return;
  pipCompactFor = pipNow.id;
  pipCompactSeen = undefined;
  pipCompactPending = null;
}
/** A compaction's line under PiP's log (lib.d pipCompactNews's { key, params, kind }). */
function pipCompactLine(line) {
  pipSetErr(() => t(line.key, line.params), line.kind);
}
/** A state of PiP's: a manual compaction's end, or a newer failed one (an automatic one: the threshold, an overflow), is told once. */
function pipCompactWatch(state) {
  pipCompactTrack();
  const r = pipCompactNews(state, pipCompactSeen, pipCompactPending);
  pipCompactSeen = r.seen;
  pipCompactPending = r.pending;
  if (r.line) pipCompactLine(r.line);
}
/** The meter: how full PiP's context is (app.js meterView of its state's usage), its level's colour, the numbers in its title; none before PiP has used any. */
function pipSyncMeter() {
  if (!pipDom) return;
  const d = pipDom, v = pipLast ? meterView(pipLast.usage) : null;
  d.meter.hidden = !v;
  if (!v) return;
  const pct = v.pct === null ? "" : v.pctText; // (a model whose window is unknown: the button alone)
  d.meterPct.hidden = !pct;
  if (d.meterPct.textContent !== pct) d.meterPct.textContent = pct;
  if (v.level) d.meter.dataset.level = v.level; else delete d.meter.dataset.level;
  d.meter.title = `${v.title}\n${t("pip.compact")}`;
  d.meter.setAttribute("aria-label", pct ? `${t("pip.meter", { pct })} · ${t("pip.compact")}` : t("pip.compact"));
}
/** The meter pressed: the context dialog for PiP (what the summary should keep, optional); the panel stays under it. */
function pipCompactDialog() {
  if (!pipNow.id) return;
  pipModelClose(false);
  openCtxDialog({
    title: () => t("pip.compactTitle"),
    lead: () => [["", t("pip.compactLead")], ["cf-note", t("ctx.compactNote")]],
    label: () => t("ctx.compactLabel"),
    placeholder: () => t("ctx.compactPlaceholder"),
    ok: () => t("ctx.compactOk"),
    max: CX_MAX.compact, text: "",
    submit: async (text) => { const err = await pipCompact(text); return err ? cxFailed(err) : undefined; },
  });
}
/**
 * POST PiP's /compact (`focus`: what the summary should keep) and tell the outcome in the line under its log: done,
 * nothing to compact, cancelled, failed (PiP's own summary declined: no other summary is made), or still summarizing
 * (then its state tells the end: pipCompactWatch). The request's error is returned (the dialog or the box shows it).
 */
async function pipCompact(focus) {
  const id = pipNow.id;
  if (!id) return null;
  pipCompactTrack();
  const prior = pipCompactPending; // (a request refused - 409 compacting while one summarizes or another POST waits - changes nothing: prior comes back)
  pipCompactPending = "post"; // (a failure its state shows meanwhile is this answer's to tell)
  pipSetErr(null);
  let r;
  try { r = await api(`/api/sessions/${id}/compact`, { method: "POST", body: JSON.stringify(focus.trim() ? { instructions: focus } : {}) }); }
  catch (err) { if (id === pipNow.id && pipCompactPending === "post") pipCompactPending = prior; return err; }
  if (id !== pipNow.id) return null;
  const info = (key, params = {}) => pipCompactLine({ key, params, kind: "info" });
  if (r.outcome === "started") {
    pipCompactPending = typeof r.task === "number" ? r.task : null;
    info("ctx.compacting");
    if (pipLast) pipCompactWatch(pipLast); // (its state may have ended it already, in the time this answer took)
    return null;
  }
  if (r.outcome === "done") info("ctx.compacted");
  else if (r.outcome === "nothing") info("ctx.nothing");
  else if (r.outcome === "aborted") info("ctx.compactAborted");
  else {
    pipCompactLine({ key: "ctx.compactFailed", params: { error: String(r.error || "") }, kind: "error" });
    if (typeof r.task === "number") { // (Stage 3.5p: the answer names its task - learned now, so its state's failure is not news)
      if (pipCompactSeen == null || r.task > pipCompactSeen) pipCompactSeen = r.task;
      pipCompactPending = null;
    } else pipCompactPending = "told"; // (an answer without one: the failure it made is learned when its state shows it, not told again)
    if (pipLast) pipCompactWatch(pipLast);
    return null;
  }
  pipCompactPending = null;
  return null;
}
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
    const thumbs = pipThumbs(row); // (Stage 3.5f: its images)
    if (thumbs) kids.push(thumbs);
    const when = row.queued ? null : timeNode(row.at); // (Stage 3.4q: its time; a queued one has none yet)
    if (when) kids.push(when);
    if (row.queued) kids.push(el("div", "pip-mark", t(row.mode === "steer" ? "queue.metaSteer" : row.mode === "followUp" ? "queue.metaFollowUp" : "queue.metaOther")));
    n.replaceChildren(...kids);
  } else if (row.kind === "answer") {
    n.className = "pip-msg pip-answer";
    let body = n.firstElementChild;
    if (!body) n.append((body = el("div", "pip-md")));
    fillMarkdown(body, row.text, undefined); // (PiP has no folder: no image path loads)
    pipLinkify(body);
    // Copy and its time (Stage 3.4q) under a finished answer, none while it streams (as the main log's answer bar)
    // (only the row is touched: the markdown node stays in place, so a selection or focus in it survives a streaming tick)
    n.__text = row.text;
    const bar = n.querySelector(":scope > .pip-acts");
    if (bar) bar.remove();
    if (!row.live) n.append(pipAnswerBar(row.at));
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
/**
 * A bubble's images (Stage 3.5f): thumbnails from PiP's folder (GET /uploads/<name>: the server sniffs them again); one
 * that is gone (removed to keep the newest, or no longer an image) becomes an image icon.
 */
function pipThumbs(row) {
  if (!row.images || !row.images.length || !pipNow.id) return null;
  const box = el("div", "pip-thumbs");
  for (const im of row.images) {
    const url = uploadUrl(pipNow.id, im.name);
    if (!url) continue;
    const img = el("img", "pip-thumb");
    img.alt = im.display;
    img.title = im.display;
    img.loading = "lazy";
    img.onerror = () => {
      const s = el("span", "pip-thumb gone");
      s.title = im.display;
      s.setAttribute("role", "img");
      s.setAttribute("aria-label", im.display);
      s.append(icon("image"));
      img.replaceWith(s);
    };
    img.src = url;
    box.append(img);
  }
  return box.children.length ? box : null;
}
/** The row under a finished answer: Copy (the panel's own .pip-copy) and the answer's time. */
function pipAnswerBar(at) {
  const bar = el("div", "pip-acts"), b = el("button", "pip-copy");
  b.type = "button";
  b.title = t("answer.copy");
  b.setAttribute("aria-label", t("answer.copy"));
  b.append(icon("copy"), el("span", "", t("code.copy")));
  bar.append(b);
  const when = timeNode(at);
  if (when) bar.append(when);
  return bar;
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
/** Sends the box's text and its uploaded images to PiP (while it works: as the app's busy mode says, steer by default). */
async function pipSend(textIn) {
  const d = pipBuild();
  const value = (textIn ?? d.text.value).trim();
  if (pipSending) return false;
  // "/compact [what to keep]" (also "/pip /compact …"): PiP's own context is compacted, nothing is sent to PiP (the chips stay)
  const cmd = value ? pipCompactCmd(value) : null;
  // the images go with the box's own send (Stage 3.5f; not "/pip <text>"), once every one is uploaded
  const atts = textIn === undefined && !cmd ? pipAtts : [];
  if (atts.some((a) => a.status === "reading" || a.status === "uploading")) { pipSetErr(() => t("send.waitUpload"), "info"); return false; }
  if (atts.some((a) => a.status === "error")) { pipSetErr(() => t("send.fixFailed"), "info"); return false; }
  const done = atts.filter((a) => a.status === "done");
  if (!value && !done.length) return false; // (a quote alone is not sent: Stage 5.0u, as the composer's)
  // (Stage 5.0u; 5.6n: all of them, in order) the box's own message takes the quotes waiting over it (not "/pip <text>", not "/compact")
  const quotes = textIn === undefined && !cmd ? [...pipQuotes()] : [];
  if (!pipNow.id) await pipConnect();
  if (!pipNow.id) return false;
  pipSending = true;
  pipBoxGoing = textIn === undefined;
  pipGoing = new Set(done);
  pipSetErr(null);
  pipSyncForm();
  try {
    if (cmd) { const err = await pipCompact(cmd.focus); if (err) throw err; }
    else {
      const sid = pipNow.id;
      const body = { text: quotes.length ? window.PiaynLib.withQuotes(quotes.map((q) => q.text), value) : value, whenBusy: busyMode };
      if (done.length) body.attachments = done.map((a) => ({ name: a.name, display: a.display }));
      if (quotes.length) body.about = { sessions: aboutSessions(quotes) }; // (Stage 5.6n: the server tells PiP's model where each comes from)
      // (Stage 4.9d, D248) one request id per message until it is known taken (lib.d/send-id.js), as the composer's
      // (Stage 5.0u: the quotes' sessions too: the same words about another session are another message)
      body.requestId = window.PiaynLib.sendIdFor(pipStore("local"), sid, window.PiaynLib.sendFingerprint(["pip", body.text, body.attachments || [], body.whenBusy, ...aboutSessions(quotes)]), uuid);
      const res = await api(`/api/sessions/${pipNow.id}/messages`, { method: "POST", body: JSON.stringify(body) });
      window.PiaynLib.sendIdDrop(pipStore("local"), sid, body.requestId);
      // (the sent ones leave while they are still the first: one added meanwhile stays, as the composer's)
      if (quotes.length) pipQuotesSet(window.PiaynLib.quotesAfterSend(pipQuotes(), quotes, pipQuoteKey));
      // exactly the sent ones leave (one added meanwhile stays); PiP's model that sees none: the line says so (as the
      // composer's: only then; one that sees images skips one past its own limit or one it could not prepare)
      if (done.length) { pipAtts = pipAtts.filter((a) => !done.includes(a)); pipAttsTick(); }
      const info = pipModelNow();
      if (res && res.images && res.images.skipped > 0 && info && info.vision === false) pipSetErr(() => t("pip.imagesSkipped"), "info");
    }
    // the sent words leave the box (only they: a session's #id that the session menu's "Send to PiP" added meanwhile stays)
    const now = d.text.value.trim();
    if (now === value) { d.text.value = ""; pipPut("local", "piayn.pip.draft", null); }
    else if (textIn === undefined && now.startsWith(value)) { d.text.value = now.slice(value.length).trimStart(); pipPut("local", "piayn.pip.draft", d.text.value || null); }
    return true;
  } catch (err) {
    // (Stage 5.6n) a quote's session deleted elsewhere meanwhile: which one (its quotes stay, for the person to remove)
    const gone = err.code === "no_such_session" && err.params && /^\d{1,15}$/.test(String(err.params.session)) ? String(err.params.session) : "";
    if (!loggedOut(err)) pipSetErr(() => (gone ? t("pip.quoteGone", { session: gone }) : requestErrorText(err.code, err.message, err.params)));
    return false;
  } finally { pipSending = false; pipBoxGoing = false; pipGoing = new Set(); pipSyncForm(); }
}
/** Stop: PiP's run ends (its queued messages withdrawn, as the main Stop), and a compaction still summarizing with it. */
async function pipStop() {
  const id = pipNow.id;
  if (!id) return;
  // pi-durable records no failure for an abort: its end must not read as compacted (cleared before the request: the
  // state that ends it may come before the answer), as app.js stop()
  const waited = typeof pipCompactPending === "number";
  if (waited) pipCompactPending = null;
  try { await api(`/api/sessions/${id}/abort`, { method: "POST" }); }
  catch (err) { if (!loggedOut(err)) pipSetErr(() => t("pip.failed", { error: err.code ? requestErrorText(err.code, err.message, err.params) : err.message })); return; }
  if (waited && id === pipNow.id) pipCompactLine({ key: "ctx.compactAborted", params: {}, kind: "info" });
}
/** Start fresh: PiP's context is cleared (POST /reset) after a confirmation; its transcript stays above the mark. */
async function pipFresh() {
  if (!pipNow.id) return;
  const yes = await confirmDanger({ title: () => t("pip.freshTitle"), body: () => [["", t("pip.freshBody")]], ok: () => t("pip.fresh"), cancel: () => t("pip.cancel") });
  if (!yes || !pipNow.id) return;
  try { await api(`/api/sessions/${pipNow.id}/reset`, { method: "POST", body: "{}" }); }
  catch (err) { if (!loggedOut(err)) pipSetErr(() => t("pip.failed", { error: err.code ? requestErrorText(err.code, err.message, err.params) : err.message })); }
}
/** A session's ⋯ "Send to PiP": the panel opens with the session's #id in its box. */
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
// ---- Send to PiP (Stage 5.0u, #17, D271; after pi-pocket (MIT) ea30b5df, 19eb0aa9, 1d0a82da, 4a66b474; Stage 5.6n,
// D296, D271 in part reversed): a pill beside Reply (hook quoteOffer) while PiP is on and the open session is not PiP
// (PiP's own answers are in its panel, never offered); it adds the passage to PiP's quotes and opens PiP (a phone's
// keyboard stays down). PiP's quotes are the composer's model (lib.d/quote-reply.js with lib.d pipQuoteKey): up to
// QUOTES_MAX, the same passage of a session once, kept in localStorage piayn.pip.quotes (a reload, other tabs), drawn by
// app.d/quote-reply.js qrStrips over PiP's box ("#12 “title”" over each session's run, each x, Remove all; off while
// sending). The box's next message goes with them first as quote blocks and about {sessions}: the server gives PiP's
// model where each comes from (src/pip.ts aboutContext; the numbers and titles, no folder); once taken, the sent ones
// leave while they are still the first. The composer's strips get Send to PiP too (hook quoteStrips): its quotes all
// move over PiP's box (none when they would pass QUOTES_MAX). A deleted session's quotes go (sessionForget 83).
/** The quoteOffer hook: the pill in the row (once), shown for a passage. */
function pipQuoteOffer(row, passage) {
  if (!pipAsk) {
    pipAsk = el("button", "qr-offer pip-ask");
    pipAsk.type = "button";
    pipAsk.append(icon("message"), el("span", "qr-offer-text", t("pip.askQuote")));
    // pressing it must not take the selection away before the click reads it (as Reply)
    pipAsk.addEventListener("pointerdown", (e) => e.preventDefault());
    pipAsk.addEventListener("mousedown", (e) => e.preventDefault());
    pipAsk.onclick = () => pipAskQuote();
  }
  if (pipAsk.parentNode !== row) row.append(pipAsk);
  pipAsk.querySelector(".qr-offer-text").textContent = t("pip.askQuote");
  pipAskText = String(passage || "");
  pipAsk.hidden = !pipAskText || !pipNow.enabled || !current || current === pipNow.id;
}
App.on("quoteOffer", pipQuoteOffer, 4);
/** Send to PiP: the passage after PiP's quotes (with the open session's number and title; the same one again: nothing; QUOTES_MAX there: PiP's line says so), the selection let go, PiP open. */
function pipAskQuote() {
  if (!pipAskText || !current || current === pipNow.id || !pipNow.enabled) return;
  const r = window.PiaynLib.addQuote(pipQuotes(), pipQuoteItem({ sid: String(current), title: $("title").textContent || "", text: pipAskText }), pipQuoteKey);
  if (!r.why) pipQuotesSet(r.list);
  qrLetGo();
  openPip({ focus: !coarse.matches });
  if (r.why === "full") pipSetErr(() => t("quote.full", { n: window.PiaynLib.QUOTES_MAX }), "info"); // (PiP's own line, its list in view)
}
/** PiP's quotes over its box (none: hidden), drawn again only when they, the sending or the language changed. */
function pipQuoteShow() {
  if (!pipDom) return;
  const list = pipQuotes();
  if (!pipQuoteDom) {
    if (!list.length) return;
    const box = el("div", "pip-quote"), strips = el("div", "pip-quotes"), clear = el("button", "qr-clear pip-quote-clear");
    box.setAttribute("role", "group");
    clear.type = "button";
    clear.onclick = () => { if (pipSending) return; pipQuotesSet([]); if (!mobile.matches) pipDom.text.focus(); };
    box.append(strips, clear);
    pipDom.box.insertBefore(box, pipDom.atts);
    pipQuoteDom = { box, strips, clear, sig: "" };
  }
  const d = pipQuoteDom, sig = JSON.stringify([list, pipSending, I18N.locale()]);
  if (d.sig === sig) return;
  d.sig = sig;
  d.box.hidden = !list.length;
  d.box.setAttribute("aria-label", t("quote.label"));
  const remove = (q) => { if (pipSending) return; pipQuotesSet(pipQuotes().filter((p) => pipQuoteKey(p) !== pipQuoteKey(q))); if (!mobile.matches) pipDom.text.focus(); };
  d.strips.replaceChildren(...qrStrips(list, { going: pipSending, text: (q) => q.text, from: (q) => t("pip.quoteFrom", { id: q.sid, title: q.title || t("session.new") }), remove }));
  d.clear.textContent = t("quote.clearAll");
  d.clear.hidden = list.length < 2;
  d.clear.disabled = pipSending;
}
/** (Stage 5.6n) A deleted session's quotes leave PiP's list. */
function pipQuotesForget(id) {
  const sid = String(id), list = pipQuotes();
  if (list.some((q) => q.sid === sid)) pipQuotesSet(list.filter((q) => q.sid !== sid));
}
App.on("sessionForget", pipQuotesForget, 83);
/**
 * (Stage 5.6n) The composer's strips' row (hook quoteStrips): Send to PiP, while PiP is on, the session is not PiP and
 * it has quotes (off while a message carrying them is on its way).
 */
function pipStripsOffer(row, sid, count) {
  if (!pipToPip) {
    pipToPip = el("button", "qr-act pip-to-pip");
    pipToPip.type = "button";
    pipToPip.onclick = () => pipQuotesFromComposer();
  }
  if (pipToPip.parentNode !== row) row.append(pipToPip);
  if (pipToPip.textContent !== t("quote.toPip")) pipToPip.textContent = t("quote.toPip");
  pipToPip.title = t("quote.toPipTitle");
  pipToPip.hidden = !count || !pipNow.enabled || !sid || sid === pipNow.id;
  pipToPip.disabled = $("form").hasAttribute("data-sending");
}
App.on("quoteStrips", pipStripsOffer, 13);
/** Send to PiP again when the switch or PiP's id changed (pipSyncButton): the open session's quotes as the composer keeps them. */
function pipToPipSync() {
  if (pipToPip) pipToPip.hidden = !pipNow.enabled || !current || current === pipNow.id || !qrGet(current).length;
}
/** Send to PiP from the composer's strips: the open session's quotes all after PiP's, the strips emptied, PiP open (none moved when they would pass QUOTES_MAX: PiP's line says so). */
function pipQuotesFromComposer() {
  if (!current || current === pipNow.id || !pipNow.enabled || qrGoing()) return;
  const sid = String(current), title = $("title").textContent || "";
  const moving = qrGet(sid).map((text) => pipQuoteItem({ sid, title, text })).filter(Boolean);
  if (!moving.length) return;
  const now = pipQuotes(), have = new Set(now.map(pipQuoteKey)), max = window.PiaynLib.QUOTES_MAX;
  const fits = now.length + moving.filter((q) => !have.has(pipQuoteKey(q))).length <= max;
  if (fits) { pipQuotesSet([...now, ...moving]); qrSet(sid, []); }
  openPip({ focus: !coarse.matches });
  if (!fits) pipSetErr(() => t("quote.full", { n: max }), "info"); // (none moved: PiP's line says why, its list in view)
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
/** PiP's project id in its /state (src/pip.ts PIP_PROJECT; a project's own ids are p + 10 characters: never this). */
const PIP_PROJECT_ID = "pip";
/**
 * (Stage 4.7z, D236) The "notAPage" hook: is session `id` PiP? Then it opens no page (no stream, none of a page's
 * requests: GET /changes and /files answer 409 for PiP) and the panel shows it instead. `state`: the /state a route read
 * for an id outside the lists (a reload on #<id>, a hash change: app.js sessionUsable), the server's word, so it holds
 * while this page does not know PiP's id yet (none or another one stored, GET /api/pip not answered: the races that
 * opened PiP as a page before) — the panel then opens once GET /api/pip has answered (pipSync, as after a reload with it
 * open). No state (openSession itself): PiP's id as this page knows it. The switch off: no panel, still no page.
 */
function pipElsewhere(id, state) {
  const sid = String(id);
  if (!(state ? state.projectId === PIP_PROJECT_ID : !!pipNow.id && sid === pipNow.id)) return false;
  if (pipNow.id === sid) { if (pipNow.enabled) openPip(); }
  else { pipPut("session", "piayn.pip.open", "1"); pipSync(); }
  return true;
}
App.on("notAPage", pipElsewhere, 41);
/** PiP's own session opened as a page another way all the same (its /state not read: a failed check lets a route
 *  open the id): the main view closes and the panel opens instead. */
function pipNotAPage(id) {
  if (!pipNow.id || String(id) !== pipNow.id) return;
  queueMicrotask(() => {
    if (current !== pipNow.id) return;
    App.emit("sessionClose", current); // (as a deleted open session closes: no stream, no #id, the empty view)
    openPip();
  });
}
App.on("sessionOpen", pipNotAPage, 34);
App.on("sessionForget", (id) => { if (id === pipNow.id) { pipNow = { ...pipNow, id: null, busy: false }; pipRemember(null); pipLast = null; pipAttsClear(); closePip(false); pipSyncButton(); } }, 54); // PiP deleted here (its attachments too)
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
