// piayn web UI: session list, chat with live tool calls over SSE. With --auth token: login (token -> HttpOnly cookie);
// with the default --auth off the server answers /api/me directly and the login screen never shows.
"use strict";
const $ = (id) => document.getElementById(id);
// UI texts: public/i18n.js (t(key, params), the active locale) with the dictionaries in public/i18n/*.js.
const I18N = window.PiaynI18n;
const t = I18N.t;
const root = document.documentElement;
// Back (a phone's back gesture or button, the browser's) closes the newest layer first - the drawer, a menu, a dialog,
// the file viewer, the Changes view, the find bar, the folder picker - instead of leaving the session (Stage 2.5t,
// public/lib.js layerStack). Each layer's open registers it, its close takes it off. Made here, before any close
// function can run (closeMenu and setDrawer run while the script loads).
const backStack = window.PiaynLib.layerStack({
  state: () => history.state, href: () => location.href,
  push: (st, url) => history.pushState(st, "", url), replace: (st, url) => history.replaceState(st, "", url), go: (n) => history.go(n),
  defer: (f) => setTimeout(f, 0), later: (f, ms) => setTimeout(f, ms), clear: (id) => clearTimeout(id),
});
// popstate comes before hashchange: the layers above the entry landed on are closed before the route is read
addEventListener("popstate", () => backStack.onPop());
// Hooks (Stage 3.0i; lib.js hookRegistry): the hub functions emit, the features register next to their own code with
// App.on(name, fn, order) at the top level, on one line (public/app.d fragments too; boot starts after them). Orders run
// ascending, so where a registration sits in the file does not matter; today's are pinned by tests/hooks.test.ts, and a
// new handler takes a free number between the ones it must follow and precede.
// - "state" (state): render, after the log is reconciled: the rest of the page follows the session's state
// - "sessionOpen" (id): openSession, once the composer holds the new session's text: the old session's parts reset
// - "relocalize" (): a language switch: every text built here is rebuilt in place
// Stage 3.0o: the append-only lists are hooks too, each entry registered next to its feature:
// - "launcher" (L): each time the launcher opens (or relocalizes; web/features/launcher): L.add(item), L.act(label, icon, run, more)
// - "sessionMenu" (menu, s) / "headMenu" (menu, p): the session's (a row's ⋯) and the project header's menu, collected
//   each time they open (web/core/menus.ts, Stage 8.5g): menu.item({ act, icon, label | text, run, ... }), menu.sep()
// - "submit" ({ value, full }): the composer's send, before the message path, through App.first: the first handler that
//   returns a truthy value (a promise, or true) took the text and the rest, the message too, do not run (slash commands)
// Stage 3.0p: the session's end:
// - "sessionForget" (id): forgetSession, a session deleted (any, open or not): what each feature keeps for it goes
// - "sessionClose" (id): forgetSession, after "sessionForget", only when it was the open one: the page shows no session
// Stage 3.2f: a tool card's own parts:
// - "toolCard" (n, item, body): fillTool, after it filled a (non-script) tool card: a feature adds what its tool's card
//   shows beyond the call (memory: Approve / Edit / Reject under a remember call); it checks item.name itself
// Stage 3.3i: a user message's own parts:
// - "userCard" (n, item): after the log's user row (web/features/transcript items.tsx, queued too) is drawn: a feature adds a mark of its own (PiP: "via
//   PiP" over a message PiP sent); it checks the item itself
// Stage 3.4b (D104): seams for features that add to a built-in page part (handlers come with the features):
// - "settingsTab" (tab): selectTab, after the tab's own data load, before the URL names it; and catchUp (back to this
//   tab, not under a running sign-in), only while settings is open: a feature adds to a built-in tab (a card in
//   Settings > Models); it checks tab itself and keeps what it added if it is still there (a pane is not rebuilt)
// - "sessionRow" (s, part): the list row's line (web/features/sidebar Row: its HostSlot since Stage 8.5d, D422), after
//   the fork/worktree icons, before the status mark: a feature adds a mark of its own inside `part` (an empty span in
//   the row's .s-line, drawn again when the row's session changed); React parts: slots.ts contribute("sessionRow")
// - "deleteConfirm" (s, add): removeSession, before the confirmation: add(p), during the emit, adds a line to its text,
//   p a value or a promise of a function () => [class, text] (called at each render: a language switch redraws it); what is not a
//   function by 1.5 s (late, rejected, null) adds nothing, nor does one that throws or returns no [class, text]; a
//   handler that throws during the emit keeps the lines added so far and skips the handlers after it (the delete still
//   asks). Without an add the confirmation opens at once, as before
// (Stage 3.6a's hook sessionTree, the sidebar's order, and Stage 4.1e's sessionView, a feature's own view, had one
// handler each: the session list draws its tree and the Priority view itself since Stage 8.5d, web/features/sidebar)
// Stage 3.6i (D130): - "modelChip" (c, m): renderChip, at its end: c the chip's chipRef(), m the model's row (or
//   undefined): a feature beside the model chip follows it (app.d/think-chip.js)
// Stage 3.8h (D151): the sidebar's filter and a new session:
// - "sessionFilter" (): renderSessions, through App.first: a handler that returns a function keeps only the sessions it
//   returns true for (session tags' filter), in every view and while searching; a Projects view group it leaves empty is
//   not drawn. None (or a throw, or no function): every session, as before
// - "sessionCreated" (id): newSession / ensureSession, right after this tab made a session (before its list refresh):
//   a feature gives it something of its own (session tags: the filter's tags)
// Stage 3.9l (D174): the composer's @ list:
// - "mentionItems" ({ sid, m }): updateMention, through App.first: a handler that returns a non-empty array puts those
//   items above the files (the same array for the same list and query, so a pick survives a caret move), each
//   { key, label, fill(o), written }: fill(o) fills its option row, `written` is what a pick puts in place of the @
//   (followed by a space); `label` heads their group. None: the files alone, as before
// Stage 3.9v (D180): Settings > Extensions' cards:
// - "extCard" (row, card): extCard, after it built a switch's card: a feature adds its own setting to its card (checks
//   row.id itself; background tasks: the running tasks per session)
// Stage 4.0b (D189): the file viewer's head:
// - "fileViewer" (v, head): renderFileViewer, at its end: v the FileView shown (null while loading or failed), head the
//   viewer's .fv-head: a feature adds a button of its own there (design mode: Open in Design over an HTML preview)
// Stage 4.1h (D196): the composer's words on their way:
// - "composeText" (x): x.phase "send" (the form's submit, after the "submit" handlers let the message through, before
//   the empty check: x.sid, x.text the message with its pastes put back, which a handler may change; x.sent, a list
//   of functions run once the server accepted it) or "put" (putInComposer: x.sid, x.text the words going into the box,
//   a handler may take part of them). A quote reply puts its passage first (app.d/quote-reply.js)
// (Stage 4.5c's "sessionStream", what this tab kept of the session for its stream, had one handler, the device cache:
// the hub's resume calls web/core/device-cache.ts stream since Stage 8.6b, D425)
// (Stage 4.7c's "projectRow" and 4.7g's "projectChip" and "pickerFoot", the host mode's seams, had no handler since
// Stage 6.5b, D353: gone since Stage 6.6r)
// Stage 4.7z (D236): a session that is not a page:
// - "notAPage" (id, state): through App.first, before a session opens as a page: a handler that returns true takes the
//   id (its own view shows it, e.g. PiP's panel) and nothing opens. From openSession (no state: what the page knows)
//   and from sessionUsable (state: the /state a route read for an id outside the lists, the server's word); a taken id
//   is "elsewhere": a reload drops it as a missing one, a hash change puts the address back. web/features/pip
// Stage 5.0u (D271):
// - "quoteOffer" (row, passage): app.d/quote-reply.js qrLook, each time the Reply pill follows the selection: row the
//   pills' row over the composer, passage the selected passage of one answer ("": none, the pills hidden); a feature
//   puts its own pill in the row once and shows it for a passage (web/features/pip: Ask PiP)
// Stage 5.6n (D296): the composer's quote strips:
// - "quoteStrips" (row, sid, count): app.d/quote-reply.js qrShow, each time the strips are drawn: row the strips' row
//   (Remove all's), sid the open session (null: none), count its waiting quotes; a feature puts its own button in the
//   row once and shows it for them (web/features/pip: Send to PiP)
// (Stage 6.0f's hook streamOpen, the page's streams as they opened, had one handler, app.d/stream-watch.js: the SSE hub
// watches them since Stage 8.5c, D423)
// The list: one name per line (a new hook takes its own line; JSON: no trailing comma, no comment inside).
const App = window.PiaynLib.hookRegistry([
  "state",
  "sessionOpen",
  "relocalize",
  "launcher",
  "sessionMenu",
  "headMenu",
  "submit",
  "sessionForget",
  "sessionClose",
  "toolCard",
  "userCard",
  "settingsTab",
  "sessionRow",
  "deleteConfirm",
  "modelChip",
  "sessionFilter",
  "sessionCreated",
  "mentionItems",
  "extCard",
  "fileViewer",
  "composeText",
  "notAPage",
  "quoteOffer",
  "quoteStrips"
]);
// Log item types (Stage 3.0n; lib.js itemTypeRegistry): makeItem / fillItem build and fill a row through its type's
// spec, registered next to the feature's code with App.itemType("<type>", { make, fill }) at the top level, on one line.
// fill(n, item) fills (and refills) the row; make(item, key, parent), when given, builds it (filled) instead of a plain
// <div>. A type nobody registered shows as a note line (its text), as before the registry.
Object.assign(App, window.PiaynLib.itemTypeRegistry("note"));
// The page's streams (Stage 8.5c, D423; web/core/sse.ts sseHub): the open session's (hub.openSession), the list's own
// feed (hub.syncList: open while the app shows and no session stream is), the aux streams; each watched (Stage 6.0f: a
// stream gone quiet made again), the session's resting while the tab is hidden a minute (Stage 5.7f2). Server-sent
// events' handlers (Stage 3.0r) are registered next to the feature's code with App.onSse("<event>", fn, { stream,
// order }) at the top level, on one line; a stream takes its handlers when it opens. stream: "session", "list" or
// "both"; order: ascending, the order an event's handlers run in. `events` and `listEvents` read the hub's two streams.
const hub = window.PiaynLib.sseHub({
  open: (url) => new EventSource(url),
  now: () => Date.now(), later: (f, ms) => setTimeout(f, ms), clear: (id) => clearTimeout(id), hidden: () => document.hidden,
  appHidden: () => $("app").hidden, current: () => current,
  resume: (id) => DC.stream(id), // (Stage 4.5c: what this tab kept, so the stream starts with only what is new; web/core/device-cache.ts, called once a session opens)
  state: (s) => render(s), down: () => setStatus("status.reconnecting", false),
  authCheck: async () => { const r = await fetch("/api/me", { credentials: "same-origin" }).catch(() => null); if (r && r.status === 401) showLogin(); },
  probe: (id) => checkSession(id, [], fetchState).then((r) => r.status, () => "error"), // (all declared below; called only once a stream opened)
});
Object.defineProperty(window, "events", { get: () => hub.session });
Object.defineProperty(window, "listEvents", { get: () => hub.list });
App.onSse = (event, fn, opts) => hub.on(event, fn, opts);
// Overlays (Stage 3.0s; lib.js overlayRegistry): a dialog, sheet, menu or the drawer registers once, next to its own
// code, with App.overlay("<name>", { close, closeOn: { <occasion>: order, ... } }) at the top level, on one line; the
// places that close several at once call App.closeOverlays("<occasion>"), which runs the closes of that occasion's
// overlays by ascending order. Occasions today: "login" (showLogin: before the login form), "hashchange" (another
// route), "settings" (showSettings), "open:<what>" (an opener: "open:menu", "open:overlay", "open:ctx-dialog",
// "open:launcher", "open:picker", "open:settings"). Back and Esc stay with backStack (the newest layer only).
Object.assign(App, window.PiaynLib.overlayRegistry());
// Slash command runners (Stage 3.2b; lib.js commandRegistry): what "/<name>" does, registered once next to the command's
// code with App.command("<name>", (arg, sid) => ...) at the top level, its first line at column 0 (the body may go on);
// the command's entry (name, args, session; the popup's list) is lib's registerCommand. runCommand runs
// App.commandRun(name). A name registered twice throws; tests/ui-commands.test.ts pairs the runners with COMMANDS.
Object.assign(App, window.PiaynLib.commandRegistry());
// Auxiliary session streams (Stage 3.3d, D96; lib.d/aux-streams.js auxStreamRegistry): a panel (PiP; later a subagent's
// preview) streams another session next to the open one's stream and the list's feed. A feature declares its kind once,
// next to its own code, with App.auxStream("<kind>", { state, open, down, closed, on }) at the top level, on one line,
// and opens / closes with App.openAux(kind, id) -> handle / handle.close(). Its states go only to its own `state`: the
// main view's drawing, the "state" hook and the SSE registry never see them (no session / list / both handler runs on
// an aux stream). At most 2 per tab (HTTP/1.1 shares 6 connections per host across tabs; a third throws "aux_full");
// parked while the tab is hidden for a minute, reopened when it shows. docs/aux-streams.md. (Stage 8.5c: the hub's.)
App.auxStream = (kind, spec) => hub.aux.auxStream(kind, spec);
App.openAux = (kind, id) => hub.aux.openAux(kind, id);
App.closeAux = (why, which) => hub.aux.closeAux(why, which);
App.auxList = () => hub.aux.auxList();
document.addEventListener("visibilitychange", () => hub.visibility()); // (the session's rest, the watches, the aux streams)
addEventListener("online", () => hub.online());
App.overlay("aux-streams", { close: () => App.closeAux("login"), closeOn: { login: 67 } }); // the login form: every aux stream ends (owners reopen theirs)
// The page's one-second clock (Stage 5.5s, D290; review F2, fe-perf §8): every part that says a time each second (the
// working row, a subagent's and a workflow's card times, a limit's and the scheduled messages' countdowns, a !cmd's clock,
// the background panel, the subagents board, the SSH question's seconds, PiP's model check) asks App.tick(fn) instead of
// a setInterval of its own: fn runs at each whole second of this browser's clock while the tab shows, all of them in one
// timer, and once at once when the tab shows again (a hidden tab is not ticked). It returns the stop, a function.
const tickFns = new Set();
let tickTimer = 0;
function tickArm() {
  clearTimeout(tickTimer);
  tickTimer = tickFns.size && !document.hidden ? setTimeout(tickRun, 1000 - (Date.now() % 1000)) : 0;
}
function tickRun() {
  tickTimer = 0;
  for (const f of [...tickFns]) if (tickFns.has(f)) { try { f(); } catch (e) { queueMicrotask(() => { throw e; }); } } // (one that throws stops no other)
  tickArm();
}
App.tick = (fn) => {
  tickFns.add(fn);
  if (!tickTimer) tickArm();
  return () => { tickFns.delete(fn); if (!tickFns.size) tickArm(); };
};
document.addEventListener("visibilitychange", () => { if (!document.hidden && tickFns.size) tickRun(); else tickArm(); });
// Store-backed globals (Stage 8.5a, D421; design 8.5 §2.2): the vanilla names below read and write a field of the page's
// stores (lib.js made them before this script: web/core/stores.ts; the React parts subscribe to the same ones), not a
// `let` of their own: window accessors, so the code here and in app.d reads and assigns them by their bare names as
// before. A change in place (x.push, x[k] = v, a Set's add, lib markSeen on `seen`) would bypass the store: the list's
// actions (LIST, web/core/list.ts) do those, and tests/store-globals.test.ts fails on one in public/. One name per line
// (tests/fragments.test.ts keeps app.d's names apart from these); the list grows wave by wave and goes in 8.8.
// (Stage 8.5j) pk: the folder picker is open (web/features/picker); only read here.
// (Stage 8.5l) ownWorktree: "Own git worktree" for new sessions (web/features/new-session reads it from storage at load).
// (Stage 8.7g) page, settingsTab: the settings dialog (web/features/settings); themePref, showThinking, foldActivity,
// appearance: Settings > General's choices (web/features/general draws them; web/core/prefs.ts sets them, Stage 8.7i).
const STORES = window.PiaynLib.pageStores();
const STORE_VARS = {
  current: ["session", "sid"],
  sessionList: ["list", "sessions"],
  archivedList: ["list", "archived"],
  sessionMore: ["list", "more"],
  archivedMore: ["list", "archivedMore"],
  sessionsLoaded: ["list", "loaded"],
  projects: ["list", "projects"],
  projectsLoaded: ["list", "projectsLoaded"],
  projectsUnreadable: ["list", "projectsUnreadable"],
  projLists: ["list", "projLists"],
  sideView: ["list", "view"],
  closedProjects: ["list", "closed"],
  extraTitle: ["list", "titles"],
  seen: ["list", "seen"],
  marked: ["list", "marked"],
  since: ["list", "since"],
  pk: ["ui", "picker"],
  ownWorktree: ["ui", "ownWorktree"],
  lastState: ["session", "state"],
  busy: ["session", "busy"],
  compacting: ["session", "compacting"],
  queuedCount: ["session", "queuedCount"],
  liveNow: ["session", "liveNow"],
  liveSeen: ["session", "liveSeen"],
  liveActive: ["session", "liveActive"],
  liveFor: ["session", "liveFor"],
  stick: ["session", "stick"],
  earlier: ["session", "earlier"],
  busyMode: ["composer", "busyMode"],
  sendInterrupt: ["composer", "sendInterrupt"],
  page: ["ui", "page"],
  settingsTab: ["ui", "settingsTab"],
  themePref: ["ui", "themePref"],
  showThinking: ["ui", "showThinking"],
  foldActivity: ["ui", "foldActivity"],
  appearance: ["ui", "appearance"],
  sending: ["composer", "sending"],
  sendHold: ["composer", "hold"],
  shownFor: ["composer", "shownFor"],
  browsing: ["composer", "browsing"]
};
/** Makes window[name] read and write field `field` of store `st` (the same value again: no write, Stage 8.6a). */
function storeVar(name, st, field) {
  Object.defineProperty(window, name, { get: () => st.getState()[field], set: (v) => { if (!Object.is(st.getState()[field], v)) st.setState({ [field]: v }); }, configurable: true, enumerable: false });
}
for (const [name, [s, field]] of Object.entries(STORE_VARS)) storeVar(name, STORES[s], field);
// The sidebar's data actions (web/core/list.ts): the lists' order rules, the projects, the seen marks
const LIST = window.PiaynLib.pageList({ api: (p) => api(p), storage: () => store(), onProjects: () => syncReady() });
// The open session's actions (web/core/session.ts, Stage 8.6a, D424): opening one, its states' data, its end; what they
// do to the page is here (functions declared below, called only once a session opens)
const SESSION = window.PiaynLib.pageSession({
  notAPage: (id) => { if (!App.first("notAPage", id)) return false; syncHash(); return true; },
  title: (id, title) => openTitle(id, title),
  streamOpen: () => !!events && events.readyState !== EventSource.CLOSED,
  park: (id) => parkComposer(id),
  opened: (id) => App.emit("sessionOpen", id),
  focus: (opened) => { if (opened && desktop() && text) text.focus(); }, // desktop: ready to type in (a phone would pop its keyboard over the transcript)
  stream: (id) => hub.openSession(id),
  closeStream: () => hub.closeSession(),
  forget: (id) => forgetSession(id),
  goneNotice: (id) => { if (id !== deleting) notice(() => t("session.deleted")); }, // (not for this tab's own delete)
  syncList: () => hub.syncList(),
  refresh: () => { refreshSessions().catch(() => {}); },
});
// The session cache on the device (web/core/device-cache.ts, Stage 4.3d, D206; TypeScript since Stage 8.6b, D425): a
// session this browser showed before shows again at once (its kept state drawn into the empty log, marked
// #log[data-cached] until the server's state comes), and its stream asks for only what is new (the hub's resume)
const DC = window.PiaynLib.pageDeviceCache({
  me: () => lastMe, current: () => current, lastState: () => lastState,
  listed: (id) => knownSessions().some((s) => s.id === id),
  logEmpty: () => !$("col").childElementCount,
  paint: (state) => { render(state, true); setView(false); $("log").dataset.cached = "1"; if (stick) $("log").scrollTop = $("log").scrollHeight; },
  unmark: () => { delete $("log").dataset.cached; },
  render: (state) => render(state),
  reopen: (id) => { if (events) events.close(); openSession(id); },
});
App.on("sessionOpen", (id) => DC.show(id), 157); // (after 150's empty view)
App.on("state", (state) => DC.saw(state), 197);
App.on("sessionClose", () => DC.closed(), 187);
App.on("sessionForget", (id) => DC.forget(id), 77);
App.overlay("device-cache", { close: () => DC.signedOut(), closeOn: { login: 87 } }); // (not a layer: what the login form ends, as aux-streams)
App.onSse("open", () => { DC.ctx(); }, { stream: "both", order: 137 }); // a load's first stream: prune and warm up (or delete when off)
addEventListener("pagehide", () => DC.flushAll(true));
document.addEventListener("visibilitychange", () => { if (document.hidden) DC.flushAll(true); });
// (a Mermaid diagram the render frame drew, kept on the device: web/features/rich/render.ts reads the page's DC, Stage 5.7t4, D310)
// (busy, compacting: store-backed, STORE_VARS, Stage 8.6a; sending: a message, a command or a !cmd on its way,
// store-backed since Stage 8.7a)
let cmdPop = null; // the composer's / command popup while it shows: { q, items, pick } (see public/app.d/commands.js); { arg, items, pick, key } for "/thinking <level>" (Stage 3.6h)
// (stick: the log follows new output, off while the reader has scrolled up, syncJump; liveNow, liveSeen, liveActive, liveFor:
// the working row's clock, when this tab first saw the row, whether the log shows progress above it, the state the clock
// is of — store-backed, STORE_VARS, Stage 8.6a; web/core/session.ts take sets them; the midnight redraw: web/features/transcript)
// The composer (Stage 8.7a, D427): web/core/composer.ts's actions over the `composer` store (what each session's box
// holds, drafts and history, long pastes, the keys, the send and its hold, Stop and Esc twice, the busy mode, the notice
// line), its box drawn by web/features/composer (#text, uncontrolled: read here through the `text` accessor below).
// Busy input (busyMode, store-backed): what a message sent while the agent works does ("steer": placed after the current
// tool round, "followUp": after the answer ends; remembered); Interrupt (Stage 3.8b, D145; sendInterrupt): the next one
// stops the run first, one use. What the composer still asks of this page (its other parts move in 8.7b-c) is its env.
const COMPOSER = window.PiaynLib.pageComposer({
  el: () => $("text"), form: () => $("form"), storage: () => store(), t: (k, p) => t(k, p),
  mac: () => isMac, touch: () => coarse.matches,
  commandKey: (e) => commandKey(e), mentionKey: (e) => mentionKey(e),
  popupShown: () => !!STORES.composer.getState().mention || !$("cmd").hidden, closePopups: () => { closeMention(); closeCommands(); },
  closeCommands: () => closeCommands(), typed: () => updateMention(),
  gate: () => { $("attach").disabled = !providerReady; return { ready: providerReady, blocked: providerReady ? "" : blockText() }; },
  sessionSent: () => [...$("col").querySelectorAll(".msg-user:not(.queued)")].map((n) => n.__text || ""), // (oldest first; queued ones are not sent yet)
  keepNotice: (action) => action === signInAction && signInMarks.has(signInNoticeFor),
  first: (name, arg) => App.first(name, arg), emit: (name, arg) => App.emit(name, arg),
  refreshMe: () => refreshMe(), blockText: () => blockText(), creating: () => creating,
  ensureSession: (title) => ensureSession(title), rawTitle: (s) => rawTitle(s),
  attachments: () => ATTS,
  api: (path, init) => api(path, init), uuid: () => uuid(), requestErrorText: (code, msg, params) => requestErrorText(code, msg, params),
  askedForProject: (err) => askedForProject(err), vision: () => vision,
  sent: (sid) => { stick = true; if (sid === current) refreshSessionModel(); }, refreshSessions: () => { refreshSessions().catch(() => {}); },
  stopCompaction: (id) => compactPending.delete(id),
  escAllowed: () => !$("app").hidden && page !== "settings" && !pk && !document.body.classList.contains("drawer-open"),
});
COMPOSER.loadMode();
// Attachments (Stage 8.7b: web/core/attachments.ts over the composer store, its chips web/features/composer's): per-session
// drafts in memory, the server's limits from /api/me. ATTS.install (the paperclip, drag and drop): the React part.
const { formatBytes, uploadUrl, uploadErrorText, requestErrorText, RETRYABLE, pasteName } = window.PiaynLib;
let vision = true, meVision = true, uploadMax = 10 * 1024 * 1024, creating = null;
const ATTS = window.PiaynLib.pageAttachments({
  t: (k, p) => t(k, p), storage: () => store(), notice: (msg, kind) => notice(msg, kind), ready: () => providerReady, uploadMax: () => uploadMax,
  ensureSession: (title, ask) => ensureSession(title, ask), askedForProject: (err) => askedForProject(err), showLogin: () => showLogin(), api: (path) => api(path),
  focusBox: () => { if (!mobile.matches) text.focus(); }, appShown: () => !$("app").hidden, form: () => $("form"),
});
/** Files for the open session's next message (a paste, a drop, the paperclip, the folder picker's Open; the e2e). */
function addFiles(files, pasted) { return ATTS.add(files, pasted); }
App.on("sessionForget", (id) => ATTS.forget(id), 20); // its uploads (files stay in the project folder) and its kept references
App.on("state", (state) => ATTS.restore(state), 184); // (Stage 4.6b, D213) its finished uploads back after a reload
// (sendHold, store-backed since Stage 8.7a: a message on its way, { sid, going: the keys of its files }; that session's
// box holds still. The composer's text is per session too, parked by COMPOSER.park when another one opens.)
// Stage 2.4e: the composer text is also mirrored to localStorage (piayn.draft.<sid>, "new" with no session open; see
// public/app.d/drafts.js), so a reload or a server restart keeps it. Memory stays the source of truth (storage lags
// by the debounce and may refuse). Attachments: since Stage 4.6b the references of finished uploads only (never bytes,
// piayn.attached.<sid>; see public/app.d/attachments.js).
const { readDraft, writeDraft, rememberSent } = window.PiaynLib;
const store = () => { try { return localStorage; } catch { return null; } };
// (shownFor, browsing: store-backed since Stage 8.7a; the drafts' writes and the history: web/core/composer.ts)
let draftsPruned = false; // stale piayn.draft.* keys are removed once per load (refreshSessions)
// the open composer's draft: while ↑/↓ shows a recalled text, the typed one is kept aside
const composerDraft = () => COMPOSER.draft();
// Stage 2.5n: long pastes. A paste over PASTE_LINES / PASTE_CHARS goes into the box as a "[Pasted #n: 300 lines]" token
// (lib.js pasteLabel); its text is kept per session here and in localStorage (piayn.pastes.<sid|new>, next to the
// draft, so a reload keeps both) and replaces the token when the message is sent (expandPastes). A token deleted from
// the box keeps its paste until the message is sent (keepPastes then): undo, redo, cut + paste and a drag inside the box
// bring the token back and it still expands; nothing is dropped before that, so a paste number is never reused for
// another text meanwhile (nextPasteId). A command run or a forgotten session drops them with its draft.
// (web/core/composer.ts keeps them: pastesOf, setPastes, keepPastes)
const pastesOf = (sid) => COMPOSER.pastesOf(sid);
const setPastes = (sid, obj) => COMPOSER.setPastes(sid, obj);
// a forgotten session's pastes; the open one's go with its text, which stays in the composer as the no-session draft
App.on("sessionForget", (id) => COMPOSER.forgetPastes(id), 40);
// Settings (#settings/<tab>; web/features/settings since Stage 8.7g). page (store-backed): "chat" or "settings" (the
// dialog over the app), independent of data-view (SSE renders flip that one). providerReady: /api/me says a provider is configured (optimistic until it
// answers: an old server without the field counts as configured). (Settings > Providers: web/features/providers since Stage 8.7h)
let providerReady = true;

// crypto.randomUUID needs a secure context (https or localhost); over plain http on the Tailscale IP it is undefined.
// crypto.getRandomValues works everywhere, so build a v4 UUID from it.
function uuid() {
  if (window.isSecureContext && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

async function api(path, opts = {}) {
  const res = await fetch(path, { credentials: "same-origin", headers: { "content-type": "application/json" }, ...opts });
  if (res.status === 401) { showLogin(); throw new Error("unauthorized"); }
  const body = await res.json().catch(() => ({}));
  // code (+ params): stable error codes the UI shows in its own language; message: the server's (English) text
  if (!res.ok) { const e = new Error(body.error || res.statusText); e.code = body.code; e.params = body.params; throw e; }
  return body;
}
/** (Stage 5.5v, review F4) A request that met a sign-out: api's 401, with no code (the login form shows; nothing else is said). */
function loggedOut(err) { return err.message === "unauthorized" && !err.code; }
function el(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; }
const icon = (name, cls) => window.PiaynLib.icon(document, name, cls); // Lucide icon from the inline sprite
const { markedText } = window.PiaynLib;
// The composer's @ popup (Stage 8.7b: web/features/composer/mentions.ts): what app.d/commands.js and the composer's keys call
function closeMention() { bridgeCall("mentionClose"); }
function updateMention() { bridgeCall("mentionUpdate"); }
function mentionKey(e) { return !!bridgeCall("mentionKey", e); }
const { COMMANDS, parseCommand, commandQuery, suggestCommands, commandText, serverCommands, commandTyped, matchModels, thinkingFor, thinkingArgQuery, thinkingOptions, reasoningModels } = window.PiaynLib;
const { planToggle, restartedServer, scheduleWhen, scheduleCount } = window.PiaynLib; // (scheduleCount: web/features/schedules reads it from PiaynLib, Stage 5.0m)

// (the form controls — uiSeg, uiCheck, uiInput — are web/ui/controls.tsx's: their last vanilla user, Settings > Providers'
// limits card, became React in Stage 8.7h)
// ---- modal sheets (Stage 5.5o, review F1): what the sheets over the app share (all designs, Running now with its
// subagents board tab (Stage 5.6b), the subagents list, the SSH login question, push, usage, PR watch, the branch picker, background,
// scheduled messages; public/app.d). A sheet is a <div class="confirm …"> in the body, outside #app: a backdrop and a
// dialog panel; it shows as a back-stack layer with #app inert behind it, keeps Tab inside it and gives the focus back to
// where it was opened from. Each keeps its own state, contents, keys, first focus and overlay line.
/**
 * A sheet's frame: <div class="confirm {box}" id hidden> holding a .cf-backdrop (`backdrop`: its id) and a <{tag}
 * class="cf-panel {panel}" role=dialog aria-modal> labelled by the element `title` names; `focusable`: the panel takes
 * the focus of a click on its plain parts (tabIndex -1). The caller fills the panel and appends the box to the body.
 */
function sheetFrame({ id, box: boxCls, panel: panelCls, tag = "div", title, backdrop, focusable = false }) {
  const box = el("div", `confirm ${boxCls}`);
  box.id = id;
  box.hidden = true;
  const back = el("div", "cf-backdrop");
  if (backdrop) back.id = backdrop;
  const panel = el(tag, `cf-panel ${panelCls}`);
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-modal", "true");
  panel.setAttribute("aria-labelledby", title);
  if (focusable) panel.tabIndex = -1;
  box.append(back, panel);
  return { box, back, panel };
}
/** A sheet opens: what closes for one closes (occasion "open:overlay"), and the drawer; returns where the focus was (its opener), or null. */
function sheetOpener() {
  App.closeOverlays("open:overlay");
  const a = document.activeElement;
  if (document.body.classList.contains("drawer-open")) setDrawer(false);
  return a && a !== document.body ? a : null;
}
/** The sheet `box` shows: back-stack layer `name` (Back runs `back`), #app inert behind it. */
function sheetShow(box, name, back) {
  box.hidden = false;
  backStack.open(name, back);
  $("app").inert = true;
}
/** It hides: its layer goes, `clean` empties what it showed, #app is not inert (`inert`: as it was, for one that may open over another modal). */
function sheetHide(box, name, clean, inert = false) {
  backStack.close(name);
  box.hidden = true;
  if (clean) clean();
  $("app").inert = inert;
  syncInert();
}
/** The focus goes back to `n` (where a layer was opened from) if it can still take it: in the page, not inert, shown; true if it did. */
function focusBack(n) {
  if (!n || !n.isConnected || n.closest("[inert]") || !n.getClientRects().length) return false;
  n.focus();
  return true;
}
/** Tab in a modal (`stops`: its focus stops in order): past the last one to the first, Shift+Tab before the first to the last; between them the browser's own move. */
function trapTab(e, stops) {
  if (!stops.length) return;
  const i = stops.indexOf(document.activeElement);
  if (e.shiftKey && i <= 0) { e.preventDefault(); stops[stops.length - 1].focus(); }
  else if (!e.shiftKey && i === stops.length - 1) { e.preventDefault(); stops[0].focus(); }
}
/** Tab and Shift+Tab step through `stops` in a ring, every press (a full view: the file viewer, Changes, a phone's sheet). */
function cycleTab(e, stops) {
  if (!stops.length) return;
  const i = stops.indexOf(document.activeElement);
  e.preventDefault();
  stops[(i + (e.shiftKey ? -1 : 1) + stops.length) % stops.length].focus();
}

// ---- the focus across a redraw (Stage 5.5q, review F2): replaceChildren takes a focused control out of the page and
// the focus falls to the body (a keyboard user's place gone, Stage 5.0x); a part drawn again by its data keys finds the
// same control in its new copy
/**
 * The focused control in `box`, by its data-<attr> (a dataset name, e.g. "uiKey" for data-ui-key; several: all of them
 * name it), taken before `box` is drawn again; with `caret`, its selection too. Returns restore({scroll, enabled}): the
 * control with the same key in `box` now takes the focus (`scroll` false: without scrolling to it; `enabled`: not a
 * disabled one, which answers "disabled"), its selection put back; true if it did, false if there is none. restore.key:
 * the key taken ("" when the focus was elsewhere).
 */
function keepFocus(box, attr, caret = false) {
  const a = document.activeElement, names = Array.isArray(attr) ? attr : [attr];
  const vals = names.map((k) => (a && box.contains(a) && a.dataset ? a.dataset[k] : undefined));
  let from = null, to = null;
  if (caret && vals.every(Boolean)) { try { from = a.selectionStart; to = a.selectionEnd; } catch {} }
  const restore = (o = {}) => {
    if (!restore.key) return false;
    const n = box.querySelector(names.map((k, i) => `[data-${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}="${CSS.escape(vals[i])}"]`).join(""));
    if (!n) return false;
    if (o.enabled && n.disabled) return "disabled";
    n.focus(o.scroll === false ? { preventScroll: true } : undefined);
    if (typeof from === "number") { try { n.setSelectionRange(from, to); } catch {} }
    return true;
  };
  restore.key = vals.every(Boolean) ? vals.join("\u0000") : "";
  return restore;
}
/** The focus on tool card `n`'s line (its summary) when it was lost: on the page's body, or on a node a redraw removed (PR comment, memory: their buttons drawn again or gone). */
function lineFocus(n) {
  const sm = n.isConnected && n.querySelector(":scope > summary");
  if (sm && (!document.activeElement || document.activeElement === document.body || !document.activeElement.isConnected)) sm.focus();
}

// ---- message lines (Stage 5.5u, review F4)
/**
 * A message line: `m` shows fn() (a function: a language switch draws it again; none: hidden and empty) with the
 * classes `base` and `kind` ("error", "warn", ...). `live`: a live region's text is set only when it changes (set
 * again, it is read again). The caller keeps {fn, kind} to draw it again.
 */
function msgLine(m, fn, kind, base = "pv-meta", live = false) {
  m.hidden = !fn;
  const txt = fn ? fn() : "";
  if (!live || m.textContent !== txt) m.textContent = txt;
  m.className = `${base} ${kind || ""}`.trim();
}
/** A failed request's line as a function (a language switch draws it again): its code's text, else the `fallback` key's. */
function errLine(err, fallback) {
  return () => (err.code ? requestErrorText(err.code, err.message, err.params) : t(fallback));
}

// ---- menus (Stage 5.5t, review F3): what the project chooser, a session's ⋯, a project header's ⋯ and the fork / resend
// menu share; each keeps its own opening, closing, outside click and overlay line
/** A menu's keys: ↑ ↓ (round), Home, End among `items`; Esc (that goes no further: not the drawer's, not an Esc-Esc stop) and Tab close it with `close(true)` (the focus back on its button). */
function menuKeys(e, items, close) {
  const i = items.indexOf(document.activeElement);
  const go = (n) => { e.preventDefault(); items[(n + items.length) % items.length].focus(); };
  if (e.key === "ArrowDown") go(i + 1);
  else if (e.key === "ArrowUp") go(i - 1);
  else if (e.key === "Home") go(0);
  else if (e.key === "End") go(items.length - 1);
  else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(true); }
  else if (e.key === "Tab") { e.preventDefault(); close(true); }
}
/** Menu `m` (position:fixed, `w` x `h`) under the rectangle `r` of what opened it, above it when there is no room below, its `align` edge ("left" or "right") on r's, inside the window's 8 px margin. */
function placeUnder(m, r, align, w = m.offsetWidth, h = m.offsetHeight) {
  m.style.left = `${Math.max(8, Math.min(align === "right" ? r.right - w : r.left, innerWidth - w - 8))}px`;
  let top = r.bottom + 4;
  if (top + h > innerHeight - 8) top = Math.max(8, r.top - h - 4);
  m.style.top = `${top}px`;
}
/** A menu's "Own git worktree" item: a checkbox item (data-act "worktree"; its menu's click toggles it and keeps the menu open). */
function worktreeItem(checked, label, hint) {
  const wt = el("button", "wt-opt");
  wt.type = "button";
  wt.setAttribute("role", "menuitemcheckbox");
  wt.setAttribute("aria-checked", String(checked));
  wt.dataset.act = "worktree";
  wt.title = t(hint);
  const box = el("span", "wt-box");
  box.append(icon("check"));
  wt.append(box, el("span", "", t(label)));
  return wt;
}

// ---- this browser's display choices (theme, thinking, keep activity folded, appearance): web/core/prefs.ts since Stage
// 8.7i (lib.js: applied here, while this loads; Settings > General sets them)
window.PiaynLib.prefsInit();

// ---- language: the pickers in Settings > General (web/features/general, Stage 8.7g) and on the login card
// (web/features/frame, Stage 8.7i). PiaynI18n picked the locale at load (saved choice, else navigator.languages) and
// filled the data-i18n texts; a switch re-renders everything app.js built itself, in place: the open session, its
// stream, the composer text, the drafts and the scroll position are kept.
/** A language switch: each feature registers its rebuild next to its own code (App.on("relocalize", ...)). */
function relocalize() {
  App.emit("relocalize");
}
I18N.onChange(relocalize);

// ---- the sidebar's drawer (below 900px; collapsible on a desktop), what is inert, the login form: web/features/frame
// since Stage 8.7i (drawer.ts, login.ts). These adapters stay for app.js's and app.d's callers.
const mobile = matchMedia("(max-width: 899px)");
const coarse = matchMedia("(pointer: coarse)");
const desktop = () => !mobile.matches && !coarse.matches; // (a touch screen at any width counts as a phone)
function setDrawer(open) { bridgeCall("setDrawer", open); }
function syncInert() { bridgeCall("syncInert"); }
function openSidebar() { bridgeCall("openSidebar"); }
// Every 401 lands in showLogin (the "login" occasion's overlays close first, Stage 3.0s); showApp: the lists, then the session
function showLogin() { bridgeCall("showLogin"); }
function showApp(pre) { return Promise.resolve(bridgeCall("showApp", pre)); }

// ---- session list: title + relative time, grouped by day (today / yesterday / previous 7 days / older), filtered by the search box
const { sessionTitle, rawTitle, rawTitleFromState, fullTime, relTime, dayGroup, filterSessions, checkSession, titleFromState, headerTitle, resolveHash, normalizeTitle, isArchived } = window.PiaynLib;
// sessionList: the server's active sessions (GET /api/sessions); archivedList: its archived ones (?archived=1), loaded
// only while the Archived view is shown (and kept afterwards as a cache for titles and the archived pill). (Stage 5.0b)
// sessionMore / archivedMore: the server's word on whether each list stopped short (its scan cap or 200 rows; undefined
// from an older server: sessionListFull counts the rows as before). All store-backed (STORE_VARS, Stage 8.5a).
let archivedLookup = null;
// (projLists: the Projects view's per-project lists, loaded while the active list is full; see ensureProjectList)
const knownSessions = () => LIST.knownSessions();
// Projects (GET /api/projects, refreshed with the session list). Every session belongs to one (rows and /state carry
// projectId); there is no default project: with no usable project, "New session" asks for one (askForProject). The
// sidebar has three views: "recent" (day groups), "projects" (one group per project, foldable: piayn.closedProjects) and
// "archived"; recent / projects is remembered (piayn.sideView).
const { projectColor, projectLabel, projectPlace, sessionProject, groupByProject, newSessionTarget, projectAskReason, projectReasonText, pathCrumbs, pushRecent, sideViewChoice, displayPath, sessionListFull, mergeSessionLists, projectEmptyState } = window.PiaynLib;
// (projects, projectsLoaded, projectsUnreadable, sideView, closedProjects: store-backed, STORE_VARS; read from storage
// once here: the view, the folded projects - LIST.setClosed stores a change - and the seen marks)
LIST.load();
const sessionProjects = {}; // session id -> project id, for sessions not (yet) in a list: just created, or an #id older than the list
const sessionWorktrees = {}; // session id -> its worktree {branch} (POST /api/sessions, /state), for sessions not (yet) in a list
// (Stage 6.8k, D365) the new sessions whose worktree is being made (POST /api/sessions answered worktreePending, /state;
// a list row says it too), and the last `event: worktree` bodies by id (web/features/new-session since 8.5l: how one ended, also for
// an answer that comes after it)
const sessionPrepares = new Set(), wtHeard = new Map();
// (Stage 8.5l) tookSession: web/features/new-session (app.js's shim below)
// (Stage 8.5l) The new-session flow is web/features/new-session/model.ts: "Own git worktree" (ownWorktree: store-backed,
// ui.ownWorktree), postSession, newOnce (one at a time per project; newPending.has: one on its way there), tookSession,
// newTarget, targetReady, askForProject, newSession, syncNewTarget, syncNewBusy. These names stay for the page's callers.
function postSession(pid) { return bridgeCall("postSession", pid); }
function newOnce(pid, make) { return bridgeCall("newOnce", pid, make); }
function tookSession(r, pid) { return bridgeCall("tookSession", r, pid); }
const newPending = { has: (pid) => !!bridgeCall("newBusy", pid) };
const busyMark = (b, on) => { if (!b) return; if (on) b.setAttribute("aria-busy", "true"); else b.removeAttribute("aria-busy"); };
function syncNewBusy() { bridgeCall("syncNewBusy"); }
const projectById = (id) => projects.find((p) => p.id === id);
// The active list holds only the 200 most recent sessions. While it is full, each expanded group of the Projects view
// also loads its project's own list (GET /api/sessions?project=<id>, no scan cap), so a project whose sessions are all
// older never claims "No sessions". projLists: project id -> { gen, rows (null until loaded), loading, failed, error };
// projListGen grows with every list refresh, so each loaded list is fetched again once per refresh.
// (Stage 4.8g, D243) As the active list (refreshSessions, D240): the events heard while a project's list was on its way
// are applied to its rows again once taken, and an answer whose slot a newer request or a refresh took meanwhile is
// left out (web/core/list.ts ensureProjectList since Stage 8.5a). Drawn again once it settled.
function ensureProjectList(pid) { LIST.ensureProjectList(pid, () => { if (sideView === "projects") renderSessions(); }); }
/** Keep the per-project lists in step with a rename / archive / delete done in this tab (until their next load). */
const patchProjLists = (id, row) => LIST.patchProjLists(id, row);
const projectOfSession = (s) => projectById(sessionProject(s));
/** The open session's project id (its list row, else what its creation or /state said), or null. */
function currentProjectId() {
  if (!current) return null;
  const e = knownSessions().find((s) => s.id === current);
  return e ? sessionProject(e) : sessionProjects[current] || null;
}
/** Where "New session" (button, shortcut, a first message or attachment with no session open) creates the session (null: none). */
const newTarget = () => bridgeCall("newTarget") ?? null;
// newTarget() reads the projects and the active session list, and right after the app shows (showApp) both may still be
// on the way: a "New session" then asked for a first project that exists, or picked one by the projects alone (Stage
// 3.0l). After the wait, showApp's refreshSessions (it awaits both requests first) has already auto-opened the most
// recent session, so the target is that session's project, as for a click after the load, and a first message
// (ensureSession) goes into that session. sessionsLoaded: GET /api/sessions has answered once; sessionsLoading:
// refreshSessions' request until then.
let sessionsLoading = null; // (sessionsLoaded: store-backed)
function targetReady() { return bridgeCall("targetReady") ?? null; }
function askForProject(opts = {}) { bridgeCall("askForProject", opts); }
/** (Stage 8.5j) The folder picker (web/features/picker): "new" adds a folder and starts a session there, "add" only adds it. */
function openPicker(mode, opts) { bridgeCall("openPicker", mode, opts); }
/** ensureSession's error when it had to ask for a project instead: the caller shows nothing more. */
const askedForProject = (err) => !!(err && err.askedForProject);
/**
 * The open session, or one made for a first message, attachment or !cmd (one shared promise: files added before the
 * first session exists all go into the one it creates). No project yet: the folder picker asks (`ask`: what waits there).
 */
function ensureSession(title, ask) {
  if (current) return Promise.resolve(current);
  creating ??= (async () => {
    const wait = targetReady(); // the lists may still be loading (as newSession)
    if (wait) {
      await wait;
      if ($("app").hidden) throw new Error("unauthorized"); // a 401 meanwhile: the login shows (as api() throws it), no picker
      if (current) return current; // a session opened meanwhile
    }
    const pid = newTarget();
    if (!pid) { askForProject(ask); throw Object.assign(new Error("project_required"), { askedForProject: true }); }
    // (Stage 6.8g) one at a time per project, as newSession: a session on its way there (a click) is the one
    return newOnce(pid, async () => {
      const r = await postSession(pid), id = r.id;
      // (Stage 6.8k) its worktree not made after all (heard first): the notice said why
      if (!tookSession(r, pid)) throw Object.assign(new Error("worktree_failed"), { code: "worktree_failed", askedForProject: true });
      App.emit("sessionCreated", String(id)); // (Stage 3.8h) e.g. the tag filter's tags
      openSession(id, title || t("session.new"));
      refreshSessions().catch(() => {});
      return String(id);
    });
  })().finally(() => { creating = null; });
  return creating;
}
/** GET /api/projects (one at a time; syncReady after it: LIST's onProjects). `via`: boot's own api. */
function loadProjects(via) { return LIST.loadProjects(via); }
/**
 * The sidebar's list drawn again now (web/features/sidebar drawList, Stage 8.5d: React, its rows keyed by session id;
 * the search box's text goes with it), with the page parts that follow it: the open session's last answer seen, the
 * row menu kept on its row (S2's closeRowMenu / keepRowMenu) and the header.
 */
function renderSessions() {
  seeOpen(); // the open session's last answer is seen before its row is drawn (Stage 2.5c)
  const menuKept = closeRowMenu(); // a row menu stays on its row's ⋯ (keepRowMenu)
  bridgeCall("drawList");
  keepRowMenu(menuKept);
  syncHeader();
}
App.on("relocalize", renderSessions, 70); // also syncs the header title of an open session
App.on("sessionClose", renderSessions, 180);
/** Keep the header in step with the open session's title (list refresh, state updates), not only on openSession. */
// (lastState: the open session's last state, store-backed, STORE_VARS, Stage 8.6a)
function syncHeader(state) {
  // before the early return: with no open session there is nothing to rename and nothing archived
  $("title-btn").disabled = !current;
  syncProjectChip();
  syncNewTarget();
  const entry = current ? knownSessions().find((s) => s.id === current) : undefined;
  $("archived-pill").hidden = !isArchived(entry);
  if (current && state) lastState = state;
  syncWorktreePill(entry, current ? lastState : null);
  if (!current) syncTab(); // the tab's title: piayn with no session open, else the header's (below)
  if (!current) return;
  const t = headerTitle(entry, state || lastState, extraTitle[current]);
  if ($("title").textContent !== t) $("title").textContent = t;
  syncTab();
}
App.on("state", syncHeader, 40);
App.on("relocalize", () => { if (!current) $("title").textContent = t("session.new"); }, 80);
App.on("sessionClose", () => { $("title").textContent = t("session.new"); }, 70);
/**
 * The header's branch pill (Stage 2.5b): the open session's git branch, or its detached commit, for every session in a
 * repository (state.branch from /state and the SSE state, src/branch.ts); until the head is known (no state yet, or
 * state.branchPending), a worktree session's branch (its list row, else what its creation or /state said).
 * PiaynLib.branchPill picks the text and title.
 */
function syncWorktreePill(entry, state) {
  const wt = current ? (entry ? entry.worktree : sessionWorktrees[current]) : null;
  // (Stage 6.8k, D365) its worktree is being made: "Preparing its folder" (not the project folder's branch the state names)
  const preparing = !!current && !(wt && wt.branch) && (sessionPrepares.has(current) || !!(entry && entry.worktreePending && !sessionWorktrees[current]));
  const b = !current ? null : preparing ? { text: t("worktree.preparing"), title: t("worktree.preparingTitle") } : window.PiaynLib.branchPill(state, wt), text = b ? b.text : "";
  const pill = $("wt-pill");
  pill.hidden = !b;
  pill.classList.toggle("detached", !!(b && b.detached));
  pill.classList.toggle("preparing", preparing);
  busyMark(pill, preparing);
  if ($("wt-branch").textContent !== text) $("wt-branch").textContent = text;
  if (b) { pill.title = b.title; pill.setAttribute("aria-label", b.title); }
}
const fetchState = (path) => fetch(path, { credentials: "same-origin" });
// own titles ("" = none) of opened sessions outside the lists (older than the list's 200, or a subagent / team member):
// the first message from their state when opened, then a rename, the model's title (event: title) or a child's own
// name (app.d/subagents.js); a list refresh (sessionUsable) fills a missing one only, never undoes a kept one (Stage 3.7n).
// extraTitle: store-backed (STORE_VARS), set with LIST.setTitle
/**
 * Can the session named by #id be opened? The list holds only the most recent 200, so an id outside it is checked
 * with its state endpoint (PiaynLib.checkSession): only a 404 drops it ("missing"); a 401 shows the login form and
 * keeps the #id ("login"); any other failure keeps it and shows an error ("ok").
 */
async function sessionUsable(id) {
  const r = await checkSession(id, knownSessions(), fetchState); // a known archived session needs no request
  if (r.status === "login") { showLogin(); return "login"; }
  if (r.status === "missing") return "missing";
  // (Stage 4.7z, D236) a session another view shows (PiP: the panel), by the server's word: never opened as a page
  if (r.state && App.first("notAPage", id, r.state)) return "elsewhere";
  if (r.status === "error") notice(() => t("session.checkFailed", { id, error: r.error }));
  if (r.state && !extraTitle[id]) LIST.setTitle(id, rawTitleFromState(r.state)); // (a title kept already wins: see extraTitle)
  if (r.state && typeof r.state.projectId === "string") sessionProjects[id] = r.state.projectId; // the topbar chip
  if (r.state) { if (r.state.worktree) sessionWorktrees[id] = r.state.worktree; else delete sessionWorktrees[id]; } // the branch pill
  if (r.state) { if (r.state.worktreePending) sessionPrepares.add(id); else sessionPrepares.delete(id); } // (Stage 6.8k) its worktree being made
  return "ok";
}
/**
 * The lists' order rules (web/core/list.ts since Stage 8.5a, D421; their reasons there): (4.8a, D237) an answer is
 * taken only when no newer request's answer was (listOrder: asked / taken, the archived list's pair, the `sessions`
 * events heard); (4.8d, D240) the newest `sessions` event heard while a list was on its way is applied to it again;
 * (4.8f, D242) a session forgotten after a list was asked is left out of its answer; (4.8g, D243) the `title` / `tags`
 * patches heard meanwhile are replayed on it (heardRows: app.d/session-tags.js, progress.js).
 */
const listOrder = LIST.order;
const heardRows = (patch) => LIST.heard(patch);
/**
 * The lists again (and the page after them: the open session checked, the first one opened when none is). `pre`: boot's
 * requests already on their way ({ list: LIST.startActive(..), projects }), taken in place of new ones.
 */
async function refreshSessions(pre) {
  // in parallel; the list renders with whatever projects are known. (One step after the request, as targetReady's wait:
  // a New session clicked while both load goes on after this refresh opened the most recent session, Stage 3.0l)
  const pl = (pre && pre.projects ? pre.projects : loadProjects()).catch(() => {});
  const start = pre && pre.list ? pre.list : LIST.startActive(), ask = start.ask;
  const lp = pre && pre.list ? start.answer.catch(() => api("/api/sessions")) : start.answer;
  if (!sessionsLoaded) sessionsLoading = lp; // targetReady waits for it
  const listed = await lp;
  bridgeCall("noteServerClock", listed && listed.now); // (Stage 5.0n: the server's clock, web/features/schedules)
  LIST.takeActive(ask, listed); // (not when a newer refresh's list was taken already: it stays)
  await pl;
  // The archived list is loaded while it is shown, and also when the open session is in neither list (e.g. a reload on
  // the #id of an archived session): then its user-set title and the archived pill are known, and no /state check is needed.
  // Once per opened session: one outside both lists (older than the 200 most recent) does not reload it on every refresh.
  const lookup = current && current !== archivedLookup && !knownSessions().some((s) => s.id === current);
  if (lookup) archivedLookup = current;
  if (sideView === "archived" || lookup) await LIST.loadArchived(); // (the same order)
  // a #hash naming a session that does not exist (deleted, another home, typo: 404): drop it instead of opening a
  // dead stream. A session merely older than the list (200 most recent) is kept.
  const checked = current, usable = current ? await sessionUsable(current) : "ok";
  if (usable === "login") return; // signed out: keep the #id and current; showApp() reopens it after the login
  // missing, or shown elsewhere ("notAPage": dropped as a missing one is, without a notice; its view opened it)
  if ((usable === "missing" || usable === "elsewhere") && current === checked) {
    if (usable === "missing") LIST.forgotten(checked); // (an older list that still has it: left out, as a deleted one)
    hub.closeSession(); current = null;
    // as forgetSession: the composer's text is now the no-session one (else the next open parks it under the dead id)
    COMPOSER.missing(checked); // (its stored draft goes; its pastes go with the text, Stage 2.5n)
    syncHash(); // (written once the back stack's own go(-n) has landed, if one is under way)
  }
  LIST.catchUp(ask); // (D240, D243: a sessions, title or tags event newer than the ask)
  renderSessions(); // (the fork's lineage line follows the lists: web/features/fork, Stage 8.6i)
  pruneStaleDrafts().catch(() => {}); // not awaited: the first open does not wait for the archived list
  // only the active list: sessionList holds the server's active sessions, so an archived one is never auto-opened
  const first = sessionList[0]; if (!current && first) openSession(first.id, sessionTitle(first.title));
  if (!current) { COMPOSER.showNewDraft(); $("title").textContent = t("session.new"); SESSION.closed(); resetEarlier(null); liveSeen = undefined; $("meter").hidden = true; setView(true); }
  if (!current) hub.syncList(); // none open (or the open one was missing): the list's own feed (an open one: openSession)
}

// ---- Row status, tab title and favicon (Stage 2.5c). The list rows carry busy / endedAt (src/activity.ts); every open
// session stream's `sessions` events patch them in place (no list rebuild: an open row menu or rename stays), and the
// open session's own state patches its row first. The seen marks (PiaynLib.readSeen / markSeen, localStorage) say which
// finished runs this browser has looked at: the open session is seen while the tab is visible, so a run that ends while
// the tab is hidden (or in another session) leaves a dot on its row, "(N)" in the tab title and a dot on the favicon.
const { pruneSeen, markSeen, markUnread } = window.PiaynLib; // (pruneSeen: app.d/drafts.js; markSeen / markUnread: window.__piayn's names, the store's copy; the rest: web/core/list.ts, web/features/sidebar)
// seen, since (null until the server's clock is known: first list) and marked (Stage 4.1f, D194: the sessions marked
// unread by hand, app.d/session-ctx.js): store-backed (STORE_VARS), changed with LIST.markSeen / markUnread / readMarks
let seenPruned = false;
const unknownBusy = new Set(); // working sessions no list held: fetched once each (a subagent never shows up)
let unknownTimer = 0;
// (Stage 8.5f) The open session's last run seen, the tab's title and its favicon: web/features/sidebar/marks.ts (with
// sessionOpen 70, state 90 syncOwnRow, the tab shown again, another tab's marks); the names here call it.
/** The open session's row seen (its last run ended while the tab shows it). */
function seeOpen() { return bridgeCall("seeOpen"); }
/** The seen marks, the tab title and the favicon follow the rows as they are now. */
function syncRowStates() { bridgeCall("syncRowStates"); }
/** The tab title ("(N) ● title") and the favicon's dot. */
function syncTab() { bridgeCall("syncTab"); }
/** A `sessions` event: rows patched; a working session no list holds brings the list again (once per id). */
function onActivity(ev) {
  bridgeCall("noteServerClock", ev && ev.now); // (Stage 5.0n)
  const r = LIST.applyActivity(ev); // (kept for the lists on their way, D240; since from the server's clock)
  const fresh = r.unknown.filter((id) => !unknownBusy.has(id));
  for (const id of fresh) unknownBusy.add(id);
  if (fresh.length && !unknownTimer) unknownTimer = setTimeout(() => { unknownTimer = 0; refreshSessions().catch(() => {}); }, 300);
  syncRowStates();
}
App.onSse("sessions", (ev) => { try { onActivity(JSON.parse(ev.data)); } catch {} }, { stream: "both", order: 10 }); // every session's busy / ended
/**
 * `event: title` {id, title} (Stage 2.5r): the model wrote a session's title; its rows (either list, a project's list)
 * and the header follow. The open session outside every list (opened via #id) keeps it as its extra title.
 */
function onTitleEvent(data) {
  let ev;
  try { ev = JSON.parse(data); } catch { return; }
  if (LIST.applyTitle(ev)) { renderSessions(); return; } // (also the open session's header; kept for the lists on their way, D243)
  if (ev && ev.id === current && typeof ev.title === "string" && ev.title && !knownSessions().some((s) => s.id === current)) {
    LIST.setTitle(current, rawTitle(ev.title));
    syncHeader();
  }
}
App.onSse("title", (ev) => onTitleEvent(ev.data), { stream: "both", order: 30 }); // the model wrote a session's title (Stage 2.5r)
// With no session open, no session stream carries the `sessions` events: the list's own feed does (GET
// /api/sessions/events). It is open exactly while the app shows and no session stream exists (hub.syncList after each change).
App.onSse("logout", () => { hub.closeList(); showLogin(); }, { stream: "list", order: 40 }); // the server ended the feed: logged out or token rotated
App.on("sessionClose", () => hub.syncList(), 190); // its stream carried the list's events

// (The session search: web/features/sidebar. Cmd+K / Ctrl+K opens the launcher since Stage 2.5u: web/features/launcher.)
const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
// (The global shortcuts: Ctrl+K / ⌘K, Alt+1…9, Alt+N, "?": web/features/launcher since Stage 8.5h.)
// back/forward or an edited URL: open the session the #hash names (an unknown one is dropped by refreshSessions), or
// settings (#settings, #settings/<tab>; the old #provider is rewritten to #settings/providers in place)
addEventListener("hashchange", () => {
  App.closeOverlays("hashchange"); // the picker, the viewer, the Changes view: an edited URL, a Back past their entry, another session
  const h = location.hash.slice(1), tab = settingsRoute(h);
  if (tab) { showSettings(tab); return; }
  if (page === "settings") hideSettings(); // Back from settings (or an edited URL) returns to the chat
  if (!/^\d+$/.test(h) || h === current) return;
  // resolveHash returns "stale" if the hash changed again while the list or the id check was loading: then the newer
  // hashchange handles it, and this (earlier) one must not open its session.
  resolveHash(h, refreshSessions, sessionUsable, () => location.hash.slice(1)).then((r) => {
    if (r === "ok") openSession(h, "");
    else if (r === "login") current = h; // login form shown, hash kept: opened after signing in
    else if (r === "missing" && current) syncHash(); // no such session (404): stay (#current, once our go(-n) has landed)
    else if (r === "elsewhere") syncHash(); // another view shows it (PiP's panel, "notAPage"): the address back to what is open
  }).catch(() => {});
});
/** A new session in a project (default: the new-session target), opened at once (web/features/new-session); its id. */
function newSession(projectId) { return Promise.resolve(bridgeCall("newSession", projectId)); }
$("new").onclick = () => newSession();
$("new-top").onclick = () => newSession();
function syncNewTarget() { bridgeCall("syncNewTarget"); }

// (the sidebar's views, Recent | Projects | Priority | Archived: web/features/sidebar SideView since Stage 8.5d)

// ---- the topbar's project chip: the open session's project (with none open: where the next one goes). A click shows
// that project's group in the Projects view.
function syncProjectChip() {
  const chip = $("proj-chip"), pid = current ? currentProjectId() : newTarget(), p = pid ? projectById(pid) : null;
  chip.hidden = !p;
  if (!p) return;
  const name = projectLabel(p), down = p.available === false;
  chip.querySelector(".proj-sq").dataset.color = projectColor(p);
  if ($("proj-chip-name").textContent !== name) $("proj-chip-name").textContent = name;
  const label = t("project.chip", { name }) + (down ? ` · ${projectReasonText(p)}` : "");
  chip.title = `${label} · ${p.display || p.path}`;
  chip.setAttribute("aria-label", label);
  chip.classList.toggle("warn", down);
}
$("proj-chip").onclick = () => {
  const pid = current ? currentProjectId() : newTarget();
  if (pid) showProject(pid);
};
/** Shows project `pid`'s group in the sidebar's Projects view (unfolded, search cleared) with the focus on it. */
function showProject(pid) {
  LIST.setClosed(pid, false);
  $("search").value = "";
  if (sideView !== "projects") { sideView = "projects"; try { localStorage.setItem("piayn.sideView", "projects"); } catch {} }
  renderSessions();
  openSidebar();
  const h = $("sessions").querySelector(`.proj-head[data-project="${CSS.escape(pid)}"]`);
  if (h) { h.scrollIntoView({ block: "start" }); h.querySelector(".proj-fold").focus({ preventScroll: true }); }
}

// ---- the project chooser (the chevron next to "New session"; React since Stage 8.5i: web/features/menus/ProjectMenu.tsx,
// its state web/core/menus.ts chooserStore). This adapter stays for its callers here and in web/features/new-session.
function closeProjectMenu(refocus) { if (window.PiaynBridge) bridgeCall("closeProjectMenu", refocus); }

// The session menu and the project header menu (Stage 3.0o; React since Stage 8.5g: web/features/menus, its store
// web/core/menus.ts). Their entries come from the hooks "sessionMenu" (menu, s) and "headMenu" (menu, p): one line at
// column 0 next to each feature, App.on or React's entry(): menu.item({ act, icon, label | text, cls, labelClass, hidden,
// refocus, run }), menu.sep(). These adapters stay for app.js's callers (the list, the drawer) until they move.
// (closeMenu runs while the scripts load, setDrawer(false), before app.d/bridge.js made PiaynBridge: nothing is open then)
function menuCall(name, ...a) { return window.PiaynBridge ? bridgeCall(name, ...a) : undefined; }
function openMenu(s, btn, at) { menuCall("menuOpen", "session", s, btn, at); }
function openHeadMenu(p, btn) { menuCall("menuOpen", "head", p, btn); }
function closeMenu(refocus) { menuCall("menuClose", refocus); } // (the project header menu too: one menu at a time)
/** Before renderSessions replaces the rows: a row's menu stays (its id, for keepRowMenu), a card's stays, any other closes. */
function closeRowMenu() { return menuCall("menuCloseRow") || ""; }
/** After renderSessions (Stage 4.1k): the row menu of session `id` moves to its new row's ⋯ (none: it closes). */
function keepRowMenu(id) { if (id) menuCall("menuKeepRow", id); }

/**
 * Edit a title in an <input>: Enter or leaving the field saves, Esc cancels (never during IME composition). `done`
 * guards the second call (Enter, then the blur caused by re-rendering). save(t) gets the normalized title, or nothing
 * happens when it is empty, too long or unchanged. opts.allowEmpty: an emptied field saves "" (a project's name: back to
 * the automatic one).
 */
function editTitle(input, old, save, finish, opts = {}) {
  let done = false;
  const end = async (commit) => {
    if (done) return;
    done = true;
    const t = normalizeTitle(input.value);
    try { if (commit && (t || opts.allowEmpty) && t !== old) await save(t); } finally { finish(); }
  };
  input.addEventListener("keydown", (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter") { e.preventDefault(); end(true); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); end(false); }
  });
  input.addEventListener("blur", () => end(true));
  input.focus();
  input.select();
}
/** A row's rename box (web/features/sidebar: list.renaming, Stage 8.5d); `row` its .s-row (none: nothing). */
function renameInRow(s, row) { if (row) bridgeCall("renameRow", s.id); }
const shownRow = (id) => { const r = $("sessions").querySelector(`.s-row[data-id="${CSS.escape(id)}"]`); return r && !r.closest("[inert]") && r.getClientRects().length ? r : null; }; // a session's sidebar row while it can be used (not in the closed phone drawer)
App.on("sessionMenu", (menu, s) => menu.item({ act: "rename", icon: "pencil", label: "menu.rename", hidden: !!s.rowless && s.id !== current && !shownRow(s.id), run: (x, row) => row ? renameInRow(x, row) : x.id === current ? $("title-btn").onclick() : renameInRow(x, shownRow(x.id)), refocus: false }), 10); // (renameInRow and the header's title focus their own input; a rowless menu — a card's ⋯, Stage 3.3e — renames the open session in the header, another in its sidebar row, else has no rename)
$("title-btn").onclick = () => {
  if (!current) return;
  const id = current, btn = $("title-btn"), input = $("title-input");
  const shown = $("title").textContent, old = shown === t("session.new") ? "" : shown;
  input.value = old;
  btn.hidden = true;
  input.hidden = false;
  const fresh = input.cloneNode(false); // drop the listeners of an earlier edit
  input.replaceWith(fresh);
  fresh.value = old;
  editTitle(fresh, old, (t) => renameSession(id, t), () => { fresh.hidden = true; btn.hidden = false; if (document.activeElement === fresh || document.activeElement === document.body) btn.focus(); });
};
async function renameSession(id, t) {
  try {
    const { session } = await api(`/api/sessions/${id}/rename`, { method: "POST", body: JSON.stringify({ title: t }) });
    const found = sessionList.some((x) => x.id === id) || archivedList.some((x) => x.id === id);
    LIST.patchRow(id, session); // (every list that holds it)
    LIST.setTitle(id, found ? undefined : rawTitle(session.title)); // opened via #id, outside the known lists: its own title
    renderSessions();
    syncHeader();
  } catch (err) { notice(() => t("rename.failed", { error: requestErrorText(err.code, err.message, err.params) })); }
}
let deleting = null; // the session this tab is deleting: its own `gone` event shows no notice
/**
 * Drop a deleted session everywhere in this tab; if it is the open one, close it (the next refresh opens another).
 * render false: the caller re-renders the list once (a project delete forgets many sessions).
 * Stage 3.0p: each feature registers its part next to its own code: App.on("sessionForget", fn(id), order) drops what
 * it keeps for the session (any session), App.on("sessionClose", fn(id), order) resets what showed it (the open one).
 */
function forgetSession(id, render = true) {
  App.emit("sessionForget", id);
  if (current !== id) { if (render) renderSessions(); return; }
  App.emit("sessionClose", id);
}
// (Stage 8.5a, D421) out of every list, its own title gone, and (Stage 4.8f, D242) left out of a list asked before it
// went that still has it (web/core/list.ts forget; was two handlers, 10 and 11)
App.on("sessionForget", (id) => LIST.forget(id), 10);
App.on("sessionClose", () => { hub.closeSession(); SESSION.closed(); shownFor = null; }, 10); // what was typed there stays in the composer, now the new-session one
App.on("sessionClose", () => SESSION.idle(), 30);

/**
 * Opens session `id` (web/core/session.ts open, Stage 8.6a, D424): (Stage 4.7z, D236) a session another view shows
 * ("notAPage": PiP's id as this page knows it) is never a page: no stream, none of a page's requests; what is open
 * stays, its address too. Then the title; the open one with its stream stays; else the composer moves (parkComposer),
 * the parts reset (App.on("sessionOpen", ...)), the session's stream (the hub's; EventSource reconnects on its own, so a
 * restarted server reappears here: cookie auth, no token in the URL), with what this tab kept of it (the device cache,
 * Stage 4.5c).
 */
function openSession(id, title) { SESSION.open(id, title); }
function openTitle(id, title) {
  if (!title) { const s = knownSessions().find((x) => x.id === id); title = s ? sessionTitle(s.title) : extraTitle[id] || ""; }
  $("title").textContent = title || `#${id}`;
  $("title").title = `#${id}`;
}
/** The composer moves to session `id` (web/core/composer.ts park): whether it held another session's text (or none since the load). */
function parkComposer(id) { return COMPOSER.park(id); }
/**
 * Put words and attached files into session `sid`'s composer (Stage 4.1g, D195: a queued message taken back to edit;
 * reused by 4.1h; web/core/composer.ts put): the words above what is typed there, the files as done chips.
 */
function putInComposer(sid, put = {}) { COMPOSER.put(sid, put); }
App.on("sessionOpen", () => hub.sessionOpened(), 81); // (Stage 5.7f2) an open ends the stream's rest; opened while hidden, its minute starts
App.on("sessionClose", () => hub.sessionClosed(), 11);
App.onSse("logout", () => { events.close(); showLogin(); }, { stream: "session", order: 40 }); // server closed the stream: logged out or token rotated
// The session was deleted (here or in another tab): the same outcome as a 404 "missing", never the login form.
// Without this, EventSource would keep retrying against a 404. (web/core/session.ts gone, Stage 8.6a)
function sessionGone() { SESSION.gone(); }
App.onSse("gone", sessionGone, { stream: "session", order: 50 });
App.on("sessionOpen", () => { if (events) events.close(); SESSION.opening(); }, 80); // (the new session's state brings its own queue; an unused Interrupt ends: web/core/composer.ts)
App.on("sessionOpen", () => { stick = true; setView(true); }, 150);
App.on("sessionClose", () => setView(true), 170);

// #log is drawn by web/features/transcript (Stage 8.6d): keyed rows, only items whose content changed are drawn again, so
// open tool cards, text selection and the reading position survive the full state the server sends on every change.
// The vanilla item type left (app.d/shell.js's "shell") and the registerItemView ones (workflow, team-message) are its
// DOM islands until they move (makeItem / fillItem, lent to it; Stage 8.6l: these go once they are row views too).
const { oldestEntryId, groupHides, toolOpen, thinkingShown, setFold, meterView, liveLine, msgTime } = window.PiaynLib;
// A message's time (its item's at, Stage 2.3c): a small <time> with the full date and time as its tooltip, or null
// without one. Built with the item, so it follows a language switch (the item's signature carries the locale).
function timeNode(at) {
  const d = new Date(at || NaN);
  if (!Number.isFinite(d.getTime())) return null; // (toISOString throws on an out-of-range time)
  const n = el("time", "msg-time", msgTime(at));
  n.dateTime = d.toISOString();
  n.title = fullTime(at);
  return n;
}
// (Stage 8.6a, D424) A log item type's React view (web/core/item-views.ts registerItemView): looked up before App.itemType's
// (undefined: none, or no React bundle)
const itemView = (type) => { const f = window.PiaynBridge.itemView; return typeof f === "function" ? f(type) : undefined; };
// A log row (reconcile's make): its React view's node, its type's make, or a plain <div> filled by its type's fill
// (App.itemType, Stage 3.0n).
function makeItem(item, key, parent) {
  const view = itemView(item.type);
  if (view) { const n = el(view.tag); fillItem(n, item); return n; }
  const type = App.itemTypeOf(item.type);
  if (type.make) return type.make(item, key, parent);
  const n = el("div");
  fillItem(n, item);
  return n;
}
// A card that folds (tool, thinking): a <details> whose own summary, toggled by the user (not a script call's error
// row), keeps their choice (dataset.user).
function makeFoldCard(item) {
  const n = el("details");
  n.addEventListener("click", (e) => { const sm = e.target.closest("summary"); if (sm && sm.parentNode === n) n.dataset.user = "1"; });
  fillItem(n, item);
  return n;
}
// (find opens a long message: React's user row, Stage 8.6e / 8.6l)
function setUserFold(u, open) { bridgeCall("userFold", u.dataset.key, open ? u.__text : null); }
function fillItem(n, item) {
  // the stored entry it shows (find in session, Stage 2.5i: a match is placed by its entryId and type)
  if (typeof item.entryId === "number" && !item.queued) { n.dataset.eid = String(item.entryId); n.dataset.itype = item.type; }
  else if (n.dataset.eid !== undefined) { delete n.dataset.eid; delete n.dataset.itype; }
  const view = itemView(item.type);
  if (view) view.fill(n, item); else App.itemTypeOf(item.type).fill(n, item);
}

// An answer's Markdown (with its math and diagrams): web/features/rich (Stage 8.6k)

// Copy: navigator.clipboard needs a secure context (https/localhost); over plain http (Tailscale IP) fall back to a
// hidden textarea + document.execCommand("copy").
async function copyText(s) {
  if (navigator.clipboard && window.isSecureContext) {
    try { await navigator.clipboard.writeText(s); return true; } catch { /* fall through */ }
  }
  const focus = document.activeElement;
  const ta = el("textarea", "copy-buffer");
  ta.value = s;
  ta.setAttribute("readonly", "");
  ta.setAttribute("aria-hidden", "true");
  document.body.append(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand("copy"); } catch { ok = false; }
  ta.remove();
  if (focus && focus.focus) focus.focus();
  return ok;
}
// (on #log: the live items in #col and the earlier ones in #hist)
$("log").addEventListener("click", async (e) => {
  if (e.target.closest("[data-path]")) return; // a file path (Stage 2.4a): web/features/rich paths.ts opens the viewer
  const fk = e.target.closest(".ans-fork");
  if (fk) { bridgeCall("forkOpen", fk, fk.closest(".msg-assistant").__entryId); return; } // (web/features/fork, Stage 8.6i)
  const ed = e.target.closest(".msg-edit");
  if (ed) { const u = ed.closest(".msg-user"); bridgeCall("editResend", current, u.__entryId, u.__text); return; }
  const rs = e.target.closest(".msg-resend, .note-retry");
  if (rs) { bridgeCall("resendOpen", rs, rs.closest(".msg-user, .note").__entryId, rs.classList.contains("note-retry")); return; }
  const f = e.target.closest(".cb-fold");
  if (f) {
    const w = f.closest(".codeblock"), open = w.dataset.fold !== "open";
    setFold(w, open, true); // by hand: carryFold keeps it through streaming ticks and the fence's close
    // collapsing a long block whose top is above the view: bring its top back instead of leaving the reader far below it
    if (!open && w.getBoundingClientRect().top < $("log").getBoundingClientRect().top) w.scrollIntoView({ block: "start" });
    return;
  }
  const b = e.target.closest(".cb-copy");
  if (!b) return;
  const wrap = b.closest(".codeblock");
  const ok = await copyText(typeof wrap.__code === "string" ? wrap.__code : wrap.querySelector("pre code").textContent); // (__code: a diff fence's source)
  const label = b.querySelector("span");
  b.replaceChildren(icon(ok ? "check" : "alert"), label);
  label.textContent = t(ok ? "code.copied" : "code.copyFailed");
  clearTimeout(b.__t);
  b.__t = setTimeout(() => { b.replaceChildren(icon("copy"), label); label.textContent = t("code.copy"); }, 1500);
});

// The basic item types (user messages once stored, notes, answers, thinking, tool cards and scripts, tool-call groups)
// are React views since Stage 8.6e (web/features/transcript/items.tsx). What the vanilla page still calls on them (find,
// the context panel, Keep activity folded, PR comment's call): the reader's fold choices by the open session and row key,
// in web/features/transcript/folds.ts; a group shown whole; a tool card's full output (its button's __load).
const groupChoiceKey = (n) => `${current}\u0000${n.dataset.key}`;
const groupChoice = { get: (k) => bridgeCall("groupChoiceGet", k), set: (k, open) => bridgeCall("groupChoiceSet", k, open) };
const groupWhole = { has: (k) => !!bridgeCall("groupWholeHas", k) };
function showGroup() {} // (a group shows its choice: React draws it from groupChoice)
function showGroupWhole(n, focus) { bridgeCall("groupShowWhole", n.dataset.key, focus); }
function showFullOutput(b) { return typeof b.__load === "function" ? b.__load() : Promise.resolve(); }

// The log's end (stick, Jump to latest, a landing scroll) and its earlier pages: web/features/transcript (Stage 8.6d)
function syncJump() { bridgeCall("syncJump"); }
function landLog(scroll) { bridgeCall("landLog", scroll); }
function loadEarlier() { return bridgeCall("loadEarlier") || Promise.resolve(); }
let statusKey = "status.idle";
/** Status word in the top bar, by dictionary key (kept, so a language switch re-renders it). */
function setStatus(key, working) {
  statusKey = key;
  $("status").textContent = t(key);
  $("status-dot").classList.toggle("dot-busy", !!working);
}
App.on("relocalize", () => setStatus(statusKey, busy), 40);
App.on("sessionClose", () => setStatus("status.idle", false), 50);
setStatus("status.idle", false);
/**
 * The working row (adapted from pi-pocket (MIT) LiveLine: at the end of the live turn while the agent works, and while
 * a compaction runs in an idle session, a manual one): what it does, for how long.
 */
function working(state) { return !!state.busy || !!state.compacting; }
// (progressShown, whether the log already shows progress: web/core/session.ts, Stage 8.6a)
let lastModel = "";
/** The empty state's model: the one the open session's next message uses (the chip's), else the default. */
function readyModelText() {
  let r = null;
  try { r = chipRef().ref; } catch { r = null; } // before the chip's state exists (start-up)
  return r ? `${r.provider}/${r.modelId}` : lastModel;
}
function setView(empty) {
  root.dataset.view = empty ? "empty" : "chat";
  syncJump();
  $("empty-sub").textContent = providerReady ? readyModelText() : anyConfigured ? blockText() : t("empty.noModel");
}
// Top-bar usage meter (PiaynLib.meterView): token totals (hidden below 900px), context fullness bar and %, full numbers
// in the tooltip. The bar width is set through CSSOM (style.width), which CSP style-src 'self' allows.
function renderMeter(usage) {
  const v = meterView(usage), m = $("meter");
  m.hidden = !v;
  if (!v) return;
  if ($("meter-tokens").textContent !== v.text) $("meter-tokens").textContent = v.text;
  $("meter-ctx").hidden = v.pct === null;
  if (v.pct !== null) { $("meter-fill").style.width = `${v.pct}%`; $("meter-pct").textContent = v.pctText; }
  m.dataset.level = v.level;
  m.title = `${v.title}\n${t("meter.clickDetail")}`;
}
App.on("state", (state) => renderMeter(state.usage), 120);
App.on("sessionOpen", () => { $("meter").hidden = true; }, 160); // until the new session's state arrives
App.on("sessionClose", () => { $("meter").hidden = true; }, 120);
// The working row (what the agent does, for how long; its 1 s tick): web/features/transcript/more.tsx (Stage 8.6f)
App.on("sessionOpen", () => { liveSeen = undefined; }, 140); // (its working row starts its own clock)
App.on("sessionClose", () => { liveSeen = undefined; }, 110);
// ---- the earlier messages (Stage 2.3d; adapted from pi-pocket (MIT) transcript.js History): the state holds the newest
// 400 items of the view, which starts at the last compaction or reset (state.earlier: there is more). "Load earlier
// messages" at the top pages back through GET /history?before=<oldest entryId shown> into #hist, above #col, keyed
// "h:..." (PiaynLib.earlierView), keeping the reading position. anchor: the live list's oldest entry when the loaded
// items end; when the live window moves past it (new items, a compaction) the dropped items are fetched back
// (PiaynLib.mergeEarlier), or the loaded ones are dropped if a gap would remain.
// (earlier: store-backed, STORE_VARS, Stage 8.6a; a new object on each change: SESSION.patchEarlier / resetEarlier)
function resetEarlier(sid) {
  if (sid !== earlier.sid) bridgeCall("findClose", false); // another session (or none): its matches are not this one's (web/features/find, Stage 8.6i)
  SESSION.resetEarlier(sid); // (#hist and its button follow: web/features/transcript)
}
App.on("sessionOpen", resetEarlier, 120);
App.on("sessionClose", () => resetEarlier(null), 90);
// cached: a state kept on the device (Stage 4.3d, app.d/device-cache.js): only the log shows it, nothing follows it
function render(state, cached) {
  // its data (web/core/session.ts take, Stage 8.6a): the queued count, compacting, the working row's clock, the open
  // session's last state, what the log shows; the log (web/features/transcript, Stage 8.6d) is drawn before this goes on
  const take = () => SESSION.take(state, !!cached);
  if (!bridgeCall("transcriptDraw", take)) take();
  if (cached) return;
  // the rest of the page follows the state: each feature registers its part next to its own code (App.on("state", ...))
  App.emit("state", state);
}
// the log's view: the empty state when there is nothing to show (no item, no working row)
App.on("state", (state) => setView(!state.items.length && !working(state)), 50);
/** busy and the top bar's status word follow the state. */
function syncBusy(state) {
  busy = !!state.busy;
  // (compacting is set in render) a manual compaction of an idle session is not busy; Stop still shows (web/features/composer).
  // Idle ends the Esc hint and an unused Interrupt (it is for the run it was chosen in, Stage 3.8b): web/core/composer.ts
  setStatus(state.compacting ? "status.compacting" : busy ? "status.working" : "status.idle", busy || !!state.compacting);
}
App.on("state", syncBusy, 110);
/** The header title's tooltip: the session's id and, when it differs, the model of its last answer. */
function syncTitleTip(state) {
  // the footer shows the server's default (the next message's model, /api/me), not this session's last one
  $("title").title = current ? `#${current}${state.model && state.model !== lastModel ? ` · ${t("session.lastModel", { model: state.model })}` : ""}` : "";
}
App.on("state", syncTitleTip, 170);
App.on("relocalize", () => { if (current && lastState) render(lastState); }, 100); // every item refilled in place (see render)

// ---- composer (Stage 8.7a, D427): its box, Send and Stop, the notice line and the Esc hint are web/features/composer;
// what they do is web/core/composer.ts (COMPOSER, above). The names below are what the vanilla parts still call.
// The box: textarea#text, drawn by the React part before boot (null on a page without the module bundle)
Object.defineProperty(window, "text", { get: () => $("text"), configurable: true });
function autosize() { COMPOSER.autosize(); }
/** The box's words and the send's conditions into the composer's store (the provider's and the attachments' here: COMPOSER's env gate). */
function syncComposer() { COMPOSER.sync(); }
App.on("relocalize", syncComposer, 110); // (the send's blocked reason is this page's text)
function setBusyMode(m) { COMPOSER.setBusyMode(m); }
function setInterrupt(on) { COMPOSER.setInterrupt(on); }
function sendMode() { return COMPOSER.sendMode(); }
/** The notice line above the composer: an error (red) by default, kind "info" for a neutral note (web/core/composer.ts notice). */
// msg may be a function returning the text (drawn again after a language switch); action {label: () => text, run}: a
// link button after the text (the expired sign-in's "Open Providers", Stage 2.5l).
function notice(msg, kind, action) { COMPOSER.notice(msg, kind, action); }
const noticeNow = () => STORES.composer.getState().notice;
/** notice("") for a send or a command: an expired sign-in's notice stays while its provider is still marked. */
function clearNotice() { COMPOSER.clearNotice(); }
function scheduleDraft() { COMPOSER.scheduleDraft(); }
function flushDraft() { COMPOSER.flushDraft(); }
addEventListener("pagehide", flushDraft);
App.on("sessionForget", (id) => COMPOSER.dropDraft(id), 30); // its text, parked or stored, goes with it
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flushDraft(); });
/**
 * Once per load, remove stored drafts of sessions that no longer exist (deleted from another tab, browser or the CLI
 * while this page was closed: only forgetSession here removes one). Only with complete lists: neither the active nor the
 * archived list stopped short at the server (its `more`, Stage 5.0b: a scan cap reached by subagent, archived or deleted
 * conversations leaves fewer than 200 rows that are still not all; the archived one is fetched for this if it was not
 * loaded). The open and parked sessions' drafts always stay (COMPOSER.pruneDrafts).
 */
async function pruneStaleDrafts() {
  if (draftsPruned || sessionListFull(sessionList, sessionMore)) return;
  draftsPruned = true;
  let archived = archivedList, more = archivedMore;
  if (sideView !== "archived") { try { ({ sessions: archived, more } = await api("/api/sessions?archived=1")); } catch { return; } }
  if (!Array.isArray(archived) || sessionListFull(archived, more)) return;
  COMPOSER.pruneDrafts([...sessionList, ...archived].map((s) => s.id));
  if (!seenPruned) { seenPruned = true; pruneSeen(store(), [...sessionList, ...archived].map((s) => s.id).concat(current)); } // (row status marks too)
}
/** The form's submit: a "submit" hook's (slash commands, !cmd) or the message (web/core/composer.ts submit). */
$("form").onsubmit = (e) => { e.preventDefault(); return COMPOSER.submit(); };
// empty state: a suggestion fills the composer (it is not sent until the person sends it)
for (const b of document.querySelectorAll(".chip-btn")) b.onclick = () => COMPOSER.fill(b.textContent);
function stop() { COMPOSER.stop(); }
// Esc twice within 1 s while the agent works stops it (web/core/composer.ts escKey: never while an IME composes)
function hideEscHint() { COMPOSER.hideEscHint(); }
addEventListener("keydown", (e) => COMPOSER.escKey(e));


// ---- settings (#settings/<tab>): one dialog over the app, a tab per page part — web/features/settings since Stage 8.7g
// (D426): the dialog, its tabs, the history entry it pushes (Back closes it), the hash, Esc, catching up. These names stay
// for the page's callers. (Settings > Providers and Models: web/features/providers and models-tab since Stage 8.7h)
const { settingsRoute } = window.PiaynLib;
function showSettings(tab) { bridgeCall("showSettings", tab); }
function hideSettings() { bridgeCall("hideSettings"); }
function syncHash() { bridgeCall("syncHash"); }
App.on("sessionOpen", syncHash, 50); // replace, not push: reloads and switches don't pile up history entries (#settings/<tab> stays while settings is open)
App.on("sessionClose", syncHash, 20); // no #id left (#settings/<tab> stays while settings is open: a delete from settings > projects)
function openSettings(tab) { bridgeCall("openSettings", tab); }
function closeSettings() { bridgeCall("closeSettings"); }
/** Opening a session (list click, new session, search Enter) leaves settings without growing the history. */
function leaveSettings() { bridgeCall("leaveSettings"); }
// the gear: the providers tab while something needs attention there (its dot), else the tab used last
$("settings-btn").onclick = () => openSettings(!anyConfigured || meNeedsSignIn > 0 ? "providers" : settingsTab);
$("setup-cta").onclick = () => openSettings("providers");
// the setup bar's link: a missing default model is chosen in the model menu, everything else in settings > providers
$("setup-link").onclick = () => { if (needsChoice()) openModelMenu(); else openSettings("providers"); };

/** /api/me: the next message's model, whether a provider is configured, image support, the upload cap. */
let lastMe = null;
function applyMe(me) {
  me = me || {};
  if (me !== lastMe) meSeq++; // (a new answer, not relocalize's lastMe again)
  lastMe = me;
  bridgeMe(me); // (Stage 8.1d) the React parts' me store
  // configured: any provider (CLIProxyAPI or built-in); modelState: whether the default model can be sent with
  // (old servers without the field: configured means ready). The open session may use its own model (sessionInfo).
  anyConfigured = me.provider ? me.provider.configured !== false : true;
  meConfigured = me.providers ? Number(me.providers.configured) || 0 : anyConfigured ? 1 : 0;
  meNeedsSignIn = me.providers ? Number(me.providers.needsSignIn) || 0 : 0;
  meState = me.provider && typeof me.provider.modelState === "string" ? me.provider.modelState : anyConfigured ? "ok" : "provider_unconfigured";
  meDefault = me.provider && me.provider.default ? me.provider.default : null;
  mePinned = !!(me.provider && me.provider.pinned);
  providerReady = blockState() === "ok";
  lastModel = me.model || "";
  meVision = me.vision !== false;
  if (Number(me.uploadMax) > 0) uploadMax = Number(me.uploadMax);
  // (Settings > General's restart card follows the me store: web/features/general, Stage 8.7g)
  syncReady();
  // the default may have changed (another tab, a sign-in): the open session's chip follows it
  const sig = JSON.stringify([meDefault, mePinned, meState]);
  if (sig !== meSig) {
    meSig = sig;
    if (current) refreshSessionModel();
    if (anyConfigured) loadModels().then(renderChip).catch(() => {}); // model names for the chip (cached 30 s)
  }
}
App.on("relocalize", () => { if (lastMe) applyMe(lastMe); }, 60);
async function refreshMe() {
  const r = await fetch("/api/me", { credentials: "same-origin" });
  if (r.status === 401) { showLogin(); return; }
  if (r.ok) applyMe(await r.json());
}

// ---- the send gate, a provider's expired sign-in, the composer's model chip and menu --------------------------------
// (Settings > Providers — the CLIProxyAPI card, the built-in providers and their sign-in card — and Settings > Models:
// web/features/providers and models-tab since Stage 8.7h)
const { errText, thinkingLabel, modelKey, groupModelRows, modelRowText, mergeFavorites, filterModelRows, modelRefLabel, projectModelRef, stepIndex, blockReason, signInChange, signInNext, hasCodeTag } = window.PiaynLib;
/** (Stage 5.5z, review F5) A model's tags in a <span class=`cls`> (the composer's menu, the settings' radios): needs sign-in, its context, images, reasoning, code mode. */
function modelTags(m, cls) {
  const tags = el("span", cls);
  if (m.needsSignIn) tags.append(el("span", "tag warn", t("prov.needs_sign_in")));
  if (m.contextWindow) tags.append(el("span", "tag", fmtContextShort(m.contextWindow)));
  if (m.vision) tags.append(el("span", "tag", t("pv.tag.vision")));
  if (m.reasoning) tags.append(el("span", "tag", t("pv.tag.reasoning")));
  if (hasCodeTag(m)) tags.append(el("span", "tag", t("model.tag.codeMode")));
  return tags;
}
// /api/me: anyConfigured (any provider), counts for the badge, the default's state (ok | provider_unconfigured |
// model_unavailable | needs_sign_in), the default itself and whether --model pins it.
let anyConfigured = true, meConfigured = 1, meNeedsSignIn = 0, meState = "ok", meDefault = null, mePinned = false, meSig = "";
// /api/me answers applied so far (Stage 7.9a): PiP's chip reads its model again after each (web/features/pip
// modelFollow, on the `me` store applyMe writes; legacy meSeq) — a read of it may have seen a newer default than meSig, which the next answer can show unchanged
let meSeq = 0;
// The open session's next model (GET /api/sessions/:id/model): its own (modelSet) or the default. sessionGen drops
// answers that arrive after a newer request or a session switch.
let sessionInfo = null, sessionGen = 0;
let modelRows = null, modelsAt = 0, modelsLoading = null, modelMsg = null;
// The starred models (Stage 2.5s): modelKey keys from GET /api/models favorites, first in every model menu (lib.js
// groupModelRows). favPending: stars still being saved (a list load meanwhile would undo them on screen). favSeq numbers
// the saves in send order; favLast {seq, list} is the newest successful answer and favDone the burst's saved keys
// (key -> {on, seq}), merged once the burst has all answered (lib.js mergeFavorites).
let favoritesState = [], favPending = 0, favSeq = 0, favLast = null;
const favDone = new Map();
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * The state of what the next message would use: the open session's model once known, else the default it follows,
 * as chipRef: its project's default model (defaultModelState of the row, Stage 2.4d) when it has one, else the global one.
 */
function blockState() {
  if (current && sessionInfo && sessionInfo.sid === current) return sessionInfo.state || "ok";
  const p = mePinned ? null : projectById(current ? currentProjectId() : newTarget());
  return projectModelRef(p) ? p.defaultModelState || "ok" : meState;
}
function blockText() { return blockReason(blockState(), meConfigured, !!chipRef().ref) || t("send.blockReason"); }
/** No model at all while some provider is set up: the way out is choosing one in the model menu. */
const needsChoice = () => blockState() === "provider_unconfigured" && meConfigured > 0 && !chipRef().ref;
/** Composer, setup bar, empty state, badge and chip from the current state. */
function syncReady() {
  const st = blockState();
  providerReady = st === "ok";
  const attention = !anyConfigured || meNeedsSignIn > 0;
  $("settings-btn").classList.toggle("badge-dot", attention);
  $("st-tab-providers").classList.toggle("badge-dot", attention);
  $("setup-bar").hidden = providerReady;
  $("setup-text").textContent = providerReady ? "" : blockText();
  $("setup-link").textContent = t(st === "needs_sign_in" ? "model.sign_in_link" : needsChoice() ? "model.choose_link" : "setup.link");
  $("setup-cta").hidden = anyConfigured;
  $("empty-sub").textContent = providerReady ? readyModelText() : anyConfigured ? blockText() : t("empty.noModel");
  // images: the open session's model once known (it may differ from the default), else the default's (/api/me)
  vision = current && sessionInfo && sessionInfo.sid === current && typeof sessionInfo.vision === "boolean" ? sessionInfo.vision : meVision;
  const at = t(vision ? "att.title" : "att.titleNoVision");
  $("attach").title = at;
  $("attach").setAttribute("aria-label", at);
  syncComposer();
  renderChip();
}
async function refreshSessionModel() {
  const sid = current, gen = ++sessionGen;
  if (!sid) { sessionInfo = null; syncReady(); return; }
  let info = null;
  try { info = { sid, ...(await api(`/api/sessions/${sid}/model`)) }; } catch { info = null; }
  if (gen !== sessionGen || sid !== current) return;
  sessionInfo = info;
  syncReady();
  if (!$("model-menu").hidden) renderModelMenu();
}
App.on("sessionOpen", refreshSessionModel, 200); // the chip: this session's own model or the default

/**
 * `event: providers` (Stage 2.5l): a run found a provider's sign-in expired (the server asked it again and it refused),
 * or a mark went away. The badge, setup bar, chip and the providers list follow at once; a new mark also says so in
 * the notice line with a way to Settings > Providers. When its mark goes, the notice moves to another provider still
 * marked, and goes only with the last one; a send's clear of the notice line (clearNotice) leaves it standing.
 */
const signInMarks = new Map(); // provider id -> name: the marks this page has seen come and not yet go
let signInNoticeFor = null; // the provider whose expiry the notice line shows
const signInAction = { label: () => t("prov.expired_link"), run: () => openSettings("providers") };
const showSignIn = (p) => notice(() => t("prov.expired_notice", { name: p.name }), undefined, signInAction);
function onSignInChange(data) {
  const c = signInChange(data);
  if (!c) return;
  meNeedsSignIn = c.count;
  syncReady();
  const next = signInNext(signInMarks, c);
  if (c.needsSignIn) {
    signInNoticeFor = c.id;
    showSignIn(next);
  } else if (signInNoticeFor === c.id) {
    signInNoticeFor = next ? next.id : null;
    if (noticeNow().action === signInAction) { if (next) showSignIn(next); else notice(""); }
  }
  if (!bridgeCall("flowActive")) afterProviderChange(); // (a running sign-in refreshes everything when it ends)
}
App.onSse("providers", (ev) => onSignInChange(ev.data), { stream: "both", order: 20 }); // a provider's sign-in expired or works again
/** After a sign-in, logout or CLIProxyAPI change: the list, /api/me, the models and the open session's chip. */
function afterProviderChange() {
  modelsAt = 0;
  bridgeCall("loadProviders"); // (Settings > Providers' list, web/features/providers)
  refreshMe().catch(() => {});
  if (current) refreshSessionModel();
  loadProjects().catch(() => {}); // the projects' defaultModelState (chip, send gate, "Follow ..." row) may have changed
  if (modelRows) loadModels(true).then(() => { renderChip(); if (!$("model-menu").hidden) renderModelMenu(); }).catch(() => {});
}

// -- composer model chip and menu
/**
 * The default the open session (or, with none open, the next new session) follows when its project has a default model
 * of its own (Stage 2.4d; projectModelRef), else null: the global default (meDefault).
 */
const projectDefault = () => (mePinned ? null : projectModelRef(projectById(current ? currentProjectId() : newTarget())));
function chipRef() {
  if (current && sessionInfo && sessionInfo.sid === current) return { ref: sessionInfo.model, level: sessionInfo.thinkingLevel, own: !!sessionInfo.modelSet, pinned: !!sessionInfo.pinned || mePinned, project: sessionInfo.follows === "project" };
  // no session open: the default the next one starts with (its project's, else the global one)
  const pd = projectDefault();
  if (pd) return { ref: { provider: pd.provider, modelId: pd.modelId }, level: pd.thinkingLevel || "", own: false, pinned: false, project: true };
  return { ref: meDefault ? { provider: meDefault.provider, modelId: meDefault.modelId } : null, level: meDefault ? meDefault.thinkingLevel : "", own: false, pinned: mePinned, project: false };
}
const findModel = (ref) => (ref && modelRows ? modelRows.find((m) => m.provider === ref.provider && m.id === ref.modelId) : undefined);
function renderChip() {
  const c = chipRef(), chip = $("model-chip");
  const label = c.ref ? modelRefLabel(c.ref, modelRows) : t("model.unset");
  $("model-chip-text").textContent = label;
  const m = findModel(c.ref), think = $("model-chip-think");
  think.hidden = !c.level || c.level === "off" || (m ? !m.reasoning : false);
  think.textContent = think.hidden ? "" : thinkingLabel(c.level);
  chip.classList.toggle("warn", blockState() !== "ok");
  chip.classList.toggle("own", c.own);
  const title = t("model.chip_label", { model: c.ref ? `${c.ref.provider}/${c.ref.modelId}` : label }) + (c.own ? "" : ` · ${t(c.project ? "model.following_project" : "model.following")}`);
  chip.title = title;
  chip.setAttribute("aria-label", title);
  App.emit("modelChip", c, m); // (Stage 3.6i) the thinking chip beside it (app.d/think-chip.js)
}
function loadModels(force, via = api) { // (via: boot's own api, Stage 8.5a)
  if (modelRows && !force && Date.now() - modelsAt < 30000) return Promise.resolve(modelRows);
  modelsLoading ??= via("/api/models")
    .then((r) => {
      modelRows = Array.isArray(r.models) ? r.models : []; modelsAt = Date.now();
      bridgeCall("modelsTaken", r); // Settings > Models' code mode and session titles (web/features/models-tab, Stage 8.7h)
      if (Array.isArray(r.favorites) && !favPending) favoritesState = r.favorites;
      return modelRows;
    })
    .finally(() => { modelsLoading = null; });
  return modelsLoading;
}
function setModelMsg(fn, kind) {
  modelMsg = fn ? { fn, kind } : null;
  msgLine($("model-msg"), fn, kind, "mm-note");
}
function modelOption(label, sub, selected, locked) {
  const o = el("button", selected ? "mm-opt selected" : "mm-opt");
  o.type = "button";
  o.setAttribute("role", "option");
  o.setAttribute("aria-selected", String(selected));
  if (locked) o.setAttribute("aria-disabled", "true");
  const txt = el("span", "mm-text");
  txt.append(el("span", "mm-name", label));
  if (sub) txt.append(el("span", "mm-id", sub));
  o.append(txt);
  const mark = icon("check", "mm-check");
  o.append(mark);
  return o;
}
function renderModelMenu() {
  const c = chipRef(), rows = modelRows || [], locked = c.pinned;
  $("model-search").hidden = rows.length <= 8;
  const lock = $("model-lock");
  lock.hidden = !locked;
  lock.textContent = locked ? t("model.pinned", { model: c.ref ? `${c.ref.provider}/${c.ref.modelId}` : "" }) : "";
  const q = $("model-q").value, keep = filterModelRows(rows, q), curKey = c.ref ? modelKey(c.ref.provider, c.ref.modelId) : "";
  const a = document.activeElement, menu = $("model-menu");
  const hadFocus = !!a && menu.contains(a) && a !== document.body;
  const focusedKey = a && a.closest && a.closest(".mm-opt") ? a.closest(".mm-opt").dataset.key : null;
  const focusedLevel = a && a.closest && a.closest(".mm-level") ? a.closest(".mm-level").dataset.level : null;
  const focusedStar = a && a.closest && a.closest(".mm-star") ? a.closest(".mm-star").dataset.key : null;
  const fav = new Set(favoritesState), kids = [];
  // "Follow default": the project's default model when the session's project has one (Stage 2.4d), else the global one.
  // An open session that follows a default: the server's answer (sessionInfo.follows) decides which, not the cached rows.
  const known = current && sessionInfo && sessionInfo.sid === current && sessionInfo.follows;
  const pd = known ? (sessionInfo.follows === "project" ? sessionInfo.model : null) : projectDefault();
  if (!q.trim() && (meDefault || pd || rows.length)) {
    const def = pd ? modelRefLabel(pd, rows) : meDefault ? modelRefLabel({ provider: meDefault.provider, modelId: meDefault.modelId }, rows) : t("model.unset");
    const o = modelOption(t(pd ? "model.follow_project" : "model.follow_default", { model: def }), "", !c.own, locked);
    o.dataset.follow = "1";
    o.dataset.key = "@follow";
    kids.push(o);
  }
  for (const g of groupModelRows(rows, favoritesState)) {
    const ms = g.models.filter((m) => keep.has(modelKey(m.provider, m.id)));
    if (!ms.length) continue;
    const box = el("div", g.favorites ? "mm-group fav" : "mm-group");
    box.setAttribute("role", "group");
    box.setAttribute("aria-label", g.label);
    box.append(el("div", "mm-group-h", g.label));
    for (const m of ms) {
      const k = modelKey(m.provider, m.id);
      const txt = modelRowText(m, g.favorites);
      const o = modelOption(txt.label, txt.sub, c.own && k === curKey, locked);
      o.dataset.key = k;
      const tags = modelTags(m, "mm-tags");
      o.insertBefore(tags, o.lastChild);
      // the star sits beside the option (a button cannot hold another); starring is allowed while pinned (display only)
      const on = fav.has(k), star = el("button", on ? "mm-star on" : "mm-star");
      star.type = "button";
      star.dataset.key = k;
      star.setAttribute("aria-pressed", String(on));
      star.setAttribute("aria-label", t(on ? "model.unstar" : "model.star", { model: txt.star }));
      star.title = star.getAttribute("aria-label");
      star.append(icon("star"));
      const line = el("div", "mm-row");
      line.append(o, star);
      box.append(line);
      const levels = Array.isArray(m.thinkingLevels) ? m.thinkingLevels : [];
      if (k === curKey && m.reasoning && levels.length > 1) {
        const row = el("div", "mm-think");
        row.setAttribute("role", "group");
        row.setAttribute("aria-label", t("model.thinking"));
        row.append(el("span", "mm-think-h", t("model.thinking")));
        for (const lv of levels) {
          const b = el("button", "seg-btn mm-level", thinkingLabel(lv));
          b.type = "button";
          b.dataset.level = lv;
          b.setAttribute("aria-pressed", String(lv === (c.level || "off")));
          if (locked) b.disabled = true;
          row.append(b);
        }
        box.append(row);
      }
    }
    kids.push(box);
  }
  if (!rows.length && !modelsLoading) kids.push(el("p", "mm-empty", t("model.empty")));
  else if (q.trim() && !keep.size) kids.push(el("p", "mm-empty", t("model.no_match", { query: q.trim() })));
  $("model-list").replaceChildren(...kids);
  const isDefault = meDefault && c.ref && meDefault.provider === c.ref.provider && meDefault.modelId === c.ref.modelId && (meDefault.thinkingLevel || "off") === (c.level || "off");
  $("model-default").hidden = locked || !c.ref || !c.own || !!isDefault;
  // the keyboard stays in the menu across a rebuild: the same level or option, else the selected option
  if (hadFocus && !menu.hidden) {
    const n = (focusedLevel && [...$("model-list").querySelectorAll(".mm-level")].find((b) => b.dataset.level === focusedLevel && !b.disabled))
      || (focusedStar && [...$("model-list").querySelectorAll(".mm-star")].find((b) => b.dataset.key === focusedStar))
      || (focusedKey && [...$("model-list").querySelectorAll(".mm-opt")].find((o) => o.dataset.key === focusedKey));
    if (n) n.focus();
    else if (!menu.contains(document.activeElement) || document.activeElement.hidden || document.activeElement.offsetParent === null) focusModelMenu();
  }
}
const fmtContextShort = (n) => window.PiaynLib.fmtContext(n);
function openModelMenu() {
  const m = $("model-menu");
  if (!m.hidden) { closeModelMenu(true); return; }
  if (page === "settings") return; // behind the dialog (inert): never opened from there
  m.hidden = false;
  backStack.open("model-menu", () => closeModelMenu(false));
  $("model-chip").setAttribute("aria-expanded", "true");
  $("model-q").value = "";
  setModelMsg(null);
  renderModelMenu();
  addEventListener("pointerdown", modelMenuOutside, true);
  focusModelMenu();
  if (current) refreshSessionModel();
  loadModels(true).then(() => { renderChip(); if (!m.hidden) { renderModelMenu(); if (!m.contains(document.activeElement)) focusModelMenu(); } })
    .catch((err) => { if (!m.hidden && !loggedOut(err)) setModelMsg(() => t("model.load_failed", { error: errText(err.code, err.message) }), "error"); });
}
function focusModelMenu() {
  if (!$("model-search").hidden && !mobile.matches) { $("model-q").focus(); return; }
  const list = $("model-list");
  const n = list.querySelector('.mm-opt[aria-selected="true"]') || list.querySelector(".mm-opt");
  if (n) n.focus();
}
function closeModelMenu(refocus) {
  const m = $("model-menu");
  if (m.hidden) return;
  m.hidden = true;
  backStack.close("model-menu");
  $("model-chip").setAttribute("aria-expanded", "false");
  removeEventListener("pointerdown", modelMenuOutside, true);
  if (refocus) $("model-chip").focus();
}
function modelMenuOutside(e) { if (!$("model-menu").contains(e.target) && !$("model-chip").contains(e.target)) closeModelMenu(false); }
App.overlay("model-menu", { close: () => closeModelMenu(false), closeOn: { login: 25, "open:overlay": 35, "open:launcher": 30, "open:picker": 30, "open:settings": 30, settings: 20 } });
$("model-chip").onclick = openModelMenu;
$("model-manage").onclick = () => { closeModelMenu(false); openSettings("providers"); };
$("model-q").addEventListener("input", renderModelMenu);
// Tab (or a click elsewhere that takes focus) out of the menu closes it, as the session menu does. A null relatedTarget
// (a rebuild removing the focused node, the window losing focus) keeps it open.
$("model-menu").addEventListener("focusout", (e) => {
  const to = e.relatedTarget;
  if (!to || $("model-menu").contains(to) || $("model-chip").contains(to)) return;
  closeModelMenu(false);
});
$("model-menu").addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    e.preventDefault(); e.stopPropagation();
    if (e.target === $("model-q") && $("model-q").value) { $("model-q").value = ""; renderModelMenu(); return; }
    closeModelMenu(true);
    return;
  }
  if (e.isComposing || e.keyCode === 229) return;
  const opts = [...$("model-list").querySelectorAll(".mm-opt")];
  const inSearch = e.target === $("model-q");
  if (e.key === "ArrowDown" || e.key === "ArrowUp" || (!inSearch && (e.key === "Home" || e.key === "End"))) {
    e.preventDefault();
    const j = stepIndex(opts.length, opts.indexOf(document.activeElement), e.key);
    if (j >= 0) { opts[j].focus(); opts[j].scrollIntoView({ block: "nearest" }); }
  } else if (e.key === "Enter" && inSearch) {
    e.preventDefault();
    const first = opts.find((o) => !o.dataset.follow);
    if (first) first.click();
  }
});
/** POST the session's model (creating the session first when none is open, like a first attachment). */
async function chooseModel(body, close) {
  if (chipRef().pinned) return;
  let sid;
  try { sid = current || await ensureSession(); } catch (err) { if (!askedForProject(err)) setModelMsg(() => t("model.change_failed", { error: err.message }), "error"); return; }
  try {
    const r = await api(`/api/sessions/${sid}/model`, { method: "POST", body: JSON.stringify(body) });
    if (sid === current) { sessionGen++; sessionInfo = { sid, ...r }; }
    setModelMsg(null);
    syncReady();
    if (close) { closeModelMenu(false); if (!mobile.matches) text.focus(); } else renderModelMenu();
  } catch (err) {
    if (loggedOut(err)) return;
    setModelMsg(() => t("model.change_failed", { error: errText(err.code, err.message, err.params) }), "error");
    if (sid === current) refreshSessionModel();
  }
}
/**
 * Stars / unstars a model (Stage 2.5s): shown at once in every model menu, then POST /api/settings/favorites {model,
 * on} (against the saved list: other tabs' stars stay). A failure puts that one star back and says so in the menu.
 */
async function toggleFavorite(key) {
  const on = !favoritesState.includes(key);
  const flip = (v) => { favoritesState = v ? [...favoritesState.filter((k) => k !== key), key] : favoritesState.filter((k) => k !== key); };
  const redraw = () => {
    if (!$("model-menu").hidden) renderModelMenu();
    if (page === "settings" && settingsTab === "models") bridgeCall("modelsTaken", null); // (Settings > Models' starred group, web/features/models-tab)
  };
  flip(on);
  favPending++;
  const seq = ++favSeq;
  redraw();
  try {
    const r = await api("/api/settings/favorites", { method: "POST", body: JSON.stringify({ model: key, on }) });
    // answers can come back out of order: keep the newest-sent one, applied when the burst is over
    if (Array.isArray(r.favorites) && (!favLast || seq > favLast.seq)) favLast = { seq, list: r.favorites };
    if (!favDone.has(key) || seq > favDone.get(key).seq) favDone.set(key, { on, seq });
  } catch (err) {
    flip(!on);
    if (!loggedOut(err)) setModelMsg(() => t("model.favorite_failed", { error: errText(err.code, err.message, err.params) }), "error");
  }
  if (--favPending === 0) {
    if (favLast) favoritesState = mergeFavorites(favLast.list, favDone);
    favLast = null;
    favDone.clear();
  }
  redraw();
}
$("model-list").addEventListener("click", (e) => {
  const star = e.target.closest(".mm-star");
  if (star) { toggleFavorite(star.dataset.key); return; }
  const lv = e.target.closest(".mm-level");
  if (lv) {
    const c = chipRef();
    if (c.ref && !lv.disabled) chooseModel({ provider: c.ref.provider, modelId: c.ref.modelId, thinkingLevel: lv.dataset.level }, false);
    return;
  }
  const o = e.target.closest(".mm-opt");
  if (!o || o.getAttribute("aria-disabled") === "true") return;
  if (o.dataset.follow) { chooseModel({ follow: true }, true); return; }
  const m = (modelRows || []).find((x) => modelKey(x.provider, x.id) === o.dataset.key);
  if (m) chooseModel({ provider: m.provider, modelId: m.id }, true);
});
$("model-default").onclick = async () => {
  const c = chipRef();
  if (!c.ref || c.pinned) return;
  try {
    const r = await api("/api/models/default", { method: "POST", body: JSON.stringify({ provider: c.ref.provider, modelId: c.ref.modelId, thinkingLevel: c.level || undefined }) });
    const d = r.default || { provider: c.ref.provider, modelId: c.ref.modelId };
    setModelMsg(() => t("model.default_saved", { model: `${d.provider}/${d.modelId}` }), "ok");
    await refreshMe().catch(() => {});
    renderModelMenu();
    // the button is hidden now (the session's model is the default): keep the keyboard in the menu
    if (!$("model-menu").hidden && (document.activeElement === $("model-default") || !$("model-menu").contains(document.activeElement))) focusModelMenu();
  } catch (err) {
    if (loggedOut(err)) return;
    setModelMsg(() => t("model.change_failed", { error: errText(err.code, err.message, err.params) }), "error");
  }
};
// (Settings > General > Restart server: web/features/general since Stage 8.7g)

// ---- scheduled messages: web/features/schedules (Stage 5.0m; Stage 2.5k's list in #ctx-dialog became its sheet; React since Stage 8.2k)

// ---- the confirmation of a destructive action (#confirm): web/features/frame since Stage 8.7i (confirm.ts); confirmDanger(o)
// -> Promise<boolean>, every confirmation (no window.confirm / alert / prompt left, Stage 2.5q)
function confirmDanger(o) { return bridgeCall("confirmDanger", o) || Promise.resolve(false); }

/** A language switch: every text built here is rebuilt in place. */
function relocalizeProviders() {
  syncReady();
  if (!$("model-menu").hidden) { renderModelMenu(); if (modelMsg) setModelMsg(modelMsg.fn, modelMsg.kind); }
}
App.on("relocalize", relocalizeProviders, 130); // the send gate, model chip and menu (Settings > Providers and Models: React)

// Boot, queued as a microtask: it starts once this whole script has run. src/static.ts serves this file with the
// public/app.d/*.js fragments appended, so their top-level code (declarations, registrations) always comes first
// (Stage 3.0h; before, boot started here and only its first await let the code after it load in time).
queueMicrotask(async () => {
  const asked = fetch("/api/me", { credentials: "same-origin" }).catch(() => null);
  // (Stage 8.5a, D421) the session list, the projects and the models are asked at once with /api/me (one round trip less
  // on a phone), through boot's own api, which shows no login on a 401. They are taken once /api/me said yes (showApp's
  // refreshSessions takes boot's requests in place of new ones); after a 401 the list's and the projects' answers are
  // dropped (LIST.drop) and showApp asks again after the sign-in. (The models' answer is only a cache: a 401 rejects it.)
  const quiet = (p) => fetch(p, { credentials: "same-origin" }).then((res) => (res.ok ? res.json() : Promise.reject(new Error(res.status === 401 ? "unauthorized" : res.statusText))));
  const pre = { list: LIST.startActive(quiet), projects: loadProjects(quiet) };
  pre.list.answer.catch(() => {}); pre.projects.catch(() => {}); // (taken below, or dropped)
  loadModels(false, quiet).catch(() => {});
  // (Stage 5.7t2, D309) the saved language's dictionary when the page came without it: shown once it has come (or failed);
  // (Stage 8.1d, D415) and the React parts registered (public/app.d/bridge.js)
  await Promise.all([I18N.ready(), window.PiaynBridge.ready]);
  const r = await asked;
  if (r && r.ok) {
    const me = await r.json().catch(() => ({}));
    $("logout").hidden = me.auth === "off"; // no login, nothing to sign out of
    applyMe(me);
    const h = location.hash.slice(1);
    if (/^\d+$/.test(h)) current = h;
    // not configured: settings > providers first (replace, not push: Back never lands on a view that cannot send);
    // #settings/<tab> (or the old #provider) opens that tab
    const tab = settingsRoute(h) || (!anyConfigured ? "providers" : null);
    if (tab) { history.replaceState(null, "", `#settings/${tab}`); showSettings(tab); }
    await showApp(pre);
    if (page === "settings" && !$("app").hidden) $(`st-tab-${settingsTab}`).focus();
  }
  else { LIST.drop(); showLogin(); }
});
