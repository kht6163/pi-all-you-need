// piayn web UI: session list, chat with live tool calls over SSE. With --auth token: login (token -> HttpOnly cookie);
// with the default --auth off the server answers /api/me directly and the login screen never shows.
"use strict";
// The page's head (Stage 8.8e, D429): web/core/page-head.ts (lib.js) makes the back stack (Back closes the newest layer,
// popstate before hashchange), the hub App (hooks, overlays, slash commands, aux streams), the SSE hub and the helpers;
// this script and app.d read them by their bare names. $: an element by id; I18N, t: web/core/i18n.ts (lib.js makes it); root: <html>.
// What it calls here (functions declared below) runs only once the page does.
const { $, I18N, t, root, backStack, App, hub, api, loggedOut, el, icon, uuid, sheetOpener, focusBack } = window.PiaynLib.pageHead({
  current: () => current, resume: (id) => DC.stream(id), render: (s) => render(s), setStatus: (key, working) => setStatus(key, working),
  showLogin: () => showLogin(), probe: (id) => checkSession(id, [], fetchState).then((r) => r.status, () => "error"), setDrawer: (open) => setDrawer(open),
});
// Hooks (Stage 3.0i; lib.js hookRegistry, made by web/core/page-head.ts): the hub functions emit, the features register next to their own code with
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
// (Stage 3.6i's hook modelChip, the thinking chip beside the model chip, had one handler: both chips are
// web/features/model-chip since Stage 8.7d)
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
// The list of hook names: web/core/page-head.ts (one name per line). The SSE hub (hub: App.onSse, window.events and
// listEvents), the overlay registry (App.overlay, App.closeOverlays; each occasion noted in the ui store), the slash
// commands (App.command) and the aux streams (App.auxStream, App.openAux, App.closeAux, App.auxList): page-head.ts too.
App.overlay("aux-streams", { close: () => App.closeAux("login"), closeOn: { login: 67 } }); // the login form: every aux stream ends (owners reopen theirs)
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
// (Stage 8.7d, D428) modelRows, modelsAt, modelsLoading, favoritesState, sessionInfo: the model list and the
// open session's next model (the `me` store; web/core/models.ts, made by web/core/page/me.ts).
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
  browsing: ["composer", "browsing"],
  modelRows: ["me", "models"],
  modelsAt: ["me", "modelsAt"],
  modelsLoading: ["me", "modelsLoading"],
  favoritesState: ["me", "favorites"],
  sessionInfo: ["me", "sessionModel"]
};
/** Makes window[name] read and write field `field` of store `st` (the same value again: no write, Stage 8.6a). */
function storeVar(name, st, field) {
  Object.defineProperty(window, name, { get: () => st.getState()[field], set: (v) => { if (!Object.is(st.getState()[field], v)) st.setState({ [field]: v }); }, configurable: true, enumerable: false });
}
for (const [name, [s, field]] of Object.entries(STORE_VARS)) storeVar(name, STORES[s], field);
// The session lists and the open session's way (web/core/page/sessions.ts, Stage 8.8j, D429; lib.js): the lists' refresh
// and the per-session objects of sessions no list holds yet, opening, renaming and forgetting a session, the #hash route,
// the log's clicks and a state's way through the page (render's body: drawState). This script and app.d read them by
// their bare names; what they ask of the page (functions and lets declared below) is read only when called.
const {
  sessionProjects, sessionWorktrees, sessionPrepares, wtHeard, unknownBusy, knownSessions, projectById, projectOfSession, currentProjectId,
  loadProjects, ensureSession, renderSessions, syncHeader, fetchState, refreshSessions, loadingSessions,
  onActivity, onTitleEvent, onHashChange, renameInRow, shownRow, editHeaderTitle, renameSession, setDeleting, deletingNow,
  forgetSession, openSession, openTitle, sessionGone, clipboardCopy, onLogClick, working, readyModelText, setView, sessionName, resetEarlier, drawState, syncBusy,
  branchPickable, openInWorktree, branchSwitched, syncBranchPicker,
} = window.PiaynLib.pageSessions({
  copyText: (s) => copyText(s), creating: () => creating, setCreating: (p) => { creating = p; },
  providerReady: () => providerReady, anyConfigured: () => anyConfigured, blockText: () => blockText(), chipRef: () => chipRef(), lastModel: () => lastModel,
});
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
  goneNotice: (id) => { if (id !== deletingNow()) notice(() => t("session.deleted")); }, // (not for this tab's own delete)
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
// The top bar's data (web/core/topbar.ts, Stage 8.7j): the status word, the open session's title and tooltip, its project
// chip, the archived and branch pills, in the `topbar` store that web/features/topbar draws (functions read when called)
const TOPBAR = window.PiaynLib.pageTopbar({
  current: () => current, entry: (id) => knownSessions().find((s) => s.id === id), lastState: () => lastState, setLastState: (s) => { lastState = s; },
  extraTitle: (id) => extraTitle[id], worktree: (id) => sessionWorktrees[id], preparing: (id) => sessionPrepares.has(id),
  projectId: () => (current ? currentProjectId() : newTarget()), project: (pid) => projectById(pid), lastModel: () => lastModel, t,
  after: () => { syncNewTarget(); syncTab(); },
});
App.overlay("device-cache", { close: () => DC.signedOut(), closeOn: { login: 87 } }); // (not a layer: what the login form ends, as aux-streams)
App.onSse("open", () => { DC.ctx(); }, { stream: "both", order: 137 }); // a load's first stream: prune and warm up (or delete when off)
addEventListener("pagehide", () => DC.flushAll(true));
document.addEventListener("visibilitychange", () => { if (document.hidden) DC.flushAll(true); });
// (a Mermaid diagram the render frame drew, kept on the device: web/features/rich/render.ts reads the page's DC, Stage 5.7t4, D310)
// (busy, compacting: store-backed, STORE_VARS, Stage 8.6a; sending: a message, a command or a !cmd on its way,
// store-backed since Stage 8.7a)
// (stick: the log follows new output, off while the reader has scrolled up, syncJump; liveNow, liveSeen, liveActive, liveFor:
// the working row's clock, when this tab first saw the row, whether the log shows progress above it, the state the clock
// is of — store-backed, STORE_VARS, Stage 8.6a; web/core/session.ts take sets them; the midnight redraw: web/features/transcript)
// The composer, /api/me, the send gate and the model chip (Stage 8.8i, D429): web/core/page/me.ts pageMe (/api/me's
// values as window accessors: lastMe, providerReady, anyConfigured, meDefault, mePinned, meSeq, vision, uploadMax, ...;
// the model list MODELS, web/core/models.ts; the sign-in marks; the settings adapters and the gear's clicks) and
// web/core/page/composer.ts pageComposerPart (COMPOSER, web/core/composer.ts, D427, and ATTS, web/core/attachments.ts,
// with the composer's page listeners: the form's submit, the suggestions, Esc twice, the draft's flush). The names here
// are what app.js and app.d call; what they ask of this page is their env (functions declared below, read when called).
const { applyMe, refreshMe, blockText, syncReady, refreshSessionModel, chipRef, renderChip, loadModels, closeModelMenu, onSignInChange, afterProviderChange, showSettings, hideSettings, syncHash, openSettings, closeSettings, leaveSettings } = window.PiaynLib.pageMe({
  api, currentProjectId, newTarget: () => newTarget(), projectById: (id) => projectById(id), ensureSession: () => ensureSession(), askedForProject: (err) => askedForProject(err),
  loadProjects: () => loadProjects(), showLogin, loggedOut, readyModelText, syncComposer: () => syncComposer(), notice: (msg, kind, action) => notice(msg, kind, action), noticeAction: () => noticeNow().action,
});
const { COMPOSER, ATTS, store, addFiles, closeCommands, updateCommands, syncComposer, setBusyMode, notice, noticeNow, clearNotice, stop, hideEscHint } = window.PiaynLib.pageComposerPart({
  api, uuid, first: App.first, emit: App.emit, showLogin, mac: () => isMac, touch: () => coarse.matches, mobile: () => mobile.matches,
  creating: () => creating, ensureSession, askedForProject: (err) => askedForProject(err), refreshSessions: () => { refreshSessions().catch(() => {}); },
});
const { requestErrorText } = window.PiaynLib;
let creating = null; // the session ensureSession is making (one shared promise)
App.on("sessionForget", (id) => ATTS.forget(id), 20); // its uploads (files stay in the project folder) and its kept references
App.on("state", (state) => ATTS.restore(state), 184); // (Stage 4.6b, D213) its finished uploads back after a reload
// (sendHold, shownFor, browsing: store-backed since Stage 8.7a; a message on its way, { sid, going: the keys of its files }.
// The composer's text is per session, parked by COMPOSER.park when another one opens; mirrored to localStorage
// (piayn.draft.<sid>, "new" with no session open) and its long pastes too (piayn.pastes.<sid|new>, Stage 2.5n), so a
// reload keeps both; finished uploads' references in piayn.attached.<sid> (Stage 4.6b): web/core/composer.ts, attachments.ts)
// (stale piayn.draft.* keys are removed once per load: pruneStaleDrafts, refreshSessions)
App.on("sessionForget", (id) => COMPOSER.forgetPastes(id), 40); // a forgotten session's pastes (the open one's go with its text)
// Settings (#settings/<tab>; web/features/settings since Stage 8.7g). page (store-backed): "chat" or "settings" (the
// dialog over the app), independent of data-view (SSE renders flip that one). (providerReady: web/core/page/me.ts)

// (uuid, api, loggedOut, el, icon: web/core/page-head.ts since Stage 8.8e)
// (the composer's @ and / popups' adapters: web/core/page/composer.ts since Stage 8.8i)

// (the form controls — uiSeg, uiCheck, uiInput — are web/ui/controls.tsx's: their last vanilla user, Settings > Providers'
// limits card, became React in Stage 8.7h)
// ---- modal sheets (Stage 5.5o, review F1): sheetOpener and focusBack (what the React sheets call through
// PiaynBridge.legacy) are web/core/page-head.ts's since Stage 8.8e. The menus' keys and place (menuKeys, placeUnder):
// web/ui/menu-keys.ts, imported by the React menus.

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
// Every 401 lands in showLogin (the "login" occasion's overlays close first, Stage 3.0s); showApp: the lists, then the session
function showLogin() { bridgeCall("showLogin"); }
function showApp(pre) { return Promise.resolve(bridgeCall("showApp", pre)); }

// ---- session list: title + relative time, grouped by day (today / yesterday / previous 7 days / older), filtered by the search box
const { rawTitle, rawTitleFromState, checkSession } = window.PiaynLib;
// sessionList: the server's active sessions (GET /api/sessions); archivedList: its archived ones (?archived=1), loaded
// only while the Archived view is shown (and kept afterwards as a cache for titles and the archived pill). (Stage 5.0b)
// sessionMore / archivedMore: the server's word on whether each list stopped short (its scan cap or 200 rows; undefined
// from an older server: sessionListFull counts the rows as before). All store-backed (STORE_VARS, Stage 8.5a).
// (projLists: the Projects view's per-project lists, loaded while the active list is full; see ensureProjectList)
// (knownSessions: every list's rows this tab has, web/core/page/sessions.ts)
// Projects (GET /api/projects, refreshed with the session list). Every session belongs to one (rows and /state carry
// projectId); there is no default project: with no usable project, "New session" asks for one (askForProject). The
// sidebar has three views: "recent" (day groups), "projects" (one group per project, foldable: piayn.closedProjects) and
// "archived"; recent / projects is remembered (piayn.sideView).
const { projectLabel } = window.PiaynLib;
// (projects, projectsLoaded, projectsUnreadable, sideView, closedProjects: store-backed, STORE_VARS; read from storage
// once here: the view, the folded projects - LIST.setClosed stores a change - and the seen marks)
LIST.load();
// (sessionProjects, sessionWorktrees: session id -> project id, worktree, for sessions not (yet) in a list; sessionPrepares,
// wtHeard (Stage 6.8k, D365): the new sessions whose worktree is being made, the last `event: worktree` bodies by id —
// web/core/page/sessions.ts's objects, changed in place by web/features/new-session)
// (Stage 8.5l) The new-session flow is web/features/new-session/model.ts: "Own git worktree" (ownWorktree: store-backed,
// ui.ownWorktree), postSession, newOnce (one at a time per project; newPending.has: one on its way there), tookSession,
// newTarget, targetReady, askForProject, newSession, syncNewTarget, syncNewBusy. These names stay for the page's callers.
const newPending = { has: (pid) => !!bridgeCall("newBusy", pid) };
// The active list holds only the 200 most recent sessions. While it is full, each expanded group of the Projects view
// also loads its project's own list (GET /api/sessions?project=<id>, no scan cap), so a project whose sessions are all
// older never claims "No sessions" (web/core/list.ts ensureProjectList, D243; projectById, projectOfSession,
// currentProjectId: web/core/page/sessions.ts).
/** Where "New session" (button, shortcut, a first message or attachment with no session open) creates the session (null: none). */
const newTarget = () => bridgeCall("newTarget") ?? null;
// newTarget() reads the projects and the active session list, and right after the app shows (showApp) both may still be
// on the way: a "New session" then asked for a first project that exists, or picked one by the projects alone (Stage
// 3.0l). After the wait, showApp's refreshSessions (it awaits both requests first) has already auto-opened the most
// recent session, so the target is that session's project, as for a click after the load, and a first message
// (ensureSession) goes into that session. sessionsLoaded: GET /api/sessions has answered once; sessionsLoading:
// refreshSessions' request until then.
// (sessionsLoading: refreshSessions' first request, loadingSessions(); sessionsLoaded: store-backed)
/** (Stage 8.5j) The folder picker (web/features/picker): "new" adds a folder and starts a session there, "add" only adds it. */
function openPicker(mode, opts) { bridgeCall("openPicker", mode, opts); }
/** ensureSession's error when it had to ask for a project instead: the caller shows nothing more. */
const askedForProject = (err) => !!(err && err.askedForProject);
// (ensureSession: the open session, or one made for a first message, attachment or !cmd; loadProjects: web/core/page/sessions.ts)
// (renderSessions: the sidebar's list drawn again now, with the open session's last answer seen, the row menu kept on its
// row and the header: web/core/page/sessions.ts)
App.on("relocalize", renderSessions, 70); // also syncs the header title of an open session
App.on("sessionClose", renderSessions, 180);
// (syncHeader: the header follows the open session, web/core/topbar.ts sync; fetchState: a /state request)
App.on("state", syncHeader, 40);
// own titles ("" = none) of opened sessions outside the lists (older than the list's 200, or a subagent / team member):
// the first message from their state when opened, then a rename, the model's title (event: title) or a child's own
// name (app.d/subagents.js); a list refresh (sessionUsable) fills a missing one only, never undoes a kept one (Stage 3.7n).
// extraTitle: store-backed (STORE_VARS), set with LIST.setTitle
// (sessionUsable: can the session named by #id be opened? A 404 drops it, a 401 keeps it: web/core/page/sessions.ts)
/**
 * The lists' order rules (web/core/list.ts since Stage 8.5a, D421; their reasons there): (4.8a, D237) an answer is
 * taken only when no newer request's answer was (listOrder: asked / taken, the archived list's pair, the `sessions`
 * events heard); (4.8d, D240) the newest `sessions` event heard while a list was on its way is applied to it again;
 * (4.8f, D242) a session forgotten after a list was asked is left out of its answer; (4.8g, D243) the `title` / `tags`
 * patches heard meanwhile are replayed on it (LIST.heard).
 */
const listOrder = LIST.order;
// (refreshSessions(pre): the lists again, and the page after them — the open session checked, the first one opened when
// none is; `pre`: boot's requests already on their way. web/core/page/sessions.ts)

// ---- Row status, tab title and favicon (Stage 2.5c). The list rows carry busy / endedAt (src/activity.ts); every open
// session stream's `sessions` events patch them in place (no list rebuild: an open row menu or rename stays), and the
// open session's own state patches its row first. The seen marks (PiaynLib.readSeen / markSeen, localStorage) say which
// finished runs this browser has looked at: the open session is seen while the tab is visible, so a run that ends while
// the tab is hidden (or in another session) leaves a dot on its row, "(N)" in the tab title and a dot on the favicon.
const { markSeen, markUnread } = window.PiaynLib; // (window.__piayn's names, the store's copy; the rest: web/core/list.ts, web/features/sidebar)
// seen, since (null until the server's clock is known: first list) and marked (Stage 4.1f, D194: the sessions marked
// unread by hand, app.d/session-ctx.js): store-backed (STORE_VARS), changed with LIST.markSeen / markUnread / readMarks
// (unknownBusy: working sessions no list held, fetched once each: web/core/page/sessions.ts onActivity)
// (Stage 8.5f) The open session's last run seen, the tab's title and its favicon: web/features/sidebar/marks.ts (with
// sessionOpen 70, state 90 syncOwnRow, the tab shown again, another tab's marks); the names here call it.
/** The seen marks, the tab title and the favicon follow the rows as they are now. */
function syncRowStates() { bridgeCall("syncRowStates"); }
/** The tab title ("(N) ● title") and the favicon's dot. */
function syncTab() { bridgeCall("syncTab"); }
App.onSse("sessions", (ev) => { try { onActivity(JSON.parse(ev.data)); } catch {} }, { stream: "both", order: 10 }); // every session's busy / ended
// (onActivity: a `sessions` event, rows patched; onTitleEvent (Stage 2.5r): the model wrote a session's title)
App.onSse("title", (ev) => onTitleEvent(ev.data), { stream: "both", order: 30 }); // the model wrote a session's title (Stage 2.5r)
// With no session open, no session stream carries the `sessions` events: the list's own feed does (GET
// /api/sessions/events). It is open exactly while the app shows and no session stream exists (hub.syncList after each change).
App.onSse("logout", () => { hub.closeList(); showLogin(); }, { stream: "list", order: 40 }); // the server ended the feed: logged out or token rotated
App.on("sessionClose", () => hub.syncList(), 190); // its stream carried the list's events

// (The session search: web/features/sidebar. Cmd+K / Ctrl+K opens the launcher since Stage 2.5u: web/features/launcher.)
const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
// (The global shortcuts: Ctrl+K / ⌘K, Alt+1…9, Alt+N, "?": web/features/launcher since Stage 8.5h.)
// back/forward or an edited URL: open the session the #hash names (an unknown one is dropped by refreshSessions), or
// settings (#settings, #settings/<tab>; the old #provider is rewritten to #settings/providers in place): web/core/page/sessions.ts
addEventListener("hashchange", onHashChange);
/** A new session in a project (default: the new-session target), opened at once (web/features/new-session); its id. */
function newSession(projectId) { return Promise.resolve(bridgeCall("newSession", projectId)); }
$("new").onclick = () => newSession();
$("new-top").onclick = () => newSession();
function syncNewTarget() { bridgeCall("syncNewTarget"); }

// (the sidebar's views, Recent | Projects | Priority | Archived: web/features/sidebar SideView since Stage 8.5d)

// (the topbar's project chip and its click, showProject: web/features/topbar since Stage 8.7j)

// ---- the project chooser (the chevron next to "New session"; React since Stage 8.5i: web/features/menus/ProjectMenu.tsx,
// its state web/core/menus.ts chooserStore). This adapter stays for its callers here and in web/features/new-session.
function closeProjectMenu(refocus) { if (window.PiaynBridge) bridgeCall("closeProjectMenu", refocus); }

// The session menu and the project header menu (Stage 3.0o; React since Stage 8.5g: web/features/menus, its store
// web/core/menus.ts). Their entries come from the hooks "sessionMenu" (menu, s) and "headMenu" (menu, p): one line at
// column 0 next to each feature, App.on or React's entry(): menu.item({ act, icon, label | text, cls, labelClass, hidden,
// refocus, run }), menu.sep(). These adapters stay for app.js's callers (the list, the drawer) until they move.
// (menuCall: a menu may be asked while the scripts load, before app.d/bridge.js made PiaynBridge: nothing is open then)
function menuCall(name, ...a) { return window.PiaynBridge ? bridgeCall(name, ...a) : undefined; }
function openMenu(s, btn, at) { menuCall("menuOpen", "session", s, btn, at); }
function openHeadMenu(p, btn) { menuCall("menuOpen", "head", p, btn); }

// (editTitle: a title edited in an <input>, Enter or leaving saves, Esc cancels; renameInRow: a row's rename box; shownRow:
// a session's sidebar row while it can be used; editHeaderTitle, renameSession: web/core/page/sessions.ts)
App.on("sessionMenu", (menu, s) => menu.item({ act: "rename", icon: "pencil", label: "menu.rename", hidden: !!s.rowless && s.id !== current && !shownRow(s.id), run: (x, row) => row ? renameInRow(x, row) : x.id === current ? editHeaderTitle() : renameInRow(x, shownRow(x.id)), refocus: false }), 10); // (renameInRow and the header's title focus their own input; a rowless menu — a card's ⋯, Stage 3.3e — renames the open session in the header, another in its sidebar row, else has no rename)
// (forgetSession(id, render): a deleted session dropped everywhere in this tab, closed if it is the open one — each
// feature's part: App.on("sessionForget", fn(id), order), App.on("sessionClose", fn(id), order); setDeleting / deletingNow:
// the session this tab deletes, whose own `gone` shows no notice. web/core/page/sessions.ts)
// (Stage 8.5a, D421) out of every list, its own title gone, and (Stage 4.8f, D242) left out of a list asked before it
// went that still has it (web/core/list.ts forget; was two handlers, 10 and 11)
App.on("sessionForget", (id) => LIST.forget(id), 10);
App.on("sessionClose", () => { hub.closeSession(); SESSION.closed(); shownFor = null; }, 10); // what was typed there stays in the composer, now the new-session one
App.on("sessionClose", () => SESSION.idle(), 30);

// (openSession(id, title): web/core/session.ts open, Stage 8.6a, D424 — a session another view shows ("notAPage") is
// never a page; then the title (openTitle), the composer moves, the parts reset (App.on("sessionOpen", ...)), the hub's
// stream with what this tab kept of it. web/core/page/sessions.ts)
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
// Without this, EventSource would keep retrying against a 404. (sessionGone: web/core/session.ts gone, Stage 8.6a)
App.onSse("gone", sessionGone, { stream: "session", order: 50 });
App.on("sessionOpen", () => { if (events) events.close(); SESSION.opening(); }, 80); // (the new session's state brings its own queue; an unused Interrupt ends: web/core/composer.ts)
App.on("sessionOpen", () => { stick = true; setView(true); }, 150);
App.on("sessionClose", () => setView(true), 170);

// #log is drawn by web/features/transcript (Stage 8.6d): keyed rows, only items whose content changed are drawn again, so
// open tool cards, text selection and the reading position survive the full state the server sends on every change.
// Every item type is a React row view (Stage 8.8a: the DOM islands of makeItem / fillItem are gone).
const { groupHides } = window.PiaynLib;
// (find opens a long message: React's user row, Stage 8.6e / 8.6l)
function setUserFold(u, open) { bridgeCall("userFold", u.dataset.key, open ? u.__text : null); }

// An answer's Markdown (with its math and diagrams): web/features/rich (Stage 8.6k)

// Copy (web/core/page/sessions.ts clipboardCopy: the clipboard, or a hidden textarea over plain http). A global function:
// the e2e replaces window.copyText, and #log's copy button and the lent copyText call this name.
function copyText(s) { return clipboardCopy(s); }
// On #log (the live items in #col and the earlier ones in
// #hist): an answer's fork, a message's edit / resend, a code block's fold and copy (web/core/page/sessions.ts onLogClick)
$("log").addEventListener("click", onLogClick);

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
function landLog(scroll) { bridgeCall("landLog", scroll); }
function loadEarlier() { return bridgeCall("loadEarlier") || Promise.resolve(); }
/** Status word in the top bar, by dictionary key (web/features/topbar says it in the page's language, Stage 8.7j). */
function setStatus(key, working) { TOPBAR.status(key, working); }
App.on("sessionClose", () => setStatus("status.idle", false), 50);
// (working(state): the agent works or a compaction runs — the working row's condition, web/core/page/sessions.ts)
// (progressShown, whether the log already shows progress: web/core/session.ts, Stage 8.6a)
// (lastModel: /api/me's model, a window accessor of web/core/page/me.ts since Stage 8.8i — the `let` that shadowed it went)
// (readyModelText: the empty state's model, the chip's else the default; setView(empty): the log's view and its line)
// The session's context (Stage 8.7e: web/features/ctx): the top bar's meter and its context panel, the context dialog
// (#ctx-dialog) and its instructions / compact / reset flows. What app.d/commands.js, PiP, plan, session tags and the
// fork menu call by these names:
function openCtxDialog(o) { bridgeCall("openCtxDialog", o); }
function renderCtxDialog() { bridgeCall("renderCtxDialog"); }
const cxFailed = (err) => bridgeCall("cxFailed", err);
function editInstructions(id) { return bridgeCall("editInstructions", id); }
function runCompact(id, text) { return bridgeCall("runCompact", id, text); }
function runReset(id, text) { return bridgeCall("runReset", id, text); }
// (sessionName(id): a session's title as the dialogs, the schedules sheet and incoming name it)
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
// (resetEarlier(sid): web/core/page/sessions.ts)
App.on("sessionOpen", resetEarlier, 120);
App.on("sessionClose", () => resetEarlier(null), 90);
// A stream's state through the page (web/core/page/sessions.ts drawState: its data, the log, then App.emit("state")); cached:
// a state kept on the device, only the log shows it. This binding is the page's render: window.__piayn.render replaces it.
function render(state, cached) { drawState(state, cached); }
// the log's view: the empty state when there is nothing to show (no item, no working row)
App.on("state", (state) => setView(!state.items.length && !working(state)), 50);
// (syncBusy: busy and the top bar's status word follow the state)
App.on("state", syncBusy, 110);
// The header title's tooltip: the session's id and, when it differs from the footer's (the server's default), the
// model of its last answer (web/core/topbar.ts tip)
App.on("state", (state) => TOPBAR.tip(state), 170);
// (Stage 3.3e) the open session's cached worktree follows its branch, then the branch picker (was app.d/branch.js's)
App.on("state", syncBranchPicker, 185);
App.on("relocalize", () => { if (current && lastState) render(lastState); }, 100); // every item refilled in place (see render)

// ---- composer (Stage 8.7a, D427): its box, Send and Stop, the notice line and the Esc hint are web/features/composer;
// what they do is web/core/composer.ts; the names the vanilla parts call and the listeners: web/core/page/composer.ts (8.8i)
App.on("relocalize", syncComposer, 110); // (the send's blocked reason is this page's text)
App.on("sessionForget", (id) => COMPOSER.dropDraft(id), 30); // its text, parked or stored, goes with it
// (pruneStaleDrafts: once per load, with complete lists, the stored drafts of sessions that no longer exist go — and the
// seen marks: web/core/page/sessions.ts)

// ---- settings (#settings/<tab>; web/features/settings since Stage 8.7g, D426): its adapters and the gear's clicks are
// web/core/page/me.ts's since Stage 8.8i
const { settingsRoute } = window.PiaynLib;
App.on("sessionOpen", syncHash, 50); // replace, not push: reloads and switches don't pile up history entries (#settings/<tab> stays while settings is open)
App.on("sessionClose", syncHash, 20); // no #id left (#settings/<tab> stays while settings is open: a delete from settings > projects)

// ---- /api/me (applyMe, refreshMe), the send gate (blockState, syncReady), a provider's expired sign-in (event: providers,
// the notice line's mark), the model chip's names: web/core/page/me.ts since Stage 8.8i (D429)
App.on("relocalize", () => { if (lastMe) applyMe(lastMe); }, 60);
App.on("sessionOpen", refreshSessionModel, 200); // the chip: this session's own model or the default
App.onSse("providers", (ev) => onSignInChange(ev.data), { stream: "both", order: 20 }); // a provider's sign-in expired or works again
// (Settings > General > Restart server: web/features/general since Stage 8.7g)

// ---- scheduled messages: web/features/schedules (Stage 5.0m; Stage 2.5k's list in #ctx-dialog became its sheet; React since Stage 8.2k)

// ---- the confirmation of a destructive action (#confirm): web/features/frame since Stage 8.7i (confirm.ts); confirmDanger(o)
// -> Promise<boolean>, every confirmation (no window.confirm / alert / prompt left, Stage 2.5q)
function confirmDanger(o) { return bridgeCall("confirmDanger", o) || Promise.resolve(false); }

App.on("relocalize", syncReady, 130); // (was relocalizeProviders) the send gate (the model chip and menu: useT; Settings > Providers and Models: React)

// ---- the slash commands that read the model state (/model, /thinking, ...; their "/thinking <level>" rows, thinkingArgs):
// web/core/page/commands.ts since Stage 8.8i (was app.d/commands.js); the popup, the run and the submit: web/features/composer
const { thinkingArgs } = window.PiaynLib.pageModelCommands({ api, knownSessions: () => knownSessions() });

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
