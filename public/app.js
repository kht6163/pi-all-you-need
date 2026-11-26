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
// - "launcher" (L): launcherItems, each time the launcher opens (or relocalizes): L.add(item), L.act(label, icon, run, more)
// - "sessionMenu" (menu, s) / "headMenu" (menu, p): openMenu / openHeadMenu build the session's (a row's ⋯) and the
//   project header's menu each time they open (fillMenu): menu.item({ act, icon, label | text, run, ... }), menu.sep()
// - "submit" ({ value, full }): the composer's send, before the message path, through App.first: the first handler that
//   returns a truthy value (a promise, or true) took the text and the rest, the message too, do not run (slash commands)
// Stage 3.0p: the session's end:
// - "sessionForget" (id): forgetSession, a session deleted (any, open or not): what each feature keeps for it goes
// - "sessionClose" (id): forgetSession, after "sessionForget", only when it was the open one: the page shows no session
// Stage 3.2f: a tool card's own parts:
// - "toolCard" (n, item, body): fillTool, after it filled a (non-script) tool card: a feature adds what its tool's card
//   shows beyond the call (memory: Approve / Edit / Reject under a remember call); it checks item.name itself
// Stage 3.3i: a user message's own parts:
// - "userCard" (n, item): fillUser, after it filled a user message's row: a feature adds a mark of its own (PiP: "via
//   PiP" over a message PiP sent); it checks the item itself
// Stage 3.4b (D104): seams for features that add to a built-in page part (handlers come with the features):
// - "settingsTab" (tab): selectTab, after the tab's own data load, before the URL names it; and catchUp (back to this
//   tab, not under a running sign-in), only while settings is open: a feature adds to a built-in tab (a card in
//   Settings > Models); it checks tab itself and keeps what it added if it is still there (a pane is not rebuilt)
// - "sessionRow" (s, line, row): sessionRow, after the fork/worktree icons, before the status mark: a feature adds a
//   mark of its own to a list row (s the row's session, line its .s-line, row its .s-row)
// - "deleteConfirm" (s, add): removeSession, before the confirmation: add(p), during the emit, adds a line to its text,
//   p a value or a promise of a function () => [class, text] (called at each render: a language switch redraws it); what is not a
//   function by 1.5 s (late, rejected, null) adds nothing, nor does one that throws or returns no [class, text]; a
//   handler that throws during the emit keeps the lines added so far and skips the handlers after it (the delete still
//   asks). Without an add the confirmation opens at once, as before
// Stage 3.6a (D125): the sidebar's order:
// - "sessionTree" (list, ctx): renderSessions, per list part (a project's group; the Recent / Archived / search list),
//   through App.first: the first handler that returns an array gives the rows to draw, in order, [{ s, depth }]
//   (depth 1: nested under the row above, data-depth, no day heading of its own; a row left out is not drawn);
//   ctx { searching, grouped }. None (or a throw): the list as it is
// Stage 3.6i (D130): - "modelChip" (c, m): renderChip, at its end: c the chip's chipRef(), m the model's row (or
//   undefined): a feature beside the model chip follows it (app.d/think-chip.js)
// Stage 3.8h (D151): the sidebar's filter and a new session:
// - "sessionFilter" (): renderSessions, through App.first: a handler that returns a function keeps only the sessions it
//   returns true for (session tags' filter), in every view and while searching; a Projects view group it leaves empty is
//   not drawn. None (or a throw, or no function): every session, as before
// - "sessionCreated" (id): newSession / ensureSession, right after this tab made a session (before its list refresh):
//   a feature gives it something of its own (session tags: the filter's tags)
// Stage 3.9f (D166): the folder picker's places:
// - "pickerPlaces" (add): renderPlaces, after the projects: add(title, buttons) adds a group of places of a feature's
//   own (SSH's remote hosts: placeBtn with a host); none is shown when the buttons are empty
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
// Stage 4.5c (D210): the session's stream:
// - "sessionStream" (id): openSession, before it opens the session's stream, through App.first: a handler that returns
//   { query, take } names what this tab kept of the session (query: the stream URL's search, "have=<cursor>", so the
//   server sends only what is new; Stage 4.6a: also "delta=1", every later state as only what changed) and takes each
//   state the stream sends (take(state): the state to draw, or null for none now). None (or a throw): the stream as
//   before (app.d/device-cache.js)
// Stage 4.7c (D220): Settings > Projects' rows:
// - "projectRow" (p, txt, acts): spRow, after it built a project's row: a feature adds a line of its own under the
//   row's text (txt, its .sp-text) and a button among its actions (acts, .sp-actions; data-act of its own: the list's
//   click handler leaves unknown ones alone, the focus comes back by it). Host-mode projects: app.d/host-mode.js
// Stage 4.7g: the topbar's project chip and the folder picker's foot:
// - "projectChip" (p, chip): syncProjectChip, after it filled the chip (p the project it shows, null while it is
//   hidden): a feature adds a mark of its own to it and to its label (host mode: no sandbox). app.d/host-mode.js
// - "pickerFoot" (tg, pk, why): syncPickerFoot, after the selected folder's line: tg the folder Open takes (null: none;
//   tg.projectId when it is a project already), pk the picker (pk.host: an SSH host's folder), why the line's note
//   (#pk-sel-why, refilled at every sync): a feature appends a note of its own (host mode: added without a sandbox)
// Stage 4.7z (D236): a session that is not a page:
// - "notAPage" (id, state): through App.first, before a session opens as a page: a handler that returns true takes the
//   id (its own view shows it, e.g. PiP's panel) and nothing opens. From openSession (no state: what the page knows)
//   and from sessionUsable (state: the /state a route read for an id outside the lists, the server's word); a taken id
//   is "elsewhere": a reload drops it as a missing one, a hash change puts the address back. app.d/pip.js
// Stage 5.0u (D271):
// - "quoteOffer" (row, passage): app.d/quote-reply.js qrLook, each time the Reply pill follows the selection: row the
//   pills' row over the composer, passage the selected passage of one answer ("": none, the pills hidden); a feature
//   puts its own pill in the row once and shows it for a passage (app.d/pip.js: Ask PiP)
// Stage 5.6n (D296): the composer's quote strips:
// - "quoteStrips" (row, sid, count): app.d/quote-reply.js qrShow, each time the strips are drawn: row the strips' row
//   (Remove all's), sid the open session (null: none), count its waiting quotes; a feature puts its own button in the
//   row once and shows it for them (app.d/pip.js: Send to PiP)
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
  "sessionTree",
  "deleteConfirm",
  "modelChip",
  "sessionFilter",
  "sessionCreated",
  "pickerPlaces",
  "mentionItems",
  "extCard",
  "fileViewer",
  "composeText",
  "sessionView",
  "sessionStream",
  "projectRow",
  "projectChip",
  "pickerFoot",
  "notAPage",
  "quoteOffer",
  "quoteStrips"
]);
// Log item types (Stage 3.0n; lib.js itemTypeRegistry): makeItem / fillItem build and fill a row through its type's
// spec, registered next to the feature's code with App.itemType("<type>", { make, fill }) at the top level, on one line.
// fill(n, item) fills (and refills) the row; make(item, key, parent), when given, builds it (filled) instead of a plain
// <div>. A type nobody registered shows as a note line (its text), as before the registry.
Object.assign(App, window.PiaynLib.itemTypeRegistry("note"));
// Server-sent events (Stage 3.0r; lib.js sseRegistry): the handlers of the session stream (openSession) and the list's
// own feed (syncListFeed), registered next to the feature's code with App.onSse("<event>", fn, { stream, order }) at the
// top level, on one line; each stream attaches its handlers (App.attachSse) when it opens. stream: "session", "list" or
// "both"; order: ascending, the order the handlers are attached in (an event's handlers run in it).
Object.assign(App, window.PiaynLib.sseRegistry());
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
// parked while the tab is hidden for a minute, reopened when it shows. docs/aux-streams.md.
Object.assign(App, window.PiaynLib.auxStreamRegistry({
  open: (url) => new EventSource(url),
  probe: (id) => checkSession(id, [], fetchState).then((r) => r.status, () => "error"), // (both declared below; called only after a stream failed)
  later: (f, ms) => setTimeout(f, ms), clear: (id) => clearTimeout(id), hidden: () => document.hidden,
}));
document.addEventListener("visibilitychange", () => App.auxVisibility());
addEventListener("online", () => App.auxWake());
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
let current = null, events = null, busy = false, compacting = false, sending = false;
let mention = null; // the composer's @ popup while it shows: { sid, m: {start, end, query}, items, pick } (see "@ file mentions")
let cmdPop = null; // the composer's / command popup while it shows: { q, items, pick } (see "slash commands"); { arg, items, pick, key } for "/thinking <level>" (Stage 3.6h)
// plan mode (see "plan mode" below; here because syncHeader runs before that part of the file): the newest answer's time
// per session when "Keep planning" was chosen, and an approval in flight
const planKept = new Map();
let planApproving = false;
let stick = true; // the log follows new output (see syncJump: off while the reader has scrolled up)
// the working row's clock (liveClock of the last state), when this tab first saw the row, its 1 s tick's stop (App.tick: fillWorking),
// whether the log shows progress above it (progressShown)
let liveNow = null, liveSeen, liveTimer, dayTimer, liveActive = false, liveFor = null;
// Busy input: what a message sent while the agent works does ("steer": placed after the current tool round, "followUp":
// runs after the answer ends), the queued count from the last state, and the Esc-Esc stop timing.
let busyMode = "steer", queuedCount = 0, escAt = 0, escTimer = 0;
// Interrupt (Stage 3.8b, D145): the next message stops the run (as Stop: the queue withdrawn too), then goes. One use,
// never remembered: a send, the agent going idle or another session puts it back to busyMode.
let sendInterrupt = false;
try { const m = localStorage.getItem("piayn-busy-mode"); if (m === "steer" || m === "followUp") busyMode = m; } catch {}
// Attachments (see the attachments section below): per-session drafts in memory, the server's limits from /api/me.
const { formatBytes, uploadUrl, attachmentList, uploadErrorText, requestErrorText, RETRYABLE, pasteName } = window.PiaynLib;
let vision = true, meVision = true, uploadMax = 10 * 1024 * 1024, attKey = 0, uploadChain = Promise.resolve(), creating = null;
const drafts = new Map(); // session id -> [{ key, sid, file, uploadName, display, size, status: reading|uploading|done|error, progress, name, image, code, detail, xhr }]
const draft = () => (current && drafts.get(current)) || [];
let sendHold = null; // (Stage 4.6b) a message on its way: { sid, going: the keys of its files }; that session's box holds still
// (Stage 4.9d, D248) what putInComposer was given for the session of a message on its way: put once that send ended, in
// order ([{ sid, put }]), so the sent words leave the box first and are never joined to what is put there
const putsWaiting = [];
// The composer text is per session too (like the attachment chips): switching sessions parks the typed text with the
// session it was typed in, so it is never sent to another session without its files. Text typed with no session open
// moves into the session that opens next (the one the first attachment or message creates).
const texts = new Map(); // session id -> unsent composer text
// Stage 2.4e: the composer text is also mirrored to localStorage (piayn.draft.<sid>, "new" with no session open; see
// "drafts and history" below), so a reload or a server restart keeps it. Memory stays the source of truth (storage lags
// by the debounce and may refuse). Attachments: since Stage 4.6b the references of finished uploads only (never bytes,
// piayn.attached.<sid>; see the attachments section).
const { readDraft, writeDraft, pruneDrafts, rememberSent, readSent, historyList, browseHistory } = window.PiaynLib;
const store = () => { try { return localStorage; } catch { return null; } };
let shownFor; // whose text the composer holds: a session id, null (no session open) or undefined (none yet since the load)
let draftTimer = 0, draftFor; // the pending write and whose composer it is for (undefined: none; null: no session)
let browsing = null; // ↑/↓ in progress: { index, draft, list } (the list as it was at the first ↑)
let newDraftShown = false; // the "new" draft is put into the empty no-session composer once per load
let draftsPruned = false; // stale piayn.draft.* keys are removed once per load (refreshSessions)
// the open composer's draft: while ↑/↓ shows a recalled text, the typed one is kept aside in browsing.draft
const composerDraft = () => (browsing ? browsing.draft : text.value);
// Stage 2.5n: long pastes. A paste over PASTE_LINES / PASTE_CHARS goes into the box as a "[Pasted #n: 300 lines]" token
// (lib.js pasteLabel); its text is kept per session here and in localStorage (piayn.pastes.<sid|new>, next to the
// draft, so a reload keeps both) and replaces the token when the message is sent (expandPastes). A token deleted from
// the box keeps its paste until the message is sent (keepPastes then): undo, redo, cut + paste and a drag inside the box
// bring the token back and it still expands; nothing is dropped before that, so a paste number is never reused for
// another text meanwhile (nextPasteId). A command run or a forgotten session drops them with its draft.
const { isLongPaste, pasteLabel, nextPasteId, expandPastes, keptPastes, hasPastes, readPastes, writePastes, longMessage } = window.PiaynLib;
const pastes = new Map(); // session id (null: no session open) -> { n: text }; read from storage on first use
function pastesOf(sid) {
  const k = sid || null;
  if (!pastes.has(k)) pastes.set(k, readPastes(store(), k));
  return pastes.get(k);
}
function setPastes(sid, obj) {
  const k = sid || null;
  pastes.set(k, obj);
  // a full quota only loses the stored copy (the box still has the token and this tab the text): say so once per paste
  if (!writePastes(store(), k, obj) && Object.keys(obj).length) notice(() => t("composer.pasteNotKept"), "info");
}
/** Drop the pastes of `sid` whose token is no longer in `value` (that session's composer text). */
function keepPastes(sid, value) {
  const have = pastesOf(sid), kept = keptPastes(have, value);
  if (kept !== have) setPastes(sid, kept);
}
// a forgotten session's pastes; the open one's go with its text, which stays in the composer as the no-session draft
App.on("sessionForget", (id) => { if (current === id) setPastes(null, pastesOf(id)); setPastes(id, {}); }, 40);
const MAX_ATTACH = 10;
// Settings (#settings/<tab>; see the settings section near the end). page: "chat" or "settings" (the dialog over the
// app), independent of data-view (SSE renders flip that one). providerReady: /api/me says a provider is configured (optimistic until it
// answers: an old server without the field counts as configured). provider: the last GET /api/provider body (never
// holds the key, only whether one is stored).
let page = "chat", providerReady = true, provider = null, pvBusy = false, pvModelBusy = false, pvSig = "", pvLocalError = "", pvLastQ = null, pvGroupOpen = false;
const rowById = new Map(); // model id -> its row in the list (never looked up with a selector built from a server id)
const { normalizeBaseUrl, providerErrorText, providerWarningText, listChangesText, aboutRows, groupModels, filterModels, modelLabel, modelsSig, providerStatus, lockText, sendBlockReason, modelListDom } = window.PiaynLib;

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
const { prepareFiles, mentionAt, insertMention, suggestFiles, markedText } = window.PiaynLib;
const { COMMANDS, parseCommand, commandQuery, suggestCommands, commandText, serverCommands, commandTyped, commandOfItem, matchModels, thinkingFor, thinkingArgQuery, thinkingOptions, reasoningModels } = window.PiaynLib;
const { planToggle, planProposed, latestAnswerAt, restartedServer, scheduleWhen, scheduleCount } = window.PiaynLib; // (scheduleCount: app.d/schedules.js, Stage 5.0m)

// ---- form controls (user rule 2026-10-22: no native select, no native-looking checkbox, no plain input): a radio
// segment, a checkbox and a text input in the app's look, shared by the settings fragments (first Settings > MCP, Stage
// 3.7h; moved here in Stage 3.7s for a second user). Each control carries data-ui-key=<key> (the caller's name for it,
// e.g. to give the focus back after a render); `disabled` is the caller's whole answer (a busy flag included). Styles:
// the "form controls" block at the end of app.css (.ui-seg, .ui-check*, .ui-input*, .ui-eye).
/** A radio segment (as Settings > Extensions): [[value, label]], the chosen one checked; a pick calls onPick(value). */
function uiSeg(key, labelText, choices, value, onPick, disabled) {
  const seg = el("div", "seg st-seg ui-seg");
  seg.setAttribute("role", "radiogroup");
  seg.setAttribute("aria-label", labelText);
  for (const [v, text] of choices) {
    const b = el("button", "seg-btn", text);
    b.type = "button";
    b.setAttribute("role", "radio");
    b.dataset.uiKey = `${key}:${v}`;
    b.dataset.value = String(v);
    setRadio(b, v === value);
    b.disabled = !!disabled;
    seg.appendChild(b);
  }
  radioGroup(seg, (b) => { const v = choices.find(([x]) => String(x) === b.dataset.value); if (v && v[0] !== value) onPick(v[0]); });
  return seg;
}
/** A checkbox: an 18px box drawn by CSS over a visually hidden real input (keyboard and screen readers use the input). */
function uiCheck(key, labelText, hintText, checked, onChange, disabled) {
  const lab = el("label", "ui-check");
  const inp = el("input", "ui-check-input");
  inp.type = "checkbox";
  inp.checked = !!checked;
  inp.disabled = !!disabled;
  inp.dataset.uiKey = key;
  const box = el("span", "ui-check-box");
  box.setAttribute("aria-hidden", "true");
  box.appendChild(icon("check", "ui-check-mark"));
  const text = el("span", "ui-check-text");
  text.appendChild(el("span", "ui-check-label", labelText));
  if (hintText) text.appendChild(el("span", "field-hint", hintText));
  lab.append(inp, box, text);
  inp.onchange = () => onChange(inp.checked);
  return lab;
}
/** A text input in the app's .input look; `secret`: a password field with a show / hide button; `lead`: an icon inside. */
function uiInput({ key, value, oninput, placeholder, secret, mono, lead, label, warn, disabled, type, min, max, invalid }) {
  const box = el("div", `ui-input${mono ? " ui-input-mono" : ""}${warn ? " ui-input-warn" : ""}`);
  if (lead) box.appendChild(icon(lead, "ui-input-icon"));
  const inp = el("input", "ui-input-field");
  inp.type = secret ? "password" : type || "text";
  inp.value = value || "";
  inp.dataset.uiKey = key;
  // a secret field is "new-password": a browser ignores "off" on password fields and could fill piayn's own login token
  // (#token, current-password) into it (as #pv-key)
  inp.autocomplete = secret ? "new-password" : "off";
  inp.spellcheck = false;
  inp.setAttribute("autocapitalize", "off");
  if (placeholder) inp.placeholder = placeholder;
  if (label) inp.setAttribute("aria-label", label);
  // (Stage 3.7r) a number's range (the limits), and a field the last save refused
  if (min !== undefined) inp.min = String(min);
  if (max !== undefined) { inp.max = String(max); inp.step = "1"; }
  if (invalid) inp.setAttribute("aria-invalid", "true");
  inp.disabled = !!disabled;
  inp.oninput = () => oninput(inp.value);
  box.appendChild(inp);
  if (secret) {
    const eye = el("button", "icon-btn ui-eye");
    eye.type = "button";
    const sync = () => { const shown = inp.type === "text"; eye.replaceChildren(icon(shown ? "eye-off" : "eye")); eye.setAttribute("aria-label", t(shown ? "ui.hideValue" : "ui.showValue")); eye.title = eye.getAttribute("aria-label"); eye.setAttribute("aria-pressed", String(shown)); };
    eye.onclick = () => { inp.type = inp.type === "password" ? "text" : "password"; sync(); };
    sync();
    box.appendChild(eye);
  }
  return box;
}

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

// ---- boards that ask again (Stage 5.5y, review F5): the subagents board and Running now keep a timer `timer` and
// when it fires `due` on their state; each keeps its own load (what it asks, its answer, how often)
/** The next ask of poller `p` (its `timer`, firing at `due`) `ms` from now (`at`: that moment), calling `load`. */
function pollLater(p, ms, load, at = Date.now() + ms) {
  clearTimeout(p.timer);
  p.due = at;
  p.timer = setTimeout(load, ms);
}
/** Ask again soon (an event said something changed): one waiting ask in 400 ms, never put off by the next event. */
function pollSoon(p, load) {
  if (!p) return;
  const at = Date.now() + 400;
  if (p.due && p.due <= at) return;
  pollLater(p, 400, load, at);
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

// ---- theme: dark by default (index.html); settings > general picks light, dark or system (no data-theme attribute:
// app.css follows prefers-color-scheme). theme.js re-applies the saved choice before paint.
const darkOS = matchMedia("(prefers-color-scheme: dark)");
let themePref = "dark";
try { themePref = window.PiaynLib.themeChoice(localStorage.getItem("piayn-theme")); } catch {}
function syncThemeColor() {
  const dark = themePref === "system" ? darkOS.matches : themePref === "dark";
  document.querySelector('meta[name="theme-color"]').setAttribute("content", dark ? "#0a0a0a" : "#ffffff");
}
function setTheme(v) {
  themePref = v;
  if (v === "system") delete root.dataset.theme; else root.dataset.theme = v;
  try { localStorage.setItem("piayn-theme", v); } catch {}
  syncThemeColor();
  syncSettingsGeneral();
}
darkOS.addEventListener("change", syncThemeColor);
syncThemeColor();
// ---- settings > general > thinking: the model's reasoning blocks shown (folded, the default) or hidden altogether (a
// root class, so a switch needs no re-render).
let showThinking = true;
try { showThinking = window.PiaynLib.thinkingChoice(localStorage.getItem("piayn.showThinking")); } catch {}
root.classList.toggle("hide-thinking", !showThinking);
function setShowThinking(on) {
  showThinking = !!on;
  root.classList.toggle("hide-thinking", !showThinking);
  try { localStorage.setItem("piayn.showThinking", showThinking ? "1" : "0"); } catch {}
  syncSettingsGeneral();
}
// ---- settings > general > thinking > keep activity folded (Stage 3.9z2, D185; pi-pocket 0.26.0 #175, off by default,
// this browser only: localStorage piayn.foldActivity): thinking, tool cards and tool groups stay on their one line until
// opened by hand, also while the agent works (lib.js toolOpen / groupOpen / thinkingShown get it). A switch refolds or
// reopens what the log already shows, except what the reader opened or closed by hand.
let foldActivity = false;
try { foldActivity = window.PiaynLib.foldActivityChoice(localStorage.getItem("piayn.foldActivity")); } catch {}
function setFoldActivity(on) {
  foldActivity = !!on;
  try { localStorage.setItem("piayn.foldActivity", foldActivity ? "1" : "0"); } catch {}
  for (const g of $("log").querySelectorAll(".tool-group")) if (g.__item) showGroup(g, groupOpen(g.__item, groupChoice.get(groupChoiceKey(g)), foldActivity));
  for (const d of $("log").querySelectorAll("details.tool, details.reasoning")) {
    if (d.dataset.user) continue;
    if (d.classList.contains("tool")) { if (d.__item) d.open = toolOpen(d.__item.status, foldActivity); } else d.open = thinkingShown(d.__auto, foldActivity);
  }
  syncSettingsGeneral();
}
// ---- settings > general > appearance (Stage 2.5u): text size, content width, density as data-font / data-width /
// data-density on <html> (app.css; no attribute = the default). theme.js applied the saved ones before the first paint;
// a choice here is saved in this browser only (localStorage piayn.<kind>).
const { APPEARANCE, appearanceChoice } = window.PiaynLib;
const appearance = {}; // kind -> its choice
for (const k of Object.keys(APPEARANCE)) {
  appearance[k] = APPEARANCE[k][0];
  try { appearance[k] = appearanceChoice(k, localStorage.getItem(`piayn.${k}`)); } catch {}
}
function setAppearance(kind, v) {
  v = appearanceChoice(kind, v);
  if (v === undefined) return;
  appearance[kind] = v;
  if (v === APPEARANCE[kind][0]) delete root.dataset[kind]; else root.dataset[kind] = v;
  try { localStorage.setItem(`piayn.${kind}`, v); } catch {}
  syncSettingsGeneral();
}

// ---- language: a picker in settings > general and one on the login card. PiaynI18n picked the locale at load (saved
// choice, else navigator.languages) and filled the data-i18n texts; a switch re-renders everything app.js built itself,
// in place: the open session, its stream, the composer text, the drafts and the scroll position are kept.
function syncLangPickers() {
  for (const sel of document.querySelectorAll(".lang-select")) {
    if (!sel.options.length) for (const code of I18N.LOCALES) { const o = el("option", "", I18N.nameOf(code)); o.value = code; o.lang = code; sel.append(o); }
    if (sel.value !== I18N.locale()) sel.value = I18N.locale();
  }
}
for (const sel of document.querySelectorAll(".lang-select")) sel.addEventListener("change", () => I18N.setLocale(sel.value));
syncLangPickers();
/** A language switch: each feature registers its rebuild next to its own code (App.on("relocalize", ...)). */
function relocalize() {
  App.emit("relocalize");
}
App.on("relocalize", syncLangPickers, 10);
I18N.onChange(relocalize);

// ---- sidebar: a drawer below 900px (menu button + scrim; Esc closes), collapsible on desktop
const mobile = matchMedia("(max-width: 899px)");
const coarse = matchMedia("(pointer: coarse)");
/**
 * (Stage 4.8e, D241) `fn` on each window `resize` that changed the window's size. Chrome also fires one with the size as
 * it was: it re-sends a page's sizes late (a document loaded right after device emulation ended got one 0.4-1 s after it
 * loaded, under load), and the menus that close on a resize (their place would be stale) closed under the user's click
 * then (e2e session-tags' row menu: 4.7v's "Edit tags in the menu"). Each listener keeps its own last size.
 */
function onViewportResize(fn) {
  let was = `${innerWidth}x${innerHeight}`;
  addEventListener("resize", () => { const now = `${innerWidth}x${innerHeight}`; if (now === was) return; was = now; fn(); });
}
const desktop = () => !mobile.matches && !coarse.matches; // (a touch screen at any width counts as a phone)
function setDrawer(open) {
  closeMenu(false);
  if (open) backStack.open("drawer", () => setDrawer(false)); else backStack.close("drawer");
  document.body.classList.toggle("drawer-open", open);
  $("menu").setAttribute("aria-expanded", String(open));
  syncInert();
}
App.overlay("drawer", { close: () => setDrawer(false), closeOn: { "open:settings": 10 } }); // (openFind / openLauncher close it themselves, only while open)
/** Keeps what cannot be reached out of Tab order and screen readers: a closed drawer (off-screen), and everything behind
 * the settings dialog. One writer for both, so a resize while settings is open does not wake the sidebar. */
function syncInert() {
  const st = page === "settings";
  $("sidebar").inert = st || (mobile.matches && !document.body.classList.contains("drawer-open"));
  document.querySelector(".main").inert = st;
}
function openSidebar() { if (mobile.matches) setDrawer(true); else $("app").classList.remove("side-collapsed"); }
function closeSidebar() { if (mobile.matches) setDrawer(false); else $("app").classList.add("side-collapsed"); }
$("menu").onclick = openSidebar;
$("side-close").onclick = () => { closeSidebar(); $("menu").focus(); };
$("scrim").onclick = () => setDrawer(false);
mobile.addEventListener("change", () => setDrawer(false));
setDrawer(false);
addEventListener("keydown", (e) => {
  // preventDefault: the Esc that closes the drawer is consumed and never counts as a first Esc-Esc press (see below)
  if (e.key === "Escape" && document.body.classList.contains("drawer-open")) { e.preventDefault(); setDrawer(false); $("menu").focus(); }
});

let loginErrorKey = ""; // a dictionary key, so a language switch re-renders it
function setLoginError(key) { loginErrorKey = key; $("login-error").textContent = key ? t(key) : ""; }
App.on("relocalize", () => { if (loginErrorKey) setLoginError(loginErrorKey); }, 260); // shown once: re-rendered from its key
// Every 401 lands here: the folder picker and the project menu sit over (or outside) #app, so they are closed first,
// or the picker would cover the login form (closePicker also clears #app.inert for after the sign-in). Each overlay
// declares the "login" occasion next to its own code (App.overlay(..., { closeOn: { login: n } }), Stage 3.0s).
function showLogin() { if (events) events.close(); App.closeOverlays("login"); $("app").hidden = true; syncListFeed(); $("login").hidden = false; $("token").focus(); }
async function showApp() {
  $("login").hidden = true; $("app").hidden = false;
  await refreshSessions();
  if (current && !$("app").hidden) openSession(current, ""); // still signed in (a 401 while refreshing shows the login)
}

$("login-form").onsubmit = async (e) => {
  e.preventDefault();
  setLoginError("");
  const res = await fetch("/api/login", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: $("token").value }) });
  $("token").value = "";
  if (res.ok) {
    await showApp();
    if (!$("app").hidden) await refreshMe().catch(() => {}); // the footer model, the gear's target (anyConfigured), the setup bar
    if (page === "settings" && !$("app").hidden) $(`st-tab-${settingsTab}`).focus(); // settings left open by a 401
  } else setLoginError(res.status === 401 ? "login.invalidToken" : res.status === 429 ? "login.tooMany" : "login.failed");
};
$("logout").onclick = async () => { await api("/api/logout", { method: "POST" }).catch(() => {}); showLogin(); };

// ---- session list: title + relative time, grouped by day (today / yesterday / previous 7 days / older), filtered by the search box
const { sessionTitle, rawTitle, rawTitleFromState, fullTime, relTime, dayGroup, filterSessions, checkSession, titleFromState, headerTitle, resolveHash, normalizeTitle, isArchived } = window.PiaynLib;
// sessionList: the server's active sessions (GET /api/sessions); archivedList: its archived ones (?archived=1), loaded
// only while the Archived view is shown (and kept afterwards as a cache for titles and the archived pill).
let sessionList = [], archivedList = [], archivedLookup = null;
// (Stage 5.0b) the server's word on whether each list stopped short (GET /api/sessions `more`: its scan cap or 200 rows;
// undefined from an older server: sessionListFull counts the rows as before)
let sessionMore, archivedMore;
// (projLists: the Projects view's per-project lists, loaded while the active list is full; see ensureProjectList)
const knownSessions = () => [...sessionList, ...archivedList, ...Object.values(projLists).flatMap((e) => (Array.isArray(e.rows) ? e.rows : []))];
// Projects (GET /api/projects, refreshed with the session list). Every session belongs to one (rows and /state carry
// projectId); there is no default project: with no usable project, "New session" asks for one (askForProject). The
// sidebar has three views: "recent" (day groups), "projects" (one group per project, foldable: piayn.closedProjects) and
// "archived"; recent / projects is remembered (piayn.sideView).
const { projectColor, projectLabel, projectPlace, sessionProject, groupByProject, newSessionTarget, projectAskReason, projectReasonText, pathCrumbs, pushRecent, sideViewChoice, displayPath, sessionListFull, mergeSessionLists, projectEmptyState } = window.PiaynLib;
let projects = [], projectsLoaded = false, projectsUnreadable = false, projectsLoading = null;
let sideView = "recent", closedProjects = new Set();
try { sideView = sideViewChoice(localStorage.getItem("piayn.sideView")); } catch {}
try { const v = JSON.parse(localStorage.getItem("piayn.closedProjects") || "[]"); if (Array.isArray(v)) closedProjects = new Set(v.filter((x) => typeof x === "string").slice(0, 500)); } catch {}
const saveClosed = () => { try { localStorage.setItem("piayn.closedProjects", JSON.stringify([...closedProjects])); } catch {} };
const sessionProjects = {}; // session id -> project id, for sessions not (yet) in a list: just created, or an #id older than the list
const sessionWorktrees = {}; // session id -> its worktree {branch} (POST /api/sessions, /state), for sessions not (yet) in a list
// session id -> the session it was forked from {sessionId, entryId, title?, gone?} (Stage 2.3e: POST /fork, /state), for
// the lineage line when the row (which carries {sessionId, entryId} only) or the source's row is not known
const sessionForks = {};
// "Own git worktree" (Stage 2.3b; the project chooser's checkbox, remembered): every new session (New session, a
// project's "+", the chooser, a first message or attachment, the picker's Open) gets a git worktree and branch of its own
// where the project can have one; elsewhere a normal session (postSession), so the option never blocks a session
let ownWorktree = false;
try { ownWorktree = localStorage.getItem("piayn.ownWorktree") === "1"; } catch {}
const newSessionBody = (pid, worktree = ownWorktree) => JSON.stringify(worktree ? { projectId: pid, worktree: true } : { projectId: pid });
/**
 * POST /api/sessions for project `pid`. With the worktree option on, a project that cannot have a worktree (400
 * worktree_unavailable: not a git repository, a folder inside one, no commits yet) gets a normal session instead, and an
 * info notice says why (and so that the option is on). Any other failure throws as before.
 */
async function postSession(pid) {
  try { return await api("/api/sessions", { method: "POST", body: newSessionBody(pid) }); } catch (err) {
    if (!ownWorktree || err.code !== "worktree_unavailable") throw err;
    notice(() => t("worktree.fallback", { error: requestErrorText(err.code, err.message, err.params) }), "info");
    return api("/api/sessions", { method: "POST", body: newSessionBody(pid, false) });
  }
}
const projectById = (id) => projects.find((p) => p.id === id);
// The active list holds only the 200 most recent sessions. While it is full, each expanded group of the Projects view
// also loads its project's own list (GET /api/sessions?project=<id>, no scan cap), so a project whose sessions are all
// older never claims "No sessions". projLists: project id -> { gen, rows (null until loaded), loading, failed, error };
// projListGen grows with every list refresh, so each loaded list is fetched again once per refresh.
let projLists = {}, projListGen = 0;
// (Stage 4.8g, D243) As the active list (refreshSessions, D240): the events heard while a project's list was on its way
// are applied to its rows again once taken (the answer the server made before them would take back a row's busy,
// limited, title or tags), and an answer whose slot a newer request or a refresh took meanwhile is left out.
function ensureProjectList(pid) {
  const e = projLists[pid];
  if (e && (e.loading || e.gen === projListGen)) return;
  const gen = projListGen, heard = listOrder.events, rowsHeard = rowHeardN, mark = forgotten.length;
  const slot = projLists[pid] = { gen: e ? e.gen : -1, rows: e ? e.rows : null, loading: true, failed: false, error: "" };
  api(`/api/sessions?project=${encodeURIComponent(pid)}`).then((r) => {
    if (projLists[pid] !== slot) return;
    const rows = Array.isArray(r.sessions) ? unforgotten(r.sessions, mark) : [];
    if (lastActivity && listOrder.events > heard) applyActivity(rows, lastActivity); // (an event newer than the ask)
    replayRows(rows, rowsHeard);
    projLists[pid] = { gen, rows, loading: false, failed: false, error: "" };
  }, (err) => {
    if (projLists[pid] !== slot) return;
    // a removed project (404) has no sessions to show; any other failure is shown in its group (retried next refresh)
    const gone = err.code === "no_such_project";
    projLists[pid] = { gen, rows: gone ? [] : (e && e.rows) || null, loading: false, failed: !gone, error: requestErrorText(err.code || "", err.message, err.params) };
  }).finally(() => { if (sideView === "projects") renderSessions(); });
}
/** Keep the per-project lists in step with a rename / archive / delete done in this tab (until their next load). */
function patchProjLists(id, row) {
  for (const e of Object.values(projLists)) {
    if (!Array.isArray(e.rows)) continue;
    const i = e.rows.findIndex((x) => x.id === id);
    if (i < 0) continue;
    if (row) e.rows[i] = row; else e.rows.splice(i, 1);
  }
}
const projectOfSession = (s) => projectById(sessionProject(s));
/** The open session's project id (its list row, else what its creation or /state said), or null. */
function currentProjectId() {
  if (!current) return null;
  const e = knownSessions().find((s) => s.id === current);
  return e ? sessionProject(e) : sessionProjects[current] || null;
}
/** Where "New session" (button, shortcut, a first message or attachment with no session open) creates the session (null: none). */
const newTarget = () => newSessionTarget(currentProjectId(), projects, sessionList);
// newTarget() reads the projects and the active session list, and right after the app shows (showApp) both may still be
// on the way: a "New session" then asked for a first project that exists, or picked one by the projects alone (Stage
// 3.0l). After the wait, showApp's refreshSessions (it awaits both requests first) has already auto-opened the most
// recent session, so the target is that session's project, as for a click after the load, and a first message
// (ensureSession) goes into that session. sessionsLoaded: GET /api/sessions has answered once; sessionsLoading:
// refreshSessions' request until then.
let sessionsLoaded = false, sessionsLoading = null;
/**
 * Waits for whichever of the two lists has not arrived yet (the requests already in flight; a failure leaves what is
 * known). null when both are known: the caller goes on in the same task (newSession's history / drawer order).
 */
function targetReady() {
  if (projectsLoaded && sessionsLoaded) return null;
  return Promise.allSettled([projectsLoaded ? null : loadProjects(), sessionsLoaded ? null : sessionsLoading]);
}
/**
 * No project can take a new session: the folder picker opens with a line saying why (#pk-lead: none added yet ->
 * project.addFirst, only unusable ones -> project.noneUsable); Open there adds the folder and starts the session in it.
 * projects.json unreadable: adding a project fails too (503), so only a notice says so and no picker opens.
 * opts.files / opts.pasted: files dropped or pasted meanwhile, attached to the new session after Open.
 */
function askForProject(opts = {}) {
  const why = projectAskReason(projects, projectsUnreadable);
  if (why === "unreadable") { notice(() => t("err.projects_unreadable")); return; }
  setDrawer(false); leaveSettings();
  openPicker("new", { first: why });
  if (pk && opts.files && opts.files.length) pk.pending = { files: [...opts.files], pasted: !!opts.pasted };
}
/** ensureSession's error when it had to ask for a project instead: the caller shows nothing more. */
const askedForProject = (err) => !!(err && err.askedForProject);
function loadProjects() {
  projectsLoading ??= api("/api/projects")
    .then((r) => { projects = Array.isArray(r.projects) ? r.projects : []; projectsUnreadable = !!r.unreadable; projectsLoaded = true; syncReady(); })
    .finally(() => { projectsLoading = null; });
  return projectsLoading;
}
/** A project's color square (app.css maps data-color to its --proj-<name> token; no inline style: CSP). */
function projSq(p, cls) {
  const n = el("span", cls ? `proj-sq ${cls}` : "proj-sq");
  n.dataset.color = projectColor(p);
  n.setAttribute("aria-hidden", "true");
  return n;
}
// While a row is renamed in place its <input> lives in the list, so a list refresh must not rebuild the list: it only
// marks it dirty and the rename's finally re-renders (refreshTimes already skips while focus is inside the list).
let renaming = null;
/**
 * (Stage 3.6a, D125) One list part's rows in the order they show: a feature's (hook "sessionTree": a team's members
 * right under their lead, a folded lead's left out) or the list as it is (also when a handler throws).
 */
function listRows(list, q, grouped) {
  let r;
  try { r = App.first("sessionTree", list, { searching: !!q, grouped: !!grouped }); } catch {}
  return Array.isArray(r) ? r : list.map((s) => ({ s, depth: 0 }));
}
function renderSessions() {
  if (renaming) return;
  seeOpen(); // the open session's last answer is seen before its row is drawn (Stage 2.5c)
  const menuKept = closeRowMenu(); // its row is about to be replaced: the menu stays on the new one (keepRowMenu)
  const nav = $("sessions"), now = Date.now(), archived = sideView === "archived", q = $("search").value.trim();
  const base = archived ? archivedList : sessionList;
  const out = [];
  // (Stage 3.8h) a feature's filter (hook "sessionFilter": session tags), or null
  let keep = null;
  try { keep = App.first("sessionFilter"); } catch {}
  if (typeof keep !== "function") keep = null;
  if (sideView === "projects" && !q) nav.dataset.grouped = "1"; else delete nav.dataset.grouped; // (Stage 3.6g) rows hang under their project
  // (Stage 4.1e) a feature's own view (hook "sessionView": Priority): the nodes it returns for the active list, else none
  let custom = null;
  if (!archived && !q && sideView !== "recent" && sideView !== "projects") {
    try { custom = App.first("sessionView", sideView, { rows: keep ? sessionList.filter(keep) : sessionList, now, row: (s, depth = 0, tree = "") => sessionRow(s, now, depth, tree) }); } catch {}
  }
  if (Array.isArray(custom)) out.push(...custom);
  else if (sideView === "projects" && !q) {
    // one group per project (projects without sessions too); a folded group shows only its header. While the global
    // list is full, an expanded group also shows its project's own (older) sessions, loaded on demand.
    const full = sessionListFull(sessionList, sessionMore);
    const all = full ? mergeSessionLists(sessionList, Object.values(projLists).map((e) => e.rows)) : sessionList;
    const rows = keep ? all.filter(keep) : all;
    for (const g of groupByProject(rows, projects)) {
      // (a filter: only the groups with sessions it keeps; a full list still loads an expanded group's own sessions)
      if (keep && !g.sessions.length) { if (full && projectById(g.project.id) && !closedProjects.has(g.project.id)) ensureProjectList(g.project.id); continue; }
      out.push(projectHead(g));
      if (closedProjects.has(g.project.id)) continue;
      if (full && projectById(g.project.id)) ensureProjectList(g.project.id);
      const e = projLists[g.project.id];
      const empty = g.sessions.length ? null : projectEmptyState(full, e);
      if (empty === "none") out.push(el("p", "s-empty proj-empty", t("project.noSessions")));
      else if (empty === "loading") out.push(el("p", "s-empty proj-empty", t("project.loadingSessions")));
      else if (empty === "failed") out.push(el("p", "s-empty proj-empty", t("project.sessionsFailed", { error: e.error })));
      for (const { s, depth, tree } of listRows(g.sessions, q, true)) out.push(sessionRow(s, now, depth, tree));
    }
    if (keep && !out.length) out.push(el("p", "s-empty", t("tags.noMatch"))); // (Stage 3.8h) the filter keeps none
  } else {
    // Recent: day groups (also while searching); Archived and a search in the Projects view: one flat list
    const found = filterSessions(base, q, projectOfSession), shown = keep ? found.filter(keep) : found;
    let group = "";
    if (archived && shown.length) out.push(el("div", "group", t("group.archived"))); // one group, no day groups
    for (const { s, depth, tree } of listRows(shown, q)) {
      const g = dayGroup(s.updatedAt, now);
      if (sideView === "recent" && !depth && g !== group) { out.push(el("div", "group", g)); group = g; } // (a nested row: under its lead's heading)
      out.push(sessionRow(s, now, depth, tree));
    }
    if (!out.length && keep && found.length) out.push(el("p", "s-empty", t("tags.noMatch"))); // (Stage 3.8h) the filter keeps none
    else if (!out.length && base.length) out.push(el("p", "s-empty", t("sessions.noMatch")));
    else if (!out.length && archived) out.push(el("p", "s-empty", t("sessions.noArchived")));
  }
  const focusKept = listFocusKey(nav);
  nav.replaceChildren(...out);
  keepRowMenu(menuKept);
  syncHeader();
  keepListFocus(nav, focusKept);
}
/**
 * (Stage 4.7v, D235) The focused control of a row or a project header in the list, as a selector that finds the same
 * control after the list is drawn again (renderSessions replaces every row: a list event, a title, a subagent's status
 * while a row's ⋯ held the focus left it on <body>, e.g. right after a confirmation gave it back). null: none.
 */
function listFocusKey(nav) {
  const a = document.activeElement;
  if (!a || a === nav || !nav.contains(a) || !a.classList.length) return null;
  const holder = a.closest(".s-row[data-id], .proj-head[data-project]");
  if (!holder) return null;
  const own = holder.matches(".s-row") ? `.s-row[data-id="${CSS.escape(holder.dataset.id)}"]` : `.proj-head[data-project="${CSS.escape(holder.dataset.project)}"]`;
  return a === holder ? own : `${own} .${CSS.escape(a.classList[0])}`;
}
/** The control listFocusKey named gets the focus back when drawing the list left it on <body> (none else moved it). */
function keepListFocus(nav, key) {
  if (!key || (document.activeElement && document.activeElement !== document.body)) return;
  const f = nav.querySelector(key);
  if (f) f.focus({ preventScroll: true });
}
App.on("relocalize", renderSessions, 70); // also syncs the header title of an open session
App.on("sessionClose", renderSessions, 180);
/**
 * One session row. A wrapper per row: the ⋯ button cannot sit inside the <a> (a button inside a link is invalid
 * interactive content). It carries data-id, so refreshTimes finds its row and time text. The project's color square
 * leads the title (its tooltip names the project).
 */
function sessionRow(s, now, depth = 0, tree = "") {
  const row = el("div", s.id === current ? "s-row active" : "s-row");
  row.dataset.id = s.id;
  if (depth) row.dataset.depth = String(depth); // (Stage 3.6a) nested under the row above it: css.d/session-tree.css indents it
  if (tree) row.dataset.tree = tree; // (Stage 3.6g) its connector lines (lib.d sessionTreeLines; css.d/session-tree.css)
  const a = el("a", s.id === current ? "session active" : "session");
  a.href = `#${s.id}`;
  a.dataset.id = s.id;
  a.dataset.title = sessionTitle(s.title);
  const p = projectOfSession(s), pname = p ? projectLabel(p) : "";
  const wt = s.worktree && s.worktree.branch ? s.worktree.branch : "";
  // a fork names its source (its title when the source is in a list, else its #id)
  const fk = s.forkedFrom && s.forkedFrom.sessionId ? knownSessions().find((x) => x.id === s.forkedFrom.sessionId) : undefined;
  const forked = s.forkedFrom && s.forkedFrom.sessionId ? t("fork.rowTitle", { title: fk ? sessionTitle(fk.title) : `#${s.forkedFrom.sessionId}` }) : "";
  a.title = `${a.dataset.title}${pname ? ` · ${pname}` : ""}${wt ? ` · ${wt}` : ""}${forked ? ` · ${forked}` : ""} · #${s.id}${s.updatedAt ? ` · ${fullTime(s.updatedAt)}` : ""}`;
  if (s.id === current) a.setAttribute("aria-current", "page");
  const line = el("span", "s-line");
  if (p) { const sq = projSq(p); sq.title = pname; line.append(sq); }
  line.append(el("span", "s-title", a.dataset.title));
  if (forked) line.append(icon("git-fork", "s-fork")); // (the source is in the link's tooltip)
  if (wt) line.append(icon("git-branch", "s-wt")); // (the branch is in the link's tooltip)
  App.emit("sessionRow", s, line, row); // (Stage 3.4b) a feature's own mark, before the status mark
  // the status mark (Stage 2.5c): a spinner while it works, a dot for an answer not seen yet (syncRowStates updates it)
  const st = rowMark(s, seen, since, marked), mark = el("span", "s-state");
  fillState(mark, st);
  if (st) row.dataset.state = st;
  line.append(mark);
  a.append(line, el("span", "s-time", relTime(s.updatedAt, now)));
  a.onclick = (e) => { e.preventDefault(); leaveSettings(); openSession(s.id, a.dataset.title); setDrawer(false); };
  const more = el("button", "s-more");
  more.type = "button";
  more.title = t("menu.label");
  more.setAttribute("aria-label", t("menu.rowLabel", { title: a.dataset.title }));
  more.setAttribute("aria-haspopup", "menu");
  more.setAttribute("aria-expanded", "false");
  more.append(icon("more"));
  more.onclick = (e) => { e.preventDefault(); e.stopPropagation(); openMenu(s, more); };
  row.append(a, more);
  return row;
}
/**
 * A project group's header: the fold chevron (first, Stage 3.6g: its rows' tree line starts under it), a folder in the
 * project's color, name, ~/path (a click folds), "+" (a new session there), "⋯" (the project menu: settings, delete; not
 * on a stand-in group of a project no longer in the list).
 */
function projectHead(g) {
  const p = g.project, closed = closedProjects.has(p.id), name = projectLabel(p), down = p.available === false;
  const h = el("div", down ? "proj-head unavailable" : "proj-head");
  h.dataset.project = p.id;
  const lab = el("div", "proj-label");
  const folder = icon("folder", "proj-folder"); // (Stage 3.6g) the project's color; its sessions hang below it
  folder.dataset.color = projectColor(p);
  lab.append(folder, el("span", "proj-name", name));
  if (p.host) lab.append(icon("remote", "proj-remote")); // (Stage 3.9f) an SSH remote project: its folder is on that host
  if (p.display || p.path) lab.append(el("span", "proj-path", projectPlace(p)));
  if (down) lab.append(icon("triangle-alert", "proj-warn"));
  lab.title = `${p.path || name}${down ? ` · ${projectReasonText(p)}` : ""}`;
  lab.onclick = () => toggleProject(p.id);
  const plus = el("button", "proj-btn proj-plus");
  plus.type = "button";
  plus.append(icon("plus"));
  plus.setAttribute("aria-label", t("project.newSession", { name }));
  // aria-disabled, not disabled: the tooltip saying why must still show
  if (down) { plus.setAttribute("aria-disabled", "true"); plus.title = t("project.unavailable", { reason: projectReasonText(p) }); }
  else plus.title = t("project.newSession", { name });
  plus.onclick = () => { if (!down) newSession(p.id); };
  const fold = el("button", "proj-btn proj-fold");
  fold.type = "button";
  fold.setAttribute("aria-expanded", String(!closed));
  fold.setAttribute("aria-label", t(closed ? "project.expand" : "project.collapse", { name }));
  fold.title = fold.getAttribute("aria-label");
  fold.append(icon("chevron-down"));
  fold.onclick = () => toggleProject(p.id, true);
  h.append(fold, lab, plus); // (Stage 3.6g) the fold chevron first: the rows' tree line starts under it
  const known = projectById(p.id);
  if (known) {
    const more = el("button", "proj-btn proj-more");
    more.type = "button";
    more.title = t("project.menuFor", { name });
    more.setAttribute("aria-label", more.title);
    more.setAttribute("aria-haspopup", "menu");
    more.setAttribute("aria-expanded", "false");
    more.append(icon("more"));
    more.onclick = (e) => { e.stopPropagation(); openHeadMenu(known, more); };
    h.append(more);
  }
  return h;
}
function toggleProject(id, refocus) {
  if (closedProjects.has(id)) closedProjects.delete(id); else closedProjects.add(id);
  saveClosed();
  renderSessions();
  if (refocus) { const b = $("sessions").querySelector(`.proj-head[data-project="${CSS.escape(id)}"] .proj-fold`); if (b) b.focus(); }
}
/** Keep the header in step with the open session's title (list refresh, state updates), not only on openSession. */
let lastState = null;
function syncHeader(state) {
  // before the early return: with no open session there is nothing to rename and nothing archived
  $("title-btn").disabled = !current;
  syncProjectChip();
  syncNewTarget();
  const entry = current ? knownSessions().find((s) => s.id === current) : undefined;
  $("archived-pill").hidden = !isArchived(entry);
  if (current && state) lastState = state;
  syncWorktreePill(entry, current ? lastState : null);
  syncPlan();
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
  const b = current ? window.PiaynLib.branchPill(state, wt) : null, text = b ? b.text : "";
  const pill = $("wt-pill");
  pill.hidden = !b;
  pill.classList.toggle("detached", !!(b && b.detached));
  if ($("wt-branch").textContent !== text) $("wt-branch").textContent = text;
  if (b) { pill.title = b.title; pill.setAttribute("aria-label", b.title); }
}
const fetchState = (path) => fetch(path, { credentials: "same-origin" });
// own titles ("" = none) of opened sessions outside the lists (older than the list's 200, or a subagent / team member):
// the first message from their state when opened, then a rename, the model's title (event: title) or a child's own
// name (app.d/subagents.js); a list refresh (sessionUsable) fills a missing one only, never undoes a kept one (Stage 3.7n)
let extraTitle = {};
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
  if (r.state && !extraTitle[id]) extraTitle[id] = rawTitleFromState(r.state); // (a title kept already wins: see extraTitle)
  if (r.state && typeof r.state.projectId === "string") sessionProjects[id] = r.state.projectId; // the topbar chip
  if (r.state) { if (r.state.worktree) sessionWorktrees[id] = r.state.worktree; else delete sessionWorktrees[id]; } // the branch pill
  return "ok";
}
/**
 * (Stage 4.8a, D237) The lists' answers are taken in the order their requests started: a refresh's answer that lands
 * after a newer refresh's was taken is left out (its list is older: e.g. asked before a session was made or its tags
 * changed, it drew the list without that row - an open row menu closed with it - or with the old tags). The refresh
 * still draws the lists as they are now. asked / taken: the newest request started, and the newest whose answer was used.
 */
const listOrder = { asked: 0, taken: 0, archivedAsked: 0, archivedTaken: 0, events: 0 };
/**
 * (Stage 4.8d, D240) The newest `sessions` event (onActivity; listOrder.events counts them). A list answer the server
 * made before an event that landed while the list was on its way would take back what the event said (4.7v: the row's
 * "limited" lost to freshSession's list, and nothing pushes again while a run waits): that event is applied to the lists
 * again once they are taken. A change after the event has its own push on the way, so this is never older than a moment.
 */
let lastActivity = null;
/**
 * (Stage 4.8f, D242) The sessions this tab has forgotten (forgetSession: deleted here or elsewhere; a #id the server
 * does not know), in order. A list asked before one was forgotten may still hold its row (the server made the answer
 * before the delete, and under load it lands after the session's `gone`): `unforgotten` leaves such rows out. Taken as
 * it was, the newest list put the deleted session back and refreshSessions opened its first row - the deleted session -
 * again: its stream, /state, /changes, /model... answered 404 (console errors; 4.8c's e2e push step under load 75).
 */
const forgotten = [];
/** `rows` without the sessions forgotten since `mark` (forgotten.length when their list was asked). */
const unforgotten = (rows, mark) => { if (mark >= forgotten.length || !Array.isArray(rows)) return rows; const gone = new Set(forgotten.slice(mark)); return rows.filter((s) => !gone.has(s.id)); };
/**
 * (Stage 4.8g, D243) The other events that patch list rows in place (`title`; `tags`, app.d/session-tags.js), each kept as
 * its patch, numbered (rowHeardN): a list taken from a request asked before one of them was heard gets it again
 * (replayRows), as lastActivity above — else the answer the server made before the event takes back the row's
 * model-written title or new tags until the next event. Only the newest ROW_HEARD_MAX are kept (far more than are heard
 * while a list is on its way).
 */
const ROW_HEARD_MAX = 100, rowHeard = [];
let rowHeardN = 0;
function heardRows(patch) { rowHeard.push({ n: ++rowHeardN, patch }); if (rowHeard.length > ROW_HEARD_MAX) rowHeard.shift(); }
function replayRows(rows, since) { for (const h of rowHeard) if (h.n > since) h.patch(rows); }
async function refreshSessions() {
  const pl = loadProjects().catch(() => {}); // in parallel; the list renders with whatever projects are known
  const ask = ++listOrder.asked, heard = listOrder.events, rowsHeard = rowHeardN, mark = forgotten.length;
  const lp = api("/api/sessions");
  if (!sessionsLoaded) sessionsLoading = lp; // targetReady waits for it
  const listed = await lp;
  noteServerClock(listed && listed.now); // (Stage 5.0n: the server's clock, app.d/schedules.js)
  if (ask > listOrder.taken) { // (else a newer refresh's list was taken already: it stays)
    listOrder.taken = ask;
    sessionList = unforgotten(listed.sessions, mark); sessionsLoaded = true;
    sessionMore = listed.more; // (Stage 5.0b: the server's word that the list stopped short)
    if (since === null && typeof listed.now === "number") since = seenSince(store(), listed.now); // (rows render with it)
    if (sessionListFull(sessionList, sessionMore)) projListGen++; else projLists = {}; // see ensureProjectList
  }
  await pl;
  // The archived list is loaded while it is shown, and also when the open session is in neither list (e.g. a reload on
  // the #id of an archived session): then its user-set title and the archived pill are known, and no /state check is needed.
  // Once per opened session: one outside both lists (older than the 200 most recent) does not reload it on every refresh.
  const lookup = current && current !== archivedLookup && !knownSessions().some((s) => s.id === current);
  if (lookup) archivedLookup = current;
  if (sideView === "archived" || lookup) {
    const aask = ++listOrder.archivedAsked, amark = forgotten.length, arch = await api("/api/sessions?archived=1");
    if (aask > listOrder.archivedTaken) { listOrder.archivedTaken = aask; archivedList = unforgotten(arch.sessions, amark); archivedMore = arch.more; } // (the same order)
  }
  // a #hash naming a session that does not exist (deleted, another home, typo: 404): drop it instead of opening a
  // dead stream. A session merely older than the list (200 most recent) is kept.
  const checked = current, usable = current ? await sessionUsable(current) : "ok";
  if (usable === "login") return; // signed out: keep the #id and current; showApp() reopens it after the login
  // missing, or shown elsewhere ("notAPage": dropped as a missing one is, without a notice; its view opened it)
  if ((usable === "missing" || usable === "elsewhere") && current === checked) {
    if (usable === "missing") forgotten.push(checked); // (an older list that still has it: left out, as a deleted one)
    if (events) events.close();
    events = null; current = null;
    // as forgetSession: the composer's text is now the no-session one (else the next open parks it under the dead id)
    shownFor = null;
    if (draftFor === checked) { clearTimeout(draftTimer); draftFor = undefined; }
    texts.delete(checked);
    writeDraft(store(), checked, "");
    setPastes(null, pastesOf(checked)); setPastes(checked, {}); // its pastes go with the text (Stage 2.5n)
    syncHash(); // (written once the back stack's own go(-n) has landed, if one is under way)
  }
  if (lastActivity && listOrder.events > heard) applyActivity(knownSessions(), lastActivity); // (an event newer than the ask)
  replayRows(knownSessions(), rowsHeard); // (Stage 4.8g, D243: a title or tags event newer than the ask)
  renderSessions();
  syncForked(); // the lineage line follows the lists (a source deleted meanwhile: /state is asked, see syncForked)
  pruneStaleDrafts().catch(() => {}); // not awaited: the first open does not wait for the archived list
  // only the active list: sessionList holds the server's active sessions, so an archived one is never auto-opened
  const first = sessionList[0]; if (!current && first) openSession(first.id, sessionTitle(first.title));
  if (!current) { showNewDraft(); $("title").textContent = t("session.new"); $("col").replaceChildren(); resetEarlier(null); syncForked(); liveSeen = undefined; syncLiveTimer(); $("meter").hidden = true; setView(true); }
  if (!current) syncListFeed(); // none open (or the open one was missing): the list's own feed (an open one: openSession)
}
// Keep "N minutes ago" current: only the time texts change, so focus, selection and the search box are untouched. The list is
// rebuilt only when a session moves to another day group (after midnight) and nothing inside it has focus.
function refreshTimes() {
  if ($("app").hidden) return;
  const now = Date.now(), nav = $("sessions");
  const byId = new Map(knownSessions().map((s) => [s.id, s]));
  let regroup = false, group = "";
  for (const n of nav.children) {
    if (n.classList.contains("group")) { group = n.textContent; continue; }
    const s = byId.get(n.dataset.id);
    if (!s) continue;
    const t = n.querySelector(".s-time"), txt = relTime(s.updatedAt, now);
    if (t && t.textContent !== txt) t.textContent = txt;
    if (sideView === "recent" && !n.dataset.depth && dayGroup(s.updatedAt, now) !== group) regroup = true; // only the Recent view has day groups (a nested row sits under its lead's)
  }
  if (regroup && !nav.contains(document.activeElement) && $("session-menu").hidden) renderSessions(); // never under an open menu
  if (page === "settings" && settingsTab === "providers" && provider && !pvBusy) renderPvMeta(); // "fetched N minutes ago"
}
setInterval(refreshTimes, 60000);

// ---- Row status, tab title and favicon (Stage 2.5c). The list rows carry busy / endedAt (src/activity.ts); every open
// session stream's `sessions` events patch them in place (no list rebuild: an open row menu or rename stays), and the
// open session's own state patches its row first. The seen marks (PiaynLib.readSeen / markSeen, localStorage) say which
// finished runs this browser has looked at: the open session is seen while the tab is visible, so a run that ends while
// the tab is hidden (or in another session) leaves a dot on its row, "(N)" in the tab title and a dot on the favicon.
const { readSeen, seenSince, markSeen, readUnread, markUnread, pruneSeen, rowStatus, rowMark, applyActivity, activityCounts, tabTitle, faviconFor } = window.PiaynLib;
let seen = readSeen(store()), since = seenSince(store()); // since: null until the server's clock is known (first list)
let marked = readUnread(store()); // (Stage 4.1f, D194) the sessions marked unread by hand (app.d/session-ctx.js)
let seenPruned = false;
const unknownBusy = new Set(); // working sessions no list held: fetched once each (a subagent never shows up)
let unknownTimer = 0;
/** The open session's row seen (its last run ended while the tab shows it). */
function seeOpen() {
  if (!current || document.hidden || page === "settings") return false; // (settings covers the session)
  let moved = false;
  for (const r of knownSessions()) if (r.id === current && typeof r.endedAt === "number") moved = markSeen(store(), seen, current, r.endedAt) || moved;
  return moved;
}
/** Each row's status mark, the tab title and the favicon, from the rows as they are now (in place). */
function syncRowStates() {
  seeOpen();
  const byId = new Map();
  for (const r of knownSessions()) if (!byId.has(r.id)) byId.set(r.id, r);
  for (const row of $("sessions").querySelectorAll(".s-row")) {
    const st = rowMark(byId.get(row.dataset.id), seen, since, marked), mark = row.querySelector(".s-state");
    if ((row.dataset.state || "") === st || !mark) continue;
    if (st) row.dataset.state = st; else delete row.dataset.state;
    fillState(mark, st);
  }
  syncTab();
}
App.on("sessionOpen", syncRowStates, 70); // opening a session sees its last answer
function fillState(mark, st) {
  mark.className = st ? `s-state ${st}` : "s-state";
  const label = st === "busy" ? t("sessions.working") : st === "limited" ? t("limits.row") : st === "asking" ? t("ask.row") : st === "linked" ? t("sessions.linked") : st === "unread" ? t("sessions.unread") : "";
  mark.title = label;
  if (label) { mark.setAttribute("role", "img"); mark.setAttribute("aria-label", label); }
  else { mark.removeAttribute("role"); mark.removeAttribute("aria-label"); }
}
/** The tab title ("(N) ● title") and the favicon's dot. */
function syncTab() {
  const counts = activityCounts(knownSessions(), seen, since, marked);
  const title = tabTitle(current ? $("title").textContent : "", counts);
  if (document.title !== title) document.title = title;
  const href = faviconFor(counts), link = $("favicon");
  if (link && link.getAttribute("href") !== href) link.setAttribute("href", href);
}
/** A `sessions` event: rows patched; a working session no list holds brings the list again (once per id). */
function onActivity(ev) {
  lastActivity = ev; listOrder.events++;
  noteServerClock(ev && ev.now); // (Stage 5.0n)
  const r = applyActivity(knownSessions(), ev);
  if (since === null && ev && typeof ev.now === "number") since = seenSince(store(), ev.now);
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
  if (ev && typeof ev.id === "string") heardRows((rows) => window.PiaynLib.applyTitle([rows], ev)); // (Stage 4.8g, D243)
  if (window.PiaynLib.applyTitle([knownSessions()], ev)) { renderSessions(); return; } // (also the open session's header)
  if (ev && ev.id === current && typeof ev.title === "string" && ev.title && !knownSessions().some((s) => s.id === current)) {
    extraTitle[current] = rawTitle(ev.title);
    syncHeader();
  }
}
App.onSse("title", (ev) => onTitleEvent(ev.data), { stream: "both", order: 30 }); // the model wrote a session's title (Stage 2.5r)
/** The open session's live state: its row works exactly while the state says so (before the `sessions` event lands). */
function syncOwnRow(state) {
  const b = working(state);
  let changed = false;
  for (const r of knownSessions()) if (r.id === current && !!r.busy !== b) { if (b) r.busy = true; else delete r.busy; changed = true; }
  if (changed) syncRowStates();
}
App.on("state", syncOwnRow, 90); // the sidebar row, tab title and favicon (Stage 2.5c)
document.addEventListener("visibilitychange", () => { if (!document.hidden) syncRowStates(); });
// With no session open, no session stream carries the `sessions` events: the list's own feed does (GET
// /api/sessions/events). It is open exactly while the app shows and no session stream exists (syncListFeed after each change).
let listEvents = null;
function syncListFeed() {
  if (events || $("app").hidden) { if (listEvents) { listEvents.close(); listEvents = null; } return; }
  if (listEvents && listEvents.readyState !== EventSource.CLOSED) return;
  if (listEvents) listEvents.close();
  listEvents = new EventSource("/api/sessions/events");
  App.attachSse(listEvents, "list");
  listEvents.onerror = async () => {
    const r = await fetch("/api/me", { credentials: "same-origin" }).catch(() => null);
    if (r && r.status === 401) showLogin();
  };
}
App.onSse("logout", () => { if (listEvents) listEvents.close(); listEvents = null; showLogin(); }, { stream: "list", order: 40 }); // the server ended the feed: logged out or token rotated
App.on("sessionClose", syncListFeed, 190); // its stream carried the list's events
// another tab of this browser looked at a session (or the storage was cleared)
addEventListener("storage", (e) => { if (e.key === null || e.key.startsWith("piayn.seen") || e.key.startsWith("piayn.unread.")) { seen = readSeen(store()); since = seenSince(store()) ?? since; marked = readUnread(store()); syncRowStates(); } });

// The session search filters the list as typed. In the search box: Enter opens the first match, Esc clears it and returns
// to the composer. (Cmd+K / Ctrl+K opens the launcher since Stage 2.5u; see "the launcher" below.)
const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
$("search").addEventListener("input", renderSessions);
$("search").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); const first = $("sessions").querySelector(".session"); if (first) first.click(); }
  else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); $("search").value = ""; renderSessions(); if (mobile.matches) setDrawer(false); if (!mobile.matches) text.focus(); else $("menu").focus(); }
});
// Global shortcuts (Stage 2.5u; lib.js shortcutAction judges e.code, so the layout and Option/Alt characters do not
// matter): Ctrl+K / ⌘K the launcher (again: closes it), Alt+1…9 the n-th session in the sidebar as it shows now (its
// view and filter), Alt+N a new session, "?" while not typing the shortcuts list. Nothing behind the folder picker or
// a modal (#app inert: a confirmation, a dialog, the viewer, Changes), except Ctrl+K over the shortcuts list.
addEventListener("keydown", (e) => {
  if ($("app").hidden || pk || e.defaultPrevented) return;
  const act = shortcutAction(e, { mac: isMac, typing: isTyping(e.target), altGraph: !!(e.getModifierState && e.getModifierState("AltGraph")) });
  if (!act) return;
  if (act === "launcher") {
    e.preventDefault();
    if (ln) { closeLauncher(true); return; }
    if (keysOpen) closeKeys();
    if (!$("app").inert) openLauncher();
    return;
  }
  if ($("app").inert) return;
  e.preventDefault();
  if (act === "new") newSession();
  else if (act === "help") openKeys();
  else if (act.session) openNthSession(act.session);
});
/** Opens the n-th (1-based) session row the sidebar shows now, as a click on it would (none there: nothing). */
function openNthSession(n) {
  const a = [...$("sessions").querySelectorAll("a.session")][n - 1];
  if (!a) return;
  leaveSettings();
  openSession(a.dataset.id, a.dataset.title);
  setDrawer(false);
}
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
let newWaiting = false; // newSession: a call with no project named is waiting for the lists (targetReady)
/** A new session in a project (default: the new-session target), opened at once; resolves to its id (undefined: none). */
async function newSession(projectId) {
  // the drawer closes in the same task as openSession (below), as a row tap: its history entry then stays as the new
  // session's, and Back returns to the one before (closed before the await, its go(-1) would land first and the new
  // #id would replace the previous session's entry)
  leaveSettings(); closeProjectMenu(false);
  // no project named: the target needs the projects and the session list (targetReady); a 401 meanwhile shows the login.
  // Nothing shows while they load, so a repeated click or Alt N meanwhile is dropped: one session, not one per call.
  const wait = typeof projectId === "string" ? null : targetReady();
  if (wait) {
    if (newWaiting) return;
    newWaiting = true; await wait; newWaiting = false;
    if ($("app").hidden) return;
  }
  const pid = typeof projectId === "string" ? projectId : newTarget();
  if (!pid) { setDrawer(false); askForProject(); return; }
  let r;
  try { r = await postSession(pid); } catch (err) {
    setDrawer(false);
    if (loggedOut(err)) return;
    notice(() => t("project.openFailed", { error: requestErrorText(err.code, err.message, err.params) }));
    loadProjects().then(renderSessions).catch(() => {}); // a project gone or unusable meanwhile: show its state
    return;
  }
  sessionProjects[r.id] = r.projectId || pid;
  if (r.worktree) sessionWorktrees[r.id] = r.worktree;
  App.emit("sessionCreated", String(r.id)); // (Stage 3.8h) e.g. the tag filter's tags
  setDrawer(false);
  openSession(r.id, t("session.new"));
  if (Array.isArray(r.skipped) && r.skipped.length) notice(() => t("worktree.skipped", { count: r.skipped.length }), "info");
  refreshSessions();
  if (!mobile.matches) text.focus();
  return String(r.id);
}
$("new").onclick = () => newSession();
$("new-top").onclick = () => newSession();
/** The new-session buttons name their target project in the tooltip. */
function syncNewTarget() {
  const p = projectById(newTarget()), base = p ? t("project.newSessionIn", { name: projectLabel(p) }) : t("session.new");
  const label = ownWorktree ? `${base} · ${t("worktree.option")}` : base; // the remembered option, visible on hover
  if ($("new").title !== label) { $("new").title = label; $("new-top").title = label; $("new-top").setAttribute("aria-label", label); }
}

// ---- sidebar views (Recent | Projects | Archived): a radio group; arrows switch at once (cheap, nothing is saved)
function syncSideView() { for (const b of $("side-view").querySelectorAll("[data-side]")) setRadio(b, b.dataset.side === sideView); }
App.on("relocalize", syncSideView, 20);
async function setSideView(v) {
  if (v === sideView) return;
  sideView = v;
  if (v !== "archived") try { localStorage.setItem("piayn.sideView", v); } catch {}
  syncSideView();
  // only the list view changes; the open session stays open
  if (v === "archived") await refreshSessions().catch((err) => notice(() => t("archived.loadFailed", { error: err.message })));
  else renderSessions();
}
syncSideView();
radioGroup($("side-view"), (b) => setSideView(b.dataset.side));

// ---- the topbar's project chip: the open session's project (with none open: where the next one goes). A click shows
// that project's group in the Projects view.
function syncProjectChip() {
  const chip = $("proj-chip"), pid = current ? currentProjectId() : newTarget(), p = pid ? projectById(pid) : null;
  chip.hidden = !p;
  if (!p) { App.emit("projectChip", null, chip); return; }
  const name = projectLabel(p), down = p.available === false;
  chip.querySelector(".proj-sq").dataset.color = projectColor(p);
  if ($("proj-chip-name").textContent !== name) $("proj-chip-name").textContent = name;
  const label = t("project.chip", { name }) + (down ? ` · ${projectReasonText(p)}` : "");
  chip.title = `${label} · ${p.display || p.path}`;
  chip.setAttribute("aria-label", label);
  chip.classList.toggle("warn", down);
  App.emit("projectChip", p, chip); // (Stage 4.7g) a feature's mark (host mode: no sandbox)
}
$("proj-chip").onclick = () => {
  const pid = current ? currentProjectId() : newTarget();
  if (pid) showProject(pid);
};
/** Shows project `pid`'s group in the sidebar's Projects view (unfolded, search cleared) with the focus on it. */
function showProject(pid) {
  if (closedProjects.delete(pid)) saveClosed();
  $("search").value = "";
  if (sideView !== "projects") { sideView = "projects"; try { localStorage.setItem("piayn.sideView", "projects"); } catch {} syncSideView(); }
  renderSessions();
  openSidebar();
  const h = $("sessions").querySelector(`.proj-head[data-project="${CSS.escape(pid)}"]`);
  if (h) { h.scrollIntoView({ block: "start" }); h.querySelector(".proj-fold").focus({ preventScroll: true }); }
}

// ---- the project chooser (the chevron next to "New session"): every project (a click starts a session there) and
// "Add project…" (the folder picker). Arrow keys / Home / End move, Esc or Tab close it, as in the session menu.
const projectMenuItems = () => [...$("project-menu").querySelectorAll('[role="menuitem"], [role="menuitemcheckbox"]')];
function closeProjectMenu(refocus) {
  const m = $("project-menu");
  if (m.hidden) return;
  m.hidden = true;
  backStack.close("project-menu");
  $("new-pick").setAttribute("aria-expanded", "false");
  removeEventListener("pointerdown", projectMenuOutside, true);
  if (refocus) $("new-pick").focus();
}
App.overlay("project-menu", { close: () => closeProjectMenu(false), closeOn: { login: 80, "open:overlay": 20, "open:ctx-dialog": 30, "open:launcher": 20, "open:picker": 10 } });
App.on("relocalize", () => closeProjectMenu(false), 30); // rebuilt with the new texts when opened again
function projectMenuOutside(e) { if (!$("project-menu").contains(e.target) && !$("new-pick").contains(e.target)) closeProjectMenu(false); }
function openProjectMenu() {
  const m = $("project-menu"), btn = $("new-pick");
  if (!m.hidden) { closeProjectMenu(true); return; }
  App.closeOverlays("open:menu");
  const target = newTarget(), kids = [];
  for (const p of projects) {
    const b = el("button", "proj-opt");
    b.type = "button";
    b.setAttribute("role", "menuitem");
    b.dataset.project = p.id;
    const txt = el("span", "proj-opt-text"), name = projectLabel(p);
    txt.append(el("span", "proj-opt-name", name), el("span", "proj-opt-path", p.display || p.path));
    b.append(projSq(p), txt);
    if (p.available === false) { b.setAttribute("aria-disabled", "true"); b.title = t("project.unavailable", { reason: projectReasonText(p) }); b.append(icon("triangle-alert", "proj-warn")); }
    else { b.title = t("project.newSession", { name }); if (p.id === target) b.append(icon("check", "proj-opt-check")); }
    kids.push(b);
  }
  if (kids.length) kids.push(el("div", "menu-sep"));
  // the "Own git worktree" option: a checkbox item; a click toggles it and keeps the menu open
  kids.push(worktreeItem(ownWorktree, "worktree.option", "worktree.optionHint"));
  const add = el("button");
  add.type = "button";
  add.setAttribute("role", "menuitem");
  add.dataset.act = "add";
  add.append(icon("folder-plus"), el("span", "", t("project.add")));
  kids.push(add);
  m.replaceChildren(...kids);
  m.hidden = false;
  backStack.open("project-menu", () => closeProjectMenu(false));
  const r = btn.closest(".new-row").getBoundingClientRect(), w = Math.min(Math.max(r.width, 260), innerWidth - 16), h = m.offsetHeight;
  m.style.width = `${w}px`;
  placeUnder(m, r, "left", w, h);
  btn.setAttribute("aria-expanded", "true");
  addEventListener("pointerdown", projectMenuOutside, true);
  const items = projectMenuItems();
  (items.find((b) => b.dataset.project === target) || items[0]).focus();
  loadProjects().catch(() => {}); // fresher state for the next opening
}
$("new-pick").onclick = openProjectMenu;
$("project-menu").addEventListener("keydown", (e) => menuKeys(e, projectMenuItems(), closeProjectMenu));
$("project-menu").addEventListener("click", (e) => {
  const b = e.target.closest('[role="menuitem"], [role="menuitemcheckbox"]');
  if (!b || b.getAttribute("aria-disabled") === "true") return;
  if (b.dataset.act === "worktree") {
    ownWorktree = !ownWorktree;
    b.setAttribute("aria-checked", String(ownWorktree));
    try { localStorage.setItem("piayn.ownWorktree", ownWorktree ? "1" : "0"); } catch {}
    syncNewTarget();
    return;
  }
  if (b.dataset.act === "add") { closeProjectMenu(false); setDrawer(false); openPicker("new"); return; }
  newSession(b.dataset.project);
});
$("sessions").addEventListener("scroll", () => closeProjectMenu(false), { passive: true });
onViewportResize(() => closeProjectMenu(false));

// A shared menu's entries (Stage 3.0o): openMenu / openHeadMenu rebuild #session-menu / #project-head-menu from their
// hook each time they open; every feature registers its entry next to its own code, one line at column 0:
// App.on("sessionMenu", (menu, s) => menu.item({ act, icon, label, run }), order) (headMenu: (menu, p)). An item is a
// <button role="menuitem" data-act> with the icon and a <span>: `label` an i18n key (data-i18n: a language switch while
// it shows relabels it), or `text` (worked out when it opens); cls ("danger"), labelClass, hidden (in the menu, not
// shown: the arrow keys skip it); run(s, row) / run(p) after the menu closed; refocus: false when run places the focus
// itself (the menu's opener gets it back otherwise). menu.sep() is a separator line. An act taken twice throws.
function fillMenu(m, hook, arg) {
  const kids = [], runs = new Map();
  const menu = {
    item({ act, icon: name, label, text, cls, labelClass, hidden, run, refocus = true }) {
      if (runs.has(act)) throw new Error(`${hook}: ${act} twice`);
      const b = el("button");
      b.type = "button";
      b.setAttribute("role", "menuitem");
      b.dataset.act = act;
      if (hidden) b.hidden = true;
      if (cls) b.className = cls;
      const svg = icon(name);
      svg.removeAttribute("aria-hidden"); // (as the entries were written in index.html before)
      const span = el("span", labelClass, label ? t(label) : text);
      if (label) span.dataset.i18n = label;
      b.append(svg, span);
      kids.push(b);
      runs.set(act, { run, refocus });
    },
    sep() { const d = el("div", "menu-sep"); d.setAttribute("role", "separator"); kids.push(d); },
  };
  App.emit(hook, menu, arg);
  m.replaceChildren(...kids);
  m.__runs = runs;
}

// One shared menu for every row. Arrow keys / Home / End move between its items; Esc or Tab closes it and returns focus
// to the row's ⋯ button. It also closes on a pointer down outside it, a list scroll, the drawer closing and a resize.
// Its state lives on the element (menu.__btn / __s), so closeMenu is safe before any other script state exists.
function menuItems() { return [...$("session-menu").querySelectorAll("button")].filter((b) => !b.hidden); }
function closeMenu(refocus) {
  closeHeadMenu(false); // the project header menu closes for every reason this one does
  const m = $("session-menu");
  if (m.hidden) return;
  m.hidden = true;
  backStack.close("session-menu");
  const btn = m.__btn;
  m.__btn = m.__s = m.__at = null;
  removeEventListener("pointerdown", menuOutside, true);
  if (btn) { btn.setAttribute("aria-expanded", "false"); if (refocus && btn.isConnected) btn.focus(); }
}
/**
 * Before the sidebar's rows are replaced (renderSessions): a session menu opened elsewhere (a subagent card's, the
 * parent line's, a list row's ⋯: rowless, Stage 3.3e) stays open while that ⋯ is still in the page (Stage 3.7n: a list
 * refresh landing just then closed it under the user's click). One a row's ⋯ opened stays too: the id returned here goes
 * to keepRowMenu once the new rows are in (Stage 4.1k: a refresh landing then - an SSE event, the session-tags switch
 * read after a page load - closed it the same way). Once its ⋯ is gone (its session closed or deleted: sessionClose
 * empties the parent line, a gone child's card goes) the refresh closes it, as before. The project header menu closes
 * either way. Returns the row menu's session id, or "".
 */
function closeRowMenu() {
  const m = $("session-menu");
  if (!m.hidden && m.__btn && m.__btn.isConnected && !$("sessions").contains(m.__btn)) { closeHeadMenu(false); return ""; }
  if (!m.hidden && m.__s && m.__btn && $("sessions").contains(m.__btn)) { closeHeadMenu(false); return String(m.__s.id); }
  closeMenu(false);
  return "";
}
/** After renderSessions (Stage 4.1k): the row menu of session `id` moves to its new row's ⋯ (the focus stays in it);
 *  no such row any more (deleted, filtered, a folded group): it closes. */
function keepRowMenu(id) {
  if (!id) return;
  const m = $("session-menu");
  if (m.hidden) return;
  const row = [...$("sessions").querySelectorAll(".s-row")].find((r) => r.dataset.id === id), btn = row && row.querySelector(".s-more");
  if (!btn) { closeMenu(false); return; }
  if (m.__btn && m.__btn !== btn) m.__btn.setAttribute("aria-expanded", "false");
  m.__btn = btn;
  m.__s = knownSessions().find((s) => s.id === id) || m.__s;
  btn.setAttribute("aria-expanded", "true");
  placeMenu(m, btn);
}
function menuOutside(e) { const m = $("session-menu"); if (!m.contains(e.target) && e.target !== m.__btn && !(m.__btn && m.__btn.contains(e.target))) closeMenu(false); }
App.overlay("session-menu", { close: () => closeMenu(false), closeOn: { login: 15, "open:menu": 10, "open:overlay": 10, "open:ctx-dialog": 20, "open:launcher": 10, "open:picker": 20, "open:settings": 20, settings: 10 } }); // (the project header menu with it)
/**
 * The session menu `m` placed next to its ⋯ `btn`: position:fixed, kept inside the viewport (opens upwards when there is
 * no room below). Again when an entry shows or hides while it is open (Stage 3.7w: push's, once its switch is known).
 * Opened at a point (Stage 4.1f, D194: a row's right-click or long press, m.__at {x, y}): there, to the left of it when
 * there is no room right of it and above it when none below. offsetWidth / offsetHeight: the unscaled size (pi-pocket
 * ab336ff: a size read during an opening scale animation is a little short).
 */
function placeMenu(m, btn) {
  const at = m.__at, w = m.offsetWidth, h = m.offsetHeight;
  if (!at) { placeUnder(m, btn.getBoundingClientRect(), "right", w, h); return; }
  m.style.left = `${Math.max(8, Math.min(at.x + w + 8 > innerWidth ? at.x - w : at.x, innerWidth - w - 8))}px`;
  m.style.top = `${Math.max(8, Math.min(at.y + h + 8 > innerHeight ? at.y - h : at.y, innerHeight - h - 8))}px`;
}
/** `at` {x, y} (Stage 4.1f): opened at that point (a row's right-click or long press), not under `btn` (the row's ⋯, still
 * its opener: Esc and Tab give it the focus back); never a toggle. */
function openMenu(s, btn, at) {
  const m = $("session-menu");
  if (!at && !m.hidden && m.__btn === btn && !m.__at) { closeMenu(true); return; } // the same ⋯ again: toggle
  closeMenu(false);
  fillMenu(m, "sessionMenu", s); // (its entries are registered next to each feature)
  m.__btn = btn; m.__s = s; m.__at = at || null;
  m.hidden = false;
  backStack.open("session-menu", () => closeMenu(false));
  placeMenu(m, btn);
  btn.setAttribute("aria-expanded", "true");
  addEventListener("pointerdown", menuOutside, true);
  menuItems()[0].focus();
}
// (menuKeys consumes Esc: it must not also close the drawer or count as an Esc-Esc stop press)
$("session-menu").addEventListener("keydown", (e) => menuKeys(e, menuItems(), closeMenu));
$("session-menu").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-act]"), m = $("session-menu");
  if (!b || !m.__s) return;
  const s = m.__s, row = m.__btn && m.__btn.closest(".s-row"), r = m.__runs && m.__runs.get(b.dataset.act);
  closeMenu(!r || r.refocus); // (rename focuses its own input)
  if (r) r.run(s, row);
});
// the context group and delete sit after a separator line each
App.on("sessionMenu", (menu) => menu.sep(), 70);
App.on("sessionMenu", (menu) => menu.sep(), 140);
$("sessions").addEventListener("scroll", () => closeMenu(false), { passive: true });
onViewportResize(() => closeMenu(false));

// One shared menu for the project headers of the Projects view (their ⋯): the project's default model (shown; opens
// settings > projects with its model list), project settings, delete project. The same
// keys and closing rules as the session menu (a hidden item skipped too); closeMenu closes it too (a list re-render,
// scroll, resize, the drawer).
function headMenuItems() { return [...$("project-head-menu").querySelectorAll("button")].filter((b) => !b.hidden); }
function closeHeadMenu(refocus) {
  const m = $("project-head-menu");
  if (m.hidden) return;
  m.hidden = true;
  backStack.close("head-menu");
  const btn = m.__btn;
  m.__btn = m.__p = null;
  removeEventListener("pointerdown", headMenuOutside, true);
  if (btn) { btn.setAttribute("aria-expanded", "false"); if (refocus && btn.isConnected) btn.focus(); }
}
function headMenuOutside(e) { const m = $("project-head-menu"); if (!m.contains(e.target) && !(m.__btn && m.__btn.contains(e.target))) closeHeadMenu(false); }
function openHeadMenu(p, btn) {
  const m = $("project-head-menu");
  if (!m.hidden && m.__btn === btn) { closeHeadMenu(true); return; } // the same ⋯ again: toggle
  App.closeOverlays("open:overlay");
  fillMenu(m, "headMenu", p); // (its entries are registered next to each feature)
  m.__btn = btn; m.__p = p;
  m.hidden = false;
  backStack.open("head-menu", () => closeHeadMenu(false));
  placeUnder(m, btn.getBoundingClientRect(), "right");
  btn.setAttribute("aria-expanded", "true");
  addEventListener("pointerdown", headMenuOutside, true);
  headMenuItems()[0].focus();
}
$("project-head-menu").addEventListener("keydown", (e) => menuKeys(e, headMenuItems(), closeHeadMenu));
$("project-head-menu").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-act]"), m = $("project-head-menu");
  if (!b || !m.__p || b.getAttribute("aria-disabled") === "true") return;
  const p = m.__p, r = m.__runs && m.__runs.get(b.dataset.act);
  closeHeadMenu(true); // the ⋯ is the opener settings and the confirmation return the focus to
  if (r) r.run(p);
});
App.on("headMenu", (menu) => menu.item({ act: "settings", icon: "settings", label: "project.openSettings", run: () => openSettings("projects") }), 20);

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
function renameInRow(s, row) {
  const a = row && row.querySelector(".session");
  if (!a) return;
  const old = rawTitle(s.title);
  const input = el("input", "s-rename");
  input.value = old;
  input.maxLength = 80;
  input.setAttribute("aria-label", t("session.nameLabel"));
  input.autocomplete = "off";
  renaming = s.id;
  a.replaceWith(input);
  editTitle(input, old, (t) => renameSession(s.id, t), () => {
    renaming = null;
    const focusRow = document.activeElement === input || document.activeElement === document.body;
    renderSessions();
    // keyboard users land back on the renamed row's link
    if (focusRow) { const n = $("sessions").querySelector(`.s-row[data-id="${CSS.escape(s.id)}"] .session`); if (n) n.focus(); }
  });
}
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
    let found = false;
    for (const list of [sessionList, archivedList]) {
      const i = list.findIndex((x) => x.id === id);
      if (i >= 0) { list[i] = session; found = true; }
    }
    patchProjLists(id, session);
    if (!found) extraTitle[id] = rawTitle(session.title); // opened via #id, outside the known lists
    else delete extraTitle[id];
    renderSessions();
    syncHeader();
  } catch (err) { notice(() => t("rename.failed", { error: requestErrorText(err.code, err.message, err.params) })); }
}
// Archiving says so in an info notice whose Undo brings the session back (Stage 2.5q, like pi-pocket's setArchived);
// the notice goes after ARCHIVE_UNDO_MS unless another one replaced it. Unarchiving (and the undo itself) shows none.
const ARCHIVE_UNDO_MS = 6000;
let undoTimer = null;
async function archive(s, archived, undo = true) {
  try {
    await api(`/api/sessions/${s.id}/archive`, { method: "POST", body: JSON.stringify({ archived }) });
  } catch (err) { notice(() => t(archived ? "archive.failed" : "unarchive.failed", { error: requestErrorText(err.code, err.message, err.params) })); return; }
  // the archived list is refreshed below only while it is shown: keep the cache in step for the archived pill
  archivedList = archived ? [{ ...s, archived: true }, ...archivedList.filter((x) => x.id !== s.id)] : archivedList.filter((x) => x.id !== s.id);
  if (archived) patchProjLists(s.id); // the per-project lists hold active sessions only
  await refreshSessions().catch(() => {}); // an archived current session stays open (the header shows the archived pill)
  if (archived && undo) {
    const action = { label: () => t("archive.undo"), run: () => archive(s, false, false) };
    notice(() => t("archive.done", { title: sessionTitle(s.title) }), "info", action);
    clearTimeout(undoTimer);
    undoTimer = setTimeout(() => { if (noticeAction === action) notice(""); }, ARCHIVE_UNDO_MS);
  }
}
App.on("sessionMenu", (menu, s) => menu.item({ act: "archive", icon: s.archived ? "archive-restore" : "archive", text: t(s.archived ? "menu.unarchive" : "menu.archive"), run: (s) => archive(s, !s.archived) }), 20);
// Export: GET /api/sessions/:id/export (the whole transcript as Markdown, display-masked) saved as a file named after
// the session (PiaynLib.exportFileName) through a blob link; fetched, so a failure shows as a notice instead of a page.
async function exportSession(s) {
  try {
    const res = await fetch(`/api/sessions/${s.id}/export`, { credentials: "same-origin" });
    if (res.status === 401) { showLogin(); return; }
    if (!res.ok) { const body = await res.json().catch(() => ({})); throw new Error(body.error || res.statusText); }
    const url = URL.createObjectURL(await res.blob());
    const a = el("a");
    a.href = url;
    a.download = exportFileName(s.title, s.id);
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  } catch (err) { notice(() => t("export.failed", { error: err.message })); }
}
// the whole transcript as a Markdown file (Stage 2.2f)
App.on("sessionMenu", (menu) => menu.item({ act: "export", icon: "download", label: "menu.export", run: (s) => exportSession(s) }), 40);
App.on("launcher", (L) => { if (current) L.act(t("menu.export"), "download", () => { leaveSettings(); exportSession(currentRow()); }, { keywords: "markdown" }); }, 50);
let deleting = null; // the session this tab is deleting: its own `gone` event shows no notice
async function removeSession(s) {
  // what features add to the text (Stage 3.4b, hook deleteConfirm): each a function () => [class, text], or nothing by 1.5 s
  const more = [];
  try { App.emit("deleteConfirm", s, (p) => { more.push(p); }); } catch {} // (a throwing handler: the lines added so far, the rest skipped)
  const extra = more.length ? (await Promise.all(more.map((p) => Promise.race([Promise.resolve(p), new Promise((r) => setTimeout(() => r(null), 1500))]).catch(() => null)))).filter((f) => typeof f === "function") : [];
  const ok = await confirmDanger({
    title: () => t("delete.title"),
    body: () => [["cf-warn", t(s.id === current && busy ? "delete.confirmBusy" : "delete.confirm", { title: sessionTitle(s.title) })], ...extra.flatMap((f) => { try { const l = f(); return Array.isArray(l) ? [l] : []; } catch { return []; } })],
    ok: () => t("menu.delete"),
    cancel: () => t("ctx.cancel"),
  });
  if (!ok) return;
  deleting = s.id;
  try { await api(`/api/sessions/${s.id}/delete`, { method: "POST" }); } catch (err) { notice(() => t("delete.failed", { error: err.message })); return; } finally { deleting = null; }
  forgetSession(s.id);
  await refreshSessions().catch(() => {});
}
App.on("sessionMenu", (menu) => menu.item({ act: "delete", icon: "trash", label: "menu.delete", cls: "danger", run: (s) => removeSession(s) }), 150);
/**
 * Remove the session's git worktree (DELETE /api/sessions/:id/worktree): after a confirmation (#confirm), since the folder goes
 * with any uncommitted changes in it; the branch stays. The server refuses while the session works (session_busy). The
 * answer's row replaces the session's in every list (no worktree any more); the transcript gets a note from the server.
 */
async function removeWorktree(s) {
  const branch = s.worktree && s.worktree.branch ? s.worktree.branch : "";
  const ok = await confirmDanger({
    title: () => t("worktree.removeTitle"),
    body: () => [["cf-warn", t("worktree.removeConfirm", { title: sessionTitle(s.title), branch })]],
    ok: () => t("worktree.removeYes"),
    cancel: () => t("ctx.cancel"),
  });
  if (!ok) return;
  let r;
  try { r = await api(`/api/sessions/${s.id}/worktree`, { method: "DELETE" }); } catch (err) {
    if (loggedOut(err)) return;
    notice(() => t("worktree.removeFailed", { error: requestErrorText(err.code, err.message, err.params) }));
    return;
  }
  delete sessionWorktrees[s.id];
  if (r.session) {
    for (const list of [sessionList, archivedList]) { const i = list.findIndex((x) => x.id === s.id); if (i >= 0) list[i] = r.session; }
    patchProjLists(s.id, r.session);
  }
  renderSessions();
  notice(() => t("worktree.removed", { branch: r.branch || branch }), "info");
}
App.on("sessionMenu", (menu, s) => menu.item({ act: "worktree", icon: "git-branch", label: "menu.removeWorktree", hidden: !(s.worktree && s.worktree.branch), run: (s) => removeWorktree(s) }), 60); // only a session in its own git worktree (Stage 2.3b)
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
App.on("sessionForget", (id) => { sessionList = sessionList.filter((x) => x.id !== id); archivedList = archivedList.filter((x) => x.id !== id); patchProjLists(id); delete extraTitle[id]; }, 10);
App.on("sessionForget", (id) => { forgotten.push(id); }, 11); // (Stage 4.8f) an older list that still has it leaves it out (unforgotten)
App.on("sessionClose", () => { if (events) events.close(); events = null; current = null; lastState = null; shownFor = null; }, 10); // what was typed there stays in the composer, now the new-session one
App.on("sessionClose", () => { busy = false; compacting = false; queuedCount = 0; }, 30);

function openSession(id, title) {
  id = String(id);
  // (Stage 4.7z, D236) a session another view shows ("notAPage": PiP's id as this page knows it) is never a page: no
  // stream, none of a page's requests; what is open stays, its address too
  if (App.first("notAPage", id)) { syncHash(); return; }
  if (!title) { const s = knownSessions().find((x) => x.id === id); title = s ? sessionTitle(s.title) : extraTitle[id] || ""; }
  $("title").textContent = title || `#${id}`;
  $("title").title = `#${id}`;
  if (current === id && events && events.readyState !== EventSource.CLOSED) return; // already open: no second stream
  // opened: the composer held another session's text (or none since the load: a reload on #id sets current early)
  const opened = shownFor !== id;
  // a recalled history text is not the draft: the typed one comes back before it is parked, stored or moved in
  if (opened && browsing) { text.value = browsing.draft; browsing = null; }
  if (opened) flushDraft(); // the old composer's last keystrokes are stored under its own key first
  if (opened && shownFor) {
    if (text.value) texts.set(shownFor, text.value); else texts.delete(shownFor);
    text.value = texts.get(id) ?? readDraft(store(), id); // memory first (storage lags by the debounce)
    autosize();
  } else if (opened && !text.value) { text.value = readDraft(store(), id); autosize(); } // the first session after a load
  else if (opened) { writeDraft(store(), id, text.value); writeDraft(store(), null, ""); setPastes(id, pastesOf(null)); setPastes(null, {}); } // typed with no session open: moves in (its pastes too)
  if (opened) { texts.delete(id); browsing = null; } // restored into the composer (or replaced by text typed with no session open)
  current = id;
  shownFor = id;
  // the old session's parts are reset: each feature registers its reset next to its own code (App.on("sessionOpen", ...))
  App.emit("sessionOpen", id);
  // desktop: the composer is ready to type in (a phone would pop its keyboard over the transcript)
  if (opened && desktop()) text.focus();
  // EventSource reconnects on its own, so a restarted server reappears here (cookie auth, no token in the URL).
  // "sessionStream" (Stage 4.5c): what this tab kept of the session, so the stream starts with only what is new
  let via = null;
  try { via = App.first("sessionStream", id) || null; } catch {}
  const have = via && via.query ? `?${via.query}` : "";
  events = new EventSource(`/api/sessions/${id}/events${have}`);
  events.onmessage = (ev) => { const s = via ? via.take(JSON.parse(ev.data)) : JSON.parse(ev.data); if (s) render(s); };
  App.attachSse(events, "session"); // (App.onSse: sessions, providers, title, logout, gone, ...)
  syncListFeed(); // (closes the list's own feed: this stream carries its events)
  events.onerror = async () => {
    setStatus("status.reconnecting", false);
    const r = await fetch("/api/me", { credentials: "same-origin" }).catch(() => null);
    if (r && r.status === 401) showLogin();
  };
}
App.onSse("logout", () => { events.close(); showLogin(); }, { stream: "session", order: 40 }); // server closed the stream: logged out or token rotated
// The session was deleted (here or in another tab): the same outcome as a 404 "missing", never the login form.
// Without this, EventSource would keep retrying against a 404.
function sessionGone() {
  const id = current;
  if (events) events.close();
  events = null;
  if (id) { forgetSession(id); if (id !== deleting) notice(() => t("session.deleted")); } // (not for this tab's own delete)
  else syncListFeed();
  refreshSessions().catch(() => {});
}
App.onSse("gone", sessionGone, { stream: "session", order: 50 });
/** The session list's rows: the open one (id) marked active. */
function markOpenRow(id) {
  for (const a of $("sessions").querySelectorAll(".session")) {
    a.classList.toggle("active", a.dataset.id === id);
    if (a.dataset.id === id) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    const row = a.closest(".s-row");
    if (row) row.classList.toggle("active", a.dataset.id === id);
  }
}
App.on("sessionOpen", markOpenRow, 60);
App.on("sessionOpen", () => { if (events) events.close(); lastState = null; queuedCount = 0; setInterrupt(false); }, 80); // (the new session's state brings its own queue)
App.on("sessionOpen", () => $("col").replaceChildren(), 110); // a different session: start from an empty log
App.on("sessionClose", () => $("col").replaceChildren(), 80);
App.on("sessionOpen", () => { stick = true; setView(true); }, 150);
App.on("sessionClose", () => setView(true), 170);

// #log is updated in place by item key (PiaynLib.itemKeys/reconcile): only items whose content changed are rebuilt, so
// open tool cards, text selection and the reading position survive the full state the server sends on every change.
const { itemKeys, reconcile, oldestEntryId, earlierView, mergeEarlier, toolSummary, adoptNodes, groupSummary, groupItems, groupOpen, groupCut, groupHides, toolHunks, toolOpen, thinkingShown, renderMarkdown, carryFold, carryImages, setFold, appendSegs, diffDom, meterView, codeBlock, fmtDuration, liveClock, liveLine, speedView, CALL_STATUS, TOOL, thinkingOpen, atBottom, exportFileName, msgTime } = window.PiaynLib;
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
// An answer's speed (Stage 2.5o, item.speed: TTFT and tokens/s of its model call; PiaynLib.speedView): small text beside
// its time, every figure in the tooltip. null without one (older answers, errors, the live answer).
function speedNode(speed) {
  const v = speedView(speed);
  if (!v) return null;
  const n = el("span", "msg-speed", v.text);
  n.title = v.title;
  return n;
}
// A log row (reconcile's make): its type's make, or a plain <div> filled by its type's fill (App.itemType, Stage 3.0n).
function makeItem(item, key, parent) {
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
/**
 * A typed template / skill command's bubble (Stage 2.5e): what was typed, then the text it became (what the model got)
 * folded under "Template /name" / "Skill name".
 */
function commandBubble(cmd, expanded) {
  const b = el("div", "bubble cmd-msg");
  const d = el("details", "cmd-expanded");
  d.append(el("summary", "", t(cmd.kind === "skill" ? "cmd.expandedSkill" : "cmd.expandedTemplate", { name: cmd.name })), el("div", "cmd-expanded-text", expanded || ""));
  b.append(el("div", "cmd-typed", cmd.typed), d);
  return b;
}
/**
 * A user message's bubble (Stage 2.5n): a long one (lib.js longMessage) shows folded to its first lines, with Show more /
 * Show less under it (adapted from pi-pocket (MIT) transcript.js Collapsible). The whole text stays in the DOM (find in
 * session, copy, ↑ read it); a refill keeps an opened one open while its text is the same (n.__unfolded). longMessage
 * only picks the candidates: a folded one that turns out to fit (a wide column: 601 characters may be 7 lines) shows
 * whole, without the fade or the button (foldFits, re-checked as its width changes).
 */
function userBubble(n, value) {
  const b = el("div", "bubble", value);
  if (!longMessage(value)) return [b];
  const open = n.__unfolded === value;
  b.classList.add("long");
  b.classList.toggle("folded", !open);
  const more = el("button", "link-btn msg-more", t(open ? "chat.showLess" : "chat.showMore"));
  more.type = "button";
  more.setAttribute("aria-expanded", String(open));
  if (foldWatch) foldWatch.observe(b);
  return [b, more];
}
// a long bubble's size changes (put in the log, the window or the column resized): does the folded text fit after all?
const foldWatch = typeof ResizeObserver === "function" ? new ResizeObserver((list) => { for (const x of list) foldFits(x.target); }) : null;
/** A folded long bubble whose text fits its max-height: no fade (.fits) and no Show more. */
function foldFits(b) {
  if (!b.isConnected) { foldWatch.unobserve(b); return; } // left the log (refilled, another session)
  if (!b.classList.contains("folded") || !b.clientHeight) return; // opened, or hidden (a folded group): nothing to measure
  const fits = b.scrollHeight <= b.clientHeight + 2;
  b.classList.toggle("fits", fits);
  const more = b.parentElement && b.parentElement.querySelector(":scope > .msg-more");
  if (more) more.hidden = fits;
}
function setUserFold(u, open) {
  const b = u.querySelector(":scope > .bubble.long"), more = u.querySelector(":scope > .msg-more");
  if (!b || !more) return;
  u.__unfolded = open ? u.__text : null;
  b.classList.toggle("folded", !open);
  more.textContent = t(open ? "chat.showLess" : "chat.showMore");
  more.setAttribute("aria-expanded", String(open));
}
function fillItem(n, item) {
  // the stored entry it shows (find in session, Stage 2.5i: a match is placed by its entryId and type)
  if (typeof item.entryId === "number" && !item.queued) { n.dataset.eid = String(item.entryId); n.dataset.itype = item.type; }
  else if (n.dataset.eid !== undefined) { delete n.dataset.eid; delete n.dataset.itype; }
  App.itemTypeOf(item.type).fill(n, item);
}
// A user message: its attachments, bubble (or the typed command), actions and time; queued: its mode and withdraw.
function fillUser(n, item) {
  n.className = item.queued ? "msg-user queued" : "msg-user";
  // attachments (references only; thumbnails are fetched from the server) above the bubble; an attachment-only
  // message has no bubble. An unchanged item keeps its node (reconcile), so its <img> is not fetched again.
  const atts = Array.isArray(item.attachments) ? item.attachments : [];
  const kids = [];
  if (atts.length) kids.push(attachmentList(document, current, atts));
  const cmd = commandOfItem(item);
  // a scheduled message (Stage 2.5k): a quiet mark above it
  if (item.scheduled) { const mk = el("div", "sched-mark"); mk.append(icon("clock"), el("span", "", t("sched.mark"))); kids.push(mk); }
  if (cmd) kids.push(commandBubble(cmd, item.text));
  else if (item.text || !atts.length) kids.push(...userBubble(n, item.text || ""));
  const when = item.queued ? null : timeNode(item.at);
  // a stored message (Stage 2.3f): Edit (edit and send again in a new session) and Resend (its menu: this model,
  // another one) in a quiet row with the time; the new session forks just before this message
  // (__text: what ↑ recalls and Edit starts from; a template / skill: what was typed, not its expansion)
  n.__entryId = item.entryId; n.__text = cmd ? cmd.typed : item.text || "";
  if (!item.queued && typeof item.entryId === "number") {
    const bar = el("div", "user-actions");
    const edit = el("button", "msg-edit"), again = el("button", "msg-resend");
    edit.type = again.type = "button";
    edit.title = t("resend.edit"); edit.setAttribute("aria-label", t("resend.edit"));
    edit.append(icon("pencil"));
    again.title = t("resend.menu"); again.setAttribute("aria-label", t("resend.menu"));
    again.setAttribute("aria-haspopup", "menu"); again.setAttribute("aria-expanded", "false");
    again.append(icon("rotate-ccw"), el("span", "", t("resend.action")));
    bar.append(edit, again);
    if (when) bar.append(when);
    kids.push(bar);
  } else if (when) kids.push(when);
  if (item.queued) {
    // queued, not yet placed: its mode, and an x that withdraws it (not for a queued compaction/reset write)
    const meta = el("div", "q-meta");
    meta.append(icon("clock"), el("span", "", t(item.mode === "steer" ? "queue.metaSteer" : item.mode === "followUp" ? "queue.metaFollowUp" : "queue.metaOther")));
    if (item.id && (item.mode === "steer" || item.mode === "followUp")) {
      // its actions (Stage 3.8c): open a row under it to move it (Steer now / Move to queue) or send it now (Interrupt)
      const more = el("button", "q-more");
      more.type = "button";
      more.dataset.qid = item.id;
      more.title = t("queue.actions");
      more.setAttribute("aria-label", t("queue.actions"));
      more.setAttribute("aria-expanded", String(qOpen === item.id));
      more.append(icon("more"));
      meta.append(more);
      const x = el("button", "q-withdraw");
      x.type = "button";
      x.dataset.qid = item.id;
      x.title = t("queue.withdraw");
      x.setAttribute("aria-label", t("queue.withdraw"));
      x.append(icon("x"));
      meta.append(x);
    }
    kids.push(meta);
    if (qOpen === item.id && item.id && (item.mode === "steer" || item.mode === "followUp")) kids.push(queuedActions(item));
  }
  n.__qitem = item.queued ? item : null;
  // a refill (the next state: its mode moved) keeps the focus on the same control (once the new children are in)
  const a = document.activeElement, keep = a && n.contains(a) && a.dataset && a.dataset.qkey;
  if (keep) queueMicrotask(() => { const b = n.querySelector(`[data-qkey="${keep}"]`); if (b) b.focus(); });
  n.replaceChildren(...kids);
  App.emit("userCard", n, item);
}
App.itemType("user", { fill: fillUser });
// A note: one quiet line (also every item type nobody registered: its text). A note's own parts (a server note's
// translated code, a handoff, a compaction summary, a goal check's output, a Retry) only for type "note".
function fillNote(n, item) {
  n.className = "note";
  // a note's time only as its tooltip: notes stay one quiet line
  if (item.at) n.title = fullTime(item.at); else n.removeAttribute("title");
  // server notes carry a code (+ params): shown in the UI language; text is the server's English fallback
  const noteKey = item.type === "note" && typeof item.code === "string" ? `note.${item.code}` : "";
  const shown = noteKey && I18N.has(noteKey) ? t(noteKey, item.params || {}) : item.text;
  // a new context with a handoff note (POST /reset {handoff}): the note, then the handoff as plain text
  if (item.type === "note" && typeof item.handoff === "string" && item.handoff) {
    n.replaceChildren(el("div", "", t("note.reset_handoff")), el("div", "handoff", item.handoff));
    return;
  }
  // a compaction: the note, then what the model now sees in place of the older messages, folded (plain text). The
  // node is refilled only when the summary or the locale changes, so an opened summary stays open between states.
  if (item.type === "note" && typeof item.summary === "string" && item.summary) {
    const d = el("details", "summary");
    // a scroll box: focusable, so a long summary scrolls from the keyboard
    const body = el("div", "summary-text", item.summary);
    body.tabIndex = 0;
    body.setAttribute("role", "region");
    body.setAttribute("aria-label", t("note.compaction_summary"));
    d.append(el("summary", "", t("note.compaction_summary")), body);
    n.replaceChildren(el("div", "", shown), d);
    return;
  }
  // a goal check (Stage 2.5j): the note, then the end of the check's output, folded the same way (monospace)
  if (item.type === "note" && typeof item.output === "string" && item.output) {
    const d = el("details", "summary");
    const body = el("div", "summary-text check-output", item.output);
    body.tabIndex = 0;
    body.setAttribute("role", "region");
    body.setAttribute("aria-label", t("note.goal_output"));
    d.append(el("summary", "", t("note.goal_output")), body);
    n.replaceChildren(el("div", "", shown), d);
    return;
  }
  // a stored answer's model error / cut-off note (item.retryable): Retry opens the resend menu for the message before it
  if (item.type === "note" && item.retryable && typeof item.entryId === "number") {
    const b = el("button", "note-retry");
    b.type = "button";
    b.title = t("resend.retryMenu");
    b.setAttribute("aria-haspopup", "menu"); b.setAttribute("aria-expanded", "false");
    b.append(icon("rotate-ccw"), el("span", "", t("resend.retry")));
    n.__entryId = item.entryId;
    n.replaceChildren(el("span", "", shown), b);
    return;
  }
  n.textContent = shown;
}
App.itemType("note", { fill: fillNote });

// An answer: its markdown (.md, below) and, once finished, a Copy button under it that copies its Markdown source (the
// display-masked text the log shows).
function fillAnswer(n, item) {
  n.className = `msg-assistant${item.live ? " live" : ""}`;
  const body = n.__body || (n.__body = n.appendChild(el("div", "md")));
  // after a language switch: rebuild every block (code blocks carry translated copy / fold labels)
  const loc = I18N.locale(), relabel = n.__locale !== loc;
  if (relabel) { n.__locale = loc; body.replaceChildren(); }
  fillMarkdown(body, item.text, current);
  n.__text = item.text;
  let bar = n.querySelector(":scope > .answer-actions");
  if (item.live) { if (bar) bar.remove(); return; }
  // the answer's time sits in its action bar, after Copy (quiet like the bar); rebuilt when the time or locale changes
  const at = item.at || 0, forkable = !!item.forkable && typeof item.entryId === "number";
  const speedSig = item.speed ? JSON.stringify(item.speed) : "";
  n.__entryId = item.entryId;
  if (bar && (bar.__at !== at || bar.__fork !== forkable || bar.__speed !== speedSig)) { bar.remove(); bar = null; }
  if (!bar) {
    bar = el("div", "answer-actions");
    bar.__at = at;
    bar.__fork = forkable;
    bar.__speed = speedSig;
    const b = el("button", "ans-copy");
    b.type = "button";
    b.append(icon("copy"), el("span"));
    bar.append(b);
    // Fork (Stage 2.3e): a stored answer that called no tools; opens #fork-menu (the worktree option, Fork from here)
    if (forkable) {
      const f = el("button", "ans-fork");
      f.type = "button";
      f.setAttribute("aria-haspopup", "menu");
      f.setAttribute("aria-expanded", "false");
      f.append(icon("git-fork"), el("span"));
      bar.append(f);
    }
    const when = timeNode(at);
    if (when) bar.append(when);
    const sp = speedNode(item.speed);
    if (sp) bar.append(sp);
    n.append(bar);
  } else {
    // a language switch or a new day ("8:05" becomes "yesterday at 8:05") relabels the time
    const old = bar.querySelector(".msg-time");
    if (old && (relabel || old.textContent !== msgTime(at))) { const when = timeNode(at); if (when) old.replaceWith(when); }
    const oldSp = bar.querySelector(".msg-speed");
    if (oldSp && relabel) { const sp = speedNode(item.speed); if (sp) oldSp.replaceWith(sp); }
    if (!relabel) return;
  }
  const b = bar.firstChild;
  b.title = t("answer.copy");
  b.setAttribute("aria-label", t("answer.copy"));
  b.querySelector("span").textContent = t("code.copy");
  const f = bar.querySelector(".ans-fork");
  if (f) { f.title = t("fork.menu"); f.setAttribute("aria-label", t("fork.menu")); f.querySelector("span").textContent = t("fork.action"); }
}
App.itemType("assistant", { fill: fillAnswer });
// Reasoning: a <details> open while it streams with nothing after it yet (PiaynLib.thinkingOpen, as item.open), folded
// once the answer starts, unless the user toggled it. Settings > General > Thinking hides it altogether (a root class),
// or keeps it folded while it streams (Keep activity folded, 3.9z2).
function fillThinking(n, item) {
  n.className = `reasoning${item.live ? " live" : ""}`;
  n.__auto = !!item.open; // (a switch of Keep activity folded opens it again)
  if (!n.dataset.user) n.open = thinkingShown(item.open, foldActivity);
  const s = n.querySelector("summary") || n.appendChild(el("summary"));
  const label = t(item.open ? "thinking.live" : "thinking.label");
  if (s.textContent !== label) s.replaceChildren(icon("chevron", "chev"), el("span", "", label));
  const body = n.querySelector(".reasoning-text") || n.appendChild(el("div", "reasoning-text"));
  if (body.textContent !== item.text) body.textContent = item.text;
}
App.itemType("thinking", { make: makeFoldCard, fill: fillThinking });

// Answers are rendered as markdown built from DOM nodes (PiaynLib.renderMarkdown, no HTML string parsing). While an answer
// streams, only blocks whose source changed are replaced, so finished paragraphs and code blocks stay untouched; code
// blocks whose source is unchanged are not even rebuilt (renderMarkdown gets the shown sources and returns __same
// stand-ins for them), so only the streaming fence is highlighted again on each tick.
// An image path in an answer (Stage 2.5m: ![alt](shot.png)) loads through the viewer's raw route, relative to the session's
// folder (sid); a click opens it in the viewer.
function fillMarkdown(n, text, sid) {
  const old = Array.from(n.childNodes);
  const image = sid ? (p) => viewUrl(sid, p, true) : undefined;
  const blocks = renderMarkdown(document, text, old.map((o) => o.__src), { image });
  blocks.forEach((b, i) => {
    if (b.__same) return; // same source as old[i] (which exists: its __src was in prev): keep it
    if (!old[i]) n.append(b);
    // a replaced code block keeps the user's expanded fold: through streaming ticks and when its fence closes
    else if (old[i].__src !== b.__src) { carryFold(old[i], b); carryImages(old[i], b); old[i].replaceWith(b); }
  });
  for (const extra of old.slice(blocks.length)) extra.remove();
  renderRich(n); // math and diagrams not drawn yet (Stage 4.7p, app.d/render.js)
}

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
// Withdraw one queued message. The bubble goes away with the next SSE state (its key q:<id> vanishes). The text is not
// put back into the composer: the bubble shows display-masked text, which can differ from what was typed.
async function withdraw(path, btn, quiet) {
  const sid = current;
  if (btn) btn.disabled = true;
  try {
    const { withdrawn } = await api(`/api/sessions/${sid}/${path}`, { method: "DELETE" });
    if (!withdrawn && !quiet && sid === current) notice(() => t("queue.alreadySent"));
  } catch (err) {
    if (sid === current) notice(() => t("queue.withdrawFailed", { error: err.message }));
    if (btn) btn.disabled = false;
  }
}
$("withdraw-all").onclick = () => current && withdraw("queue", null, true);
// Move a queued message (Stage 3.8c, D146): the row its "…" (or a tap on its bubble) opens under it, one at a time:
// Steer now / Move to queue, and Interrupt, which asks for a second tap ("Interrupt?") within 4 s. No overlay: the row
// is part of the bubble; it follows the next SSE state as withdraw does (a moved mode refills the bubble).
let qOpen = null, qArmed = null, qArmTimer = 0;
const qMoving = new Set();
function queuedActions(item) {
  const row = el("div", "q-actions");
  row.setAttribute("role", "group");
  row.setAttribute("aria-label", t("queue.actions"));
  const to = item.mode === "steer" ? "followUp" : "steer", busyNow = qMoving.has(item.id), armed = qArmed === item.id;
  // Edit (Stage 4.1g, D195): out of the queue, its words and files back into the composer (takeQueued)
  const ed = el("button", "q-act q-edit", t("queue.edit"));
  ed.title = t("queue.editTitle");
  const mv = el("button", "q-act q-move", t(to === "steer" ? "queue.toSteer" : "queue.toFollowUp"));
  mv.title = t(to === "steer" ? "queue.steerTitle" : "queue.followUpTitle");
  const it = el("button", "q-act q-int", t(armed ? "queue.interruptConfirm" : "queue.interrupt"));
  it.title = t(armed ? "queue.interruptConfirmTitle" : "queue.interruptQueuedTitle");
  if (armed) it.dataset.armed = "1";
  for (const [b, mode] of [[ed, "edit"], [mv, to], [it, "interrupt"]]) {
    b.type = "button";
    b.dataset.qid = item.id;
    b.dataset.to = mode;
    b.dataset.qkey = mode === "interrupt" ? "int" : mode === "edit" ? "edit" : "move";
    if (busyNow) b.setAttribute("aria-disabled", "true"); // (not disabled: a disabled button would drop the focus)
  }
  row.append(ed, mv, it);
  return row;
}
/** Redraws the open row (or none) on every queued bubble in the log. */
function syncQueuedActions() {
  for (const n of $("col").querySelectorAll(".msg-user.queued")) {
    const item = n.__qitem;
    const a = document.activeElement, keep = a && n.contains(a) && a.dataset && a.dataset.qkey;
    const old = n.querySelector(":scope > .q-actions");
    const want = item && qOpen === item.id && item.id && (item.mode === "steer" || item.mode === "followUp");
    const more = n.querySelector(".q-more");
    if (more) more.setAttribute("aria-expanded", String(!!want));
    if (old) old.remove();
    if (want) n.querySelector(":scope > .q-meta").after(queuedActions(item));
    if (keep) { const b = n.querySelector(`[data-qkey="${keep}"]`); if (b) b.focus(); }
  }
}
function disarmQueued() { clearTimeout(qArmTimer); qArmed = null; }
function toggleQueued(id) {
  disarmQueued();
  qOpen = qOpen === id ? null : id;
  syncQueuedActions();
}
async function moveQueued(id, to) {
  if (qMoving.has(id) || !current) return;
  const sid = current;
  qMoving.add(id);
  syncQueuedActions();
  try {
    await api(`/api/sessions/${sid}/queue/${id}`, { method: "POST", body: JSON.stringify({ mode: to }) });
    if (to === "interrupt" && qOpen === id) qOpen = null; // it left the queue
  } catch (err) {
    if (sid === current) notice(() => t("queue.moveFailed", { error: requestErrorText(err.code, err.message, err.params) }));
  } finally {
    qMoving.delete(id);
    syncQueuedActions();
  }
}
/**
 * Edit a queued message (Stage 4.1g, D195): POST /queue/<id> {mode: "edit"} takes it out of the queue and gives back its
 * words and files (as typed: never display-masked, a message holding a masked part is refused, queue_text_masked), which
 * go into the composer above what is typed there (putInComposer). Refused: nothing changed, it says why.
 */
async function takeQueued(id) {
  if (qMoving.has(id) || !current) return;
  const sid = current;
  qMoving.add(id);
  syncQueuedActions();
  try {
    const r = await api(`/api/sessions/${sid}/queue/${id}`, { method: "POST", body: JSON.stringify({ mode: "edit" }) });
    if (qOpen === id) qOpen = null; // it left the queue
    putInComposer(sid, { text: r.text, attachments: r.attachments });
  } catch (err) {
    if (sid === current) notice(() => t("queue.editFailed", { error: requestErrorText(err.code, err.message, err.params) }));
  } finally {
    qMoving.delete(id);
    syncQueuedActions();
  }
}
function queuedAct(b) {
  const id = b.dataset.qid, to = b.dataset.to;
  if (b.getAttribute("aria-disabled") === "true") return;
  if (to === "edit") { disarmQueued(); takeQueued(id); return; }
  if (to !== "interrupt") { disarmQueued(); moveQueued(id, to); return; }
  if (qArmed !== id) {
    // the first tap only asks: "Interrupt?" for 4 s
    disarmQueued();
    qArmed = id;
    qArmTimer = setTimeout(() => { if (qArmed === id) { qArmed = null; syncQueuedActions(); } }, 4000);
    syncQueuedActions();
    return;
  }
  disarmQueued(); // (a quick third tap must not send it again)
  moveQueued(id, "interrupt");
}
// Esc in the row closes it (before the composer's Esc-Esc stop, which skips a handled Esc)
$("log").addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || e.defaultPrevented || !e.target.closest || !e.target.closest(".q-actions")) return;
  e.preventDefault();
  const n = e.target.closest(".msg-user"), id = n && n.__qitem && n.__qitem.id;
  if (id && qOpen === id) { toggleQueued(id); const m = n.querySelector(".q-more"); if (m) m.focus(); }
});
// (on #log: the live items in #col and the earlier ones in #hist)
$("log").addEventListener("click", async (e) => {
  const fp = e.target.closest("[data-path]"); // a file path (Stage 2.4a): opens the viewer; inside a link, the link wins
  if (fp && !fp.closest("a")) { openPathFrom(e, fp); return; }
  const full = e.target.closest(".tool-full");
  if (full) { showFullOutput(full); return; }
  const w = e.target.closest(".q-withdraw");
  if (w) { if (!w.disabled && current) withdraw(`queue/${w.dataset.qid}`, w, false); return; }
  const qm = e.target.closest(".q-more");
  if (qm) { toggleQueued(qm.dataset.qid); return; }
  const qa = e.target.closest(".q-act");
  if (qa) { queuedAct(qa); return; }
  // a tap on a queued message's bubble opens its row too (not a text selection)
  const qb = e.target.closest(".msg-user.queued > .bubble");
  if (qb && !String(getSelection() || "")) { const it = qb.parentElement.__qitem; if (it && it.id && (it.mode === "steer" || it.mode === "followUp")) toggleQueued(it.id); return; }
  const fk = e.target.closest(".ans-fork");
  if (fk) { openForkMenu(fk, fk.closest(".msg-assistant").__entryId); return; }
  const mo = e.target.closest(".msg-more");
  if (mo) { const u = mo.closest(".msg-user"); setUserFold(u, mo.getAttribute("aria-expanded") !== "true"); return; }
  const ed = e.target.closest(".msg-edit");
  if (ed) { const u = ed.closest(".msg-user"); editAndResend(current, u.__entryId, u.__text); return; }
  const rs = e.target.closest(".msg-resend, .note-retry");
  if (rs) { openResendMenu(rs, rs.closest(".msg-user, .note").__entryId, rs.classList.contains("note-retry")); return; }
  const a = e.target.closest(".ans-copy");
  if (a) {
    const ok = await copyText(a.closest(".msg-assistant").__text || "");
    const label = a.querySelector("span");
    a.replaceChildren(icon(ok ? "check" : "alert"), label);
    label.textContent = t(ok ? "code.copied" : "code.copyFailed");
    clearTimeout(a.__t);
    a.__t = setTimeout(() => { a.replaceChildren(icon("copy"), label); label.textContent = t("code.copy"); }, 1500);
    return;
  }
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

// Tool-call group (Stage 2.5h; adapted from pi-pocket (MIT) transcript.js ActivityGroup): two or more tool calls in a
// row (PiaynLib.groupItems) under one line, "Read 5 files, edited 2 files, ran 3 commands" (groupSummary), with a
// failed-count badge (and an interrupted-count one: a stopped turn is a warning, as on the cards). Its calls (and the
// thinking between them) are reconciled inside its body by their own keys, so open cards and streaming output behave as
// in the log. Cards already in the log (the first call when a second arrives, thinking between steps) are moved into
// the body first (adoptNodes), the same nodes: a card opened by hand stays open. Open while it runs and in the newest
// turn (groupOpen), folded before; a click keeps the reader's choice for this session's group (groupChoice, by group
// key) until a reload.
// A long group draws only its newest steps (Stage 3.8d, D147, PiaynLib.groupCut: 24), open or folded, with "Show N
// earlier steps" between its line and its body; a click on it, or a jump to a step it leaves out (Find: findNode),
// shows it whole for as long as the page is open (groupWhole, by the same key as groupChoice). While it runs the drawn
// part follows the newest steps; a reader who scrolled up keeps the place (groupKeepPlace).
const groupChoice = new Map();
const groupWhole = new Set();
const groupChoiceKey = (n) => `${current}\u0000${n.dataset.key}`;
function makeGroup(item, key, parent) {
  const n = el("div", "tool-group");
  n.dataset.key = key; // (before it is filled: the reader's choice is looked up by it)
  const head = el("button", "tool-group-head");
  head.type = "button";
  head.addEventListener("click", () => {
    const open = !n.classList.contains("open");
    groupChoice.set(groupChoiceKey(n), open);
    showGroup(n, open);
  });
  const more = el("button", "link-btn tool-group-earlier");
  more.type = "button";
  more.hidden = true;
  more.addEventListener("click", () => showGroupWhole(n, true));
  n.append(head, more, el("div", "tool-group-body"));
  fillGroup(n, item, parent);
  return n;
}
/** Draw all of a group's steps from now on (the earlier-steps button; `focus`: then on its first step, for a keyboard). */
function showGroupWhole(n, focus) {
  groupWhole.add(groupChoiceKey(n));
  if (n.__item) fillGroup(n, n.__item);
  if (!focus) return;
  const first = n.lastChild.firstElementChild, sm = first && first.querySelector(":scope > summary");
  (sm || n.firstChild).focus({ preventScroll: true });
}
/**
 * Before a group's body drops its oldest drawn steps (a running group's drawn part moves on): when the reader scrolled
 * up (not following the end) and the group is open, the first step that stays is noted, and the returned function puts
 * the log back by however far it moved (browsers without scroll anchoring, iOS Safari, would jump by the dropped
 * height; where anchoring already held it, it moved 0). Nothing when the step is below the log's view. null: nothing to do.
 */
function groupKeepPlace(n, body, keys) {
  if (stick || !n.isConnected || !n.classList.contains("open")) return null;
  const want = new Set(keys);
  let drops = false, anchor = null;
  for (const c of body.children) {
    if (!want.has(c.dataset.key)) drops = true;
    else if (!anchor) anchor = c;
  }
  if (!drops || !anchor) return null;
  const log = $("log"), top = anchor.getBoundingClientRect().top;
  if (top > log.getBoundingClientRect().bottom) return null;
  return () => { const d = anchor.isConnected ? anchor.getBoundingClientRect().top - top : 0; if (d) log.scrollTop += d; };
}
function showGroup(n, open) {
  n.classList.toggle("open", open);
  n.firstChild.setAttribute("aria-expanded", String(open));
  n.lastChild.hidden = !open;
}
function fillGroup(n, item, parent = n.parentNode) {
  n.__item = item; // (the earlier-steps button and a jump fill it again whole)
  const sm = groupSummary(item.members);
  n.dataset.live = item.live ? "1" : "";
  const head = n.firstChild, parts = [icon(item.live ? "loader" : "wrench", "st"), el("span", "tool-group-text", sm.text)];
  if (sm.failed) parts.push(el("span", "badge badge-danger", t("toolGroup.failed", { count: sm.failed })));
  if (sm.interrupted) parts.push(el("span", "badge badge-warning", t("toolGroup.interrupted", { count: sm.interrupted })));
  parts.push(icon("chevron", "chev"));
  head.replaceChildren(...parts);
  head.title = sm.text;
  showGroup(n, groupOpen(item, groupChoice.get(groupChoiceKey(n)), foldActivity));
  const loc = I18N.locale() + new Date().toDateString();
  // (a new group is not in the log yet: its reconcile passes the log as `parent`; the log's own reconcile then leaves
  // the moved nodes where they went)
  const cut = groupCut(item, groupWhole.has(groupChoiceKey(n))), more = n.firstChild.nextSibling;
  more.hidden = !cut.hidden;
  if (cut.hidden) more.textContent = t("toolGroup.earlier", { count: cut.hidden });
  adoptNodes(parent, cut.keys, n.lastChild);
  const back = groupKeepPlace(n, n.lastChild, cut.keys);
  reconcile(n.lastChild, cut.keys, cut.members, cut.members.map((it) => loc + JSON.stringify(it)), makeItem, fillItem);
  if (back) back();
}
App.itemType("group", { make: makeGroup, fill: fillGroup }); // (fill gets (n, item): the group's parent is its own)

// Tool card: <details> collapsed once completed, expanded while running and on failure (error / interrupted) unless
// the user toggled it. Summary, diff and output are separate nodes, so streaming output only rewrites the output text.
function fillTool(n, item) {
  n.__item = item; // (a "Show full output" refills the card with it)
  n.className = "tool";
  n.dataset.status = item.status;
  if (!n.dataset.user) n.open = toolOpen(item.status, foldActivity);
  const sm = toolSummary(item);
  const s = n.querySelector("summary") || n.appendChild(el("summary"));
  const target = el("code", "target", sm.target);
  const a = item.args || {};
  if (PATH_TOOLS.has(item.name) && typeof a.path === "string" && a.path && !a.path.includes("\n")) markPath(target, a.path); // opens the viewer
  const parts = [icon(sm.statusIcon, "st"), icon(sm.icon, "ti"), el("span", "verb", sm.verb), target];
  if (sm.chip) parts.push(el("span", "chip", sm.chip));
  if (sm.count) { const c = el("span", "count"); c.append(el("span", "add", `+${sm.count.add}`), " ", el("span", "del", `−${sm.count.del}`)); parts.push(c); }
  if (sm.badge) parts.push(el("span", `badge badge-${sm.tone}`, sm.badge));
  // images the tool returned (Stage 2.5m): counted on the summary, so a folded card says it has them
  if (item.images > 0) { const c = el("span", "img-count"); c.append(icon("image"), el("span", "", t("tool.images", { count: item.images }))); parts.push(c); }
  parts.push(icon("chevron", "chev"));
  s.replaceChildren(...parts);
  s.title = sm.target;
  const body = n.querySelector(".tool-body") || n.appendChild(el("div", "tool-body"));
  if (item.name === "codemode") { fillScript(body, item); return; }
  // hunk headers are translated: a language switch rebuilds; an edit's real diff (item.diff) comes with its result, later
  const argsSig = I18N.locale() + JSON.stringify(item.args ?? {}) + (typeof item.diff === "string" ? `\u0000${item.diffMore ?? 0}\u0000${item.diff}` : "");
  if (body.__args !== argsSig) { // arguments are final once the call streamed in; rebuild the diff only if they changed
    body.__args = argsSig;
    const hunks = toolHunks(item.name, item.args, item.diff, item.diffMore);
    const pre = body.querySelector(".term");
    const head = hunks.length ? [diffView(hunks)] : item.name === "bash" || item.name === "read" ? [] : [el("pre", "args", JSON.stringify(item.args ?? {}, null, 2))];
    body.replaceChildren(...head, ...(pre ? [pre] : []));
  }
  syncToolImages(body, item);
  const out = toolOutput(body, item);
  let pre = body.querySelector(".term");
  if (!pre) pre = body.appendChild(el("pre", "term"));
  if (pre.textContent !== out) pre.textContent = out;
  pre.hidden = out === "";
  syncFullButton(body, item);
  App.emit("toolCard", n, item, body);
}
App.itemType("tool", { make: makeFoldCard, fill: fillTool });
// A clipped tool output (the server keeps its last 8000 characters: item.truncated) loads in full from the result's
// entry (GET /api/sessions/:id/entry/<resultEntryId>, masked, at most 1 MiB) on "Show full output". The text is kept on
// the card's body, so the state's ticks do not put the clipped one back.
function toolOutput(body, item) {
  const full = body.__full && body.__full.id === item.resultEntryId ? body.__full : null;
  if (full) return full.cut ? `${full.text}\n${t("tool.fullCut")}` : full.text;
  return item.output || (item.status === "running" ? t("tool.running") : item.status === "pending" || item.images > 0 ? "" : t("tool.noOutput"));
}
// The images a tool returned (Stage 2.5m; item.images, GET /api/sessions/:id/image/<resultEntryId>/<n>): thumbnails
// above the output (PiaynLib.toolImages), each opening the full image; rebuilt only when the result or the language changes.
function syncToolImages(body, item) {
  const sig = item.images > 0 && typeof item.resultEntryId === "number" ? `${current}:${item.resultEntryId}:${item.images}:${I18N.locale()}` : "";
  let row = body.querySelector(":scope > .tool-images");
  if (body.__imgs === sig && (!sig || row)) return;
  body.__imgs = sig;
  if (row) row.remove();
  row = sig ? toolImages(document, current, item) : null;
  if (!row) return;
  const pre = body.querySelector(":scope > .term");
  if (pre) pre.before(row); else body.append(row);
}
function syncFullButton(body, item) {
  const can = !!item.truncated && typeof item.resultEntryId === "number" && !(body.__full && body.__full.id === item.resultEntryId);
  let b = body.querySelector(":scope > .tool-full");
  if (!can) { if (b) b.remove(); return; }
  // above the output: what is missing is its start
  if (!b) { b = el("button", "tool-full"); b.type = "button"; }
  const pre = body.querySelector(":scope > .term");
  if (pre && b.nextSibling !== pre) pre.before(b); else if (!pre && !b.isConnected) body.append(b);
  b.dataset.entry = String(item.resultEntryId);
  b.textContent = t("tool.showFull");
}
async function showFullOutput(b) {
  const card = b.closest("details.tool"), body = b.closest(".tool-body"), sid = current, id = Number(b.dataset.entry);
  if (!card || !body || !sid || b.disabled) return;
  b.disabled = true;
  try {
    const r = await api(`/api/sessions/${sid}/entry/${id}`);
    if (current !== sid || !body.isConnected) return;
    body.__full = { id, text: String(r.text ?? ""), cut: !!r.truncated };
    fillTool(card, card.__item);
  } catch (err) {
    notice(() => t("tool.showFullFailed", { error: requestErrorText(err.code, err.message, err.params) }));
  } finally { b.disabled = false; }
}
// Code mode card (a script): the highlighted script (the markdown code block: copy button, fold over 40 lines), the
// script's tool calls (one row each, keyed by call id and updated in place: status, verb, target, duration, an error
// badge with the text, a running bash call's output tail), then the script's output.
/** Rows the server keeps before the gap when a script made over 256 calls (codemode.ts MAX_CALL_ROWS, first 50). */
const CALL_ROWS_HEAD = 50;
function fillScript(body, item) {
  const code = typeof (item.args && item.args.code) === "string" ? item.args.code : "";
  const sig = I18N.locale() + code + (item.status === "pending" ? "\u0000open" : "");
  let block = body.querySelector(":scope > .codeblock");
  if (body.__args !== sig) {
    body.__args = sig;
    const nb = codeBlock(document, "js", code, item.status === "pending");
    nb.classList.add("script");
    nb.querySelector(".cb-lang").textContent = t("tool.script");
    if (block) { carryFold(block, nb); block.replaceWith(nb); } else body.prepend(nb);
    block = nb;
  }
  const calls = Array.isArray(item.calls) ? item.calls : [];
  let list = body.querySelector(":scope > .calls");
  if (!list) { list = el("ol", "calls"); block.after(list); }
  list.hidden = !calls.length;
  list.setAttribute("aria-label", t("tool.callsLabel", { n: calls.length }));
  const loc = I18N.locale();
  // Over 256 calls the server keeps the first CALL_ROWS_HEAD rows and the last ones (codemode.ts codemodeCalls): the
  // "N more calls not shown" line sits in the gap, where the missing calls were.
  const dropped = Number(item.callsDropped) || 0;
  const rows = dropped ? [...calls.slice(0, CALL_ROWS_HEAD), { gap: dropped }, ...calls.slice(CALL_ROWS_HEAD)] : calls;
  const fillRow = (li, c) => { if (c.gap) li.textContent = t("tool.callsDropped", { count: c.gap }); else fillCall(li, c); };
  reconcile(list, rows.map((c) => (c.gap ? "gap" : `c:${c.id}`)), rows, rows.map((c) => loc + JSON.stringify(c)), (c) => { const li = el("li", c.gap ? "calls-more" : "call"); fillRow(li, c); return li; }, fillRow);
  const out = toolOutput(body, item);
  let pre = body.querySelector(":scope > .term");
  if (!pre) { pre = el("pre", "term"); body.append(pre); }
  pre.setAttribute("aria-label", t("tool.output"));
  if (pre.textContent !== out) pre.textContent = out;
  pre.hidden = out === "";
  syncFullButton(body, item);
}
function fillCall(li, c) {
  const tool = TOOL[c.name];
  const verb = tool ? t(tool.verb) : c.name || t("tool.verb.generic");
  const status = CALL_STATUS[c.status] ? c.status : "pending";
  li.dataset.status = status;
  const word = status === "error" ? t("tool.badge.error") : t(`tool.call.${status}`);
  const row = el("div", "call-row");
  const target = el("code", "target", c.target || "");
  // a read / write / edit call opens its whole path (codemode.ts callPath; the target may be cut), at a read's offset
  if (PATH_TOOLS.has(c.name) && typeof c.path === "string" && c.path) markPath(target, c.line > 1 ? `${c.path}:${c.line}` : c.path);
  row.append(icon(CALL_STATUS[status], "cst"), icon(tool ? tool.icon : "wrench", "cti"), el("span", "verb", verb), target);
  const d = fmtDuration(c.durationMs);
  if (d) row.append(el("span", "dur", d));
  if (status === "error" || status === "cancelled") row.append(el("span", `badge badge-${status === "error" ? "danger" : "muted"}`, word));
  li.title = `${verb} ${c.target || ""} · ${word}${c.error ? `\n${c.error}` : ""}`;
  const kids = [row];
  if (c.error) {
    // a short one-line error is shown as is; a longer one folds behind its first line
    const first = c.error.split("\n")[0];
    if (first === c.error && c.error.length <= 80) kids.push(el("div", "call-err", c.error));
    else {
      const det = el("details", "call-err");
      det.append(el("summary", "", first), el("pre", "", c.error));
      kids.push(det);
    }
  }
  // (the server keeps a running call's last 2000 characters: truncated; no full one exists to load)
  if (status === "running" && c.output && c.truncated) kids.push(el("div", "call-cut", t("tool.callCut")));
  if (status === "running" && c.output) kids.push(el("pre", "term mini", c.output));
  // an open error stays open across updates of the row
  const wasOpen = li.querySelector(".call-err") && li.querySelector(".call-err").open;
  li.replaceChildren(...kids);
  if (wasOpen && li.querySelector(".call-err")) li.querySelector(".call-err").open = true;
}
const diffView = (hunks) => diffDom(document, hunks); // (lib.js: also ```diff fences in answers)

// Auto-scroll only while the reader is at the bottom; scrolling up stops it, scrolling back down resumes it. While it is
// off, a "Jump to latest" button over the composer scrolls back to the end (and turns it on again).
function syncJump() {
  const show = !stick && root.dataset.view === "chat" && !!current;
  if ($("jump-latest").hidden === show) $("jump-latest").hidden = !show;
}
App.on("state", () => { if (stick) $("log").scrollTop = $("log").scrollHeight; }, 70);
App.on("state", syncJump, 80);
$("log").addEventListener("scroll", () => { const log = $("log"); stick = atBottom(log.scrollHeight, log.scrollTop, log.clientHeight); syncJump(); }, { passive: true });
$("jump-latest").onclick = () => {
  const log = $("log");
  stick = true;
  syncJump();
  log.scrollTo({ top: log.scrollHeight, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  $("text").focus({ preventScroll: true });
};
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
/** Whether the log already shows progress (a streaming answer, a running tool): the row then says "Working…". */
function progressShown(items) {
  const last = items[items.length - 1];
  return !!last && ((last.type === "assistant" && last.live) || (last.type === "tool" && last.status === "running"));
}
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
// The working row's line (adapted from pi-pocket (MIT) transcript.js LiveLine): what the agent does (thinking, working
// on a streaming answer or a running tool, retrying after a provider error with the seconds left, compacting), for how
// long, and why it retries. state.live
// carries the server clock (liveClock: start and backoff in local time); the row ticks every second while it shows.
// Screen readers hear the state (role=status), not the seconds counting (aria-hidden).
function fillWorking(n) {
  if (!n.__parts) {
    const st = el("span", "shimmer"), wait = el("span", "live-wait"), time = el("span", "live-time"), speed = el("span", "live-speed"), why = el("span", "live-why");
    st.setAttribute("role", "status");
    wait.setAttribute("aria-hidden", "true");
    time.setAttribute("aria-hidden", "true");
    n.__parts = { st, wait, time, speed, why };
    n.replaceChildren(icon("sparkle"), st, wait, time, speed, why);
  }
  const p = n.__parts, v = liveLine(liveNow, compacting, Date.now(), liveActive);
  const put = (node, text) => { if (node.textContent !== text) node.textContent = text; node.hidden = !text; };
  put(p.st, t(v.key));
  put(p.wait, v.wait > 0 ? t("live.retryIn", { seconds: v.wait }) : "");
  put(p.time, v.elapsed);
  // the run's newest answer's speed (Stage 2.5o, state.live.speed), every figure in the tooltip
  put(p.speed, v.speed ? v.speed.text : "");
  const speedTitle = v.speed ? v.speed.title : "";
  if (p.speed.title !== speedTitle) p.speed.title = speedTitle;
  put(p.why, v.error);
  const title = v.error ? t("live.retryTitle", { attempt: v.attempt, error: v.error }) : "";
  if (p.why.title !== title) p.why.title = title;
}
App.itemType("working", { make: (item) => { const n = el("div", "thinking live"); fillItem(n, item); return n; }, fill: fillWorking });
/** Start or stop the 1 s tick with the working row (it refills only that row). */
function syncLiveTimer() {
  const row = $("col").querySelector('[data-key="working"]');
  if (row && !liveTimer) liveTimer = App.tick(() => { const r = $("col").querySelector('[data-key="working"]'); if (r) fillWorking(r); else syncLiveTimer(); });
  else if (!row && liveTimer) { liveTimer(); liveTimer = undefined; }
}
App.on("state", syncLiveTimer, 60);
App.on("sessionOpen", () => { liveSeen = undefined; syncLiveTimer(); }, 140); // (its working row starts its own clock)
App.on("sessionClose", () => { liveSeen = undefined; syncLiveTimer(); }, 110);
/** Re-render the last state just after the next local midnight, so message times move to "yesterday" (see render). */
function syncDayTimer() {
  clearTimeout(dayTimer);
  const next = new Date();
  next.setHours(24, 0, 1, 0);
  dayTimer = setTimeout(() => { if (current && lastState) render(lastState); }, next - Date.now());
}
App.on("state", syncDayTimer, 30);
// ---- earlier messages (Stage 2.3d; adapted from pi-pocket (MIT) transcript.js History): the state holds the newest
// 400 items of the view, which starts at the last compaction or reset (state.earlier: there is more). "Load earlier
// messages" at the top pages back through GET /history?before=<oldest entryId shown> into #hist, above #col, keyed
// "h:..." (PiaynLib.earlierView), keeping the reading position. anchor: the live list's oldest entry when the loaded
// items end; when the live window moves past it (new items, a compaction) the dropped items are fetched back
// (PiaynLib.mergeEarlier), or the loaded ones are dropped if a gap would remain.
let earlier = { sid: null, items: [], hasMore: true, loading: false, anchor: undefined };
// find in session's state (below; declared here: resetEarlier closes it)
let find = { sid: null, q: "", matches: [], total: 0, i: -1, seq: 0, loading: false, error: "", timer: 0 };
let findObserver = null, findPaintQueued = false;
function resetEarlier(sid) {
  if (sid !== earlier.sid) closeFind(false); // another session (or none): its matches are not this one's
  earlier = { sid, items: [], hasMore: true, loading: false, anchor: undefined };
  $("hist").replaceChildren();
  $("earlier").hidden = true;
}
App.on("sessionOpen", resetEarlier, 120);
App.on("sessionClose", () => resetEarlier(null), 90);
// (Stage 5.3j, review fe-perf §1) what #hist was drawn from: the loaded items (one array until a load, a gap fill or a
// reset puts a new one; never changed in place), their entry ids, the live entries among them (earlierView leaves those
// out) and the signatures' locale and day. All the same, #hist would be drawn the same: a streaming tick skips it (with
// 3,000 loaded items each state signed and reconciled all of them, several ms a tick).
let histDrawn = null;
function syncEarlier(state) {
  const live = state ? state.items : [];
  const liveMin = oldestEntryId(live);
  if (earlier.items.length && earlier.anchor !== undefined && liveMin !== undefined && liveMin > earlier.anchor && !earlier.loading) fillEarlierGap(liveMin);
  const loc = I18N.locale() + new Date().toDateString();
  if (!histDrawn || histDrawn.items !== earlier.items) histDrawn = { items: earlier.items, ids: new Set(earlier.items.map((it) => it.entryId).filter((id) => typeof id === "number")), shared: null, loc: null, count: 0 };
  const shared = histDrawn.ids.size ? live.filter((it) => histDrawn.ids.has(it.entryId)).map((it) => it.entryId).join(",") : "";
  if (shared !== histDrawn.shared || loc !== histDrawn.loc) {
    const v = earlierView(earlier.items, live);
    const items = v.items.map((it) => (it.type === "thinking" ? { ...it, open: false } : it));
    const shown = groupItems(items, v.keys, { recent: false }); // (earlier turns: folded unless opened)
    reconcile($("hist"), shown.keys, shown.items, shown.items.map((it) => loc + JSON.stringify(it)), makeItem, fillItem);
    Object.assign(histDrawn, { shared, loc, count: items.length });
  }
  // the button: before anything is loaded, while the state says there is more; after, while the server said so
  const more = liveMin !== undefined && (earlier.items.length ? earlier.hasMore : !!(state && state.earlier));
  const btn = $("earlier-btn");
  btn.hidden = !more;
  btn.disabled = earlier.loading;
  btn.querySelector("span").textContent = t(earlier.loading ? "log.loadingEarlier" : "log.loadEarlier");
  $("earlier").hidden = !more && !histDrawn.count;
}
App.on("state", syncEarlier, 10);
async function loadEarlier() {
  const sid = current;
  if (!sid || earlier.sid !== sid || earlier.loading) return;
  const live = lastState ? lastState.items : [];
  const before = oldestEntryId([...earlier.items, ...live]);
  if (before === undefined) return;
  earlier.loading = true;
  syncEarlier(lastState);
  try {
    const r = await api(`/api/sessions/${sid}/history?before=${before}`);
    if (current !== sid || earlier.sid !== sid) return; // another session opened meanwhile
    const log = $("log"), keep = log.scrollHeight - log.scrollTop; // the reading position, from the bottom
    if (earlier.anchor === undefined) earlier.anchor = oldestEntryId(lastState ? lastState.items : live);
    earlier.items = [...(Array.isArray(r.items) ? r.items : []), ...earlier.items];
    earlier.hasMore = !!r.hasMore;
    earlier.loading = false;
    syncEarlier(lastState);
    log.scrollTop = log.scrollHeight - keep;
  } catch (err) {
    if (current === sid) notice(() => t("log.loadEarlierFailed", { error: requestErrorText(err.code, err.message, err.params) }));
  } finally {
    if (earlier.sid === sid && earlier.loading) { earlier.loading = false; syncEarlier(lastState); }
  }
}
async function fillEarlierGap(liveMin) {
  const sid = earlier.sid, anchor = earlier.anchor;
  earlier.loading = true;
  let page = null;
  try { page = await api(`/api/sessions/${sid}/history?before=${liveMin}&limit=400`); } catch { page = null; }
  if (earlier.sid !== sid || earlier.anchor !== anchor) return;
  // items appear (or go) above what is read: keep the reading position like loadEarlier, or the end when following
  // (browsers without scroll anchoring, iOS Safari, would jump by their height)
  const log = $("log"), keep = log.scrollHeight - log.scrollTop;
  const m = page ? mergeEarlier(earlier.items, anchor, liveMin, page) : null;
  if (m) { earlier.items = m.items; earlier.anchor = m.anchor; earlier.loading = false; }
  else { resetEarlier(sid); }
  syncEarlier(lastState);
  log.scrollTop = stick ? log.scrollHeight : log.scrollHeight - keep;
  syncJump();
}
$("earlier-btn").onclick = () => loadEarlier();

// ---- find in session (Stage 2.5i; adapted from pi-pocket (MIT) web/sheets/find.js FindSheet): Ctrl+F / ⌘F (or the
// session ⋯ menu) opens #find under the top bar. The server searches the session's whole stored history (GET
// /api/sessions/:id/search, masked snippets, newest first, at most 100), so matches in earlier history and in folded
// cards are found too; the arrows (Enter older, Shift+Enter newer) go to a match: its item in the log (data-eid /
// data-itype, PiaynLib.findTarget), loading earlier history page by page until it is there (at most FIND_PAGES), its
// folded group and cards opened, outlined (data-find) and scrolled to. Every hit in the log's text is marked with the CSS
// Custom Highlight API (no node of the log changes; repainted when the log does), where the browser has it. Esc in the
// bar closes it and is consumed (no Esc-Esc stop). Ctrl+F again while its box has focus is the browser's own find.
const { findNeedle, findRanges, findStep, findTarget, findWho, findCount } = window.PiaynLib;
const FIND_PAGES = 25, FIND_PAINT_MAX = 2000, FIND_DEBOUNCE = 250;
function openFind() {
  if (!current || page === "settings") return;
  App.closeOverlays("open:menu");
  if (document.body.classList.contains("drawer-open")) setDrawer(false); // (a phone: the menu is in the drawer, over the bar)
  const bar = $("find"), q = $("find-q");
  const reopen = !bar.hidden;
  bar.hidden = false;
  backStack.open("find", () => closeFind(false));
  q.focus();
  q.select();
  if (!findObserver && typeof MutationObserver === "function") {
    findObserver = new MutationObserver(queueFindPaint);
    findObserver.observe($("log"), { childList: true, subtree: true, characterData: true });
  }
  // (a reopened bar searches again: the session has new messages since)
  if (!reopen && q.value.trim()) runFind(false); else syncFind();
}
App.on("sessionMenu", (menu, s) => menu.item({ act: "find", icon: "search", label: "find.open", hidden: s.id !== current, run: () => openFind() }), 30); // (finds in the open session's log)
// (opened over settings: the session shows first; openFind does nothing under settings)
App.on("launcher", (L) => { if (current) L.act(t("find.open"), "search", () => { leaveSettings(); openFind(); }, { keys: "Mod F" }); }, 30);
function closeFind(refocus) {
  const bar = $("find");
  clearTimeout(find.timer);
  find = { ...find, sid: null, matches: [], total: 0, i: -1, seq: find.seq + 1, loading: false, error: "", q: "" };
  if (findObserver) { findObserver.disconnect(); findObserver = null; }
  for (const n of $("log").querySelectorAll("[data-find]")) delete n.dataset.find;
  if (window.CSS && CSS.highlights) { CSS.highlights.delete("piayn-find"); CSS.highlights.delete("piayn-find-current"); }
  if (bar.hidden) return;
  bar.hidden = true;
  backStack.close("find");
  $("find-snip").hidden = true;
  if (refocus) text.focus({ preventScroll: true });
}
function syncFind() {
  const n = find.matches.length, count = find.error ? "" : findCount(find);
  $("find-count").textContent = count;
  $("find-count").title = find.total > n ? t("find.newest", { count: n }) : "";
  $("find-prev").disabled = $("find-next").disabled = n === 0;
  const snip = $("find-snip"), m = find.matches[find.i];
  if (find.error) { snip.className = "find-snip find-error"; snip.replaceChildren(find.error); snip.hidden = false; }
  else if (m) {
    // the snippet is the server's (masked); built from text nodes, the hit in a <mark>
    const s = String(m.snippet || ""), a = Math.max(0, Number(m.from) || 0), b = a + Math.max(0, Number(m.len) || 0);
    snip.className = "find-snip";
    snip.replaceChildren(el("span", "find-who", findWho(m)), s.slice(0, a), el("mark", "", s.slice(a, b)), s.slice(b));
    snip.title = s;
    snip.hidden = false;
  } else snip.hidden = true;
  queueFindPaint();
}
/** Search the open session for the box's text; then show the newest match if it is in the log (`load`: else load it). */
async function runFind(load) {
  clearTimeout(find.timer);
  find.timer = 0;
  const q = $("find-q").value.trim(), sid = current, seq = ++find.seq;
  find.sid = sid;
  if (!q || !sid) { Object.assign(find, { q: "", matches: [], total: 0, i: -1, loading: false, error: "" }); syncFind(); return; }
  find.loading = true; find.error = "";
  syncFind();
  let r;
  try { r = await api(`/api/sessions/${sid}/search?q=${encodeURIComponent(q)}`); } catch (err) {
    if (seq !== find.seq) return;
    Object.assign(find, { q, matches: [], total: 0, i: -1, loading: false, error: t("find.failed", { error: requestErrorText(err.code, err.message, err.params) }) });
    syncFind();
    return;
  }
  if (seq !== find.seq || current !== sid) return; // another search (or session) meanwhile
  Object.assign(find, { q, matches: Array.isArray(r.matches) ? r.matches : [], total: Number(r.total) || 0, i: -1, loading: false, error: "" });
  syncFind();
  if (find.matches.length) await findGo(0, load);
}
/** The log node of a match (one of its entry's items), or undefined while it is not in the log. */
function findNode(m) {
  // a step a long group leaves out (Stage 3.8d, groupCut): the group shows whole first, and stays so (an entry's items
  // may straddle the cut, so this is asked even when some of them are drawn)
  const eid = Number(m.entryId);
  for (const g of $("log").querySelectorAll(".tool-group")) if (g.__item && groupHides(g.__item, groupWhole.has(groupChoiceKey(g)), eid)) showGroupWhole(g, false);
  const cands = [...$("log").querySelectorAll(`[data-eid="${eid}"]`)].map((node) => ({ type: node.dataset.itype, node }));
  return findTarget(cands, m);
}
/** Show match `i`: placed in the log (`load`: loading earlier history until it is there), unfolded, outlined, in view. */
async function findGo(i, load) {
  const m = find.matches[i], sid = current, seq = find.seq;
  if (!m) return;
  find.i = i;
  syncFind();
  let node = findNode(m);
  for (let k = 0; !node && load && k < FIND_PAGES; k++) {
    const live = lastState ? lastState.items : [];
    const oldest = oldestEntryId([...earlier.items, ...live]);
    const more = earlier.items.length ? earlier.hasMore : !!(lastState && lastState.earlier);
    if (oldest === undefined || oldest <= m.entryId || !more) break;
    if (earlier.loading) await new Promise((r) => setTimeout(r, 120));
    else await loadEarlier();
    if (current !== sid || find.seq !== seq || find.i !== i) return; // closed, searched again or moved on meanwhile
    if (!earlier.loading && oldestEntryId([...earlier.items, ...(lastState ? lastState.items : [])]) === oldest) break; // (the load failed)
    node = findNode(m);
  }
  if (!node) {
    // (while typing, a match not in the log yet is not chosen: Enter loads it)
    if (!load) { find.i = -1; syncFind(); } else $("find-count").textContent = t("find.notShown");
    return;
  }
  for (const n of $("log").querySelectorAll("[data-find]")) if (n !== node) delete n.dataset.find;
  node.dataset.find = "1";
  if (node.classList.contains("msg-user")) setUserFold(node, true); // a folded long message (Stage 2.5n)
  // unfold what hides it: its tool-call group (kept open, as a click would), its own card, inner folds holding the hit
  for (let p = node.parentElement; p && p !== $("log"); p = p.parentElement) {
    if (p.classList.contains("tool-group") && !p.classList.contains("open")) { groupChoice.set(groupChoiceKey(p), true); showGroup(p, true); }
  }
  if (node.tagName === "DETAILS" && !node.open) { node.open = true; node.dataset.user = "1"; }
  const needle = findNeedle(find.q);
  // the server searched the whole output, the card shows its last 8000 characters: a hit in the clipped start loads it
  const full = node.querySelector(".tool-body > .tool-full");
  if (full && !findRanges(node.textContent, needle, 1).length) {
    await showFullOutput(full);
    if (current !== sid || find.seq !== seq || find.i !== i || !node.isConnected) return;
  }
  for (const d of node.querySelectorAll("details")) if (!d.open && findRanges(d.textContent, needle, 1).length) d.open = true;
  const smooth = !matchMedia("(prefers-reduced-motion: reduce)").matches;
  node.scrollIntoView({ block: "center", behavior: smooth ? "smooth" : "auto" });
  paintFind();
}
function queueFindPaint() {
  if (findPaintQueued) return;
  findPaintQueued = true;
  requestAnimationFrame(paintFind);
}
/** Mark every hit of the box's text in the log (the outlined item's in the current color); at most FIND_PAINT_MAX. */
function paintFind() {
  findPaintQueued = false;
  if (!(window.CSS && CSS.highlights && typeof Highlight === "function")) return;
  const needle = $("find").hidden ? "" : findNeedle($("find-q").value);
  if (!needle) { CSS.highlights.delete("piayn-find"); CSS.highlights.delete("piayn-find-current"); return; }
  const log = $("log"), cur = log.querySelector("[data-find]"), all = [], mine = [];
  const walk = document.createTreeWalker(log, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n && all.length + mine.length < FIND_PAINT_MAX; n = walk.nextNode()) {
    for (const [a, b] of findRanges(n.data, needle, FIND_PAINT_MAX - all.length - mine.length)) {
      const r = document.createRange();
      r.setStart(n, a); r.setEnd(n, b);
      (cur && cur.contains(n) ? mine : all).push(r);
    }
  }
  CSS.highlights.set("piayn-find", new Highlight(...all));
  CSS.highlights.set("piayn-find-current", new Highlight(...mine));
}
/** Enter / the arrows: a stale result (the box changed) is searched first, then shown; else the next one that way. */
async function findMove(dir) {
  if (find.timer || find.q !== $("find-q").value.trim()) { await runFind(true); return; }
  const i = findStep(find.i, find.matches.length, dir);
  if (i >= 0) await findGo(i, true);
}
$("find-q").addEventListener("input", () => {
  clearTimeout(find.timer);
  find.timer = setTimeout(() => runFind(false), FIND_DEBOUNCE);
  queueFindPaint();
});
$("find").addEventListener("keydown", (e) => {
  // consumed: never also an Esc-Esc stop press, nor the drawer's Esc
  if (e.key === "Escape" && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); e.stopPropagation(); closeFind(true); return; }
  if (e.key === "Enter" && e.target === $("find-q") && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); findMove(e.shiftKey ? -1 : 1); }
});
$("find-prev").onclick = () => findMove(1);
$("find-next").onclick = () => findMove(-1);
$("find-close").onclick = () => closeFind(true);
addEventListener("keydown", (e) => {
  if ((e.key || "").toLowerCase() !== "f" || e.altKey || e.shiftKey || !(isMac ? e.metaKey : e.ctrlKey)) return;
  if ($("app").hidden || $("app").inert || page === "settings" || pk || !current || root.dataset.view !== "chat") return;
  if (document.activeElement === $("find-q")) return; // a second Ctrl+F: the browser's own find
  e.preventDefault();
  openFind();
});

// ---- fork from an answer (Stage 2.3e; adapted from pi-pocket (MIT)). An answer's Fork button opens #fork-menu: "Fork
// from here" and the "Own git worktree" option (starts as the new-session option, ownWorktree; a click toggles it for
// this fork only). POST /api/sessions/:id/fork makes a new session of the same project with this one's history through
// that answer; it opens at once. Keys and closing rules as the session menu (Esc is consumed: no Esc-Esc stop).
let forkWorktree = false;
const forkMenuItems = () => [...$("fork-menu").querySelectorAll('[role="menuitem"], [role="menuitemcheckbox"]')];
function closeForkMenu(refocus) {
  const m = $("fork-menu");
  if (m.hidden) return;
  m.hidden = true;
  backStack.close("fork-menu");
  const btn = m.__btn;
  m.__btn = null;
  removeEventListener("pointerdown", forkMenuOutside, true);
  if (btn) { btn.setAttribute("aria-expanded", "false"); if (refocus && btn.isConnected) btn.focus(); }
}
function forkMenuOutside(e) { const m = $("fork-menu"); if (!m.contains(e.target) && !(m.__btn && m.__btn.contains(e.target))) closeForkMenu(false); }
App.overlay("fork-menu", { close: () => closeForkMenu(false), closeOn: { login: 17, hashchange: 27, settings: 17, "open:menu": 17, "open:overlay": 17, "open:ctx-dialog": 27, "open:launcher": 17, "open:picker": 27, "open:settings": 27 } }); // (Stage 3.4a: right after #session-menu wherever it closes; plus login and hashchange: it sits on the transcript and holds its session)
function openForkMenu(btn, entryId) {
  const m = $("fork-menu");
  if (!m.hidden && m.__btn === btn) { closeForkMenu(true); return; } // the same button again: toggle
  closeForkMenu(false); App.closeOverlays("open:overlay");
  if (!current || typeof entryId !== "number") return;
  forkWorktree = ownWorktree;
  const go = el("button");
  go.type = "button";
  go.setAttribute("role", "menuitem");
  go.dataset.act = "fork";
  go.append(icon("git-fork"), el("span", "", t("fork.here")));
  const wt = worktreeItem(forkWorktree, "fork.worktree", "fork.worktreeHint");
  m.replaceChildren(go, el("div", "menu-sep"), wt);
  m.setAttribute("aria-label", t("fork.menu"));
  m.__btn = btn; m.__sid = current; m.__entry = entryId;
  m.hidden = false;
  backStack.open("fork-menu", () => closeForkMenu(false));
  placeForkMenu(m, btn); // position:fixed under the button, kept inside the viewport
  btn.setAttribute("aria-expanded", "true");
  addEventListener("pointerdown", forkMenuOutside, true);
  go.focus();
}
$("fork-menu").addEventListener("keydown", (e) => menuKeys(e, forkMenuItems(), closeForkMenu));
$("fork-menu").addEventListener("click", (e) => {
  const b = e.target.closest('[role="menuitem"], [role="menuitemcheckbox"]'), m = $("fork-menu");
  if (!b) return;
  if (b.dataset.act === "worktree") { forkWorktree = !forkWorktree; b.setAttribute("aria-checked", String(forkWorktree)); return; }
  if (b.dataset.act === "models") { showResendModels(b); return; }
  const sid = m.__sid, entryId = m.__entry;
  closeForkMenu(false);
  if (!sid) return;
  if (b.dataset.act === "fork") { forkFrom(sid, entryId, forkWorktree); return; }
  // resend (Stage 2.3f): this session's model (same) or the one picked from the list (model)
  const pick = b.dataset.act === "model" ? (modelRows || []).find((x) => modelKey(x.provider, x.id) === b.dataset.key) : undefined;
  if (b.dataset.act === "same" || pick) {
    resendFrom(sid, { entryId, ...(pick ? { model: { provider: pick.provider, modelId: pick.id } } : {}) }, forkWorktree)
      .catch((err) => { if (!loggedOut(err)) notice(() => t("resend.failed", { error: requestErrorText(err.code, err.message, err.params) })); });
  }
});
$("log").addEventListener("scroll", () => closeForkMenu(false), { passive: true });
onViewportResize(() => closeForkMenu(false));
/**
 * Fork session `sid` at its answer `entryId` and open the fork. With the worktree option, a project that cannot have a
 * worktree (400 worktree_unavailable) gets a fork without one instead, and an info notice says why (as postSession).
 */
async function forkFrom(sid, entryId, worktree) {
  const body = (wt) => JSON.stringify(wt ? { entryId, worktree: true } : { entryId });
  let r;
  try {
    try { r = await api(`/api/sessions/${sid}/fork`, { method: "POST", body: body(worktree) }); } catch (err) {
      if (!worktree || err.code !== "worktree_unavailable") throw err;
      notice(() => t("fork.fallback", { error: requestErrorText(err.code, err.message, err.params) }), "info");
      r = await api(`/api/sessions/${sid}/fork`, { method: "POST", body: body(false) });
    }
  } catch (err) {
    if (loggedOut(err)) return;
    notice(() => t("fork.failed", { error: requestErrorText(err.code, err.message, err.params) }));
    return;
  }
  const id = String(r.id), src = knownSessions().find((x) => x.id === sid);
  if (r.projectId) sessionProjects[id] = r.projectId;
  if (r.worktree) sessionWorktrees[id] = r.worktree;
  // no title here: while the source is listed its row names it; once it is not, /state says (title, or gone)
  if (r.forkedFrom) sessionForks[id] = { ...r.forkedFrom };
  setDrawer(false); leaveSettings();
  openSession(r.id, src ? `${sessionTitle(src.title)} (fork)` : undefined);
  if (Array.isArray(r.skipped) && r.skipped.length) notice(() => t("worktree.skipped", { count: r.skipped.length }), "info");
  refreshSessions().catch(() => {});
  return id;
}

// ---- send a message again in a new session (Stage 2.3f; adapted from pi-pocket (MIT) sheets/message.js). A user
// message's Resend button, and Retry on an answer's error / cut-off note (the server resends the message before that
// answer), open #fork-menu with: this model, "Another model…" (expands the model list in place; not while the model is
// pinned), and the "Own git worktree" option. The Edit button opens #ctx-dialog with the text and the same option
// (starting as the new-session one, ownWorktree). POST /api/sessions/:id/resend makes the new session, which opens at once.
function openResendMenu(btn, entryId, retry) {
  const m = $("fork-menu");
  if (!m.hidden && m.__btn === btn) { closeForkMenu(true); return; } // the same button again: toggle
  closeForkMenu(false); App.closeOverlays("open:overlay");
  if (!current || typeof entryId !== "number") return;
  forkWorktree = ownWorktree;
  const c = chipRef();
  const item = (act, ic, label) => {
    const b = el("button");
    b.type = "button";
    b.setAttribute("role", "menuitem");
    b.dataset.act = act;
    b.append(icon(ic), el("span", "", label));
    return b;
  };
  const same = item("same", "rotate-ccw", t(retry ? "resend.sameRetry" : "resend.same", { model: c.ref ? modelRefLabel(c.ref, modelRows) : t("model.unset") }));
  const kids = [same];
  if (!chipRef().pinned) kids.push(item("models", "sparkle", t("resend.other"))); // data-act="models"
  const wt = worktreeItem(forkWorktree, "fork.worktree", "fork.worktreeHint");
  m.replaceChildren(...kids, el("div", "menu-sep"), wt);
  m.setAttribute("aria-label", t(retry ? "resend.retryMenu" : "resend.menu"));
  m.__btn = btn; m.__sid = current; m.__entry = entryId;
  m.hidden = false;
  backStack.open("fork-menu", () => closeForkMenu(false));
  placeForkMenu(m, btn);
  btn.setAttribute("aria-expanded", "true");
  addEventListener("pointerdown", forkMenuOutside, true);
  same.focus();
  loadModels().catch(() => {}); // the list "Another model…" shows (cached 30 s)
}
/** "Another model…": the configured models other than this session's, as menu items in its place (the menu scrolls). */
function showResendModels(b) {
  const m = $("fork-menu"), c = chipRef();
  const fill = () => {
    if (!b.isConnected) return;
    const others = (modelRows || []).filter((x) => !(c.ref && x.provider === c.ref.provider && x.id === c.ref.modelId));
    // favorites (Stage 2.5s) first, server order otherwise
    const fav = new Set(favoritesState), starred = (x) => fav.has(modelKey(x.provider, x.id));
    const rows = [...others.filter(starred), ...others.filter((x) => !starred(x))];
    const items = rows.map((x) => {
      const o = el("button", "rs-model");
      o.type = "button";
      o.setAttribute("role", "menuitem");
      o.dataset.act = "model";
      o.dataset.key = modelKey(x.provider, x.id);
      o.append(el("span", "rs-name", x.name || x.id), el("span", "rs-prov", x.provider));
      return o;
    });
    if (!items.length) { const p = el("p", "rs-empty", t("model.empty")); b.replaceWith(p); return; }
    b.replaceWith(...items);
    items[0].focus();
    placeForkMenu(m, m.__btn);
  };
  if (modelRows) fill(); else loadModels().then(fill, () => {});
}
/** #fork-menu under its button (position:fixed), kept inside the viewport; upwards when there is no room below. */
function placeForkMenu(m, btn) {
  if (btn) placeUnder(m, btn.getBoundingClientRect(), "left");
}
/**
 * POST /resend for session `sid` (body: entryId, text?, model?) and open the new session; one requestId per action (a
 * repeated request finds its fork). With the worktree option, a project that cannot have a worktree (400
 * worktree_unavailable) gets a session without one, and an info notice says why (as forkFrom). Errors are thrown.
 */
async function resendFrom(sid, body, worktree) {
  const requestId = `resend:${uuid()}`;
  const post = (wt) => api(`/api/sessions/${sid}/resend`, { method: "POST", body: JSON.stringify({ ...body, requestId, ...(wt ? { worktree: true } : {}) }) });
  let r;
  try { r = await post(worktree); } catch (err) {
    if (!worktree || err.code !== "worktree_unavailable") throw err;
    notice(() => t("resend.fallback", { error: requestErrorText(err.code, err.message, err.params) }), "info");
    r = await post(false);
  }
  const id = String(r.id);
  if (r.projectId) sessionProjects[id] = r.projectId;
  if (r.worktree) sessionWorktrees[id] = r.worktree;
  if (r.forkedFrom) sessionForks[id] = { ...r.forkedFrom };
  setDrawer(false); leaveSettings();
  openSession(id);
  if (Array.isArray(r.skipped) && r.skipped.length) notice(() => t("worktree.skipped", { count: r.skipped.length }), "info");
  else notice(() => t("resend.opened"), "info");
  refreshSessions().catch(() => {});
  return id;
}
/**
 * Edit: the message's text in #ctx-dialog; its send makes the new session with the edited text (resendFrom). The
 * dialog's option is "Own git worktree" for this edit (starts as the new-session option, ownWorktree, as the menus).
 */
function editAndResend(sid, entryId, text) {
  if (!sid || typeof entryId !== "number") return;
  openCtxDialog({
    title: () => t("resend.editTitle"),
    lead: () => [["", t("resend.editLead")]],
    label: () => t("resend.edit"),
    ok: () => t("resend.editSend"),
    max: 200000, text: text || "",
    option: { label: () => t("fork.worktree"), hint: () => t("fork.worktreeHint"), checked: ownWorktree },
    submit: async (value, worktree) => {
      try { await resendFrom(sid, { entryId, text: value }, worktree); } catch (err) { return cxFailed(err); }
    },
  });
}
/**
 * The lineage of a fork whose source is in no list (deleted since, or older than the lists): /state says. One request
 * at a time per fork; a failed one is asked again on the next sync. Its answer is `asked`: final for an unlisted source.
 */
const lineageAsked = new Set();
function lookupLineage(id) {
  if (lineageAsked.has(id)) return;
  lineageAsked.add(id);
  api(`/api/sessions/${id}/state`).then((r) => {
    lineageAsked.delete(id);
    if (r && r.forkedFrom) sessionForks[id] = { ...r.forkedFrom, asked: true };
    if (current === id) syncForked();
  }, () => { lineageAsked.delete(id); });
}
/**
 * The line above the transcript of a fork: "Forked from “<title>”", a link to the source (#<id>), or "Forked from a
 * deleted session". From the row (or sessionForks: the fork's POST answer, /state); the title from the source's row.
 */
function syncForked(state) {
  const box = $("forked"), id = current;
  // a /state answer given while the source was listed says nothing of a later delete (the source leaving the lists)
  if (id && state && state.forkedFrom) sessionForks[id] = { ...state.forkedFrom, asked: !knownSessions().some((x) => x.id === state.forkedFrom.sessionId) };
  const row = id ? knownSessions().find((x) => x.id === id) : undefined;
  const f = id ? (row && row.forkedFrom) || sessionForks[id] : null;
  if (!f || !f.sessionId) { if (!box.hidden) { box.hidden = true; box.replaceChildren(); box.__sig = ""; } return; }
  const cached = sessionForks[id] && sessionForks[id].sessionId === f.sessionId ? sessionForks[id] : null;
  const src = knownSessions().find((x) => x.id === f.sessionId);
  if (!src && !(cached && (cached.asked || cached.gone))) lookupLineage(id);
  const gone = !src && !!(cached && cached.gone);
  const title = src ? sessionTitle(src.title) : cached && typeof cached.title === "string" ? sessionTitle(cached.title) : `#${f.sessionId}`;
  const sig = I18N.locale() + JSON.stringify([id, f.sessionId, title, gone]);
  if (box.__sig === sig && !box.hidden) return;
  box.__sig = sig;
  const line = el("div", "forked-line");
  line.append(icon("git-fork"));
  if (gone) line.append(el("span", "", t("fork.fromGone")));
  else {
    const a = el("a", "forked-link", t("fork.from", { title }));
    a.href = `#${f.sessionId}`;
    line.append(a);
  }
  box.replaceChildren(line);
  box.hidden = false;
}
App.on("state", syncForked, 20);
App.on("sessionOpen", () => syncForked(), 130); // (the new session's line, or none, until its state arrives)
App.on("sessionClose", () => syncForked(), 100);
// cached: a state kept on the device (Stage 4.3d, app.d/device-cache.js): only the log shows it, nothing follows it
function render(state, cached) {
  queuedCount = state.items.filter((i) => i.queued && i.mode !== "write").length;
  // The "thinking" row goes before the queued bubbles (they wait for the work it stands for). summarize always puts
  // queued items last, so splitting at the first one is exact.
  const qi = state.items.findIndex((i) => i.queued);
  const done = qi < 0 ? state.items : state.items.slice(0, qi);
  // a thinking item carries whether it shows open (part of its signature: it folds when the answer starts)
  const items = state.items.map((it, i) => (it.type === "thinking" ? { ...it, open: thinkingOpen(state.items, i) } : it)), keys = itemKeys(state.items);
  compacting = !!state.compacting; // (before the working row is filled: it says "Compacting context…")
  const showWorking = working(state);
  liveActive = progressShown(done);
  // the row's start: the server's (the run task's start), else when this tab first saw the row
  if (!showWorking) liveSeen = undefined;
  else liveSeen ??= Date.now();
  // the clock once per arriving state: a re-render of the same state (a locale switch) keeps it, since its live.now is
  // only the server's time when the state arrived
  if (state !== liveFor) { liveFor = state; liveNow = liveClock(state.live, Date.now(), liveSeen); }
  // its signature: what the row shows apart from the ticking seconds (the tick refills those)
  if (showWorking) { items.splice(done.length, 0, { type: "working", compacting, active: liveActive, retry: state.live?.retry ?? null, startedAt: state.live?.startedAt ?? null }); keys.splice(done.length, 0, "working"); }
  // the locale is part of every signature: after a language switch each node is refilled in place (open cards stay open).
  // So is the local day: message times say "8:05" today and "yesterday at 8:05" after midnight (syncDayTimer).
  const loc = I18N.locale() + new Date().toDateString();
  // tool calls in a row fold under one line (Stage 2.5h): the group keeps its members' keys for its own body
  const shown = groupItems(items, keys);
  reconcile($("col"), shown.keys, shown.items, shown.items.map((it) => loc + JSON.stringify(it)), makeItem, fillItem);
  if (cached) return;
  // the rest of the page follows the state: each feature registers its part next to its own code (App.on("state", ...))
  App.emit("state", state);
}
// the log's view: the empty state when there is nothing to show (no item, no working row)
App.on("state", (state) => setView(!state.items.length && !working(state)), 50);
/** busy and the top bar's status word follow the state. */
function syncBusy(state) {
  busy = !!state.busy;
  // (compacting is set in render) a manual compaction of an idle session is not busy; Stop still shows (syncComposer)
  if (!busy) hideEscHint();
  if (!busy) setInterrupt(false); // an unused Interrupt is for the run it was chosen in (Stage 3.8b)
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

// ---- composer: autosizing textarea; Enter sends, Shift+Enter is a new line (IME composition never sends)
const text = $("text");
function autosize() { text.style.height = "auto"; text.style.height = `${Math.min(text.scrollHeight, 200)}px`; }
function syncComposer() {
  const atts = draft();
  const pending = atts.some((a) => a.status === "reading" || a.status === "uploading"), failed = atts.some((a) => a.status === "error");
  const has = text.value.trim() !== "" || atts.some((a) => a.status === "done");
  $("send").disabled = sending || !has || pending || failed || !providerReady;
  // (Stage 4.6b, D213; after pi-pocket (MIT) a02496d0) a message on its way: the box dims and holds still (read-only:
  // its text stays until the server took it, and stays to edit when refused); the files going with it dim and take no
  // clicks; a file pasted or dropped meanwhile does not dim (it stays for the next message)
  const hold = !!sendHold && sendHold.sid === current;
  if (text.readOnly !== hold) text.readOnly = hold;
  $("form").toggleAttribute("data-sending", hold);
  if (hold) $("form").setAttribute("aria-busy", "true"); else $("form").removeAttribute("aria-busy");
  for (const a of atts) if (a.li) a.li.toggleAttribute("data-going", hold && sendHold.going.has(a.key));
  const blocked = providerReady ? "" : blockText();
  $("send").hidden = busy && !has && !pending && !failed; // while the agent works an empty composer shows Stop instead of Send
  $("attach").disabled = !providerReady;
  const sendLabel = !providerReady ? blocked : pending ? t("send.waitUpload") : failed ? t("send.fixFailed") : t("send");
  if ($("send").title !== sendLabel) $("send").title = sendLabel;
  if ($("send").getAttribute("aria-label") !== t("send")) $("send").setAttribute("aria-label", t("send"));
  $("stop").hidden = !(busy || compacting); // Stop also cancels a compaction (stop)
  // Stop holds every queued message for the person to send (Stage 5.0d, app.d/held.js): say so while there are some.
  const stopLabel = t(queuedCount ? "stop.withQueue" : "stop");
  if ($("stop").title !== stopLabel) { $("stop").title = stopLabel; $("stop").setAttribute("aria-label", stopLabel); }
  $("queue-row").hidden = !busy && queuedCount === 0; // (Stage 5.6g: the bar shows while a row of it does, app.css)
  $("queue-count").textContent = queuedCount ? t("queue.count", { count: queuedCount }) : "";
  $("withdraw-all").hidden = queuedCount === 0;
  $("paste-hint").hidden = !hasPastes(text.value, pastesOf(current)); // Stage 2.5n
  text.placeholder = !providerReady ? blocked : busy ? t(sendInterrupt ? "composer.busyInterrupt" : busyMode === "steer" ? "composer.busySteer" : "composer.busyFollowUp") : t("composer.placeholder");
  // Interrupt: only while the agent works; the queue stays behind its message (Stage 5.0a; its title says so while there is one)
  const ib = $("queue-bar").querySelector('[data-mode="interrupt"]'), it = t(queuedCount ? "queue.interruptTitleQueue" : "queue.interruptTitle");
  ib.hidden = !busy;
  if (ib.title !== it) ib.title = it;
}
App.on("state", syncComposer, 180);
App.on("relocalize", syncComposer, 110);
// steer / follow-up: Enter sends in the selected mode (no extra key chord: Tab is focus navigation, Alt/Ctrl+Enter
// collide with IMEs and OS shortcuts). Remembered across reloads; the default "steer" is the old behavior.
function setBusyMode(m) {
  if (m === "interrupt") { setInterrupt(!sendInterrupt); return; } // (a second press puts it back)
  busyMode = m;
  sendInterrupt = false;
  try { localStorage.setItem("piayn-busy-mode", m); } catch {}
  syncModeButtons();
  syncSettingsGeneral();
}
/** Interrupt on or off (Stage 3.8b): busyMode, the remembered choice, stays as it is. */
function setInterrupt(on) {
  if (sendInterrupt === on) return;
  sendInterrupt = on;
  syncModeButtons();
}
function syncModeButtons() {
  const m = sendMode();
  for (const b of $("queue-bar").querySelectorAll(".seg-btn")) b.setAttribute("aria-pressed", String(b.dataset.mode === m));
  syncComposer();
}
/** What a message sent now does while the agent works (POST /messages whenBusy). */
function sendMode() { return sendInterrupt ? "interrupt" : busyMode; }
for (const b of $("queue-bar").querySelectorAll(".seg-btn")) b.onclick = () => { setBusyMode(b.dataset.mode); if (!mobile.matches) text.focus(); };
setBusyMode(busyMode);
/** The notice line above the composer: an error (red) by default, kind "info" for a neutral note. */
// msg may be a function returning the text (what callers pass): relocalize() calls it again after a language switch.
// action {label: () => text, run}: a link button after the text (the expired sign-in's "Open Providers", Stage 2.5l).
let noticeMsg = "", noticeKind, noticeAction = null;
/** notice("") for a send or a command: an expired sign-in's notice stays while its provider is still marked. */
function clearNotice() { if (noticeAction !== signInAction || !signInMarks.has(signInNoticeFor)) notice(""); }
function notice(msg, kind, action) {
  noticeMsg = msg || ""; noticeKind = kind; noticeAction = msg && action ? action : null;
  const shown = typeof msg === "function" ? msg() : msg || "";
  $("notice").textContent = shown; $("notice").hidden = !shown; $("notice").classList.toggle("info", kind === "info");
  if (shown && noticeAction) {
    const b = el("button", "link-btn notice-act", noticeAction.label());
    b.type = "button";
    b.onclick = () => { const run = noticeAction && noticeAction.run; notice(""); if (run) run(); };
    $("notice").append(" ", b);
  }
}
App.on("relocalize", () => { if (noticeMsg) notice(noticeMsg, noticeKind, noticeAction); }, 270); // shown once: re-rendered from its text function
// (browsing ends before the popups are updated: a recalled "/name" being edited offers commands again)
text.addEventListener("input", () => { autosize(); syncComposer(); browsing = null; updateMention(); scheduleDraft(); });
// (Stage 4.9d, D248) words edited: a request id kept for a send whose answer was lost ends (lib.d sendIdDrop)
text.addEventListener("input", () => { if (current) window.PiaynLib.sendIdDrop(store(), current); });
text.onkeydown = (e) => {
  if (commandKey(e)) return;
  if (mentionKey(e)) return;
  if (historyKey(e)) return;
  // (Stage 4.8j, D245) Enter is a new line; ⌘/Ctrl+Enter sends, with Shift the other way (Stage 4.1l); a touch screen
  // sends only with the button (lib.d/send-other.js sendKey)
  const send = window.PiaynLib.sendKey(e, { mac: isMac, touch: coarse.matches });
  if (send) { e.preventDefault(); sendOther = send === "other"; e.target.form.requestSubmit(); }
};

// ---- @ file mentions (Stage 2.4c): typing @ in the composer suggests the open session's files (its worktree or project
// folder, GET /api/sessions/:id/files, src/files.ts); lib.js matches the list as people type (prepareFiles,
// suggestFiles), so suggestions never wait on the network. ↑/↓ move, Enter/Tab pick, Esc closes (until that @ is
// gone); a tap or click picks (a click, so a finger can scroll the list). A pick puts @path into the text (quoted with spaces); a folder keeps the popup on its
// files. The list is fetched once per session and checked again (?since=) when a new mention starts after a few
// seconds; only the open session's list is kept. No session open (the empty state): no popup, there is no folder yet.
const FILES_RECHECK_MS = 5000;
const fileLists = new Map(); // session id -> { list (prepareFiles), version, truncated, at, loading, failed } (the open session's only)
let mentionClosedAt = null; // the start of the mention Esc closed: it stays closed while it is typed on
function loadFileList(sid) {
  const have = fileLists.get(sid);
  if (have && (have.loading || Date.now() - have.at < FILES_RECHECK_MS)) return;
  const entry = have || { list: null, version: null, truncated: false, at: 0, loading: false, failed: false };
  entry.loading = true;
  fileLists.set(sid, entry);
  const since = entry.version ? `?since=${encodeURIComponent(entry.version)}` : "";
  api(`/api/sessions/${sid}/files${since}`).then((r) => {
    if (!r.same) Object.assign(entry, { list: prepareFiles(Array.isArray(r.files) ? r.files : []), version: r.version || null, truncated: !!r.truncated });
    entry.failed = false;
  }, () => { entry.failed = !entry.list; }).finally(() => {
    entry.loading = false; entry.at = Date.now();
    if (mention && mention.sid === sid) updateMention();
  });
}
function closeMention() {
  if (!mention && $("mention").hidden) return;
  mention = null;
  $("mention").hidden = true;
  $("mention").replaceChildren();
  text.setAttribute("aria-expanded", "false");
  text.removeAttribute("aria-activedescendant");
}
App.on("sessionOpen", closeMention, 10); // another session's files
App.on("sessionOpen", (id) => { for (const sid of fileLists.keys()) if (sid !== id) fileLists.delete(sid); }, 30); // only the open session's list stays (a big list costs memory)
/** Shows (or hides) the popup for the @path at the caret. */
function updateMention() {
  if (updateCommands()) return; // "/name" being typed: the command popup instead (Stage 2.5d)
  const m = current && text.selectionStart === text.selectionEnd ? mentionAt(text.value, text.selectionStart) : null;
  if (!m) mentionClosedAt = null;
  if (!m || m.start === mentionClosedAt) { closeMention(); return; }
  const sid = current, fresh = !mention || mention.sid !== sid || mention.m.start !== m.start;
  if (fresh) loadFileList(sid); // a new mention checks the list again (in the background)
  const entry = fileLists.get(sid);
  const files = entry && entry.list ? suggestFiles(entry.list, m.query) : [];
  // (Stage 3.9l) a feature's items above the files: agent definitions
  const extra = (() => { try { const x = App.first("mentionItems", { sid, m }); return Array.isArray(x) ? x : []; } catch { return []; } })();
  const items = extra.length ? [...extra, ...files] : files;
  const same = mention && !fresh && mention.m.query === m.query && mention.files === files && mention.extra === extra;
  mention = { sid, m, items, files, extra, pick: same ? Math.min(mention.pick, Math.max(0, items.length - 1)) : 0 };
  renderMention(entry);
}
function renderMention(entry) {
  const box = $("mention");
  const rows = mention.items.map((it, i) => {
    const o = el("div", "mn-opt");
    o.id = `mn-${i}`;
    o.setAttribute("role", "option");
    o.setAttribute("aria-selected", String(i === mention.pick));
    o.dataset.i = String(i);
    if (it.fill) { it.fill(o); return o; } // (a feature's item, Stage 3.9l)
    o.append(icon(it.dir ? "folder" : "file", "mn-icon"));
    const name = el("span", "mn-name");
    name.append(markedText(document, it.dir ? `${it.name}/` : it.name, it.nameHits));
    o.append(name);
    if (it.parent) { const p = el("span", "mn-parent"); p.append(markedText(document, it.parent, it.parentHits)); o.append(p); }
    return o;
  });
  const note = (key) => el("p", "mn-note", t(key));
  const nx = mention.extra ? mention.extra.length : 0;
  if (nx) { // (Stage 3.9l) the feature's group, then the files' under their own head
    rows.splice(nx, 0, el("div", "cmd-head", t("mention.files")));
    rows.unshift(el("div", "cmd-head", mention.extra[0].label));
    if (rows.length === nx + 2 && entry && entry.list) rows.pop(); // (no file matches: no empty head)
  } else if (!rows.length) rows.push(!entry || (entry.loading && !entry.list) ? note("mention.loading") : entry.failed ? note("mention.failed") : note("mention.none"));
  else if (entry && entry.truncated) rows.push(note("mention.truncated"));
  box.replaceChildren(...rows);
  box.hidden = false;
  text.setAttribute("aria-expanded", "true");
  if (mention.items.length) {
    text.setAttribute("aria-activedescendant", `mn-${mention.pick}`);
    const on = box.querySelector(`#mn-${mention.pick}`);
    if (on && on.scrollIntoView) on.scrollIntoView({ block: "nearest" });
  } else text.removeAttribute("aria-activedescendant");
}
App.on("relocalize", () => { if (mention) renderMention(fileLists.get(mention.sid)); }, 240); // the @ popup's notes
function pickMention(i) {
  const it = mention && mention.items[i];
  if (!it) return;
  // (a feature's item, Stage 3.9l: its own words in place of the @, then one space)
  const r = it.written ? { text: `${text.value.slice(0, mention.m.start)}${it.written} ${text.value.slice(mention.m.end).replace(/^[ \t]+/, "")}`, caret: mention.m.start + it.written.length + 1 } : insertMention(text.value, mention.m, it);
  text.value = r.text;
  text.focus();
  text.setSelectionRange(r.caret, r.caret);
  autosize(); syncComposer();
  closeMention();
  updateMention(); // a folder: its own files show next
}
/** The composer's keys while the popup shows: true when the key was the popup's. */
function mentionKey(e) {
  if (!mention || $("mention").hidden || e.isComposing || e.keyCode === 229 || e.altKey || e.ctrlKey || e.metaKey) return false;
  const n = mention.items.length;
  if (e.key === "Escape") { e.preventDefault(); mentionClosedAt = mention.m.start; closeMention(); return true; }
  if (!n) return false;
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    mention.pick = (mention.pick + (e.key === "ArrowDown" ? 1 : n - 1)) % n;
    renderMention(fileLists.get(mention.sid));
    return true;
  }
  if ((e.key === "Enter" && !e.shiftKey) || (e.key === "Tab" && !e.shiftKey)) { e.preventDefault(); pickMention(mention.pick); return true; }
  return false;
}
// the caret moved without typing (a click, Home/End, PageUp/PageDown, the arrow keys the popup did not take: ↑/↓ over
// an empty popup move to another line)
const CARET_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"]);
text.addEventListener("click", updateMention);
text.addEventListener("keyup", (e) => { if (CARET_KEYS.has(e.key)) updateMention(); });
text.addEventListener("blur", () => setTimeout(() => { if (document.activeElement !== text) { closeMention(); closeCommands(); } }, 0));
// mousedown only keeps the focus in the text field (and a phone its keyboard); the pick waits for the click, which a
// browser does not fire after a finger scrolled the list (adapted from pi-pocket (MIT) composer.js: mousedown + click)
$("mention").addEventListener("mousedown", (e) => e.preventDefault());
$("mention").addEventListener("click", (e) => {
  const o = e.target.closest && e.target.closest(".mn-opt");
  if (o) pickMention(Number(o.dataset.i));
});
// focusing the composer of a session gets its list ready before the first @
// (Stage 3.9g: not for a project that cannot be used now — its host down, its folder gone: the server refuses with 409,
// a console error in the background; a mention typed there still asks)
text.addEventListener("focus", () => { if (current && !fileLists.has(current) && (projectById(currentProjectId()) || {}).available !== false) loadFileList(current); });

// ---- slash commands (Stage 2.5d): typing "/" at the start of the composer offers the app's commands (lib.js COMMANDS,
// filtered as the name is typed: suggestCommands). ↑/↓ move, Tab completes, Enter picks (or runs the name typed out),
// Esc closes (until the text changes); a tap or click picks. A command that takes an argument goes into the box as
// "/name " for it; one without runs at once. On send, a known "/name [arg]" (parseCommand) runs here instead of going
// to the model, and its text leaves the box once it worked (attachments stay; it is not kept in the ↑ history: it is
// not a message). Commands map to the features already there: the context dialogs' requests, the model menu, Stop,
// the Changes view, export. Not while ↑/↓ shows a recalled text. Adapted from pi-pocket (MIT) composer.js / commands.js.
// The session's prompt templates and skills (Stage 2.5e: GET /commands, lib.js serverCommands) follow the built-in ones;
// picking one fills "/name " (they all take text), and sending it goes to the server, which expands it. With no
// session open, the project a first message would go to (newTarget) has its own list: that message creates the session.
let cmdClosedFor = null; // the text Esc closed the popup on: it stays closed while the text is the same
const cmdLists = new Map(); // "s:<session id>" / "p:<project id>" -> { at, list (serverCommands), loading }
const CMD_LIST_MS = 30000; // a list is fetched again after this (someone may be writing a template)
/** Where the popup's templates and skills come from now: the open session's, else the new-session project's (or none). */
function commandSource() {
  if (current) return { key: `s:${current}`, url: `/api/sessions/${current}/commands` };
  const pid = newTarget();
  return pid ? { key: `p:${pid}`, url: `/api/projects/${encodeURIComponent(pid)}/commands` } : null;
}
/** Fetches the templates and skills of `src` unless a fresh list is here; the popup is redrawn when they arrive. */
function loadCommands(src) {
  if (!src) return;
  const had = cmdLists.get(src.key);
  if (had && (had.loading || Date.now() - had.at < CMD_LIST_MS)) return;
  cmdLists.set(src.key, { at: Date.now(), list: had ? had.list : [], loading: true });
  api(src.url).then((r) => {
    cmdLists.set(src.key, { at: Date.now(), list: serverCommands(r && r.commands), loading: false });
    // (also when "/rev" matched no built-in and the popup is closed: the list may have it)
    const now = commandSource();
    if (now && now.key === src.key && commandQuery(text.value) !== null) updateCommands();
  }, () => { cmdLists.set(src.key, { at: Date.now(), list: had ? had.list : [], loading: false }); });
}
/** The commands the popup offers now: the built-in ones (those needing a session only with one), then the templates and skills. */
function availableCommands() {
  if (cmdAll) return COMMANDS;
  const src = commandSource(), extra = (src && (cmdLists.get(src.key) || {}).list) || [];
  return [...(current ? COMMANDS : COMMANDS.filter((c) => !c.session)), ...extra];
}
let cmdAll = false; // /help with no session open: the popup lists every command, those needing a session marked off
function closeCommands() {
  if (!cmdPop && $("cmd").hidden) return;
  cmdPop = null;
  $("cmd").hidden = true;
  $("cmd").replaceChildren();
  text.setAttribute("aria-controls", "mention");
  if ($("mention").hidden) { text.setAttribute("aria-expanded", "false"); text.removeAttribute("aria-activedescendant"); }
}
App.on("sessionOpen", closeCommands, 20); // (the commands offered depend on a session being open)
/** Shows (or hides) the popup for a "/name" being typed: true while it shows (the @ popup then stays closed). */
function updateCommands() {
  const q = browsing || text.selectionStart !== text.selectionEnd ? null : commandQuery(text.value);
  // (Stage 3.6h) "/thinking <level>" being typed in a session: the open model's levels (or models that have them)
  const ta = q === null && current && !browsing && text.selectionStart === text.selectionEnd ? thinkingArgQuery(text.value) : null;
  if (ta !== null) {
    if (text.value === cmdClosedFor) { closeCommands(); return false; }
    cmdClosedFor = null;
    return showThinkingArgs(ta);
  }
  if (q === null || text.value !== cmdClosedFor) cmdClosedFor = null;
  if (q === null || current) cmdAll = false;
  if (q !== null) loadCommands(commandSource());
  const items = q === null || cmdClosedFor !== null ? [] : suggestCommands(q, availableCommands());
  if (!items.length) { closeCommands(); return false; }
  cmdPop = { q, items, pick: cmdPop && cmdPop.q === q ? Math.min(cmdPop.pick, items.length - 1) : 0 };
  closeMention();
  renderCommands();
  return true;
}
/**
 * "/thinking " and a level being typed (Stage 3.6h, D129): the popup lists the levels the chip's model takes (its head
 * names the model; each level's id, label, what it does, the current one marked), filtered by what is typed. A model
 * without levels: why, and the models that have them (starred first; picking one fills "/model provider/id"). A pinned
 * model: only why. The model list is loaded first when it is not here yet.
 */
function showThinkingArgs(partial) {
  if (!modelRows) {
    loadModels().then(() => { if (thinkingArgQuery(text.value) !== null) updateCommands(); }, () => {});
    closeCommands();
    return false;
  }
  const c = chipRef(), m = findModel(c.ref), model = c.ref ? modelRefLabel(c.ref, modelRows) : t("model.unset");
  const levels = m && m.reasoning && Array.isArray(m.thinkingLevels) ? m.thinkingLevels : [];
  const hint = (lv) => { const k = `think.hint.${lv}`, v = t(k); return v === k ? "" : v; };
  let items = [], note = null;
  if (c.pinned) note = { text: t("cmd.modelPinned") };
  else if (levels.length > 1) {
    const now = c.level || "off";
    items = thinkingOptions(levels, partial).map((lv) => ({ fill: `/thinking ${lv}`, name: lv, label: "", desc: hint(lv), now: lv === now })); // (the id is its name: 3.6k)
  } else {
    note = { text: t("cmd.noThinking", { model }), sub: t("think.pickModel") };
    items = reasoningModels(modelRows, favoritesState).map((x) => ({
      fill: `/model ${x.provider}/${x.id}`, name: "/model", label: modelRefLabel({ provider: x.provider, modelId: x.id }, modelRows), desc: x.thinkingLevels.map(thinkingLabel).join(" · "), now: false,
    }));
    if (items.length) note.group = t("think.reasoningModels");
  }
  const key = text.value, again = cmdPop && cmdPop.arg && cmdPop.key === key;
  const pick = again ? Math.min(cmdPop.pick, Math.max(0, items.length - 1)) : Math.max(0, items.findIndex((x) => x.now));
  cmdPop = { arg: { head: t("think.listHead", { model }), note }, items, pick, key };
  closeMention();
  renderCommands();
  return true;
}
function renderThinkingArgs(box) {
  const { head, note } = cmdPop.arg, kids = [el("div", "cmd-head", head)];
  if (note) {
    const n = el("div", "cmd-note"), txt = el("div", "cmd-note-text");
    txt.append(el("span", null, note.text));
    if (note.sub) txt.append(el("span", "cmd-note-sub", note.sub));
    n.append(icon("alert"), txt);
    kids.push(n);
    if (note.group) kids.push(el("div", "cmd-head", note.group));
  }
  cmdPop.items.forEach((it, i) => {
    const o = el("div", "mn-opt cmd-opt cmd-arg");
    o.id = `cm-${i}`;
    o.setAttribute("role", "option");
    o.setAttribute("aria-selected", String(i === cmdPop.pick));
    o.dataset.i = String(i);
    o.append(el("span", it.now ? "cmd-name now" : "cmd-name", it.name));
    if (it.label) o.append(el("span", "cmd-level", it.label));
    if (it.desc) o.append(el("span", "cmd-desc", it.desc));
    if (it.now) o.append(el("span", "cmd-now", t("think.now")), icon("check", "cmd-check"));
    kids.push(o);
  });
  box.replaceChildren(...kids);
}
function renderCommands() {
  const box = $("cmd");
  if (cmdPop.arg) renderThinkingArgs(box);
  else box.replaceChildren(...cmdPop.items.map((c, i) => {
    const off = c.session && !current; // (listed by /help only) picking it says it needs a session
    const o = el("div", off ? "mn-opt cmd-opt cmd-off" : "mn-opt cmd-opt");
    if (off) o.setAttribute("aria-disabled", "true");
    o.id = `cm-${i}`;
    o.setAttribute("role", "option");
    o.setAttribute("aria-selected", String(i === cmdPop.pick));
    o.dataset.i = String(i);
    const name = el("span", "cmd-name");
    name.append(markedText(document, `/${c.name}`, c.hits.map((h) => h + 1)));
    o.append(name);
    if (c.server) {
      // a template / skill: its own hint and description (the file's), and what it is
      const hint = c.argumentHint || (c.kind === "skill" ? t("cmd.skillArgs") : "");
      if (hint) o.append(el("span", "cmd-args", hint));
      o.append(el("span", "cmd-kind", t(c.kind === "skill" ? "cmd.kindSkill" : "cmd.kindTemplate")));
      if (c.description) o.append(el("span", "cmd-desc", c.description));
    } else {
      if (c.args) o.append(el("span", "cmd-args", t(`cmd.${c.name}.args`)));
      o.append(el("span", "cmd-desc", t(`cmd.${c.name}`)));
    }
    return o;
  }));
  box.hidden = false;
  text.setAttribute("aria-controls", "cmd");
  text.setAttribute("aria-expanded", "true");
  if (cmdPop.items.length) text.setAttribute("aria-activedescendant", `cm-${cmdPop.pick}`); else text.removeAttribute("aria-activedescendant");
  const on = box.querySelector(`#cm-${cmdPop.pick}`);
  if (on && on.scrollIntoView) on.scrollIntoView({ block: "nearest" });
}
App.on("relocalize", () => { if (cmdPop) renderCommands(); }, 250); // the / popup's descriptions
/** Puts "/name" (and a space for its argument) into the box. */
function fillCommand(c) {
  text.value = commandText(c);
  text.focus();
  text.setSelectionRange(text.value.length, text.value.length);
  autosize(); syncComposer(); scheduleDraft();
  updateCommands();
}
/** A picked "/thinking" list entry (Stage 3.6h): its text goes into the box; `run` sends it (the command runs). */
function chooseArg(it, run) {
  if (!it) return;
  text.value = it.fill;
  text.focus();
  text.setSelectionRange(text.value.length, text.value.length);
  autosize(); syncComposer(); scheduleDraft();
  if (run) { closeCommands(); $("form").requestSubmit(); } else updateCommands();
}
/** A picked command: one that takes an argument waits for it, the others run at once (through the form's submit). */
function chooseCommand(c) {
  if (!c) return;
  if (c.session && !current) { notice(() => t("cmd.needSession", { name: c.name }), "info"); return; }
  fillCommand(c);
  if (!c.args) { closeCommands(); $("form").requestSubmit(); }
}
/** The composer's keys while the popup shows: true when the key was the popup's. */
function commandKey(e) {
  if (!cmdPop || $("cmd").hidden || e.isComposing || e.keyCode === 229 || e.altKey || e.ctrlKey || e.metaKey) return false;
  const n = cmdPop.items.length, c = cmdPop.items[cmdPop.pick];
  if (e.key === "Escape") { e.preventDefault(); cmdClosedFor = text.value; closeCommands(); return true; }
  if (!n) return false; // (a "/thinking" note with nothing to pick: Enter sends as typed)
  if (cmdPop.arg && (e.key === "Tab" || e.key === "Enter") && !e.shiftKey) {
    if (e.key === "Enter" && text.value.trim() === c.fill) return false; // typed out: sent as typed
    e.preventDefault(); chooseArg(c, e.key === "Enter"); return true;
  }
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    cmdPop.pick = (cmdPop.pick + (e.key === "ArrowDown" ? 1 : n - 1)) % n;
    renderCommands();
    return true;
  }
  if (e.key === "Tab" && !e.shiftKey) { e.preventDefault(); fillCommand(c); return true; }
  // Enter picks, unless the picked name is typed out already: then it is sent as typed (and runs)
  if (e.key === "Enter" && !e.shiftKey && !commandTyped(text.value, c)) { e.preventDefault(); chooseCommand(c); return true; }
  return false;
}
// mousedown keeps the focus (and a phone its keyboard); the pick waits for the click, as in the @ popup
$("cmd").addEventListener("mousedown", (e) => e.preventDefault());
$("cmd").addEventListener("click", (e) => {
  const o = e.target.closest && e.target.closest(".cmd-opt");
  if (o && cmdPop) { const it = cmdPop.items[Number(o.dataset.i)]; if (cmdPop.arg) chooseArg(it, true); else chooseCommand(it); }
});
/** POST the open session's model choice (body as the model menu's) and keep its answer. */
async function commandModel(sid, body) {
  const r = await api(`/api/sessions/${sid}/model`, { method: "POST", body: JSON.stringify(body) });
  if (sid === current) { sessionGen++; sessionInfo = { sid, ...r }; }
  syncReady();
  return r;
}
/** Opens the model menu (when closed) on the composer's model chip, with its search set to `q` when it shows one. */
function commandModelMenu(q) {
  if ($("model-menu").hidden) openModelMenu();
  if (q && !$("model-search").hidden) { $("model-q").value = q; renderModelMenu(); }
}
/** A request that failed (the error text function the context dialogs' requests return) as a thrown error. */
async function orThrow(p) { const why = await p; if (why) throw Object.assign(new Error("failed"), { why }); }
/**
 * What each command does (Stage 3.2b: App.command registrations, lib.js commandRegistry; COMMAND_RUN before), with its
 * argument ("" for none) and the open session's id. It returns nothing when done, a function giving the text of why it
 * did nothing (an info notice; the text stays in the box), or throws when a request failed (its `why` text, else the
 * request's error). A feature's command registers its runner next to its own code (an app.d fragment too).
 */
App.command("compact", (arg, sid) => orThrow(runCompact(sid, arg)));
App.command("reset", (arg, sid) => orThrow(runReset(sid, arg)));
App.command("instructions", (arg, sid) => editInstructions(sid));
App.command("model", async (arg, sid) => {
  if (!arg) { commandModelMenu(""); return; }
  if (chipRef().pinned) return () => t("cmd.modelPinned");
  if (arg.toLowerCase() === "default") { await commandModel(sid, { follow: true }); notice(() => t("cmd.modelFollow"), "info"); return; }
  const rows = await loadModels();
  const c = chipRef(), found = matchModels(rows, arg, c.ref && c.ref.provider);
  if (!found.length) return () => t("cmd.noModel", { query: arg });
  if (found.length > 1) { commandModelMenu(arg); return; } // several: the menu, searching for them
  const ref = { provider: found[0].provider, modelId: found[0].id };
  await commandModel(sid, ref);
  renderChip();
  notice(() => t("cmd.modelSet", { model: modelRefLabel(ref, modelRows) }), "info");
});
App.command("thinking", async (arg, sid) => {
  if (!arg) { commandModelMenu(""); return; }
  const c = chipRef();
  if (c.pinned) return () => t("cmd.modelPinned");
  const rows = await loadModels(), m = findModel(c.ref);
  const levels = m && m.reasoning && Array.isArray(m.thinkingLevels) ? m.thinkingLevels : [];
  const label = modelRefLabel(c.ref, rows);
  if (!c.ref || levels.length < 2) return () => t("cmd.noThinking", { model: label });
  const level = thinkingFor(levels, arg);
  if (!level) return () => t("cmd.badLevel", { levels: levels.join(", ") });
  await commandModel(sid, { provider: c.ref.provider, modelId: c.ref.modelId, thinkingLevel: level });
  renderChip();
  notice(() => t("cmd.thinkingSet", { level: thinkingLabel(level) }), "info");
});
App.command("stop", () => { if (!busy && !compacting && !queuedCount) return () => t("cmd.notWorking"); stop(); });
App.command("changes", (arg, sid) => { openChanges(sid); });
App.command("plan", async (arg, sid) => {
  const on = planToggle(arg, planOn(sid));
  if (on === null) return () => t("cmd.planArgs");
  await setPlan(sid, on);
});
// /until <command>: set the goal; /until alone opens the goal editor (its current command, or empty)
App.command("until", async (arg, sid) => {
  if (!String(arg ?? "").trim()) { editGoal(sid); return; }
  await postGoal(sid, { command: arg });
});
App.command("export", (arg, sid) => exportSession(knownSessions().find((s) => s.id === sid) || { id: sid, title: rawTitleFromState(lastState) || "" }));
// the popup lists them all, with what they do (without a session too: those needing one are marked off)
App.command("help", () => { cmdClosedFor = null; cmdAll = !current; fillCommand({ name: "" }); });
/** Runs a parsed command typed as `typed`; the box is emptied when it worked and still holds that text. */
async function runCommand(cmd, typed) {
  closeCommands();
  closeMention();
  const sid = current;
  if (cmd.command.session && !sid) { notice(() => t("cmd.needSession", { name: cmd.name }), "info"); return; }
  // a message (or another command) is still being sent: /stop stops at once, the others say to wait
  if (sending) {
    if (cmd.name !== "stop") { notice(() => t("cmd.busy", { name: cmd.name }), "info"); return; }
    const not = App.commandRun("stop")(cmd.arg, sid);
    if (not) notice(not, "info"); else clearCommandText(sid, typed);
    return;
  }
  sending = true;
  syncComposer();
  clearNotice();
  let not = null;
  try { not = await App.commandRun(cmd.name)(cmd.arg, sid); }
  catch (err) {
    // (a 401 shows the login form instead)
    if (!loggedOut(err)) { const why = err.why || (() => requestErrorText(err.code, err.message, err.params)); notice(() => t("cmd.failed", { name: cmd.name, error: why() })); }
    return;
  } finally { sending = false; syncComposer(); }
  if (not) { notice(not, "info"); return; }
  clearCommandText(sid, typed);
}
/** A command typed as `typed` in session `sid` worked: its text leaves that session's box and stored draft. */
function clearCommandText(sid, typed) {
  if (current !== sid) {
    // switched away meanwhile: the composer is another session's now; only sid's parked copy goes, if it is the command
    if (sid && texts.get(sid) === typed) {
      texts.delete(sid);
      if (draftFor === sid) { clearTimeout(draftTimer); draftFor = undefined; }
      writeDraft(store(), sid, "");
      setPastes(sid, {});
    }
    return;
  }
  if (text.value !== typed) return; // replaced meanwhile (/help, typing)
  text.value = "";
  closeCommands(); // (the session's template list may have arrived while it ran and opened the popup on "/name" again)
  autosize(); syncComposer();
  browsing = null;
  if (draftFor === sid) { clearTimeout(draftTimer); draftFor = undefined; }
  writeDraft(store(), sid, "");
  setPastes(sid, {});
}

/**
 * A known "/name" runs in the app instead of being sent (slash commands); anything else, "/usr/bin/x" too, is a message.
 * The composer's first "submit" handler (Stage 3.0o), so before the sending check: /stop works while a message is on its
 * way, the others say why they wait (runCommand). (`full`: the pasted text put back: "/schedule in 1h [Pasted #1: …]"
 * schedules the text; `value`, the box's own text, is what clears it.)
 */
function submitCommand({ value, full }) {
  const command = parseCommand(full);
  return command ? runCommand(command, value) : false;
}
App.on("submit", submitCommand, 100);

/** The next submit came from Ctrl/⌘+Shift+Enter (Stage 4.1l, D199; 4.8j): it sends the other of Steer and Queue (lib otherMode). */
let sendOther = false;
/**
 * (Stage 4.9r) A submit while a message is still on its way is not sent (the box keeps it): this notice says so, instead
 * of nothing. It goes when that send ends with nothing left in the box (it was the same text, pressed again).
 */
const stillSendingText = () => t("send.stillSending");
$("form").onsubmit = async (e) => {
  e.preventDefault();
  const other = sendOther; // (taken at once: a later send is a plain one)
  sendOther = false;
  // A "submit" handler may take the text before it goes to the model (App.first: the first to return something truthy,
  // a promise awaited here; see the hook list at the top): value is the box's text, full the same with its paste tokens
  // put back. Slash commands are one (submitCommand); none took it: the message path below.
  const took = App.first("submit", { value: text.value, full: expandPastes(text.value, pastesOf(current)) });
  if (took) { await took; return; }
  closeCommands(); // a template / skill typed out ("/review"): it is a message, sent as typed (the server expands it)
  if (sending) { notice(stillSendingText, "info"); return; } // (Stage 4.9r) not sent: say so (the box keeps it)
  if (!providerReady) {
    await refreshMe().catch(() => {}); // another tab or device may have configured it since
    if (!providerReady) { notice(() => blockText(), "info"); return; }
  }
  // The first attachment may be creating the session right now (ensureSession's shared promise): wait for it, so the
  // text and the files go to that one session instead of a second one made here. Read the draft only after that.
  if (!current && creating) { try { await creating; } catch { /* ensureSession below tries again */ } }
  if (sending) { notice(stillSendingText, "info"); return; } // another submit went first while this one waited
  const value = text.value, atts = draft();
  // what goes out: the box with its paste tokens replaced (read now: a new session takes the "new" pastes over below),
  // then what the "composeText" handlers make of it (Stage 4.1h: a quote reply's passage first)
  const cx = { phase: "send", sid: current, text: expandPastes(value, pastesOf(current)), sent: [] };
  App.emit("composeText", cx);
  const full = cx.text;
  if (atts.some((a) => a.status === "reading" || a.status === "uploading")) { notice(() => t("send.waitUpload")); return; }
  if (atts.some((a) => a.status === "error")) { notice(() => t("send.fixFailed")); return; }
  const done = atts.filter((a) => a.status === "done");
  if (!value.trim() && !done.length) return;
  sending = true;
  sendHold = { sid: current, going: new Set(done.map((a) => a.key)) }; // (Stage 4.6b) the box holds still until it is taken
  syncComposer();
  clearNotice();
  try {
    // (attachments imply an open session: addFiles created it). ensureSession, not an inline POST: a file dropped while
    // this create is in flight joins the same session.
    const sid = current || await ensureSession(rawTitle(full.slice(0, 80)));
    sendHold.sid = sid;
    syncComposer();
    const body = { text: full, whenBusy: other ? window.PiaynLib.otherMode(sendMode()) : sendMode() };
    if (done.length) body.attachments = done.map((a) => ({ name: a.name, display: a.display }));
    // (Stage 4.9d, D248) one request id per message until it is known taken: the same message sent again after a lost
    // answer goes with the same id, which the server admits once (agent.ts sendMessage's submissionByRequest)
    const fp = window.PiaynLib.sendFingerprint(["messages", body.text, body.attachments || [], body.whenBusy]);
    body.requestId = window.PiaynLib.sendIdFor(store(), sid, fp, uuid);
    const res = await api(`/api/sessions/${sid}/messages`, { method: "POST", body: JSON.stringify(body) });
    window.PiaynLib.sendIdDrop(store(), sid, body.requestId); // taken (a refusal or no answer keeps it: see lib.d/send-id.js)
    if (body.whenBusy === "interrupt") setInterrupt(false); // one use (Stage 3.8b)
    if (text.value === value) { text.value = ""; autosize(); browsing = null; } // clear only after the server accepted it
    else if (texts.get(sid) === value) texts.delete(sid); // switched away meanwhile: the parked copy was sent, drop it
    // its stored draft goes too, unless more was typed into it meanwhile (the next debounced write stores that)
    if (sid !== current || text.value === "") {
      if (draftFor === sid) { clearTimeout(draftTimer); draftFor = undefined; }
      writeDraft(store(), sid, sid === current ? "" : texts.get(sid) || "");
    }
    // the sent pastes go; a token typed again meanwhile keeps its own
    keepPastes(sid, sid === current ? composerDraft() : texts.get(sid) || "");
    rememberSent(store(), full);
    // exactly the sent attachments leave the draft (files added meanwhile stay)
    const sent = new Set(done.map((a) => a.key));
    if (done.length) { drafts.set(sid, (drafts.get(sid) || []).filter((a) => !sent.has(a.key))); keepAttached(sid); renderAttachments(); }
    for (const f of cx.sent) f(sid); // (Stage 4.1h) e.g. the quote strip empties
    if (res.images && res.images.skipped > 0 && !vision) notice(() => t("send.imagesSkipped"), "info");
    stick = true;
    if (sid === current) refreshSessionModel();
  } catch (err) {
    // nothing is cleared: the text and the uploaded attachments stay in the draft for another try
    if (askedForProject(err)) { /* the folder picker asks for a project; the text stays for after it */ }
    else if (err.code === "provider_unconfigured" || err.code === "model_unavailable" || err.code === "needs_sign_in") {
      // changed meanwhile (another tab, a refresh that dropped the model, an expired sign-in): re-read the server's view
      const p = err.params || {};
      const why = () => err.code === "needs_sign_in" ? t("err.needs_sign_in") : err.code === "provider_unconfigured" ? (p.model ? t("err.provider_unconfigured") : t("send.noProvider"))
        : p.provider && p.provider !== "cliproxyapi" ? t("err.model_unavailable") : t("send.modelUnavailable", { model: p.model || t("model.none") });
      notice(() => t("send.kept", { message: why() }), "info");
      refreshMe().catch(() => {});
    } else notice(() => t("send.failed", { error: requestErrorText(err.code, err.message, err.params) }));
  } finally {
    sending = false;
    sendHold = null;
    syncComposer();
    if (noticeMsg === stillSendingText && !text.value.trim()) notice("");
    // (Stage 4.9d) what was put into its box meanwhile goes in now: after the sent words left it, or above the kept ones
    for (const w of putsWaiting.splice(0)) putInComposer(w.sid, w.put);
  }
  refreshSessions().catch(() => {});
};
// empty state: a suggestion fills the composer (it is not sent until you press Enter)
for (const b of document.querySelectorAll(".chip-btn")) b.onclick = () => { if (text.readOnly) return; text.value = b.textContent; autosize(); syncComposer(); scheduleDraft(); text.focus(); };

// ---- drafts and history (Stage 2.4e). Drafts: the composer text is written to localStorage (lib.js writeDraft:
// piayn.draft.<sid>, "new" with no session open) 400 ms after the last keystroke and at once on pagehide, a switch or a
// send; openSession and the no-session view read it back. History: ↑ in an empty box or at caret 0 recalls what
// was sent in the open session (its .msg-user bubbles, including loaded earlier ones), newest first, then this browser's
// ring of recent messages (piayn.sent, any session); ↓ on the last line comes forward and finally back to the draft.
// Not while an IME composes or the @ popup is open, nor with a selection or a modifier. No Ctrl+R search (the browser's
// reload stays). Adapted from pi-pocket (MIT) history.js / composer.js.
function scheduleDraft() {
  if (draftFor !== undefined && draftFor !== current) flushDraft();
  draftFor = current;
  clearTimeout(draftTimer);
  draftTimer = setTimeout(flushDraft, 400);
}
function flushDraft() {
  clearTimeout(draftTimer);
  if (draftFor === undefined) return;
  const sid = draftFor;
  draftFor = undefined;
  // the composer still shows that session's text (its typed draft while ↑/↓ shows a recalled one), else its parked copy
  writeDraft(store(), sid, sid === current ? composerDraft() : texts.get(sid) || "");
}
addEventListener("pagehide", flushDraft);
App.on("sessionForget", (id) => { texts.delete(id); if (draftFor === id) { clearTimeout(draftTimer); draftFor = undefined; } writeDraft(store(), id, ""); }, 30); // its text, parked or stored, goes with it
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flushDraft(); });
/** The no-session view: put the stored "new" draft back into an empty composer (once per load, so a cleared one stays). */
function showNewDraft() {
  if (newDraftShown || current) return;
  newDraftShown = true;
  if (!text.value) { text.value = readDraft(store(), null); autosize(); syncComposer(); }
}
/**
 * Once per load, remove stored drafts of sessions that no longer exist (deleted from another tab, browser or the CLI
 * while this page was closed: only forgetSession here removes one). Only with complete lists: neither the active nor the
 * archived list stopped short at the server (its `more`, Stage 5.0b: a scan cap reached by subagent, archived or deleted
 * conversations leaves fewer than 200 rows that are still not all; the archived one is fetched for this if it was not
 * loaded). The open and parked sessions' drafts always stay.
 */
async function pruneStaleDrafts() {
  if (draftsPruned || sessionListFull(sessionList, sessionMore)) return;
  draftsPruned = true;
  let archived = archivedList, more = archivedMore;
  if (sideView !== "archived") { try { ({ sessions: archived, more } = await api("/api/sessions?archived=1")); } catch { return; } }
  if (!Array.isArray(archived) || sessionListFull(archived, more)) return;
  pruneDrafts(store(), [...sessionList, ...archived].map((s) => s.id).concat(current, shownFor, draftFor, [...texts.keys()]));
  if (!seenPruned) { seenPruned = true; pruneSeen(store(), [...sessionList, ...archived].map((s) => s.id).concat(current)); } // (row status marks too)
}
/** The open session's sent texts in the log, oldest first (queued ones are not sent yet). */
function sessionSent() {
  return [...$("col").querySelectorAll(".msg-user:not(.queued)")].map((n) => n.__text || "");
}
function historyKey(e) {
  if ((e.key !== "ArrowUp" && e.key !== "ArrowDown") || text.readOnly) return false; // (a message on its way: the box holds still)
  if (e.isComposing || e.keyCode === 229 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return false;
  if (!$("mention").hidden || !$("cmd").hidden || text.selectionStart !== text.selectionEnd) return false;
  const list = browsing ? browsing.list : historyList(current ? sessionSent() : [], readSent(store()));
  const r = browseHistory(browsing, e.key, text.value, text.selectionStart, list);
  if (!r) return false;
  e.preventDefault();
  if (!browsing) flushDraft(); // the typed draft is stored before the first recall replaces it in the box
  browsing = r.state && { ...r.state, list };
  text.value = r.text;
  text.setSelectionRange(r.text.length, r.text.length);
  autosize();
  syncComposer();
  closeMention(); closeCommands(); // (not stored as the draft: the typed one stays stored until the recalled text is edited)
  return true;
}
// ---- attachments: attach button, paste and drag-and-drop. Each file is uploaded at once (one at a time per tab) into
// <project>/.piayn/uploads/<session>/ (POST /uploads, JSON + base64: the global application/json rule stays), and the next
// message references the uploaded ones. Drafts are per session and in memory; a failed send keeps them. Removing a chip
// only removes it from the draft: the file stays in the project (there is no delete route).
// (state declared at the top: drafts, draft and the attachment helpers are used before this section)
const canRetry = (a) => !!a.file && (RETRYABLE.has(a.code) || a.code === "login");
function attMeta(a) {
  if (a.status === "error") return a.code === "login" ? t("att.loginRequired") : uploadErrorText(a.code, a.detail);
  return a.status === "reading" ? t("att.reading") : a.status === "uploading" ? t("att.uploading", { percent: Math.round((a.progress || 0) * 100) }) : a.status === "done" ? formatBytes(a.size) : "";
}
// One chip per entry, rebuilt only when its status changes; progress ticks only rewrite the meta text, and a done
// chip's thumbnail <img> is never recreated (no refetch on every render).
/**
 * (Stage 5.5z, review F5) An attachment's chip, the composer's and PiP's: its status, the uploaded image's thumbnail
 * (session `sid`'s upload) or an icon (`doneIcon` for a file that is up), its name and meta line (`meta(a)`, kept in
 * a.meta for the next draw), Retry when `retry` (its upload queued again, then `after()`) and Remove (`remove`).
 * Returns the chip and its Remove button.
 */
function attachmentChip(a, { sid, meta, doneIcon, retry, after, remove }) {
  const li = el("li", "att-chip");
  li.dataset.status = a.status;
  li.__st = a.status;
  li.title = a.status === "error" ? `${a.display} · ${meta(a)}` : a.display;
  const url = a.status === "done" && a.image ? uploadUrl(sid, a.name) : undefined;
  let thumb;
  if (url) { thumb = el("img", "att-thumb"); thumb.src = url; thumb.alt = ""; }
  else { thumb = el("span", "att-thumb"); thumb.append(icon(a.status === "error" ? "alert" : a.status === "done" ? doneIcon : "loader")); }
  const txt = el("div", "att-text"); // not "t": that would shadow t() used for the button labels below
  a.meta = el("span", "att-meta", meta(a));
  txt.append(el("span", "att-name", a.display), a.meta);
  li.append(thumb, txt);
  if (retry) {
    const r = el("button", "icon-btn");
    r.type = "button";
    r.title = t("att.retry");
    r.setAttribute("aria-label", t("att.retryLabel", { name: a.display }));
    r.append(icon("rotate-ccw"));
    r.onclick = () => { Object.assign(a, { status: "reading", code: undefined, detail: undefined, progress: 0 }); enqueueUpload(a.sid, a); after(); };
    li.append(r);
  }
  const x = el("button", "icon-btn");
  x.type = "button";
  x.title = t("att.remove");
  x.setAttribute("aria-label", t("att.removeLabel", { name: a.display }));
  x.append(icon("x"));
  x.onclick = remove;
  li.append(x);
  a.li = li;
  return { li, x };
}
function chipFor(a) {
  if (a.li && a.li.__st === a.status) { a.meta.textContent = attMeta(a); return a.li; }
  return attachmentChip(a, { sid: current, meta: attMeta, doneIcon: "file", retry: a.status === "error" && canRetry(a), after: renderAttachments, remove: () => {
    if (sendHold && sendHold.going.has(a.key)) return; // on its way with the message (Stage 4.6b)
    a.removed = true;
    if (a.xhr) a.xhr.abort();
    const list = drafts.get(a.sid) || [];
    const i = list.indexOf(a);
    if (i >= 0) list.splice(i, 1);
    keepAttached(a.sid);
    renderAttachments();
    if (!mobile.matches) text.focus();
  } }).li;
}
/**
 * Put words and attached files into session `sid`'s composer (Stage 4.1g, D195: a queued message taken back to edit;
 * reused by 4.1h): the words above what is typed there, on a line of their own, the caret at their end; the files as
 * done chips (already uploaded to `sid`: [{name, display, size, image}]) after the chips there, a name already there
 * once, at most MAX_ATTACH. A history recall showing in the box gives way to the typed draft first. Another session
 * than the open one: its parked text and stored draft get the words.
 */
function putInComposer(sid, put = {}) {
  // (Stage 4.9d, D248; after pi-pocket (MIT) a6053e8c / c86c6378) a message of that session on its way: the box holds
  // still (4.6b) and the send clears it only when it still holds the sent words, so what comes now waits for that send
  // (the form's submit puts it, in order, once the send ended)
  if (sendHold && sendHold.sid === sid) { putsWaiting.push({ sid, put }); return; }
  let { text: words = "", attachments = [] } = put || {};
  const x = { phase: "put", sid, text: String(words || "") };
  App.emit("composeText", x); // (Stage 4.1h: a quote reply's passage back into its strip)
  words = String(x.text || "");
  const list = drafts.get(sid) || [];
  drafts.set(sid, list);
  for (const a of Array.isArray(attachments) ? attachments : []) {
    if (!a || typeof a.name !== "string" || list.some((b) => b.name === a.name)) continue;
    if (list.length >= MAX_ATTACH) { notice(() => uploadErrorText("too_many_attachments")); break; }
    const display = String(a.display || a.name);
    list.push({ key: ++attKey, sid, file: null, uploadName: display, display, size: Number(a.size) || 0, status: "done", progress: 1, name: a.name, image: a.image === true });
  }
  keepAttached(sid);
  const join = (old) => (words && old ? `${words}\n${old}` : words || old);
  if (sid !== current) {
    const v = join(texts.get(sid) ?? readDraft(store(), sid));
    texts.set(sid, v);
    writeDraft(store(), sid, v);
    return;
  }
  const base = composerDraft();
  browsing = null;
  text.value = join(base);
  text.setSelectionRange(words.length, words.length);
  autosize();
  renderAttachments(); // (syncComposer too)
  scheduleDraft();
  text.focus();
}
function renderAttachments() {
  const list = draft(), ul = $("attachments");
  ul.hidden = list.length === 0;
  ul.replaceChildren(...list.map(chipFor));
  syncComposer();
}
App.on("sessionOpen", renderAttachments, 100); // drafts are per session
App.on("sessionClose", renderAttachments, 60);
App.on("sessionForget", (id) => { for (const a of drafts.get(id) || []) { a.removed = true; if (a.xhr) a.xhr.abort(); } drafts.delete(id); }, 20); // its uploads (files stay in the project folder)
App.on("relocalize", () => { for (const list of drafts.values()) for (const a of list) a.li = null; renderAttachments(); }, 90); // chips are rebuilt (their texts)
const touched = (sid) => { keepAttached(sid); if (sid === current) renderAttachments(); };
// Stage 4.6b (D213; after pi-pocket (MIT) a02496d0): a session's finished uploads are kept with its stored draft (lib.js
// writeAttached: piayn.attached.<sid>, references only), so a reload (a phone dropping a background tab, an update)
// keeps them; a file still uploading ends with the page. After a reload the session's first state puts them back:
// only those the server still has (GET /uploads?names=) and that its messages do not show as sent or queued (a reload
// while the message was on its way; lib.js attachedBack), before the chips added since. Until then a stored list read
// at the first write stays stored with the new chips (keptWaiting).
const { readAttached, writeAttached, attachedBack } = window.PiaynLib;
const keptChecked = new Set(); // sessions whose stored references this load has put back (or had none)
const keptWaiting = new Map(); // session id -> stored references read before they were put back
function keepAttached(sid) {
  if (!sid) return;
  if (!keptChecked.has(sid) && !keptWaiting.has(sid)) keptWaiting.set(sid, readAttached(store(), sid));
  const done = (drafts.get(sid) || []).filter((a) => a.status === "done"), names = new Set(done.map((a) => a.name));
  writeAttached(store(), sid, [...(keptWaiting.get(sid) || []).filter((a) => !names.has(a.name)), ...done]);
}
async function restoreAttached(state) {
  const sid = current;
  if (!sid || keptChecked.has(sid)) return;
  keptChecked.add(sid);
  const kept = keptWaiting.get(sid) || readAttached(store(), sid);
  if (!kept.length) { keptWaiting.delete(sid); return; }
  keptWaiting.set(sid, kept); // (a chip added meanwhile is stored with them)
  let files;
  try { ({ files } = await api(`/api/sessions/${sid}/uploads?names=${kept.map((a) => a.name).join(",")}`)); }
  catch { keptChecked.delete(sid); return; } // (the next state asks again; the stored list stays)
  if (!keptWaiting.has(sid)) return; // forgotten meanwhile
  keptWaiting.delete(sid);
  const list = drafts.get(sid) || [];
  drafts.set(sid, list);
  const back = attachedBack(kept, state && state.items, files, sid).filter((a) => !list.some((b) => b.name === a.name));
  list.unshift(...back.slice(0, Math.max(0, MAX_ATTACH - list.length)).map((a) => ({ key: ++attKey, sid, file: null, uploadName: a.display, display: a.display, size: a.size, status: "done", progress: 1, name: a.name, image: a.image })));
  touched(sid);
}
App.on("state", restoreAttached, 184);
App.on("sessionForget", (id) => { keptWaiting.delete(id); keptChecked.delete(id); writeAttached(store(), id, []); }, 24); // its kept references
// One shared promise: files added before the first session exists all go into the one it creates.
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
    const { id, projectId, worktree } = await postSession(pid);
    sessionProjects[id] = projectId || pid;
    if (worktree) sessionWorktrees[id] = worktree;
    App.emit("sessionCreated", String(id)); // (Stage 3.8h) e.g. the tag filter's tags
    openSession(id, title || t("session.new"));
    refreshSessions().catch(() => {});
    return String(id);
  })().finally(() => { creating = null; });
  return creating;
}
async function addFiles(files, pasted) {
  if (!files.length) return;
  if (!providerReady) { notice(() => t("att.noProvider"), "info"); return; }
  let sid;
  // no project yet: the files wait in the picker (askForProject) and are attached after Open starts the session
  try { sid = await ensureSession(undefined, { files, pasted }); } catch (err) { if (!askedForProject(err)) notice(() => t("att.sessionFailed", { error: requestErrorText(err.code, err.message, err.params) })); return; }
  const list = drafts.get(sid) || [];
  drafts.set(sid, list);
  for (const file of files) {
    if (list.length >= MAX_ATTACH) { notice(() => uploadErrorText("too_many_attachments")); break; }
    const name = pasted ? pasteName(file.name, file.type, new Date()) : file.name || "file";
    const a = { key: ++attKey, sid, file, uploadName: name, display: name, size: file.size, status: "reading", progress: 0 };
    list.push(a);
    if (file.size > uploadMax) { Object.assign(a, { status: "error", code: "too_large", file: null }); continue; }
    enqueueUpload(sid, a);
  }
  touched(sid);
}
function enqueueUpload(sid, a) { uploadChain = uploadChain.then(() => upload(sid, a)).catch(() => {}); }
/** detail: the server's message, shown only for a code without a text of its own (texts are made when rendered). */
function failUpload(a, code, detail) { Object.assign(a, { status: "error", code, detail }); }
function upload(sid, a) {
  return new Promise((resolve) => {
    if (a.removed || !a.file) { resolve(); return; }
    const fr = new FileReader();
    fr.onerror = () => { failUpload(a, "bad_data"); touched(sid); resolve(); };
    fr.onload = () => {
      if (a.removed) { resolve(); return; }
      const r = String(fr.result || "");
      const data = r.slice(r.indexOf(",") + 1); // "data:<type>;base64,<data>"
      const xhr = new XMLHttpRequest(); // XHR, not fetch: upload progress. Same-origin POST: the browser sends Origin.
      a.xhr = xhr;
      a.status = "uploading";
      touched(sid);
      xhr.open("POST", `/api/sessions/${sid}/uploads`);
      xhr.setRequestHeader("content-type", "application/json");
      xhr.upload.onprogress = (e) => { if (e.lengthComputable) { a.progress = e.loaded / e.total; if (sid === current && a.meta) a.meta.textContent = attMeta(a); } };
      xhr.onload = () => {
        a.xhr = null;
        let body = {};
        try { body = JSON.parse(xhr.responseText || "{}"); } catch {}
        if (xhr.status === 201 && body.name) Object.assign(a, { status: "done", name: body.name, display: body.display || a.display, size: body.size, image: !!body.image, file: null });
        else if (xhr.status === 401) { failUpload(a, "login"); showLogin(); }
        else failUpload(a, body.code || `http_${xhr.status}`, body.error || `HTTP ${xhr.status}`);
        touched(sid);
        resolve();
      };
      xhr.onerror = () => { a.xhr = null; failUpload(a, "network"); touched(sid); resolve(); };
      xhr.onabort = () => { a.xhr = null; resolve(); }; // removed by the user: nothing to show
      xhr.send(JSON.stringify({ name: a.uploadName, data }));
    };
    fr.readAsDataURL(a.file);
  });
}
$("attach").onclick = () => $("file-input").click();
$("file-input").onchange = () => { const files = [...$("file-input").files]; $("file-input").value = ""; addFiles(files, false); };
// Pasted files (screenshots): uploaded as attachments. When the clipboard also has text (e.g. copied from an office
// app, which adds a picture of it), the text is pasted as usual too. A long text goes in as a token (Stage 2.5n).
text.addEventListener("paste", (e) => {
  const files = [...((e.clipboardData && e.clipboardData.files) || [])];
  const value = e.clipboardData ? e.clipboardData.getData("text/plain") : "";
  if (files.length) { if (!value) e.preventDefault(); addFiles(files, true); }
  if (value && isLongPaste(value)) { e.preventDefault(); insertPaste(value); }
});
/** Put a long paste in as "[Pasted #n: …]" at the caret; the text is kept (pastesOf) until the message is sent. */
function insertPaste(value) {
  if (text.readOnly) return; // a message on its way (Stage 4.6b): the box holds still
  const have = pastesOf(current), n = nextPasteId(have);
  setPastes(current, { ...have, [n]: value });
  const label = pasteLabel(n, value);
  // insertText keeps the browser's undo; where it is not supported, setRangeText and the input event by hand
  let done = false;
  try { done = document.execCommand("insertText", false, label); } catch {}
  if (!done || !text.value.includes(label)) {
    text.setRangeText(label, text.selectionStart, text.selectionEnd, "end");
    text.dispatchEvent(new Event("input"));
  }
}
// Drag and drop anywhere in the window (a drop that misses the composer must never navigate to the file).
const hasFiles = (e) => !!e.dataTransfer && [...(e.dataTransfer.types || [])].includes("Files");
addEventListener("dragover", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = $("app").hidden ? "none" : "copy";
  if (!$("app").hidden) $("form").classList.add("dragover");
});
addEventListener("dragleave", (e) => { if (!e.relatedTarget || !document.documentElement.contains(e.relatedTarget)) $("form").classList.remove("dragover"); });
addEventListener("drop", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  $("form").classList.remove("dragover");
  if (!$("app").hidden) addFiles([...e.dataTransfer.files], false);
});

function stop() {
  const id = current;
  if (!id) return;
  // Stop also aborts a manual compaction still summarizing (it is not a background task); pi-durable records no failure
  // for an abort, so its end must not read as "compacted" (watchCompaction)
  // (cleared before the request: the state that ends the compaction may arrive before the abort answers)
  const waited = compactPending.delete(id);
  api(`/api/sessions/${id}/abort`, { method: "POST" }).then(() => {
    if (waited && id === current) notice(() => t("ctx.compactAborted"), "info");
  }, (err) => { if (id === current) notice(() => t("stop.failed", { error: err.message })); });
}
$("stop").onclick = stop;

// Esc twice within 1 s while the agent works stops it (and, like Stop, withdraws the queued messages). Never during
// IME composition (Esc cancels the composition there) or key auto-repeat; the Esc that closes the drawer or clears
// the search box is consumed by those handlers (defaultPrevented / stopPropagation) and does not count. Idle: nothing.
function hideEscHint() { escAt = 0; clearTimeout(escTimer); $("esc-hint").hidden = true; }
App.on("sessionOpen", hideEscHint, 90);
App.on("sessionClose", hideEscHint, 40);
App.on("relocalize", hideEscHint, 50);
addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.repeat) return;
  if ($("app").hidden || !busy || !current || page === "settings" || pk || document.body.classList.contains("drawer-open")) return;
  const now = performance.now();
  if (escAt && now - escAt <= 1000) { e.preventDefault(); hideEscHint(); stop(); return; }
  escAt = now;
  const h = $("esc-hint");
  h.textContent = queuedCount ? t("esc.hintQueue", { count: queuedCount }) : t("esc.hint");
  h.hidden = false;
  clearTimeout(escTimer);
  escTimer = setTimeout(hideEscHint, 1000);
});


// ---- settings (#settings/<tab>): one dialog over the app with three tabs ----------------------------------------------
// providers: the built-in providers and the CLIProxyAPI card (address + key, the fetched model list, its default model);
// models: the default model and its thinking level; general: language, theme, the busy-input mode. Opening pushes a
// history entry (the phone's Back button closes it); switching tabs replaces it (Back never steps through tabs).
// The CLIProxyAPI key field is write-only: it is sent once in the POST body and then cleared; it never goes into texts,
// drafts, localStorage, the URL, notice() or the console. GET /api/provider never returns it.
const { SETTINGS_TABS, settingsRoute } = window.PiaynLib;
let settingsTab = "providers", settingsOpener = null;
// A feature's own settings tab (Stage 3.1a): its name in lib's SETTINGS_TABS (registerSettingsTab, before general), its
// tab button and panel in index.html (#st-tab-<tab>, #st-<tab>), and its loader registered from its fragment with
// App.settingsPane("<tab>", { load }) at the top level, on one line. load() runs each time the tab is selected and when
// the page catches up (back to this browser tab). A tab registered twice, or one without its markup, throws at load.
const settingsPanes = new Map();
App.settingsPane = (tab, { load }) => {
  if (settingsPanes.has(tab) || !SETTINGS_TABS.includes(tab) || !$(`st-tab-${tab}`) || !$(`st-${tab}`)) throw new Error(`settings tab ${tab}: registered twice, or not in SETTINGS_TABS / index.html`);
  settingsPanes.set(tab, load);
};
const stTabs = () => [...$("st-tabs").querySelectorAll('[role="tab"]')];
/** Show settings on a tab (or switch tabs while it is open); independent of data-view, so SSE renders cannot close it. */
function showSettings(tab) {
  tab = SETTINGS_TABS.includes(tab) ? tab : "providers";
  const opening = page !== "settings";
  if (opening) {
    const a = document.activeElement;
    settingsOpener = a && a !== document.body ? a : null; // focus returns here on close
    page = "settings";
    App.closeOverlays("settings");
    hideEscHint();
    $("settings").hidden = false;
    $("settings-btn").setAttribute("aria-expanded", "true");
    setDrawer(false); // also makes the sidebar and the chat inert
  }
  selectTab(tab, opening);
}
/** Selects a tab: its panel shows, its data loads, the URL names it (replaced: no history entry per tab). */
function selectTab(tab, focus) {
  settingsTab = tab;
  for (const b of stTabs()) {
    const on = b.dataset.tab === tab;
    b.setAttribute("aria-selected", String(on));
    b.tabIndex = on ? 0 : -1;
    $(b.getAttribute("aria-controls")).hidden = !on;
  }
  $("st-tabs").setAttribute("aria-orientation", mobile.matches ? "horizontal" : "vertical");
  if (focus) $(`st-tab-${tab}`).focus();
  if (tab === "providers") loadProvider();
  else if (tab === "models") loadSettingsModels();
  else if (tab === "projects") loadSettingsProjects();
  else if (settingsPanes.has(tab)) settingsPanes.get(tab)();
  else { syncSettingsGeneral(); loadAbout(); }
  App.emit("settingsTab", tab); // (Stage 3.4b) what features add to a built-in tab
  syncHash(); // #settings/<tab> (written once the back stack's own go(-n) has landed, if one is under way)
}
/** Closes the dialog without touching the history (Back, an edited URL, or a session opened while it is open). */
function hideSettings() {
  if (page !== "settings") return;
  page = "chat";
  $("settings").hidden = true;
  $("settings-btn").setAttribute("aria-expanded", "false");
  syncInert();
  $("pv-start").hidden = true; // only right after the first setup, never on a later visit
  closeFlow(); // leaving the page cancels a running sign-in (frees its callback port on the server)
  syncRowStates(); // the session shows again: a run that ended under settings is seen now (seeOpen)
  // focus back where settings was opened from (the gear, the footer model, a link); on phones the gear sits in the
  // closed drawer (inert), so the menu button that opens the drawer gets it
  const o = settingsOpener;
  settingsOpener = null;
  if (focusBack(o)) return;
  if (mobile.matches) $("menu").focus();
  else text.focus();
}
/** The URL hash for what is shown: #settings/<tab> while settings is open, else #<open session>. */
function syncHash() {
  // (after the back stack's own go(-n) lands, if one is under way: written to the entry it lands on, backStack.whenIdle)
  backStack.whenIdle(() => {
    const want = page === "settings" ? `#settings/${settingsTab}` : current ? `#${current}` : "";
    if (location.hash !== want) history.replaceState(history.state, "", want || location.pathname + location.search);
  });
}
App.on("sessionOpen", syncHash, 50); // replace, not push: reloads and switches don't pile up history entries (#settings/<tab> stays while settings is open)
App.on("sessionClose", syncHash, 20); // no #id left (#settings/<tab> stays while settings is open: a delete from settings > projects)
function openSettings(tab) {
  if (page === "settings") { selectTab(tab, true); return; }
  // our own go(-n) under way (a layer closed just before): pushed now, the landing would leave the settings entry
  if (!backStack.idle()) { backStack.whenIdle(() => openSettings(tab)); return; }
  // the layers under settings close first (showSettings closes them too): a layer entry just left (the drawer's, the
  // model menu's) becomes the settings entry instead of staying under it as a Back that shows nothing
  App.closeOverlays("open:settings");
  const st = history.state, n = backStack.size(), reuse = !!(st && st.piaynLayers > n) && backStack.idle();
  const entry = { piaynSettings: 1, piaynLayers: n };
  if (reuse) history.replaceState(entry, "", `#settings/${tab}`); else history.pushState(entry, "", `#settings/${tab}`); // pushed: the phone's Back button closes it
  showSettings(tab);
}
function closeSettings() {
  if (page !== "settings") return;
  if (history.state && history.state.piaynSettings) { history.back(); return; } // hashchange closes it
  hideSettings();
  syncHash();
}
/** Opening a session (list click, new session, search Enter) leaves settings without growing the history. */
function leaveSettings() { if (page === "settings") { hideSettings(); syncHash(); } }
// the gear: the providers tab while something needs attention there (its dot), else the tab used last
$("settings-btn").onclick = () => openSettings(!anyConfigured || meNeedsSignIn > 0 ? "providers" : settingsTab);
$("setup-cta").onclick = () => openSettings("providers");
// the setup bar's link: a missing default model is chosen in the model menu, everything else in settings > providers
$("setup-link").onclick = () => { if (needsChoice()) openModelMenu(); else openSettings("providers"); };
$("st-close").onclick = closeSettings;
$("st-backdrop").onclick = closeSettings;
$("pv-start").onclick = closeSettings;
$("st-tabs").addEventListener("click", (e) => { const b = e.target.closest('[role="tab"]'); if (b) selectTab(b.dataset.tab, false); });
// a tablist: arrows (either orientation) / Home / End move and select (automatic activation; panels are cheap)
$("st-tabs").addEventListener("keydown", (e) => {
  const tabs = stTabs(), i = tabs.indexOf(document.activeElement);
  const k = { ArrowDown: "ArrowDown", ArrowRight: "ArrowDown", ArrowUp: "ArrowUp", ArrowLeft: "ArrowUp", Home: "Home", End: "End" }[e.key];
  if (i < 0 || !k || e.altKey || e.ctrlKey || e.metaKey) return;
  e.preventDefault();
  selectTab(tabs[stepIndex(tabs.length, i, k)].dataset.tab, true);
});
mobile.addEventListener("change", () => { if (page === "settings") $("st-tabs").setAttribute("aria-orientation", mobile.matches ? "horizontal" : "vertical"); });
addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || page !== "settings" || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
  const a = document.activeElement;
  // only a filled search box keeps its Esc (it clears itself first; its own handler normally stops it before here).
  // Every other field (the CLIProxyAPI address, the key, a sign-in answer) cancels the sign-in / closes settings.
  if (a && a.tagName === "INPUT" && a.type === "search" && a.value) return;
  e.preventDefault();
  if (settingsTab === "providers" && flowActive()) { const pid = flow.provider; closeFlow(); const b = $("prov-list").querySelector(`.prov-row[data-id="${CSS.escape(pid)}"] .prov-actions button`); if (b) b.focus(); return; } // innermost first: the sign-in card
  closeSettings();
});
$("pv-q").addEventListener("keydown", (e) => {
  if (e.key === "Escape" && $("pv-q").value) { e.preventDefault(); e.stopPropagation(); $("pv-q").value = ""; applyFilter(); }
});
$("pv-q").addEventListener("input", applyFilter);
$("pv-url").placeholder = "http://127.0.0.1:8317";
$("pv-url").addEventListener("input", () => { $("pv-url").dataset.dirty = "1"; clearPvLocalError(); syncPvButtons(); });
$("pv-key").addEventListener("input", () => { clearPvLocalError(); syncPvButtons(); });
/** A check made in the page (empty key, bad address): kept over reloads until the fields change. */
function setPvLocalError(msg) { pvLocalError = msg; showPvError(msg); }
function clearPvLocalError() { if (pvLocalError) { pvLocalError = ""; showPvError(""); } }

/** /api/me: the next message's model, whether a provider is configured, image support, the upload cap. */
let lastMe = null;
function applyMe(me) {
  me = me || {};
  lastMe = me;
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
  $("sg-restart-card").hidden = !me.supervised; // only `serve --supervise` can start the server again
  syncReady();
  if (page === "settings" && settingsTab === "models") renderSettingsModels();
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

async function loadProvider() {
  loadProviders(); // the built-in providers list (in parallel)
  try { provider = await api("/api/provider"); } catch (err) { if (err.message !== "unauthorized") showPvError(() => providerErrorText("network")); return; }
  renderProvider();
  await refreshMe().catch(() => {}); // composer, setup bar, footer model: the page may show a change made elsewhere
}
/** Back to this tab: catch up with changes made in another tab or device (provider set up, default model changed). */
function catchUp() {
  if (pvBusy || pvModelBusy || flowActive()) return; // never under a running sign-in (its card holds typed input)
  if (page !== "settings") refreshMe().catch(() => {});
  else if (settingsTab === "providers") loadProvider();
  else if (settingsTab === "models") loadSettingsModels();
  else if (settingsTab === "projects") loadSettingsProjects();
  else if (settingsPanes.has(settingsTab)) settingsPanes.get(settingsTab)();
  else refreshMe().catch(() => {});
  if (page === "settings") App.emit("settingsTab", settingsTab); // (Stage 3.4b) as selectTab
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) catchUp(); });
addEventListener("focus", catchUp);

// msg may be a function returning the text: kept in pvErrorMsg so relocalize() shows it again in the new language
let pvErrorMsg = "";
function showPvError(msg) {
  pvErrorMsg = msg || "";
  const shown = typeof msg === "function" ? msg() : msg || "";
  $("pv-error").textContent = shown; $("pv-error").hidden = !shown;
}
function renderPvMeta() {
  const st = providerStatus(provider, Date.now()), m = $("pv-meta");
  m.textContent = st.meta;
  m.className = `pv-meta ${st.level === "ok" ? "" : st.level}`.trim();
}
function selectedModel() { return provider && provider.model ? provider.model.current : null; }
function syncPvButtons() {
  const p = provider || {};
  const locked = !!p.managedExternally;
  const dirty = $("pv-url").dataset.dirty === "1" || $("pv-key").value !== "";
  for (const id of ["pv-url", "pv-key", "pv-save"]) $(id).disabled = pvBusy || locked;
  const r = $("pv-refresh");
  r.disabled = pvBusy || locked || !p.modelCount && !p.keyStored || dirty;
  r.title = t(dirty ? "pv.refreshDirty" : "pv.refreshTitle");
}
function renderProvider() {
  const p = provider || {};
  const st = providerStatus(p, Date.now());
  const url = $("pv-url");
  if (url.dataset.dirty !== "1" && document.activeElement !== url) url.value = p.baseUrl || (p.modelCount ? "" : "http://127.0.0.1:8317");
  const key = $("pv-key");
  key.placeholder = st.keyPlaceholder; // the value itself is never written here
  $("pv-key-hint").textContent = st.keyHint;
  renderPvMeta();
  const err = p.lastError ? () => providerErrorText(p.lastError.code, p.lastError.message, p.lastError.params) : p.status === "error" && p.error ? () => t("pv.configUnusable", { error: p.error }) : "";
  if (!pvBusy) showPvError(pvLocalError || err);
  const legacy = $("pv-legacy");
  if (p.managedExternally) { legacy.hidden = false; legacy.textContent = t("pv.legacyExternal"); }
  else if (p.managed === false) { legacy.hidden = false; legacy.textContent = p.envVar ? t("pv.legacyHandEnv", { name: p.envVar }) : t("pv.legacyHand"); }
  else legacy.hidden = true;
  // current model + lock
  const m = p.model || {};
  const models = Array.isArray(p.models) ? p.models : [];
  $("pv-current-name").textContent = m.current ? modelLabel(m.current, models) : t("model.unset");
  $("pv-current-id").textContent = m.current || "";
  const lock = $("pv-lock"), lt = m.pinned ? lockText(m.source, m.current) : "";
  lock.textContent = lt;
  lock.hidden = !lt;
  const msg = $("pv-model-msg");
  if (m.savedMissing && m.saved) { msg.hidden = false; msg.className = "pv-meta warn"; msg.textContent = t("pv.savedMissing", { saved: m.saved, current: modelLabel(m.current, models) }); }
  // list: rebuilt only when it changed; otherwise filtered and re-marked in place (focus and scroll survive)
  const sig = modelsSig(models);
  if (sig !== pvSig) {
    pvSig = sig;
    pvLastQ = null;
    $("pv-models").replaceChildren(modelListDom(document, groupModels(models), selectedModel()));
    rowById.clear();
    for (const row of $("pv-models").querySelectorAll("label[data-id]")) rowById.set(row.dataset.id, row);
  }
  setRowsLocked(rowsLocked());
  markSelected(selectedModel());
  applyFilter();
  syncPvButtons();
}
// also while hidden: its attributes (placeholder, titles) are read by screen readers and tooltips. shown: what the page
// shows now (renderProvider would replace a request error with lastError's); group labels and tags live in the rows.
App.on("relocalize", () => { if (!provider) return; const shown = pvErrorMsg; pvSig = ""; renderProvider(); if (!pvBusy) showPvError(shown); }, 120);
/**
 * Rows locked while a request runs or the model is pinned: aria-disabled, not the disabled property, so the focused
 * row keeps keyboard focus (a disabled radio drops it to <body>). The change handler refuses locked rows.
 */
function setRowsLocked(on) {
  for (const row of rowById.values()) {
    const input = row.querySelector("input");
    if (on) input.setAttribute("aria-disabled", "true"); else input.removeAttribute("aria-disabled");
    row.classList.toggle("locked", on);
  }
}
const rowsLocked = () => pvBusy || pvModelBusy || !!(provider && (provider.managedExternally || (provider.model && provider.model.pinned)));
function markSelected(id) {
  for (const [rid, row] of rowById) {
    const on = rid === id;
    row.classList.toggle("selected", on);
    const input = row.querySelector("input");
    if (input.checked !== on) input.checked = on;
  }
}
function applyFilter() {
  const models = (provider && provider.models) || [];
  const q = $("pv-q").value;
  const keep = filterModels(models, q);
  for (const [id, row] of rowById) row.hidden = !keep.has(id);
  const qChanged = q.trim() !== pvLastQ;
  for (const g of $("pv-models").children) {
    const rows = [...g.querySelectorAll("label[data-id]")];
    g.hidden = rows.length > 0 && rows.every((r) => r.hidden);
    // The non-chat group: opens while a search matches in it; with no search it keeps the user's own state (or opens
    // when it holds the selected model). Only a changed query or a rebuilt list sets it; an ordinary re-render never does.
    if (g.tagName === "DETAILS" && qChanged) {
      const sel = selectedModel();
      const want = q.trim() !== "" ? !g.hidden : pvGroupOpen || rows.some((r) => r.dataset.id === sel);
      if (g.open !== want) { g.__auto = true; g.open = want; } // its toggle event is not the user's
    }
  }
  pvLastQ = q.trim();
  const empty = $("pv-empty");
  if (!models.length) { empty.hidden = false; empty.textContent = t("pv.emptyList"); }
  else if (!keep.size) { empty.hidden = false; empty.textContent = t("pv.noMatch", { query: q.trim() }); }
  else empty.hidden = true;
}
/** Busy look of the clicked button while the request runs (up to the server's 15 s timeout). */
function pvBusyUi(on, btn) {
  pvBusy = on;
  $("pv-form").setAttribute("aria-busy", String(on));
  if (btn) {
    if (on) { btn.__kids = [...btn.childNodes]; btn.replaceChildren(icon("loader", "spin"), el("span", "", t("pv.loading"))); }
    else if (btn.__kids) { btn.replaceChildren(...btn.__kids); btn.__kids = null; }
  }
  if (on) { showPvError(""); $("pv-meta").className = "pv-meta"; $("pv-meta").textContent = t("pv.loadingMeta"); }
  syncPvButtons();
  setRowsLocked(on || rowsLocked());
}
/** After a save or refresh (inputs were disabled, so focus fell to <body>): where the keyboard should continue. */
function pvRefocus(target) {
  const a = document.activeElement;
  if (target && !target.disabled && page === "settings" && settingsTab === "providers" && (!a || a === document.body)) target.focus();
}
const PV_FIELD = { invalid_url: "pv-url", key_required: "pv-key", bad_key: "pv-key", unauthorized: "pv-key" };
async function pvRequest(path, body, btn) {
  if (pvBusy) return;
  const wasReady = providerReady;
  pvLocalError = "";
  pvBusyUi(true, btn);
  try {
    const res = await api(path, { method: "POST", body: JSON.stringify(body) });
    $("pv-key").value = ""; // the key is gone from the page once the server has it
    delete $("pv-url").dataset.dirty;
    provider = res;
    pvBusyUi(false, btn);
    renderProvider();
    await refreshMe().catch(() => {});
    modelsAt = 0; loadProviders(); // the CLIProxyAPI card's status line and the model menu
    const m = $("pv-meta");
    m.className = "pv-meta ok";
    const warning = providerWarningText(res);
    const changed = listChangesText(res); // what this fetch added / removed (none on a first save)
    m.textContent = t("pv.loaded", { count: Number(res.modelCount) || 0, model: modelLabel(res.model && res.model.current, res.models) }) + (changed ? ` · ${changed}` : "") + (warning ? ` · ${warning}` : "");
    if (!wasReady && providerReady) $("pv-start").hidden = false;
    const sel = rowById.get(selectedModel());
    pvRefocus(sel && !sel.hidden ? sel.querySelector("input") : btn);
  } catch (err) {
    // the typed key stays, so a wrong address can be fixed without typing it again
    pvBusyUi(false, btn);
    if (loggedOut(err)) return; // login form shown
    const why = () => providerErrorText(err.code || "network", err.code ? err.message : "", err.params);
    showPvError(why);
    await loadProvider(); // lastError / last good list from the server
    showPvError(why);
    pvRefocus($(PV_FIELD[err.code] || "") || btn);
  }
}
$("pv-form").onsubmit = (e) => {
  e.preventDefault();
  const n = normalizeBaseUrl($("pv-url").value);
  if (!n.ok) { setPvLocalError(() => providerErrorText(n.code)); $("pv-url").focus(); return; }
  const key = $("pv-key").value.trim();
  const sameBase = provider && provider.baseUrl === n.url;
  if (!key && !(provider && provider.keyStored && sameBase)) {
    const baseChanged = !!(provider && provider.keyStored);
    setPvLocalError(() => providerErrorText("key_required", "", { baseChanged }));
    $("pv-key").focus();
    return;
  }
  $("pv-url").value = n.url;
  pvRequest("/api/provider", key ? { baseUrl: n.url, apiKey: key } : { baseUrl: n.url }, $("pv-save"));
};
$("pv-refresh").onclick = () => pvRequest("/api/provider/refresh", {}, $("pv-refresh"));
$("pv-models").addEventListener("toggle", (e) => {
  const g = e.target;
  if (!g || g.tagName !== "DETAILS") return;
  if (g.__auto) { g.__auto = false; return; } // set by applyFilter, not by the user
  if (!$("pv-q").value.trim()) pvGroupOpen = g.open;
}, true);
// Arrow keys move focus between visible rows without choosing (a native radio group would save a new default for every
// session on each step); Space or Enter chooses the focused row, as does a click.
$("pv-models").addEventListener("keydown", (e) => {
  const input = e.target;
  if (!input || input.name !== "pv-model" || e.altKey || e.ctrlKey || e.metaKey) return;
  const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
  if (step || e.key === "Home" || e.key === "End") {
    e.preventDefault();
    const rows = [...$("pv-models").querySelectorAll("label[data-id]")].filter((r) => r.offsetParent !== null);
    const i = rows.findIndex((r) => r.contains(input));
    const j = e.key === "Home" ? 0 : e.key === "End" ? rows.length - 1 : Math.max(0, Math.min(rows.length - 1, i + step));
    if (rows[j]) { const next = rows[j].querySelector("input"); next.focus(); next.scrollIntoView({ block: "nearest" }); }
  } else if (e.key === "Enter") { e.preventDefault(); if (!input.checked) input.click(); }
});
$("pv-models").addEventListener("change", async (e) => {
  const input = e.target;
  if (!input || input.name !== "pv-model") return;
  const id = input.value, prev = selectedModel();
  if (rowsLocked()) { markSelected(prev); return; }
  const msg = $("pv-model-msg");
  const info = ((provider && provider.models) || []).find((m) => m.id === id);
  if (info && info.hidden && !(await confirmDanger({
    title: () => t("pv.hiddenTitle"),
    body: () => [["", t("pv.hiddenConfirm", { model: modelLabel(id, provider.models) })]],
    ok: () => t("pv.hiddenYes"),
    cancel: () => t("ctx.cancel"),
    plain: true, // not destructive: the primary button, not the red one
  }))) {
    const cur = selectedModel(); // a refresh while the dialog was open may have changed it or rebuilt the rows
    markSelected(cur);
    (rowById.get(cur) || rowById.get(id))?.querySelector("input")?.focus();
    return;
  }
  // The dialog is not blocking like window.confirm: re-check what a background refresh may have changed meanwhile.
  if (info && info.hidden && (rowsLocked() || !((provider && provider.models) || []).some((m) => m.id === id))) {
    markSelected(selectedModel());
    return;
  }
  markSelected(id);
  pvModelBusy = true;
  setRowsLocked(true);
  try {
    const res = await api("/api/provider/model", { method: "POST", body: JSON.stringify({ model: id }) });
    if (provider && provider.model) { provider.model.current = res.model; provider.model.saved = res.model; provider.model.savedMissing = false; provider.model.source = "saved"; }
    pvModelBusy = false;
    renderProvider();
    msg.hidden = false;
    msg.className = "pv-meta ok";
    const warning = providerWarningText(res);
    msg.textContent = t("pv.modelChanged", { model: modelLabel(res.model, provider && provider.models) }) + (warning ? ` (${warning})` : "") + (info && info.hidden ? ` · ${t("pv.hiddenWarn")}` : "");
    if (info && info.hidden) msg.className = "pv-meta warn";
    await refreshMe().catch(() => {});
  } catch (err) {
    pvModelBusy = false;
    markSelected(prev);
    renderProvider();
    msg.hidden = false;
    msg.className = "pv-meta error";
    msg.textContent = providerErrorText(err.code || "network", err.code ? err.message : "", err.params);
  }
});

// ---- built-in providers (GET /api/providers), sign-in cards, the composer's model chip and menu ----------------------
// The providers page lists every built-in provider below the CLIProxyAPI card (the custom provider, the form above).
// A sign-in runs in one inline card at a time (POST /login -> long-poll GET /login/<flow>?after=<seq> -> answers);
// closing the card, leaving the page or the tab cancels it, which frees its callback port on the server. Typed answers
// stay in their input only until sent: never kept in variables, texts, storage, notices or the console.
const { errText, sortProviders, filterProviders, providerRowStatus, signInText, thinkingLabel, modelKey, groupModelRows, modelRowText, mergeFavorites, filterModelRows, modelRefLabel, projectModelRef, projectModelText, stepIndex, typeAhead, blockReason, signInChange, signInNext, flowErrorText, flowNoticeDom, hasCodeTag, CODE_MODES } = window.PiaynLib;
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
let provRows = null, provLoading = null, provMsg = null, provLegacyOpen = false;
let flow = null; // the sign-in card: { provider, name, type, id, seq, events, pending, state, error, warnings, defaultSet, def, answered, answerErr, busy, el }
// The open session's next model (GET /api/sessions/:id/model): its own (modelSet) or the default. sessionGen drops
// answers that arrive after a newer request or a session switch.
let sessionInfo = null, sessionGen = 0;
let modelRows = null, modelsAt = 0, modelsLoading = null, modelMsg = null;
let codeModeState = null; // {mode, pinned} from GET /api/models (Settings > Models' code mode)
let autoTitlesState = null; // true / false from GET /api/models (Settings > Models' session titles, Stage 2.5r); null: not loaded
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

// -- providers list
function setProvMsg(fn, kind) {
  provMsg = fn ? { fn, kind } : null;
  msgLine($("prov-msg"), fn, kind);
}
function loadProviders() {
  provLoading ??= api("/api/providers")
    .then((r) => { provRows = Array.isArray(r.providers) ? r.providers : []; renderProvRows(); })
    .catch((err) => { if (!loggedOut(err)) setProvMsg(() => t("prov.load_failed", { error: errText(err.code, err.message) }), "error"); })
    .finally(() => { provLoading = null; });
  return provLoading;
}
function provButton(label, iconName, onclick, cls) {
  const b = el("button", `btn btn-sm ${cls || "btn-outline"}`);
  b.type = "button";
  b.append(icon(iconName), el("span", "", label));
  b.onclick = onclick;
  return b;
}
function provRow(r) {
  const row = el("div", "prov-row");
  row.setAttribute("role", "listitem");
  row.dataset.id = r.id;
  const st = providerRowStatus(r);
  const head = el("div", "prov-head"), txt = el("div", "prov-text"), name = el("span", "prov-name");
  const dot = el("span", "prov-dot");
  dot.dataset.tone = st.tone;
  name.append(dot, el("span", "", r.name));
  if (r.legacy) name.append(el("span", "tag", t("prov.legacy")));
  const status = el("span", "prov-status", st.text + (r.configured && r.modelCount ? ` · ${t("prov.models_n", { count: r.modelCount })}` : ""));
  status.dataset.tone = st.tone;
  txt.append(name, status);
  const hint = st.envManaged ? t("prov.env_hint") : r.extra && !r.configured ? t(`prov.extra.${r.extra}`) : "";
  if (hint) txt.append(el("span", "prov-hint", hint));
  const acts = el("div", "prov-actions");
  if (r.oauth) acts.append(provButton(signInText(r), "log-in", () => startFlow(r, "oauth"), !r.configured || r.needsSignIn ? "btn-primary" : "btn-outline"));
  if (r.apiKeyLogin) acts.append(provButton(t("prov.api_key"), "key", () => startFlow(r, "api_key"), !r.configured && !r.oauth ? "btn-primary" : "btn-outline"));
  if (st.canLogout) acts.append(provButton(t("prov.logout"), "log-out", () => logoutProvider(r), "btn-ghost"));
  head.append(txt, acts);
  row.append(head);
  if (flow && flow.provider === r.id && flow.el) row.append(flow.el);
  return row;
}
/** Rows for the search box; the sign-in card moves into its new row (its typed input and focus survive). */
function renderProvRows() {
  const custom = (provRows || []).find((r) => r.kind === "custom");
  if (custom) {
    const st = providerRowStatus(custom), s = $("pv-card-status");
    s.textContent = st.text + (custom.configured && custom.modelCount ? ` · ${t("prov.models_n", { count: custom.modelCount })}` : "");
    s.dataset.tone = st.tone;
  }
  if (!provRows) return;
  const q = $("prov-q").value, shown = filterProviders(sortProviders(provRows), q);
  $("pv-card").hidden = !!custom && !shown.includes(custom);
  const focused = flow && flow.el && flow.el.contains(document.activeElement) ? document.activeElement : null;
  // (Stage 4.7q) the OpenAI-compatible endpoints (kind "endpoint") have their own card (app.d/endpoints.js)
  const builtins = shown.filter((r) => r.kind !== "custom" && r.kind !== "endpoint"), legacy = builtins.filter((r) => r.legacy);
  const kids = builtins.filter((r) => !r.legacy).map(provRow);
  if (legacy.length) {
    const d = el("details", "prov-legacy");
    d.open = provLegacyOpen || !!q.trim() || legacy.some((r) => flow && flow.provider === r.id);
    d.append(el("summary", "", t("prov.legacy_group", { count: legacy.length })), ...legacy.map(provRow));
    d.addEventListener("toggle", () => { if (!$("prov-q").value.trim()) provLegacyOpen = d.open; });
    kids.push(d);
  }
  $("prov-list").replaceChildren(...kids);
  if (focused && focused.isConnected) focused.focus();
  const empty = $("prov-empty");
  empty.hidden = shown.length > 0;
  if (!shown.length) empty.textContent = t("prov.no_match", { query: q.trim() });
}
$("prov-q").addEventListener("input", renderProvRows);
$("prov-q").addEventListener("keydown", (e) => {
  if (e.key === "Escape" && $("prov-q").value) { e.preventDefault(); e.stopPropagation(); $("prov-q").value = ""; renderProvRows(); }
});
// the CLIProxyAPI card: open while it is the only way in (nothing configured) or as the user left it
try { $("pv-card").open = localStorage.getItem("piayn-pv-card") === "1"; } catch {}
$("pv-card").addEventListener("toggle", () => { try { localStorage.setItem("piayn-pv-card", $("pv-card").open ? "1" : "0"); } catch {} });
$("prov-check").onclick = async () => {
  const b = $("prov-check"), label = b.querySelector("span");
  if (b.disabled) return;
  b.disabled = true;
  label.textContent = t("prov.checking");
  try {
    const r = await api("/api/providers/check", { method: "POST", body: "{}" });
    provRows = Array.isArray(r.providers) ? r.providers : provRows;
    renderProvRows();
    const late = !!(r.sweep && r.sweep.timedOut);
    setProvMsg(() => t(late ? "prov.check_timeout" : "prov.checked"), late ? "warn" : "ok");
    refreshMe().catch(() => {});
  } catch (err) {
    if (!loggedOut(err)) setProvMsg(() => t("prov.action_failed", { error: errText(err.code, err.message, err.params) }), "error");
  } finally { b.disabled = false; label.textContent = t("prov.check"); }
};
async function logoutProvider(r) {
  const ok = await confirmDanger({
    title: () => t("prov.logout_title", { name: r.name }),
    body: () => [["cf-warn", t("prov.logout_confirm", { name: r.name })]],
    ok: () => t("prov.logout"),
    cancel: () => t("ctx.cancel"),
  });
  if (!ok) return;
  try {
    const res = await api(`/api/providers/${encodeURIComponent(r.id)}/logout`, { method: "POST", body: "{}" });
    const fallback = Array.isArray(res.warnings) && res.warnings.includes("env_fallback");
    setProvMsg(() => t("prov.logged_out", { name: r.name }) + (fallback ? ` · ${t("warn.env_fallback")}` : ""), fallback ? "warn" : "ok");
  } catch (err) {
    if (loggedOut(err)) return;
    setProvMsg(() => t("prov.action_failed", { error: errText(err.code, err.message, err.params) }), "error");
  }
  afterProviderChange();
}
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
    if (noticeAction === signInAction) { if (next) showSignIn(next); else notice(""); }
  }
  if (!flowActive()) afterProviderChange(); // (a running sign-in refreshes everything when it ends)
}
App.onSse("providers", (ev) => onSignInChange(ev.data), { stream: "both", order: 20 }); // a provider's sign-in expired or works again
/** After a sign-in, logout or CLIProxyAPI change: the list, /api/me, the models and the open session's chip. */
function afterProviderChange() {
  modelsAt = 0;
  loadProviders();
  refreshMe().catch(() => {});
  if (current) refreshSessionModel();
  loadProjects().catch(() => {}); // the projects' defaultModelState (chip, send gate, "Follow ..." row) may have changed
  if (modelRows) loadModels(true).then(() => { renderChip(); if (!$("model-menu").hidden) renderModelMenu(); if (page === "settings" && settingsTab === "models") renderSettingsModels(); }).catch(() => {});
}

// -- sign-in card
const flowActive = () => !!(flow && (flow.state === "running" || flow.state === "starting"));
function cancelFlowId(id, keepalive) {
  fetch(`/api/providers/login/${id}/cancel`, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: "{}", keepalive: !!keepalive }).catch(() => {});
}
/** Close the card; a running sign-in is cancelled. */
function closeFlow() {
  const f = flow;
  if (!f) return;
  flow = null;
  if ((f.state === "running" || f.state === "starting") && f.id) cancelFlowId(f.id);
  if (f.state === "running" || f.state === "starting") f.state = "closed"; // ends its poll loop
  if (f.el) f.el.remove();
}
addEventListener("pagehide", () => { if (flow && flow.id && flow.state === "running") cancelFlowId(flow.id, true); });
async function startFlow(r, type) {
  closeFlow(); // one card at a time
  const f = { provider: r.id, name: r.name, type, id: "", seq: 0, events: [], pending: "", state: "starting", answered: new Map(), el: el("div", "flow-card") };
  f.el.setAttribute("role", "group");
  flow = f;
  renderFlow(f);
  renderProvRows();
  try {
    const res = await api(`/api/providers/${encodeURIComponent(r.id)}/login`, { method: "POST", body: JSON.stringify({ type }) });
    if (flow !== f) { if (res.flowId) cancelFlowId(res.flowId); return; }
    f.id = res.flowId;
    f.state = "running";
  } catch (err) {
    if (flow !== f) return;
    if (loggedOut(err)) { closeFlow(); return; }
    f.state = "failed";
    f.error = { code: err.code || "login_failed", detail: err.code ? "" : String(err.message || "") };
    renderFlow(f);
    return;
  }
  renderFlow(f);
  pollFlow(f);
}
function mergeFlow(f, snap) {
  for (const ev of Array.isArray(snap.events) ? snap.events : []) if (ev && ev.seq > f.seq) { f.events.push(ev); f.seq = ev.seq; }
  if (Number(snap.seq) > f.seq) f.seq = Number(snap.seq);
  f.pending = snap.pending || "";
  f.state = snap.state === "done" || snap.state === "failed" ? snap.state : "running";
  f.error = snap.error;
  f.warnings = Array.isArray(snap.warnings) ? snap.warnings : [];
  f.defaultSet = !!snap.defaultSet;
  f.def = snap.default || null;
}
async function pollFlow(f) {
  while (flow === f && f.state === "running") {
    const t0 = Date.now(), before = `${f.seq}|${f.pending}|${f.state}`;
    let snap;
    try { snap = await api(`/api/providers/login/${f.id}?after=${f.seq}`); } catch (err) {
      if (flow !== f) return;
      if (err.code === "flow_gone") { f.state = "failed"; f.error = { code: "flow_gone", detail: "" }; renderFlow(f); return; }
      if (loggedOut(err)) return;
      await pause(2000);
      continue;
    }
    if (flow !== f || f.state !== "running") return;
    mergeFlow(f, snap);
    const same = `${f.seq}|${f.pending}|${f.state}` === before;
    if (!same) renderFlow(f); // an empty long-poll (about every 25 s) leaves the card, its focus and a "Copied" label alone
    if (same && Date.now() - t0 < 1000) await pause(1000); // never a tight loop
  }
  if (flow === f && f.state === "done") afterProviderChange();
}
// Focusable parts of the card that survive a rebuild: found again by selector and position (an option by its id).
const FLOW_FOCUS = [".flow-x", ".flow-opt", ".flow-copy", ".flow-link", ".flow-submit", ".flow-retry", ".flow-detail summary"];
function flowFocusKey(box) {
  const a = document.activeElement;
  if (!a || !box.contains(a)) return null;
  for (const sel of FLOW_FOCUS) {
    const n = a.closest(sel);
    if (n && box.contains(n)) return { sel, opt: n.dataset.opt, i: [...box.querySelectorAll(sel)].indexOf(n) };
  }
  return null;
}
function restoreFlowFocus(box, k) {
  if (!k) return false;
  const all = [...box.querySelectorAll(k.sel)];
  const n = k.opt !== undefined ? all.find((x) => x.dataset.opt === k.opt) : all[k.i];
  if (!n) return false;
  n.focus();
  return true;
}
/** The card from the flow's events; what is typed in the open answer field and the focused control are carried over. */
function renderFlow(f) {
  if (!f.el) return;
  const old = f.el.querySelector("[data-answer]");
  const keep = old ? { pid: old.dataset.answer, value: old.value, focus: document.activeElement === old } : null;
  const fk = flowFocusKey(f.el);
  f.el.setAttribute("aria-label", t("flow.title", { name: f.name }));
  const head = el("div", "flow-head");
  head.append(el("span", "flow-title", t("flow.title", { name: f.name })));
  const x = el("button", "icon-btn flow-x");
  x.type = "button";
  const xl = t(flowActive() && flow === f ? "flow.cancel" : "flow.close");
  x.title = xl;
  x.setAttribute("aria-label", xl);
  x.append(icon("x"));
  x.onclick = () => {
    const pid = f.provider;
    closeFlow();
    const b = $("prov-list").querySelector(`.prov-row[data-id="${CSS.escape(pid)}"] .prov-actions button`);
    if (b) b.focus();
  };
  head.append(x);
  const body = el("div", "flow-body");
  for (const ev of f.events) {
    const n = ev.kind === "prompt" ? promptDom(f, ev) : flowNoticeDom(document, ev);
    if (n) body.append(n);
  }
  const foot = el("div", "flow-foot");
  if (f.state === "starting" || (f.state === "running" && !f.pending)) foot.append(icon("loader", "spin"), el("span", "", t("flow.waiting")));
  else if (f.state === "done") {
    foot.classList.add("ok");
    foot.append(icon("check"), el("span", "", t("flow.done")));
    const notes = [];
    if (f.defaultSet) notes.push(t("warn.default_set", { model: f.def ? `${f.def.provider}/${f.def.modelId}` : "" }));
    if ((f.warnings || []).includes("short_key")) notes.push(t("warn.short_key"));
    for (const n of notes) foot.append(el("p", "flow-note", n));
  } else if (f.state === "failed") {
    const code = (f.error && f.error.code) || "login_failed";
    foot.classList.add("error");
    foot.append(icon("alert"), el("span", "", flowErrorText(code)));
    const detail = f.error && f.error.detail && f.error.detail !== code ? String(f.error.detail) : "";
    if (detail) {
      const d = el("details", "flow-detail");
      d.append(el("summary", "", t("flow.details")), el("pre", "", detail));
      foot.append(d);
    }
    const retry = provButton(t("flow.retry"), "rotate-ccw", () => { const r = (provRows || []).find((x) => x.id === f.provider) || { id: f.provider, name: f.name }; startFlow(r, f.type); }, "btn-outline");
    retry.classList.add("flow-retry");
    foot.append(retry);
  }
  f.el.replaceChildren(head, body, foot);
  const n0 = keep && f.el.querySelector("[data-answer]");
  if (n0 && n0.dataset.answer === keep.pid) n0.value = keep.value;
  const step = `${f.pending}|${f.state}`;
  if (n0 && n0.dataset.answer === keep.pid && keep.focus) n0.focus();
  else if (restoreFlowFocus(f.el, fk) && f.autoStep === step) { /* same step: the focus stays where it was */ }
  else if (flow === f && page === "settings" && settingsTab === "providers" && f.autoStep !== step) {
    f.autoStep = step;
    // a new step: put the keyboard on it (the recommended option of a choice, or the answer field)
    const n = f.el.querySelector("[data-answer]") || f.el.querySelector(".flow-opt.btn-primary") || f.el.querySelector(".flow-opt");
    if (n && (document.activeElement === document.body || f.el.contains(document.activeElement) || !document.activeElement)) n.focus();
  }
}
function promptDom(f, ev) {
  const box = el("div", `flow-ev flow-prompt flow-${ev.type}`);
  const active = f.state === "running" && f.pending === ev.promptId && !f.answered.has(ev.promptId);
  box.append(el("div", "flow-msg", String(ev.message || "")));
  if (!active) {
    box.classList.add("past");
    if (f.answered.has(ev.promptId)) { const a = f.answered.get(ev.promptId); box.append(el("span", "tag", a ? `${t("flow.answered")} · ${a}` : t("flow.answered"))); }
    return box;
  }
  if (ev.type === "select") {
    const opts = el("div", "flow-options");
    for (const o of Array.isArray(ev.options) ? ev.options : []) {
      const rec = o.id === ev.recommended;
      const b = el("button", `btn flow-opt ${rec ? "btn-primary" : "btn-outline"}`);
      b.type = "button";
      b.dataset.opt = String(o.id);
      const lbl = el("span", "flow-opt-text");
      lbl.append(el("span", "flow-opt-label", String(o.label || o.id)));
      if (o.description) lbl.append(el("span", "flow-opt-desc", String(o.description)));
      b.append(lbl);
      if (rec) b.append(el("span", "tag flow-rec", t("flow.recommended")));
      b.onclick = () => answerFlow(f, ev, o.id, String(o.label || o.id));
      opts.append(b);
    }
    box.append(opts);
  } else {
    const form = el("form", "flow-form");
    form.noValidate = true;
    let input;
    if (ev.type === "manual_code") {
      box.append(el("p", "field-hint", t("flow.paste_hint")));
      input = el("textarea", "input flow-input");
      input.rows = 2;
      input.maxLength = 4096;
      input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } });
    } else {
      input = el("input", "input flow-input");
      input.type = ev.type === "secret" ? "password" : "text";
      input.autocomplete = ev.type === "secret" ? "new-password" : "off";
      input.maxLength = ev.type === "secret" ? 8192 : 2048;
    }
    input.setAttribute("autocapitalize", "off");
    input.spellcheck = false;
    input.dataset.answer = ev.promptId;
    if (ev.placeholder) input.placeholder = String(ev.placeholder);
    input.setAttribute("aria-label", String(ev.message || ""));
    const submit = el("button", "btn btn-primary flow-submit", t("flow.submit"));
    submit.type = "submit";
    form.append(input, submit);
    form.onsubmit = (e) => { e.preventDefault(); answerFlow(f, ev, input.value, "", input); };
    box.append(form);
    if (ev.type === "secret") box.append(el("p", "field-hint", t("flow.secret_hint")));
  }
  if (f.answerErr && f.answerErr.pid === ev.promptId) box.append(el("p", "flow-err", f.answerErr.fn()));
  return box;
}
async function answerFlow(f, ev, value, shown, input) {
  if (f.busy || flow !== f) return;
  if (ev.type !== "text" && !String(value).trim()) {
    f.answerErr = { pid: ev.promptId, fn: () => t("err.empty_answer") };
    renderFlow(f);
    const n = f.el.querySelector("[data-answer]");
    if (n) n.focus();
    return;
  }
  f.busy = true;
  f.answerErr = null;
  try {
    await api(`/api/providers/login/${f.id}/answer`, { method: "POST", body: JSON.stringify({ promptId: ev.promptId, value: String(value) }) });
    if (input) input.value = ""; // gone from the page once the server has it
    f.answered.set(ev.promptId, shown);
  } catch (err) {
    if (err.code === "prompt_gone") f.answered.set(ev.promptId, "");
    else if (err.code === "flow_gone") { f.state = "failed"; f.error = { code: "flow_gone", detail: "" }; }
    else if (!loggedOut(err)) f.answerErr = { pid: ev.promptId, fn: () => errText(err.code, err.message, err.params) };
  } finally { f.busy = false; }
  if (flow === f) renderFlow(f);
}
// device codes: copy with the same fallback as code blocks
$("prov-list").addEventListener("click", async (e) => {
  const b = e.target.closest(".flow-copy");
  if (!b) return;
  const ok = await copyText(b.dataset.copy || "");
  const label = b.querySelector("span");
  label.textContent = t(ok ? "code.copied" : "code.copyFailed");
  clearTimeout(b.__t);
  b.__t = setTimeout(() => { label.textContent = t("flow.copy_code"); }, 1500);
});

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
function loadModels(force) {
  if (modelRows && !force && Date.now() - modelsAt < 30000) return Promise.resolve(modelRows);
  modelsLoading ??= api("/api/models")
    .then((r) => {
      modelRows = Array.isArray(r.models) ? r.models : []; modelsAt = Date.now();
      if (typeof r.codeMode === "string") codeModeState = { mode: r.codeMode, pinned: !!r.codeModePinned };
      if (typeof r.autoTitles === "boolean" && !titlesBusy) autoTitlesState = r.autoTitles;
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
    if (page === "settings" && settingsTab === "models") renderSettingsModels();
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
// -- settings > models: the default model (new sessions and every session that follows the default) and its thinking
// level. Rows come from GET /api/models (shared with the chip's menu); the current default from /api/me.
let smMsg = null, smBusy = false, smOpen = false; // smOpen: the default model's list unfolded (Stage 3.8k, syncSmFold)
function setSmMsg(fn, kind) {
  smMsg = fn ? { fn, kind } : null;
  msgLine($("sm-msg"), fn, kind);
}
function loadSettingsModels() {
  renderSettingsModels();
  refreshMe().catch(() => {});
  loadModels(true).then(() => { renderChip(); if (page === "settings" && settingsTab === "models") renderSettingsModels(); })
    .catch((err) => { if (!loggedOut(err)) setSmMsg(() => t("model.load_failed", { error: errText(err.code, err.message) }), "error"); });
}
const defaultRef = () => (meDefault ? { provider: meDefault.provider, modelId: meDefault.modelId } : null);
/** A radio row for a model list of settings (models, a project's default): `name` groups the inputs, `cur` is checked. */
function modelRadioRow(name, value, label, sub, on, locked, tags) {
  const row = el("label", on ? "pv-model selected" : locked ? "pv-model locked" : "pv-model");
  if (on && locked) row.classList.add("locked");
  const input = el("input");
  input.type = "radio";
  input.name = name;
  input.value = value;
  input.checked = on;
  input.disabled = locked;
  const txt = el("span", "pv-text");
  txt.append(el("span", "pv-name", label));
  if (sub) txt.append(el("span", "pv-id", sub));
  row.append(input, txt);
  if (tags) row.append(tags);
  return row;
}
/** The model rows (GET /api/models) grouped by provider as radio rows, those in `keep` (filterModelRows) only. */
function modelRadioGroups(rows, keep, cur, name, locked) {
  const kids = [];
  for (const g of groupModelRows(rows, favoritesState)) {
    const ms = g.models.filter((m) => keep.has(modelKey(m.provider, m.id)));
    if (!ms.length) continue;
    const box = el("div", g.favorites ? "pv-group fav" : "pv-group");
    box.setAttribute("role", "group");
    box.setAttribute("aria-label", g.label);
    box.append(el("div", "pv-group-h", g.label));
    for (const m of ms) {
      const k = modelKey(m.provider, m.id);
      const tags = modelTags(m, "pv-tags");
      box.append(modelRadioRow(name, k, m.name || m.id, k, k === cur, locked, tags));
    }
    kids.push(box);
  }
  return kids;
}
/**
 * Arrow keys / Home / End move between the radio rows named `name` in `list` without choosing (a native radio group
 * would save on each step); Enter chooses the focused row, as do Space and a click.
 */
function modelRadioKeys(e, list, name) {
  const input = e.target;
  if (!input || input.name !== name || e.altKey || e.ctrlKey || e.metaKey) return;
  const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
  if (step || e.key === "Home" || e.key === "End") {
    e.preventDefault();
    const ins = [...list.querySelectorAll(`input[name="${name}"]`)].filter((i) => !i.disabled);
    const i = ins.indexOf(input);
    const j = e.key === "Home" ? 0 : e.key === "End" ? ins.length - 1 : Math.max(0, Math.min(ins.length - 1, i + step));
    if (ins[j]) { ins[j].focus(); ins[j].scrollIntoView({ block: "nearest" }); }
  } else if (e.key === "Enter") { e.preventDefault(); if (!input.checked) input.click(); }
}
function renderSettingsModels() {
  // locked only while pinned: a save in flight is guarded in saveDefault (disabling would drop the keyboard focus)
  const rows = modelRows || [], ref = defaultRef(), locked = mePinned;
  const cur = ref ? modelKey(ref.provider, ref.modelId) : "", level = (meDefault && meDefault.thinkingLevel) || "off";
  $("sm-current-name").textContent = ref ? modelRefLabel(ref, rows) : t("settings.models.none");
  $("sm-current-id").textContent = ref ? cur : "";
  $("sm-lock").hidden = !mePinned;
  $("sm-lock").textContent = mePinned ? t("model.pinned", { model: cur }) : "";
  syncSmFold();
  $("sm-search").hidden = rows.length <= 8;
  // the keyboard stays on the same row / level across a rebuild
  const a = document.activeElement;
  const focusKey = a && a.name === "sm-model" ? a.value : null, focusLevel = a && a.dataset && a.dataset.level && $("sm-think").contains(a) ? a.dataset.level : null;
  const q = $("sm-q").value, keep = filterModelRows(rows, q), kids = modelRadioGroups(rows, keep, cur, "sm-model", locked);
  if (!rows.length) kids.push(el("p", "pv-empty", modelsLoading ? "" : t("model.empty")));
  else if (q.trim() && !keep.size) kids.push(el("p", "pv-empty", t("model.no_match", { query: q.trim() })));
  $("sm-list").replaceChildren(...kids);
  // thinking: the levels the default model supports (the server clamps a saved level to them)
  const m = findModel(ref), levels = m && m.reasoning && Array.isArray(m.thinkingLevels) ? m.thinkingLevels : [];
  $("sm-think-hint").textContent = !ref ? t("settings.models.none") : levels.length > 1 ? t("settings.models.thinkingHint") : t("settings.models.noThinking");
  const btns = levels.length > 1 ? levels.map((lv) => {
    const b = el("button", "seg-btn", thinkingLabel(lv));
    b.type = "button";
    b.setAttribute("role", "radio");
    b.dataset.level = lv;
    b.setAttribute("aria-checked", String(lv === level));
    b.tabIndex = lv === level ? 0 : -1;
    b.disabled = locked;
    return b;
  }) : [];
  if (btns.length && !btns.some((b) => b.tabIndex === 0)) btns[0].tabIndex = 0;
  $("sm-think").replaceChildren(...btns);
  $("sm-think").hidden = !btns.length;
  const back = (focusKey && [...$("sm-list").querySelectorAll("input")].find((i) => i.value === focusKey && !i.disabled)) || (focusLevel && btns.find((b) => b.dataset.level === focusLevel && !b.disabled));
  if (back) back.focus();
  renderCodeMode();
}
// -- settings > models: code mode (off / on / only / auto), from GET /api/models (codeMode, codeModePinned). Saved on
// the server; it applies from each session's next message. The select is disabled while a save is in flight and when
// --code-mode pins it.
let codeModeBusy = false, codeModeMsg = null;
function setCodeModeMsg(fn, kind) {
  codeModeMsg = fn ? { fn, kind } : null;
  msgLine($("sm-code-msg"), fn, kind);
}
function renderCodeMode() {
  const sel = $("st-codemode"), st = codeModeState || { mode: "off", pinned: false };
  const want = codeModeBusy ? sel.value : st.mode;
  const opts = CODE_MODES.map((m) => { const o = el("option", "", t(`settings.codeMode.${m}`)); o.value = m; return o; });
  sel.replaceChildren(...opts);
  sel.value = CODE_MODES.includes(want) ? want : "off";
  sel.disabled = codeModeBusy || st.pinned || !codeModeState;
  $("sm-code-hint").textContent = t(`settings.codeMode.hint.${sel.value}`);
  $("sm-code-lock").hidden = !st.pinned;
  $("sm-code-lock").textContent = st.pinned ? t("settings.codeMode.pinned") : "";
  // the default model's provider hint (CLIProxyAPI tool_mode)
  const m = findModel(defaultRef()), tm = m && m.toolMode;
  $("sm-code-model").hidden = !tm;
  $("sm-code-model").textContent = tm === "code_mode_only" ? t("settings.codeMode.modelHint") : tm === "code_mode" ? t("settings.codeMode.modelHintOn") : "";
  if (codeModeMsg) setCodeModeMsg(codeModeMsg.fn, codeModeMsg.kind);
  renderTitles();
}
$("st-codemode").addEventListener("change", async () => {
  const sel = $("st-codemode"), mode = sel.value, prev = codeModeState ? codeModeState.mode : "off";
  if (codeModeBusy || mode === prev) return;
  codeModeBusy = true;
  renderCodeMode();
  try {
    const r = await api("/api/settings/codemode", { method: "POST", body: JSON.stringify({ mode }) });
    codeModeState = { ...(codeModeState || { pinned: false }), mode: typeof r.codeMode === "string" ? r.codeMode : mode };
    const saved = codeModeState.mode;
    setCodeModeMsg(() => t("settings.codeMode.saved", { mode: t(`settings.codeMode.${saved}`) }), "ok");
  } catch (err) {
    codeModeState = { ...(codeModeState || { pinned: false }), mode: prev };
    if (!loggedOut(err)) setCodeModeMsg(() => (err.code && I18N.has(`err.${err.code}`) ? errText(err.code, err.message, err.params) : t("settings.codeMode.error")), "error");
  }
  codeModeBusy = false;
  renderCodeMode();
  sel.focus();
});
async function saveDefault(body, okText) {
  if (mePinned || smBusy) return;
  smBusy = true;
  try {
    const r = await api("/api/models/default", { method: "POST", body: JSON.stringify(body) });
    const d = r.default || body;
    smBusy = false;
    setSmMsg(() => okText(d), "ok");
    await refreshMe().catch(() => {}); // footer, chip, composer (applyMe re-renders this tab)
  } catch (err) {
    smBusy = false;
    if (loggedOut(err)) return;
    setSmMsg(() => t("model.change_failed", { error: errText(err.code, err.message, err.params) }), "error");
  }
  renderSettingsModels();
}
// The default model card is folded (Stage 3.8k, D153): the current default and [Change]; the search and the whole list
// (#sm-pick) show once it is pressed and stay open (a choice keeps them: the keyboard stays on its row) until it is
// pressed again or the page reloads. Under --model (mePinned) the button is disabled and the list folded (#sm-lock says why).
function syncSmFold() {
  const open = smOpen && !mePinned;
  $("sm-pick").hidden = !open;
  $("sm-change").disabled = mePinned;
  $("sm-change").setAttribute("aria-expanded", String(open));
  $("sm-change-t").textContent = t(open ? "settings.models.fold" : "settings.models.change");
}
$("sm-change").onclick = () => {
  smOpen = !smOpen;
  syncSmFold();
  if (!smOpen || mePinned) return;
  // into the list: the search when it shows, else the chosen row (or the first)
  const ins = [...$("sm-list").querySelectorAll('input[name="sm-model"]')].filter((i) => !i.disabled);
  const to = !$("sm-search").hidden ? $("sm-q") : ins.find((i) => i.checked) || ins[0];
  if (to) { to.focus(); to.scrollIntoView({ block: "nearest" }); }
};
$("sm-q").addEventListener("input", renderSettingsModels);
$("sm-q").addEventListener("keydown", (e) => {
  if (e.key === "Escape" && $("sm-q").value) { e.preventDefault(); e.stopPropagation(); $("sm-q").value = ""; renderSettingsModels(); }
});
// As in the CLIProxyAPI list: arrow keys move between rows without choosing (modelRadioKeys).
$("sm-list").addEventListener("keydown", (e) => modelRadioKeys(e, $("sm-list"), "sm-model"));
$("sm-list").addEventListener("change", (e) => {
  const input = e.target;
  if (!input || input.name !== "sm-model") return;
  const m = (modelRows || []).find((x) => modelKey(x.provider, x.id) === input.value);
  if (!m) return;
  // keep the current thinking level when the new model has it (else the server's default for that model applies)
  const lv = meDefault && meDefault.thinkingLevel;
  const keepLevel = lv && m.reasoning && Array.isArray(m.thinkingLevels) && m.thinkingLevels.includes(lv);
  saveDefault({ provider: m.provider, modelId: m.id, ...(keepLevel ? { thinkingLevel: lv } : {}) }, (d) => t("model.default_saved", { model: `${d.provider}/${d.modelId}` }));
});
radioGroup($("sm-think"), (b) => {
  const ref = defaultRef();
  if (!ref || b.getAttribute("aria-checked") === "true") return;
  saveDefault({ ...ref, thinkingLevel: b.dataset.level }, (d) => t("settings.models.thinkingSaved", { level: thinkingLabel(d.thinkingLevel || b.dataset.level) }));
}, true);

// -- settings > general: language (the select is filled by syncLangPickers), theme, the busy-input mode
/**
 * A row of role="radio" buttons: arrows / Home / End move the focus and choose (moveOnly: only move; for choices that
 * save to the server), Space / Enter / a click choose.
 */
function radioGroup(group, pick, moveOnly) {
  group.addEventListener("keydown", (e) => {
    const bs = [...group.querySelectorAll('[role="radio"]')].filter((b) => !b.disabled), i = bs.indexOf(document.activeElement);
    const k = { ArrowDown: "ArrowDown", ArrowRight: "ArrowDown", ArrowUp: "ArrowUp", ArrowLeft: "ArrowUp", Home: "Home", End: "End" }[e.key];
    if (i < 0 || !k || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    const b = bs[stepIndex(bs.length, i, k)];
    b.focus();
    if (!moveOnly) pick(b);
  });
  group.addEventListener("click", (e) => { const b = e.target.closest('[role="radio"]'); if (b && !b.disabled && group.contains(b)) pick(b); });
}
function setRadio(b, on) { b.setAttribute("aria-checked", String(on)); b.tabIndex = on ? 0 : -1; }
function syncSettingsGeneral() {
  for (const b of $("sg-theme").querySelectorAll("[data-theme-opt]")) setRadio(b, b.dataset.themeOpt === themePref);
  for (const b of $("sg-busy").querySelectorAll("[data-busy-opt]")) setRadio(b, b.dataset.busyOpt === busyMode);
  for (const b of $("sg-think").querySelectorAll("[data-think-opt]")) setRadio(b, (b.dataset.thinkOpt === "show") === showThinking);
  $("sg-fold").checked = foldActivity;
  for (const k of Object.keys(APPEARANCE)) for (const b of $(`sg-${k}`).querySelectorAll(`[data-${k}-opt]`)) setRadio(b, b.getAttribute(`data-${k}-opt`) === appearance[k]);
}
radioGroup($("sg-theme"), (b) => setTheme(b.dataset.themeOpt));
for (const k of Object.keys(APPEARANCE)) radioGroup($(`sg-${k}`), (b) => setAppearance(k, b.getAttribute(`data-${k}-opt`)));
$("sg-keys").onclick = () => openKeys();
radioGroup($("sg-busy"), (b) => setBusyMode(b.dataset.busyOpt));
radioGroup($("sg-think"), (b) => setShowThinking(b.dataset.thinkOpt === "show"));
$("sg-fold").onchange = () => setFoldActivity($("sg-fold").checked);
syncSettingsGeneral();

// -- settings > general > about (Stage 2.5v): GET /api/version (package.json version, git commit, Bun), fetched the
// first time the tab shows (a restart reloads the page, so once per page); a failure is retried on the next visit.
let aboutInfo = null, aboutFailed = false, aboutLoading = false;
function renderAbout() {
  const dl = $("sg-about");
  dl.replaceChildren();
  for (const [key, value, muted] of aboutRows(aboutInfo)) {
    const dt = document.createElement("dt"), dd = document.createElement("dd");
    dt.textContent = t(key);
    dd.textContent = value;
    if (muted) dd.className = "muted";
    dl.append(dt, dd);
  }
  const msg = $("sg-about-msg");
  msg.hidden = !aboutFailed;
  msg.textContent = aboutFailed ? t("about.loadFailed") : "";
}
App.on("relocalize", renderAbout, 180); // its labels
async function loadAbout() {
  if (aboutInfo || aboutLoading) return;
  aboutLoading = true;
  try { aboutInfo = await api("/api/version"); aboutFailed = false; } catch (err) { if (err.message !== "unauthorized") aboutFailed = true; } finally { aboutLoading = false; }
  renderAbout();
}

// -- settings > models: session titles (Stage 2.5r, src/titles.ts): by the first message (off) or written by the
// session's model after its first answer (on), from GET /api/models (autoTitles). Saved on the server (POST
// /api/settings/titles {on}); the buttons are disabled until the setting is known and while a save is in flight.
let titlesBusy = false, titlesMsg = null;
function setTitlesMsg(fn, kind) {
  titlesMsg = fn ? { fn, kind } : null;
  msgLine($("sm-titles-msg"), fn, kind);
}
function renderTitles() {
  for (const b of $("sm-titles").querySelectorAll("[data-titles-opt]")) {
    setRadio(b, (b.dataset.titlesOpt === "on") === (autoTitlesState === true));
    b.disabled = titlesBusy || autoTitlesState === null;
  }
  if (titlesMsg) setTitlesMsg(titlesMsg.fn, titlesMsg.kind);
}
async function saveAutoTitles(on) {
  if (titlesBusy || autoTitlesState === null || on === autoTitlesState) return;
  const prev = autoTitlesState, refocus = $("sm-titles").contains(document.activeElement);
  titlesBusy = true;
  autoTitlesState = on;
  renderTitles();
  try {
    const r = await api("/api/settings/titles", { method: "POST", body: JSON.stringify({ on }) });
    autoTitlesState = r.autoTitles === true;
    const saved = autoTitlesState;
    setTitlesMsg(() => t(saved ? "settings.autoTitles.savedOn" : "settings.autoTitles.savedOff"), "ok");
  } catch (err) {
    autoTitlesState = prev;
    if (!loggedOut(err)) setTitlesMsg(() => t("settings.autoTitles.error"), "error");
  }
  titlesBusy = false;
  renderTitles();
  if (refocus) $("sm-titles").querySelector('[aria-checked="true"]')?.focus(); // (the buttons were disabled meanwhile)
}
radioGroup($("sm-titles"), (b) => saveAutoTitles(b.dataset.titlesOpt === "on"));
renderTitles();

// Settings > General > Restart server (Stage 2.5g; shown when /api/me says supervised): POST /api/restart, then
// /api/me until a new process (another boot id) answers, then a reload: a restart is mostly for changed server or
// public/ files, so the page loads afresh rather than only reconnecting its streams. Gives up after 60 s. Only this tab
// reloads: other tabs and devices just reconnect their streams (settings.restart.hint asks to reload them by hand).
let restartMsg = null, restarting = false;
function setRestartMsg(fn, kind) {
  restartMsg = fn ? { fn, kind } : null;
  msgLine($("sg-restart-msg"), fn, kind);
}
App.on("relocalize", () => { if (restartMsg) setRestartMsg(restartMsg.fn, restartMsg.kind); }, 170);
$("sg-restart").addEventListener("click", async () => {
  if (restarting) return;
  const ok = await confirmDanger({
    title: () => t("settings.restart.title"),
    body: () => [["", t("settings.restart.confirm")]],
    ok: () => t("settings.restart.button"),
    cancel: () => t("ctx.cancel"),
  });
  if (!ok || restarting) return;
  restarting = true;
  $("sg-restart").disabled = true;
  setRestartMsg(null);
  const before = lastMe && lastMe.boot;
  try {
    await api("/api/restart", { method: "POST", body: "{}" });
  } catch (err) {
    restarting = false;
    $("sg-restart").disabled = false;
    if (!loggedOut(err)) setRestartMsg(() => t("settings.restart.error", { error: err.code && I18N.has(`err.${err.code}`) ? errText(err.code, err.message, err.params) : err.message }), "error");
    return;
  }
  setRestartMsg(() => t("settings.restart.waiting"), "");
  const until = Date.now() + 60000;
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, 500));
    const r = await fetch("/api/me", { credentials: "same-origin" }).catch(() => null);
    if (r && r.status === 401) { location.reload(); return; } // (the new process wants a login)
    const me = r && r.ok ? await r.json().catch(() => null) : null;
    if (restartedServer(before, me)) { location.reload(); return; }
  }
  restarting = false;
  $("sg-restart").disabled = false;
  setRestartMsg(() => t("settings.restart.timeout"), "error");
});

// ---- the folder picker (#picker): a modal over everything (settings included; #app is inert behind it). Places (home,
// the whole computer, the projects, recent folders), a breadcrumb path bar or a typed path, the shown folder's
// subfolders (GET /api/fs; a click selects, a double click, a tap or Enter opens, Space selects), a new folder (POST
// /api/fs/mkdir). Open adds the selected (else the shown) folder as a project (POST /api/projects; an existing one is
// used as is) and starts a session in it; opened from settings ("add" mode) it only adds the project.
// Stage 3.9f (D166): a place may be on an SSH host (the "pickerPlaces" hook: app.d/ssh.js's remote group): pk.host is
// that host's id while the picker shows its folders (GET /api/fs?host=, POST /api/fs/mkdir {host}, POST /api/projects
// {host, path}), its name before the path bar and the chosen folder ("devbox:/home/u/…"); its folders never join the
// recent list (a path on another machine), and the local places go back to this machine.
const PK_RECENT = "piayn.pickerRecent", PK_HIDDEN = "piayn.pickerHidden";
let pk = null; // { mode, opener, listing, sel, asked, busy, msg: {fn, kind, create?}, pending?: {files, pasted} }
let pkTyped = null; // the folder list's type-ahead state (typeAhead; pickerTypeAhead)
const pkRecent = () => { try { return pushRecent(JSON.parse(localStorage.getItem(PK_RECENT) || "[]"), ""); } catch { return []; } };
try { $("pk-hidden").checked = localStorage.getItem(PK_HIDDEN) === "1"; } catch {}
/**
 * opts.first: opened because a new session needs a project and none can take it (askForProject): "addFirst" (none
 * added) or "noneUsable"; #pk-lead says so and is the dialog's description (aria-describedby: read with the title).
 */
function openPicker(mode, opts = {}) {
  App.closeOverlays("open:picker");
  const a = document.activeElement;
  pk = { mode, opener: a && a !== document.body ? a : null, listing: null, sel: null, asked: 0, busy: false, msg: null, host: null, hostName: "", home: "" };
  // a layer (a history entry of its own): Back / the phone's back gesture closes only the picker
  backStack.open("picker", () => closePicker());
  $("picker").hidden = false;
  const lead = $("pk-lead"), panel = $("picker").querySelector(".pk-panel");
  lead.hidden = !opts.first;
  if (opts.first) {
    lead.dataset.i18n = opts.first === "noneUsable" ? "project.noneUsable" : "project.addFirst"; // a language switch refills it
    lead.textContent = t(lead.dataset.i18n);
    panel.setAttribute("aria-describedby", "pk-lead");
  } else panel.removeAttribute("aria-describedby");
  $("app").inert = true;
  $("pk-path-form").hidden = true;
  $("pk-new-form").hidden = true;
  $("pk-type").setAttribute("aria-expanded", "false");
  $("pk-mkdir").setAttribute("aria-expanded", "false");
  renderPlaces();
  renderPicker();
  $("pk-close").focus();
  pickerGo(null, { focus: true });
}
/**
 * Closes the picker. Unless Back already did, its history entry is taken off too (backStack.close); the returned promise
 * settles once that is done, so a caller that navigates next (Open: a new session's #id) does not race it.
 */
function closePicker() {
  if (!pk) return Promise.resolve();
  const o = pk.opener;
  pk = null;
  pkTyped = null;
  const popped = backStack.close("picker");
  $("picker").hidden = true;
  $("app").inert = false;
  syncInert(); // the drawer / settings state of the sidebar and the chat
  if (!focusBack(o)) {
    if (page === "settings") $(`st-tab-${settingsTab}`).focus();
    else if (!mobile.matches) text.focus();
  }
  return popped;
}
App.overlay("picker", { close: closePicker, closeOn: { login: 10, hashchange: 10 } }); // (showLogin: every overlay closes before the login form shows)
function setPkMsg(fn, kind, create) {
  if (!pk) return;
  pk.msg = fn ? { fn, kind, create } : null;
  const m = $("pk-msg");
  m.hidden = !fn;
  m.className = `pk-msg ${kind || ""}`.trim();
  if (!fn) { m.replaceChildren(); return; }
  const kids = [el("span", "", fn())];
  if (create) { // a typed path that does not exist: offer to create it
    const b = el("button", "btn btn-sm btn-outline pk-create");
    b.type = "button";
    b.append(icon("folder-plus"), el("span", "", t("picker.createIt", { path: create })));
    b.onclick = () => pickerMkdir(create);
    kids.push(b);
  }
  m.replaceChildren(...kids);
}
const pkErr = (err) => requestErrorText(err.code || "", err.message, err.params);
/** Show a folder (null: the server's default, home). A newer request drops an older answer (asked counter). */
async function pickerGo(path, opts = {}) {
  const p = pk;
  if (!p) return;
  const my = ++p.asked;
  const q = new URLSearchParams();
  if (p.host) q.set("host", p.host);
  if (path) q.set("path", path);
  if ($("pk-hidden").checked) q.set("hidden", "1");
  $("pk-list").setAttribute("aria-busy", "true");
  if (!p.listing) $("pk-list").replaceChildren(el("p", "pk-empty", t("picker.loading")));
  try {
    const r = await api(`/api/fs?${q}`);
    if (pk !== p || my !== p.asked) return;
    showListing(r, opts);
  } catch (err) {
    if (pk !== p || my !== p.asked) return;
    $("pk-list").removeAttribute("aria-busy");
    if (loggedOut(err)) return; // showLogin closed the picker
    setPkMsg(() => pkErr(err), "error", opts.typed && err.code === "path_missing" ? String(path) : undefined);
    if (!p.listing) $("pk-list").replaceChildren();
    if (opts.typed) $("pk-path").focus();
  }
}
function showListing(r, opts = {}) {
  const p = pk;
  p.listing = r;
  p.sel = null;
  pkTyped = null; // a new folder: type-ahead starts over
  setPkMsg(null);
  if (!p.host) p.home = r.home || p.home; // (this machine's home: the Home place while a host's folders show)
  if (!p.host) { try { localStorage.setItem(PK_RECENT, JSON.stringify(pushRecent(pkRecent(), r.path))); } catch {} }
  if (opts.typed) { $("pk-path-form").hidden = true; $("pk-type").setAttribute("aria-expanded", "false"); }
  renderPlaces();
  renderPicker();
  if (opts.focus || opts.typed) focusPickerList();
}
function focusPickerList() {
  const items = [...$("pk-list").querySelectorAll(".pk-item")];
  (items.find((b) => b.tabIndex === 0) || items[0] || $("pk-up")).focus();
}
/** A place: a folder on this machine, or (`host`: {id, name}) on an SSH host (Stage 3.9f). */
function placeBtn(label, path, iconName, p, host) {
  const b = el("button", "pk-place");
  b.type = "button";
  b.dataset.path = path;
  if (p) b.append(projSq(p)); else b.append(icon(iconName));
  b.append(el("span", "pk-place-name", label));
  b.title = host ? `${host.name}:${path}` : path;
  if (pk && pk.listing && pk.listing.path === path && (pk.host || null) === (host ? host.id : null)) b.setAttribute("aria-current", "location");
  b.onclick = () => pickerAt(host || null, path);
  return b;
}
/** Show `path` on this machine (`host` null) or on an SSH host: another machine starts with no listing and no selection. */
function pickerAt(host, path) {
  if (!pk) return;
  if ((pk.host || null) !== (host ? host.id : null)) {
    pk.host = host ? host.id : null;
    pk.hostName = host ? host.name : "";
    pk.listing = null;
    pk.sel = null;
    $("pk-crumbs").replaceChildren();
  }
  pickerGo(path);
}
function renderPlaces() {
  if (!pk) return;
  const home = (!pk.host && pk.listing && pk.listing.home) || pk.home || "~", kids = [];
  const group = (title, btns) => { if (!btns.length) return; const g = el("div", "pk-places-g"); g.append(el("div", "pk-places-h", title), ...btns); kids.push(g); };
  const sect = (titleKey, btns) => group(t(titleKey), btns);
  sect("picker.places", [placeBtn(t("picker.home"), home, "home"), placeBtn(t("picker.computer"), "/", "hard-drive")]);
  sect("picker.projects", projects.filter((p) => p.available !== false && p.path).map((p) => placeBtn(projectLabel(p), p.path, "", p, p.host || null)));
  App.emit("pickerPlaces", group); // (Stage 3.9f) a feature's places: SSH's remote hosts
  // recent folders by name (the full path in the tooltip); home and / are places of their own
  const base = (x) => x.slice(x.lastIndexOf("/") + 1) || x;
  sect("picker.recent", pkRecent().filter((x) => x !== "/" && x !== home).map((x) => placeBtn(base(x), x, "clock")));
  $("pk-places").replaceChildren(...kids);
}
/** The path bar, the folder list and the footer from pk.listing (focus kept on the same entry across a rebuild). */
function renderPicker() {
  if (!pk) return;
  const p = pk, L = p.listing;
  $("pk-open").textContent = t(p.mode === "add" ? "picker.add" : "picker.open");
  if (p.msg) setPkMsg(p.msg.fn, p.msg.kind, p.msg.create);
  if (!L) { $("pk-crumbs").replaceChildren(); $("pk-up").disabled = true; syncPickerFoot(); return; }
  const a = document.activeElement, focusPath = a && a.classList && a.classList.contains("pk-item") ? a.dataset.path : null;
  const crumbs = pathCrumbs(L.path, L.home).map((c, i, all) => {
    const b = el("button", "pk-crumb", c.label);
    b.type = "button";
    b.title = c.path;
    if (i === all.length - 1) b.setAttribute("aria-current", "location");
    b.onclick = () => pickerGo(c.path);
    return b;
  });
  const parts = [];
  if (p.host) parts.push(el("span", "pk-crumb-host", `${p.hostName}:`)); // (Stage 3.9f) the host's folders
  if (p.host && !crumbs.length) parts.push(el("span", "pk-crumb", L.path)); // (a Windows host's path: no crumbs)
  crumbs.forEach((b, i) => { if (i > 0) parts.push(el("span", "pk-crumb-sep", "/")); parts.push(b); });
  $("pk-crumbs").replaceChildren(...parts);
  const last = $("pk-crumbs").lastElementChild;
  if (last) last.scrollIntoView({ block: "nearest", inline: "end" });
  $("pk-up").disabled = !L.parent;
  const dirs = Array.isArray(L.dirs) ? L.dirs : [];
  const items = dirs.map((d) => {
    const b = el("button", "pk-item");
    b.type = "button";
    b.setAttribute("role", "option");
    b.dataset.path = d.path;
    b.setAttribute("aria-selected", String(!!(p.sel && p.sel.path === d.path)));
    b.tabIndex = -1;
    const proj = d.projectId ? projectById(d.projectId) : null;
    b.append(proj ? projSq(proj, "pk-item-sq") : icon(d.link ? "link" : "folder"), el("span", "pk-item-name", d.name));
    if (proj) b.append(el("span", "pk-item-tag", projectLabel(proj)));
    // every listed folder can be opened (no deny list); a read-only one only says so in its tooltip
    b.title = d.writable === false && !proj ? `${d.path} · ${t("picker.readOnly")}` : d.path;
    return b;
  });
  if (items.length) (items.find((b) => b.dataset.path === focusPath) || items.find((b) => b.getAttribute("aria-selected") === "true") || items[0]).tabIndex = 0;
  const kids = items.length ? items : [el("p", "pk-empty", t("picker.empty"))];
  if (L.truncated) kids.push(el("p", "pk-empty", t("picker.truncated", { n: dirs.length })));
  $("pk-list").replaceChildren(...kids);
  $("pk-list").removeAttribute("aria-busy");
  if (focusPath) { const n = items.find((b) => b.dataset.path === focusPath); if (n) n.focus(); }
  syncPickerFoot();
}
App.on("relocalize", () => { if (pk) { renderPlaces(); renderPicker(); } }, 140); // the folder picker, when open
/** The footer: the folder Open would use (the selected one, else the shown one), why it cannot, the Open button. */
function pickerTarget() { return pk && (pk.sel || pk.listing); }
function syncPickerFoot() {
  const p = pk, tg = pickerTarget(), home = p && p.listing ? p.listing.home : "";
  const proj = tg && tg.projectId ? projectById(tg.projectId) : null;
  // shown right-to-left so a long path is cut at its start, never at the folder's own name; LRMs keep the slashes in place
  const on = p && p.host ? `${p.hostName}:` : ""; // (Stage 3.9f) a folder on an SSH host: "devbox:~/proj"
  $("pk-sel-path").textContent = tg ? `\u200e${on}${displayPath(tg.path, home)}\u200e` : "";
  $("pk-sel-path").title = tg ? `${on}${tg.path}` : "";
  const sq = $("pk-sel-sq");
  sq.hidden = !proj;
  if (proj) sq.dataset.color = projectColor(proj);
  const ok = !!tg;
  $("pk-sel-why").textContent = !tg ? "" : proj ? t("picker.isProject", { name: projectLabel(proj) }) : tg.writable === false ? t("picker.readOnly") : "";
  App.emit("pickerFoot", tg, p, $("pk-sel-why")); // (Stage 4.7g) a feature's note (host mode: added without a sandbox)
  $("pk-open").disabled = !ok || !!(p && p.busy);
}
function pickerSelect(b) {
  const d = pk && pk.listing && (pk.listing.dirs || []).find((x) => x.path === b.dataset.path);
  if (!d) return;
  pk.sel = pk.sel && pk.sel.path === d.path ? null : d; // a second click on the selected one clears it (Open uses the shown folder)
  for (const n of $("pk-list").querySelectorAll(".pk-item")) { n.setAttribute("aria-selected", String(!!pk.sel && n.dataset.path === pk.sel.path)); n.tabIndex = n === b ? 0 : -1; }
  syncPickerFoot();
}
// the pointer type of the press (a click is not a PointerEvent in older WebKit): a tap opens, there is no double tap on phones
let pkPointer = "";
$("pk-list").addEventListener("pointerdown", (e) => { pkPointer = e.pointerType || ""; });
$("pk-list").addEventListener("click", (e) => {
  const b = e.target.closest(".pk-item");
  if (!b) return;
  const touch = (e.pointerType || pkPointer) === "touch" && e.detail > 0; // keyboard clicks (detail 0) never count
  pkPointer = "";
  if (touch) { pickerGo(b.dataset.path, { focus: true }); return; }
  pickerSelect(b);
});
$("pk-list").addEventListener("dblclick", (e) => { const b = e.target.closest(".pk-item"); if (b) pickerGo(b.dataset.path, { focus: true }); });
$("pk-list").addEventListener("keydown", (e) => {
  const b = e.target.closest(".pk-item");
  if (!b || e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
  const items = [...$("pk-list").querySelectorAll(".pk-item")], i = items.indexOf(b);
  if (["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) {
    e.preventDefault();
    const n = items[stepIndex(items.length, i, e.key)];
    if (n) { for (const x of items) x.tabIndex = x === n ? 0 : -1; n.focus(); n.scrollIntoView({ block: "nearest" }); }
  } else if (e.key === "Enter") { e.preventDefault(); pickerGo(b.dataset.path, { focus: true }); }
  else if (e.key === " ") { e.preventDefault(); pickerSelect(b); }
});
$("pk-up").onclick = () => { const L = pk && pk.listing; if (L && L.parent) pickerGo(L.parent, { focus: true }); };
function togglePathForm(open, prefill) {
  $("pk-path-form").hidden = !open;
  $("pk-type").setAttribute("aria-expanded", String(open));
  if (!open) return;
  const input = $("pk-path");
  input.value = prefill !== undefined ? prefill : (pk && pk.listing ? pk.listing.path : "");
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
}
$("pk-type").onclick = () => togglePathForm($("pk-path-form").hidden);
$("pk-path-form").onsubmit = (e) => { e.preventDefault(); const v = $("pk-path").value.trim(); if (v) pickerGo(v, { typed: true }); };
$("pk-mkdir").onclick = () => {
  const open = $("pk-new-form").hidden;
  $("pk-new-form").hidden = !open;
  $("pk-mkdir").setAttribute("aria-expanded", String(open));
  if (open) { $("pk-new").value = ""; $("pk-new").focus(); }
};
async function pickerMkdir(path) {
  const p = pk;
  if (!p || p.busy) return;
  p.busy = true;
  syncPickerFoot();
  try {
    const r = await api("/api/fs/mkdir", { method: "POST", body: JSON.stringify(p.host ? { host: p.host, path } : { path }) });
    if (pk !== p) return;
    p.asked++; // an earlier browse must not replace the new folder
    $("pk-new-form").hidden = true;
    $("pk-mkdir").setAttribute("aria-expanded", "false");
    showListing(r, { typed: true });
  } catch (err) {
    if (pk !== p || (loggedOut(err))) return;
    setPkMsg(() => pkErr(err), "error");
  } finally { if (pk === p) { p.busy = false; syncPickerFoot(); } }
}
$("pk-new-form").onsubmit = (e) => {
  e.preventDefault();
  const name = $("pk-new").value.trim(), L = pk && pk.listing;
  if (!name || !L) return;
  const win = /^[A-Za-z]:\\/.test(L.path); // (Stage 3.9f) a Windows host's folder
  pickerMkdir(win ? `${L.path.replace(/\\$/, "")}\\${name}` : `${L.path === "/" ? "" : L.path}/${name}`);
};
$("pk-hidden").onchange = () => {
  try { localStorage.setItem(PK_HIDDEN, $("pk-hidden").checked ? "1" : "0"); } catch {}
  if (pk && pk.listing) pickerGo(pk.listing.path);
};
$("pk-open").onclick = async () => {
  const p = pk, tg = pickerTarget();
  if (!p || !tg || p.busy) return;
  p.busy = true;
  syncPickerFoot();
  let id = tg.projectId, row = null;
  try {
    if (!id) { row = await api("/api/projects", { method: "POST", body: JSON.stringify(p.host ? { host: p.host, path: tg.path } : { path: tg.path }) }); id = row.id; }
  } catch (err) {
    if (err.code === "project_exists" && err.params && typeof err.params.id === "string") id = err.params.id; // already one: use it
    else {
      if (pk === p) { p.busy = false; syncPickerFoot(); }
      if (loggedOut(err)) return;
      if (pk === p) setPkMsg(() => pkErr(err), "error");
      return;
    }
  }
  if (pk !== p) return;
  await loadProjects().catch(() => {});
  const added = projectById(id) || row, mode = p.mode, pending = p.pending;
  if (closedProjects.delete(id)) saveClosed();
  await closePicker();
  if (mode === "add") {
    setSpMsg(() => t("settings.projects.added", { name: added ? projectLabel(added) : id }), "ok");
    loadSettingsProjects();
    renderSessions();
  } else {
    const sid = await newSession(id);
    if (sid && pending && current === sid) addFiles(pending.files, pending.pasted); // dropped / pasted before there was a project
  }
};
$("pk-cancel").onclick = () => closePicker();
$("pk-close").onclick = () => closePicker();
$("pk-backdrop").onclick = () => closePicker();
// Esc: an open path / new-folder field first, then the dialog. Consumed here: it never reaches the drawer, settings or
// the Esc-Esc stop. Tab cycles inside the dialog. Outside a text field: "/" "~" or Ctrl+L type a path, Backspace or
// Alt+Up goes up, Ctrl+Enter opens (the Open button: the selected folder, else the shown one), and letters jump to the
// first subfolder whose name starts with what was typed within TYPE_AHEAD_MS (typeAhead; it moves the focus as the
// arrows do, it does not select). After pi-pocket (MIT) web/sheets/folder.js's list keys. pkTyped (declared with pk)
// is reset whenever a new listing shows and when the dialog closes.
$("picker").addEventListener("keydown", (e) => {
  if (e.isComposing || e.keyCode === 229) return;
  const a = document.activeElement, inField = a && (a.tagName === "INPUT" && a.type !== "checkbox");
  if (e.key === "Escape") {
    e.preventDefault(); e.stopPropagation();
    if (a === $("pk-path")) { togglePathForm(false); $("pk-type").focus(); return; }
    if (a === $("pk-new")) { $("pk-new-form").hidden = true; $("pk-mkdir").setAttribute("aria-expanded", "false"); $("pk-mkdir").focus(); return; }
    closePicker();
    return;
  }
  if (e.key === "Tab") { trapTab(e, [...$("picker").querySelectorAll("button, input, [tabindex='0']")].filter((n) => !n.disabled && n.tabIndex >= 0 && n.getClientRects().length)); return; }
  if (inField) return;
  if ((e.key === "l" || e.key === "L") && (e.ctrlKey || e.metaKey) && !e.altKey) { e.preventDefault(); togglePathForm(true); }
  else if (e.key === "Backspace" && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); $("pk-up").click(); } // the parent folder
  else if ((e.key === "/" || e.key === "~") && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); togglePathForm(true, e.key === "~" ? "~/" : "/"); }
  else if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.altKey) { e.preventDefault(); $("pk-open").click(); } // disabled: no-op
  else if (e.key === "ArrowUp" && e.altKey && !e.ctrlKey && !e.metaKey) { e.preventDefault(); $("pk-up").click(); }
  else if (e.key.length === 1 && e.key !== " " && !e.ctrlKey && !e.metaKey && !e.altKey) pickerTypeAhead(e);
});
function pickerTypeAhead(e) {
  const items = [...$("pk-list").querySelectorAll(".pk-item")];
  if (!items.length) return;
  e.preventDefault();
  pkTyped = typeAhead(pkTyped, e.key, Date.now(), items.map((b) => b.querySelector(".pk-item-name").textContent));
  const n = items[pkTyped.index];
  if (n) { for (const x of items) x.tabIndex = x === n ? 0 : -1; n.focus(); n.scrollIntoView({ block: "nearest" }); }
}

// ---- settings > projects: every project (GET /api/projects?counts=1) with its color, name (renamed in place: Enter
// saves, Esc cancels), path, session counts and status; a color choice (automatic or one of the eight); delete (the
// same flow as the sidebar's project menu, deleteProject: the project together with its sessions; never the default).
// spModel: the project whose default model list is open (Stage 2.4d; one at a time, like spColor's palette).
let spRows = null, spComplete = true, spMsg = null, spEdit = null, spColor = null, spModel = null, spModelBusy = false;
function setSpMsg(fn, kind) {
  spMsg = fn ? { fn, kind } : null;
  msgLine($("sp-msg"), fn, kind);
}
App.on("relocalize", () => { if (spMsg) setSpMsg(spMsg.fn, spMsg.kind); }, 160);
async function loadSettingsProjects() {
  if (spEdit) return; // never under an open rename
  if (spRows) renderSettingsProjects();
  try {
    const r = await api("/api/projects?counts=1");
    spRows = Array.isArray(r.projects) ? r.projects : [];
    spComplete = r.countsComplete !== false;
    projects = spRows; projectsUnreadable = !!r.unreadable; projectsLoaded = true;
    renderSessions();
    syncReady();
  } catch (err) {
    if (loggedOut(err)) return;
    setSpMsg(() => t("project.loadFailed", { error: pkErr(err) }), "error");
  }
  if (page === "settings" && settingsTab === "projects") renderSettingsProjects();
}
function spButton(cls, iconName, label, act) {
  const b = el("button", cls);
  b.type = "button";
  b.dataset.act = act;
  b.append(icon(iconName));
  b.title = label;
  b.setAttribute("aria-label", label);
  return b;
}
function spRow(p) {
  const name = projectLabel(p), down = p.available === false;
  const row = el("div", down ? "sp-row unavailable" : "sp-row");
  row.setAttribute("role", "listitem");
  row.dataset.project = p.id;
  const main = el("div", "sp-main"), txt = el("div", "sp-text");
  const nameBtn = el("button", "sp-name", name);
  nameBtn.type = "button";
  nameBtn.dataset.act = "rename";
  nameBtn.title = t("settings.projects.rename");
  const path = el("span", "sp-path", p.host ? projectPlace(p) : p.path); // (Stage 3.9f) a remote one: "devbox:~/proj"
  path.title = p.host ? projectPlace(p) : p.path;
  if (p.host) path.prepend(icon("remote", "sp-remote"));
  const c = p.sessions;
  const counts = c ? t("settings.projects.sessions", { active: Number(c.active) || 0, archived: Number(c.archived) || 0 }) : spComplete ? "" : t("settings.projects.countsUnknown");
  const status = el("span", down ? "sp-status bad" : "sp-status ok", down ? projectReasonText(p) : t("settings.projects.available"));
  const meta = el("span", "sp-meta");
  if (counts) meta.append(el("span", "", counts), el("span", "sp-dot", "·"));
  meta.append(status);
  // the project's default model (Stage 2.4d): its name, the global default, or why it cannot be used now
  const st = p.defaultModel && p.defaultModelState && p.defaultModelState !== "ok";
  const model = el("span", st ? "sp-model warn" : "sp-model", t("project.model.current", { model: projectModelText(p, modelRows) }));
  txt.append(nameBtn, path, meta, model);
  const acts = el("div", "sp-actions");
  const colorBtn = el("button", "btn btn-sm btn-ghost sp-color");
  colorBtn.type = "button";
  colorBtn.dataset.act = "color";
  colorBtn.setAttribute("aria-expanded", String(spColor === p.id));
  const colorName = p.colorAuto ? `${t("color.auto")} (${t(`color.${projectColor(p)}`)})` : t(`color.${projectColor(p)}`);
  colorBtn.append(projSq(p), el("span", "sp-color-name", t("settings.projects.color")));
  colorBtn.title = t("settings.projects.colorOf", { color: colorName });
  colorBtn.setAttribute("aria-label", colorBtn.title);
  const modelBtn = spButton("icon-btn sp-mbtn", "sparkle", t("project.model.label"), "model");
  modelBtn.setAttribute("aria-expanded", String(spModel === p.id));
  const rename = spButton("icon-btn", "pencil", t("settings.projects.rename"), "rename");
  const remove = spButton("icon-btn sp-remove", "trash", t("project.delete"), "remove");
  acts.append(colorBtn, modelBtn, rename, remove);
  App.emit("projectRow", p, txt, acts); // (Stage 4.7c) a feature's own line and button (host-mode projects: the sandbox)
  main.append(projSq(p, "sp-sq"), txt, acts);
  row.append(main);
  if (spColor === p.id) {
    const pal = el("div", "sp-palette");
    pal.setAttribute("role", "radiogroup");
    pal.setAttribute("aria-label", t("settings.projects.color"));
    const opts = [null, ...window.PiaynLib.PROJECT_COLORS];
    for (const col of opts) {
      const on = col === null ? !!p.colorAuto : !p.colorAuto && p.color === col;
      const b = el("button", "sp-swatch");
      b.type = "button";
      b.setAttribute("role", "radio");
      b.dataset.colorOpt = col || "";
      const label = col ? t(`color.${col}`) : t("color.auto");
      b.title = label;
      b.setAttribute("aria-label", label);
      setRadio(b, on);
      if (col) b.append(projSq({ color: col })); else b.append(el("span", "sp-auto", t("color.auto")));
      pal.append(b);
    }
    radioGroup(pal, (b) => recolorProject(p, b.dataset.colorOpt || null), true);
    row.append(pal);
  }
  if (spModel === p.id) row.append(spModelPanel(p));
  return row;
}
/**
 * A project's default model list (Stage 2.4d): "Use the global default" then the models of GET /api/models (the same
 * radio rows as settings > models), a search over them when there are many, and the thinking levels of the chosen model.
 * Arrow keys move without choosing; a choice saves at once (POST /api/projects/:id/model). Locked under --model.
 */
function spModelPanel(p) {
  const box = el("div", "sp-models"), rows = modelRows || [], locked = mePinned, d = p.defaultModel || null;
  const cur = d ? modelKey(d.provider, d.modelId) : "";
  box.append(el("p", "field-hint", t("project.model.hint")));
  if (locked) box.append(el("p", "pv-banner", t("model.pinned", { model: meDefault ? modelKey(meDefault.provider, meDefault.modelId) : "" })));
  const search = el("label", "search pv-search");
  search.append(icon("search"));
  const q = el("input");
  q.type = "search";
  q.autocomplete = "off";
  q.dataset.mq = "1";
  q.placeholder = t("model.search");
  q.setAttribute("aria-label", t("model.search"));
  search.append(q);
  search.hidden = rows.length <= 8;
  const list = el("div", "pv-models sp-mlist");
  list.setAttribute("role", "radiogroup");
  list.setAttribute("aria-label", t("project.model.label"));
  const fill = () => {
    const keep = filterModelRows(rows, q.value), kids = [];
    if (!q.value.trim()) kids.push(modelRadioRow("sp-model", "", t("project.model.globalOption", { model: meDefault ? modelRefLabel(meDefault, rows) : t("model.unset") }), "", !d, locked));
    kids.push(...modelRadioGroups(rows, keep, cur, "sp-model", locked));
    if (!rows.length) kids.push(el("p", "pv-empty", modelsLoading ? "" : t("model.empty")));
    else if (q.value.trim() && !keep.size) kids.push(el("p", "pv-empty", t("model.no_match", { query: q.value.trim() })));
    list.replaceChildren(...kids);
  };
  fill();
  q.addEventListener("input", fill);
  box.append(search, list);
  // thinking: the levels the chosen model supports (the server clamps a level to them)
  const m = d && findModel(d), levels = m && m.reasoning && Array.isArray(m.thinkingLevels) ? m.thinkingLevels : [];
  if (d && levels.length > 1) {
    const level = d.thinkingLevel || "off";
    const seg = el("div", "seg st-seg sp-mthink");
    seg.setAttribute("role", "radiogroup");
    seg.setAttribute("aria-label", t("model.thinking"));
    for (const lv of levels) {
      const b = el("button", "seg-btn", thinkingLabel(lv));
      b.type = "button";
      b.setAttribute("role", "radio");
      b.dataset.plevel = lv;
      setRadio(b, lv === level);
      b.disabled = locked;
      seg.append(b);
    }
    if (!levels.includes(level) && seg.firstChild) seg.firstChild.tabIndex = 0;
    radioGroup(seg, (b) => { if (b.getAttribute("aria-checked") !== "true") setProjectModel(p, { provider: d.provider, modelId: d.modelId, thinkingLevel: b.dataset.plevel }, `l:${b.dataset.plevel}`); }, true);
    box.append(el("div", "pv-group-h", t("model.thinking")), seg);
  }
  return box;
}
/** The project menu's "Default model": settings > projects with that project's model list open. */
function openProjectModel(p) {
  spColor = null;
  spModel = p.id;
  openSettings("projects");
  renderSettingsProjects({ id: p.id, act: "m:" });
  loadModels().then(() => { if (page === "settings" && settingsTab === "projects" && spModel === p.id) renderSettingsProjects({ id: p.id, act: "m:" }); }).catch(() => {});
}
App.on("headMenu", (menu, p) => menu.item({ act: "model", icon: "sparkle", labelClass: "hm-model", text: t("project.model.current", { model: projectModelText(p, modelRows) }), run: (p) => openProjectModel(p) }), 10);
/**
 * Saves a project's default model ({provider, modelId, thinkingLevel?} or {model: null}); the row is patched, the open
 * session's chip follows when it is in that project. `focus`: what keeps the keyboard after the re-render.
 */
async function setProjectModel(p, body, focus) {
  if (spModelBusy || mePinned) return;
  spModelBusy = true;
  const name = projectLabel(p);
  try {
    const row = await api(`/api/projects/${encodeURIComponent(p.id)}/model`, { method: "POST", body: JSON.stringify(body) });
    patchProject({ defaultModelState: undefined, ...row });
    const d = row.defaultModel;
    setSpMsg(() => (d ? t("project.model.saved", { name, model: modelRefLabel(d, modelRows) }) : t("project.model.cleared", { name })), "ok");
    if (current && currentProjectId() === p.id) refreshSessionModel();
    syncReady(); // with no session open, the chip and the send gate follow the target project's default
  } catch (err) {
    if (!loggedOut(err)) setSpMsg(() => t("model.change_failed", { error: errText(err.code, err.message, err.params) }), "error");
  }
  spModelBusy = false;
  renderSettingsProjects({ id: p.id, act: focus || "m:" });
}
function renderSettingsProjects(focus) {
  if (spEdit) return; // a rename input lives in the list
  const list = $("sp-list"), a = document.activeElement;
  const was = focus || (a && list.contains(a) ? { id: a.closest("[data-project]") && a.closest("[data-project]").dataset.project, act: a.dataset.act || (a.dataset.colorOpt !== undefined ? `c:${a.dataset.colorOpt}` : a.name === "sp-model" ? `m:${a.value}` : a.dataset.plevel ? `l:${a.dataset.plevel}` : a.dataset.mq ? "q:" : "") } : null);
  if (projectsUnreadable && !spMsg) setSpMsg(() => t("err.projects_unreadable"), "warn");
  const rows = spRows || projects;
  list.replaceChildren(...rows.map(spRow));
  if (was && was.id) {
    const r = list.querySelector(`.sp-row[data-project="${CSS.escape(was.id)}"]`);
    const act = was.act || "";
    // m:<key> a model row ("m:": the chosen one), l:<level> a thinking level, q: the model search
    const n = r && (act.startsWith("c:") ? [...r.querySelectorAll(".sp-swatch")].find((b) => `c:${b.dataset.colorOpt}` === act)
      : act.startsWith("m:") ? [...r.querySelectorAll('input[name="sp-model"]')].find((i) => (act === "m:" ? i.checked : `m:${i.value}` === act)) || r.querySelector('input[name="sp-model"]') || r.querySelector('[data-act="model"]')
      : act.startsWith("l:") ? [...r.querySelectorAll("[data-plevel]")].find((b) => `l:${b.dataset.plevel}` === act) || r.querySelector('[data-act="model"]')
      : act === "q:" ? r.querySelector("[data-mq]")
      : r.querySelector(`[data-act="${CSS.escape(act || "rename")}"]`));
    if (n) n.focus();
  }
}
App.on("relocalize", () => { if (page === "settings" && settingsTab === "projects") renderSettingsProjects(); }, 150);
function patchProject(row) {
  for (const list of [spRows, projects]) { if (!list) continue; const i = list.findIndex((x) => x.id === row.id); if (i >= 0) list[i] = { ...list[i], ...row }; }
  renderSessions();
}
async function recolorProject(p, color) {
  try {
    const row = await api(`/api/projects/${encodeURIComponent(p.id)}/recolor`, { method: "POST", body: JSON.stringify({ color }) });
    patchProject(row);
    setSpMsg(() => t("settings.projects.saved"), "ok");
  } catch (err) {
    if (loggedOut(err)) return;
    setSpMsg(() => pkErr(err), "error");
  }
  renderSettingsProjects({ id: p.id, act: `c:${color || ""}` });
}
function renameProjectInRow(p) {
  const r = $("sp-list").querySelector(`.sp-row[data-project="${CSS.escape(p.id)}"]`), btn = r && r.querySelector(".sp-name");
  if (!btn) return;
  // the stored name ("" = automatic: the folder name), shown as the placeholder; clearing the field
  // and saving returns to the automatic name
  const old = String(p.name || "");
  const input = el("input", "input sp-rename");
  input.value = old;
  input.placeholder = projectLabel({ ...p, name: "" });
  setSpMsg(null); // an earlier "Saved" must not stay next to this edit
  input.maxLength = 80;
  input.autocomplete = "off";
  input.setAttribute("aria-label", t("settings.projects.nameLabel"));
  spEdit = p.id;
  btn.replaceWith(input);
  editTitle(input, old, async (name) => {
    try {
      const row = await api(`/api/projects/${encodeURIComponent(p.id)}/rename`, { method: "POST", body: JSON.stringify({ name }) });
      patchProject(row);
      setSpMsg(() => t("settings.projects.saved"), "ok");
    } catch (err) { if (!loggedOut(err)) setSpMsg(() => pkErr(err), "error"); }
  }, () => {
    spEdit = null;
    const back = document.activeElement === input || document.activeElement === document.body;
    renderSettingsProjects(back ? { id: p.id, act: "rename" } : undefined);
  }, { allowEmpty: true });
}
/**
 * Delete a project together with its sessions (the sidebar's project menu, settings > projects): count its sessions
 * (GET /api/projects?counts=1: every session, archived ones too, not the capped sidebar lists), confirm in #confirm,
 * then POST remove {sessions: "delete"}. The deleted sessions leave this tab's lists; an open one among them closes as
 * a deleted session does (its own `gone` shows no notice). The folder and its files stay (the confirmation says so).
 */
async function deleteProject(p, from) {
  const inSettings = from === "settings", name = projectLabel(p);
  const say = (fn, kind) => { if (inSettings) setSpMsg(fn, kind); else notice(fn, kind); };
  const failed = (err) => { if (!loggedOut(err)) say(() => t("project.deleteFailed", { error: pkErr(err) }), "error"); };
  let c;
  try {
    const r = await api("/api/projects?counts=1");
    const row = (Array.isArray(r.projects) ? r.projects : []).find((x) => x.id === p.id);
    if (!row) { failed({ code: "no_such_project", message: "" }); refreshSessions().catch(() => {}); return; }
    c = row.sessions || { active: 0, archived: 0 };
  } catch (err) { failed(err); return; }
  // the counts the user confirmed go with the request (expect): sessions created, unarchived or deleted elsewhere while
  // the dialog was open make the server refuse (409 project_changed, nothing deleted) with the fresh counts, and the
  // confirmation is asked again with them (changed: its first line says so)
  let r, changed = false;
  for (;;) {
    const active = Number(c.active) || 0, archived = Number(c.archived) || 0, total = active + archived;
    const was = changed;
    const ok = await confirmDanger({
      title: () => t("project.deleteTitle", { name }),
      body: () => [
        ...(was ? [["cf-warn", t("err.project_changed", { active, archived })]] : []),
        total ? ["cf-warn", t("project.deleteSessions", { total, active, archived })] : ["", t("project.deleteNoSessions")],
        ["cf-note", t("project.deleteKeeps")],
      ],
      ok: () => t("project.deleteYes"),
      cancel: () => t("project.deleteCancel"),
    });
    if (!ok) { if (changed) { refreshSessions().catch(() => {}); if (inSettings) loadSettingsProjects(); } return; }
    const open = current && currentProjectId() === p.id ? current : null;
    if (open) deleting = open;
    try { r = await api(`/api/projects/${encodeURIComponent(p.id)}/remove`, { method: "POST", body: JSON.stringify({ sessions: "delete", expect: { active, archived } }) }); break; }
    catch (err) {
      if (err.code === "project_changed" && err.params) { c = err.params; changed = true; continue; }
      failed(err);
      refreshSessions().catch(() => {}); // project_delete_failed: the sessions deleted before the failure are gone
      if (inSettings) loadSettingsProjects();
      return;
    } finally { if (open && deleting === open) deleting = null; }
  }
  const ids = Array.isArray(r.deleted) ? r.deleted.map(String) : [];
  for (const id of ids) forgetSession(id, false);
  projects = projects.filter((x) => x.id !== p.id);
  if (spRows) spRows = spRows.filter((x) => x.id !== p.id);
  delete projLists[p.id];
  if (closedProjects.delete(p.id)) saveClosed();
  renderSessions();
  say(() => t("project.deleted", { name, count: ids.length }), inSettings ? "ok" : "info");
  if (inSettings) { renderSettingsProjects(); $("sp-add").focus(); loadSettingsProjects(); }
  else { const n = $("new"); if (n.getClientRects().length && !n.closest("[inert]")) n.focus(); } // its ⋯ is gone
  await refreshSessions().catch(() => {});
}
App.on("headMenu", (menu) => menu.item({ act: "delete", icon: "trash", label: "project.delete", cls: "danger", run: (p) => deleteProject(p, "sidebar") }), 30);

// ---- the file viewer (Stage 2.4a; adapted from pi-pocket (MIT) web/sheets/file.js and ui.js openFile): GET
// /api/sessions/:id/view?path= gives a FileView (src/view.ts): text (highlighted; Markdown rendered, with a Source
// toggle), an image (loaded from /raw), a folder (its entries open in place; the up button opens the parent), binary or
// too large (its size). #viewer is a modal like #confirm, full screen on phones: Esc / the backdrop / Close close it,
// Tab stays inside. Paths in answers (inline code that looksLikePath, marked by lib.js) and the read / write / edit
// cards' paths open it (a delegated click on #log); a path in a viewed Markdown file opens relative to that file.
const { markPath, splitLine, fromBase, dirOf, viewerLang, isMarkdown, viewUrl, highlightFile, toolImages } = window.PiaynLib;
const PATH_TOOLS = new Set(["read", "write", "edit"]);
let fv = null; // { sid, path (as asked), line, view (the FileView) | null, error: () => text | null, source, opener }
function openFileViewer(path, line = 0) {
  if (!current || !path) return;
  const was = fv;
  const a = document.activeElement;
  App.closeOverlays("open:overlay");
  fv = { sid: current, path, line, view: null, error: null, source: false, opener: was ? was.opener : a && a !== document.body ? a : null };
  $("viewer").hidden = false;
  backStack.open("viewer", closeFileViewer);
  $("app").inert = true;
  renderFileViewer();
  if (!was) $("fv-close").focus();
  else $("fv-body").focus(); // moving inside the viewer (an entry, the parent): the focus stays in it
  loadFileView(fv);
}
async function loadFileView(st) {
  try {
    const v = await api(viewUrl(st.sid, st.path));
    if (fv !== st) return;
    st.view = v;
  } catch (err) {
    if (fv !== st) return;
    if (loggedOut(err)) return; // the login form closed the viewer
    st.error = () => t("viewer.failed", { error: requestErrorText(err.code, err.message, err.params) });
  }
  renderFileViewer();
  // path:42 opens the text at line 42 (about: one line of the pre is its line height)
  const pre = $("fv-body").querySelector(".fv-code");
  if (st.line > 1 && pre) $("fv-body").scrollTop = (st.line - 1) * (parseFloat(getComputedStyle(pre).lineHeight) || 20);
}
function closeFileViewer() {
  if (!fv) return;
  const { opener } = fv;
  fv = null;
  backStack.close("viewer");
  $("viewer").hidden = true;
  $("fv-body").replaceChildren();
  $("app").inert = !$("changes").hidden; // opened from the Changes view: the app stays behind it
  syncInert();
  focusBack(opener);
}
App.overlay("viewer", { close: closeFileViewer, closeOn: { login: 60, hashchange: 20 } });
/** The access codes (Stage 4.7r / 4.7w, D230 / D233) the image and the frame show as text; other failures stay as they were. */
const FV_ACCESS = new Set(["file_no_access", "folder_no_access"]);
/** The error code of a GET of the raw / html route, "" when it worked or said none. */
async function fvFailCode(url) {
  try {
    const r = await fetch(url, { credentials: "same-origin" });
    if (r.ok) { r.body?.cancel(); return ""; }
    const j = await r.json().catch(() => ({}));
    return typeof j.code === "string" ? j.code : "";
  } catch { return ""; }
}
/** The FileView's body: built again on every render (a language switch, the Markdown toggle). */
function fileViewBody(v) {
  if (v.kind === "dir") {
    if (!v.entries.length) return [el("p", "fv-note", t("viewer.emptyDir"))];
    const ul = el("ul", "fv-list");
    for (const e of v.entries) {
      const b = el("button", `fv-entry${e.dir ? " dir" : ""}`);
      b.type = "button";
      // a name that holds a known secret comes masked (view.ts): no path to open it by
      if (e.masked) { b.disabled = true; b.title = t("viewer.maskedName"); }
      else b.dataset.path = `${v.path.replace(/\/+$/, "")}/${e.name}`;
      b.append(icon(e.link ? "link" : e.dir ? "folder" : "file"), el("span", "", e.name));
      const li = el("li");
      li.append(b);
      ul.append(li);
    }
    return v.truncated ? [ul, el("p", "fv-note", t("viewer.truncated", { count: v.entries.length }))] : [ul];
  }
  if (v.kind === "image") {
    const img = el("img", "fv-img");
    img.alt = v.display;
    img.src = viewUrl(fv.sid, v.path, true);
    // (Stage 4.7w, D233) an <img> does not say why: asked again, a file the server may not read says so
    img.onerror = async () => {
      const code = await fvFailCode(img.src);
      if (img.isConnected) img.replaceWith(FV_ACCESS.has(code) ? el("p", "fv-error", t("viewer.failed", { error: requestErrorText(code) })) : el("p", "fv-note", t("viewer.badImage")));
    };
    return [img];
  }
  // an HTML file (Stage 3.8o: an Archify diagram): a sandboxed frame of the html route (an opaque origin, no network;
  // view.ts HTML_PREVIEW_HEADERS) until "Source"; also when too large to show as text
  if (v.preview && !fv.source) {
    const frame = el("iframe", "fv-frame");
    frame.setAttribute("sandbox", "allow-scripts allow-downloads");
    frame.setAttribute("referrerpolicy", "no-referrer");
    frame.title = v.display;
    const src = viewUrl(fv.sid, v.path, "html");
    // (Stage 4.7w, D233) a sandboxed frame's answer cannot be read here (and an error answer may not be framed): a page
    // /view did not read (too large to show as text) is checked by the html route first (?check=1, no page); a file the
    // server may not read replaces the frame with the error's text
    if (v.kind === "text") frame.src = src;
    else fvFailCode(`${src}&check=1`).then((code) => {
      if (!frame.isConnected) return;
      if (FV_ACCESS.has(code)) frame.replaceWith(el("p", "fv-error", t("viewer.failed", { error: requestErrorText(code) })));
      else frame.src = src;
    });
    return [frame];
  }
  if (v.kind === "binary") return [el("p", "fv-note", t("viewer.binary", { size: formatBytes(v.size) }))];
  if (v.kind === "too_large") return [el("p", "fv-note", t("viewer.tooLarge", { size: formatBytes(v.size) }))];
  const text = String(v.text ?? "");
  if (!text) return [el("p", "fv-note", t("viewer.emptyFile"))];
  if (isMarkdown(v.lang) && !fv.source) {
    const md = el("div", "md fv-md");
    // an image path in it is relative to the file's folder, like a path in it (the click handler below)
    const base = dirOf(v.path);
    md.append(...renderMarkdown(document, text, undefined, { image: (p) => viewUrl(fv.sid, fromBase(base, p), true) }));
    renderRich(md); // (Stage 4.7p, app.d/render.js)
    return [md];
  }
  const pre = el("pre", "fv-code"), code = el("code");
  const segs = highlightFile(viewerLang(v.lang, v.path), text); // a bigger budget than a chat block's (lib.js)
  if (segs) appendSegs(document, code, segs); else code.textContent = text;
  pre.append(code);
  return [pre];
}
function renderFileViewer() {
  if (!fv) return;
  const v = fv.view;
  $("fv-title").textContent = v ? v.display : fv.path;
  $("fv-title").title = v ? v.path : fv.path;
  $("fv-up").hidden = !v || (v.kind === "dir" && !v.parent);
  const md = !!v && ((v.kind === "text" && isMarkdown(v.lang) && !!v.text) || !!v.preview);
  $("fv-mode").hidden = !md;
  $("fv-body").classList.toggle("framed", !!v && !!v.preview && !fv.source);
  if (md) $("fv-mode").textContent = t(fv.source ? "viewer.rendered" : "viewer.source");
  $("fv-copy").hidden = !v;
  // (Stage 5.0p, D269) Download: a regular file of up to 512 MiB (FileView.download), its bytes as they are
  const dl = $("fv-download");
  dl.hidden = !(v && v.download);
  if (v && v.download) { const href = viewUrl(fv.sid, v.path, "download"); if (dl.getAttribute("href") !== href) dl.setAttribute("href", href); } else dl.removeAttribute("href");
  $("fv-meta").textContent = fv.error ? "" : !v ? t("viewer.loading") : v.kind === "dir" ? t("viewer.items", { count: v.size }) : formatBytes(v.size);
  $("fv-body").replaceChildren(...(fv.error ? [el("p", "fv-error", fv.error())] : v ? fileViewBody(v) : []));
  App.emit("fileViewer", fv.error ? null : v, $("fv-panel").querySelector(".fv-head")); // (Stage 4.0b) a feature's button in the head
}
App.on("relocalize", renderFileViewer, 220); // the open file viewer, if any
$("fv-close").onclick = () => closeFileViewer();
$("fv-backdrop").onclick = () => closeFileViewer();
$("fv-up").onclick = () => { const v = fv && fv.view; if (v) openFileViewer(v.kind === "dir" ? v.parent : dirOf(v.path)); };
$("fv-mode").onclick = () => { if (!fv) return; fv.source = !fv.source; renderFileViewer(); };
$("fv-copy").onclick = async () => {
  const b = $("fv-copy"), v = fv && fv.view;
  if (!v) return;
  const ok = await copyText(v.path);
  b.replaceChildren(icon(ok ? "check" : "alert"));
  b.title = t(ok ? "viewer.copied" : "viewer.copyFailed");
  clearTimeout(b.__t);
  b.__t = setTimeout(() => { b.replaceChildren(icon("copy")); b.title = t("viewer.copyPath"); }, 1500);
};
// (Stage 5.0p) Download asks first (?check=1: a refusal shows as a notice, not as a failed download), then follows the link
$("fv-download").onclick = async (e) => {
  const a = $("fv-download"), href = a.getAttribute("href");
  if (!href || a.dataset.checked === href) { delete a.dataset.checked; return; }
  e.preventDefault();
  if (a.dataset.busy) return;
  a.dataset.busy = "1";
  try {
    const r = await fetch(`${href}&check=1`, { credentials: "same-origin" });
    if (r.status === 204) { if (a.isConnected && a.getAttribute("href") === href) { a.dataset.checked = href; a.click(); } return; }
    const j = await r.json().catch(() => ({}));
    notice(() => t("viewer.downloadFailed", { error: requestErrorText(j.code, j.error || String(r.status), j.params) }));
  } catch (err) { notice(() => t("viewer.downloadFailed", { error: String(err && err.message || err) })); }
  finally { delete a.dataset.busy; }
};
// an entry of a folder, or a path in a viewed Markdown file (relative to that file's folder; a link stays a link)
$("fv-body").addEventListener("click", (e) => {
  const p = e.target.closest("[data-path]");
  if (!p || !fv || !fv.view || p.closest("a")) return;
  e.preventDefault();
  if (p.classList.contains("fv-entry")) { openFileViewer(p.dataset.path); return; }
  const { path, line } = splitLine(p.dataset.path);
  openFileViewer(fromBase(dirOf(fv.view.path), path), line);
});
$("viewer").addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); closeFileViewer(); }
  else if ((e.key === "Enter" || e.key === " ") && !e.repeat && e.target.matches && e.target.matches("code[data-path], img[data-path]")) { e.preventDefault(); e.target.click(); }
  else if (e.key === "Tab") cycleTab(e, [...$("fv-panel").querySelectorAll("button, a[href], input, select, textarea, [tabindex]")].filter((x) => !x.disabled && !x.closest("[hidden]") && x.getClientRects().length));
});
/** A path in the transcript (an answer's inline code, a tool card's path): relative to the session's folder. */
function openPathFrom(e, p) {
  e.preventDefault(); // a tool card's path is inside its <summary>: no toggle
  const sel = getSelection();
  if (sel && sel.toString() && sel.containsNode(p, true)) return; // selecting the text, not opening it
  e.stopPropagation();
  const { path, line } = splitLine(p.dataset.path);
  openFileViewer(path, line);
}
$("log").addEventListener("keydown", (e) => {
  if ((e.key !== "Enter" && e.key !== " ") || e.repeat || e.isComposing) return;
  const p = e.target.closest && e.target.closest("code[data-path], img[data-path]");
  if (p && !p.closest("a")) openPathFrom(e, p);
});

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

// ---- plan mode (Stage 2.5f; POST /api/sessions/:id/plan {on} | {approve}, src/plan.ts). The state's plan {on, at}
// (absent: off) comes with /state and the SSE state; the list row has plan: true. While it is on, #plan-bar says so;
// once the agent has answered (lib.js planProposed) it offers Approve plan (plan mode off + the approval message, sent
// by the server) and Keep planning (hides the offer until the next answer: planKept, this tab only). #plan-chip, the
// session ⋯ menu and /plan [on|off] turn it on and off.
/** Whether plan mode is on in session `sid`: the open session's state, else its list row. */
function planOn(sid) {
  if (sid === current && lastState) return !!(lastState.plan && lastState.plan.on);
  const row = knownSessions().find((s) => s.id === sid);
  return !!(row && row.plan);
}
/** Turn plan mode on or off; a notice says how it went (throws the request's error after showing it). */
async function setPlan(sid, on) {
  let r;
  try { r = await api(`/api/sessions/${sid}/plan`, { method: "POST", body: JSON.stringify({ on }) }); }
  catch (err) {
    if (!loggedOut(err)) notice(() => t("plan.failed", { error: requestErrorText(err.code, err.message, err.params) }));
    throw err;
  }
  // the answer's plan until the stream's state brings it (the server's time: answers are compared with it)
  if (sid === current && lastState) { lastState = { ...lastState }; if (r.plan) lastState.plan = r.plan; else delete lastState.plan; syncPlan(); }
  notice(() => t(on ? "plan.turnedOn" : "plan.turnedOff"), "info");
  refreshSessions().catch(() => {});
}
App.on("sessionMenu", (menu, s) => menu.item({ act: "plan", icon: "list-checks", text: t(planOn(s.id) ? "menu.planOff" : "menu.planOn"), run: (s) => setPlan(s.id, !planOn(s.id)).catch(() => {}) }), 90);
/** The plan chip and bar for the open session's state. */
function syncPlan() {
  const st = current ? lastState : null, on = !!(st && st.plan && st.plan.on);
  const chip = $("plan-chip");
  chip.hidden = !current;
  chip.classList.toggle("on", on);
  chip.setAttribute("aria-pressed", String(on));
  const bar = $("plan-bar");
  bar.hidden = !on;
  if (!on) return;
  const ready = planProposed(st, planKept.get(current));
  const txt = t(ready ? "plan.ready" : "plan.on");
  if ($("plan-text").textContent !== txt) $("plan-text").textContent = txt;
  $("plan-approve").hidden = !ready;
  $("plan-approve").disabled = planApproving;
  $("plan-keep").hidden = !ready;
  $("plan-off").hidden = ready;
  planGoalRow(st, ready);
}
/**
 * (Stage 5.6i, D292) The plan bar's goal row, once the plan is ready and the session has no goal: "keep going until this
 * check passes" and the command (first the last one a person set in this project, rememberGoal), sent with the approval
 * (POST /plan {approve, goal}). Built once a session and language: typing and the box survive the state's redraws.
 */
let planGoal = { sid: null, lang: "", on: false, text: "" };
function planGoalRow(st, ready) {
  const row = $("plan-goal"), show = ready && !st.goal;
  row.hidden = !show;
  if (!show) return;
  const lang = I18N.locale();
  if (planGoal.sid === current && planGoal.lang === lang) return;
  if (planGoal.sid !== current) {
    let last = "";
    try { last = localStorage.getItem(goalLastKey(currentProjectId())) || ""; } catch {}
    planGoal = { sid: current, lang, on: false, text: last.includes("[REDACTED]") ? "" : last };
  } else planGoal.lang = lang;
  row.replaceChildren(
    uiCheck("plan-goal-on", t("plan.goalCheck"), t("plan.goalHint"), planGoal.on, (on) => { planGoal.on = on; }),
    uiInput({ key: "plan-goal", value: planGoal.text, oninput: (v) => { planGoal.text = v; }, placeholder: t("goal.placeholder"), mono: true, label: t("plan.goalLabel") }),
  );
}
$("plan-chip").onclick = () => { if (current) setPlan(current, !planOn(current)).catch(() => {}); };
$("plan-off").onclick = () => { if (current) setPlan(current, false).catch(() => {}); };
$("plan-keep").onclick = () => {
  if (!current || !lastState) return;
  planKept.set(current, latestAnswerAt(lastState.items));
  syncPlan();
  notice(() => t("plan.keepHint"), "info");
  text.focus();
};
$("plan-approve").onclick = async () => {
  const sid = current;
  if (!sid || planApproving) return;
  // (Stage 5.6i) with the goal row's box checked, its command goes with the approval
  const goal = !$("plan-goal").hidden && planGoal.sid === sid && planGoal.on ? planGoal.text.trim() : undefined;
  if (goal === "") { notice(() => t("err.bad_goal")); return; }
  const pid = currentProjectId();
  planApproving = true;
  syncPlan();
  clearNotice();
  try {
    const r = await api(`/api/sessions/${sid}/plan`, { method: "POST", body: JSON.stringify({ approve: true, requestId: uuid(), ...(goal ? { goal } : {}) }) });
    stick = true;
    if (r && r.goal) { rememberGoal(pid, r.goal.command); notice(() => t("goal.set", { command: r.goal.command }), "info"); }
  } catch (err) {
    // plan_off: it is off already (an earlier approval went through, or it was turned off elsewhere; the state shows it)
    if (err.code === "plan_off") return;
    if (!loggedOut(err)) notice(() => t("plan.approveFailed", { error: requestErrorText(err.code, err.message, err.params) }));
  } finally { planApproving = false; syncPlan(); }
};

// ---- "done when" goals (Stage 2.5j; POST /api/sessions/:id/goal {command} | {clear}, src/goals.ts). The state's goal
// {command, tries, max, at, checking?} (absent: none) comes with /state and the SSE state; the list row has goal: true.
// After each of the agent's answers the server runs the command; the transcript's goal notes say how it went. The
// header's work chip shows it (Stage 5.6i, D292: app.d/progress.js, with the plan progress; the wrapper #goal-chip, and
// state.goalEnd once it was met or given up) and its popover opens the editor (#ctx-dialog: empty drops it), as do the
// session ⋯ menu and /until [command]. Stop drops it (server).
App.on("sessionOpen", () => { $("goal-chip").hidden = true; }, 180);
App.on("sessionClose", () => { $("goal-chip").hidden = true; }, 140);
/** (Stage 5.6i) Where the last goal a person set in project `pid` is kept (the plan bar offers it): localStorage. */
const goalLastKey = (pid) => `piayn.goalLast.${pid}`;
/** Keep `command` (the server's display-masked one) as project `pid`'s last goal; not one with [REDACTED] parts. */
function rememberGoal(pid, command) {
  if (!pid || typeof command !== "string" || !command || command.includes("[REDACTED]")) return;
  try { localStorage.setItem(goalLastKey(pid), command); } catch {}
}
/** Set (`{command}`) or drop (`{clear: true}`) session `sid`'s goal; a notice says so. Throws the request's error. */
async function postGoal(sid, body) {
  const r = await api(`/api/sessions/${sid}/goal`, { method: "POST", body: JSON.stringify(body) });
  if (r.goal) rememberGoal(r.session && r.session.projectId, r.goal.command);
  // the answer's goal until the stream's state brings it (a clear drops how the last one ended too)
  if (sid === current && lastState) { lastState = { ...lastState }; if (r.goal) lastState.goal = r.goal; else delete lastState.goal; delete lastState.goalEnd; progState(lastState); }
  if (body.clear) { if (r.changed) notice(() => t("goal.dropped"), "info"); }
  else notice(() => t("goal.set", { command: r.goal ? r.goal.command : "" }), "info");
  refreshSessions().catch(() => {});
  return r;
}
/**
 * The goal editor: the session's command (the open one's from its state, another's fetched first: GET /state), empty
 * drops it. The command comes display-masked: sent back unchanged it is not posted (the server would keep the stored
 * one anyway; an edit that keeps [REDACTED] parts is refused, goal_masked).
 */
async function editGoal(id) {
  let g = null;
  if (id === current && lastState) g = lastState.goal || null;
  else {
    try { g = (await api(`/api/sessions/${id}/state`)).goal || null; }
    catch (err) { if (!loggedOut(err)) notice(() => t("ctx.loadFailed", { error: requestErrorText(err.code, err.message, err.params) })); return; }
  }
  const name = sessionName(id);
  openCtxDialog({
    title: () => t("goal.title", { title: name }),
    lead: () => [["", t("goal.lead")], ["cf-note", t(g ? "goal.leadDrop" : "goal.leadStop")]],
    label: () => t("goal.label"),
    placeholder: () => t("goal.placeholder"),
    ok: () => t("goal.save"),
    max: GOAL_MAX, text: g ? g.command : "",
    submit: async (text) => {
      if (!text.trim() && !g) return () => t("err.bad_goal");
      if (g && text.trim() === g.command) return; // unchanged
      try { await postGoal(id, text.trim() ? { command: text } : { clear: true }); } catch (err) { return cxFailed(err); }
    },
  });
}
App.on("sessionMenu", (menu) => menu.item({ act: "goal", icon: "target", label: "menu.goal", run: (s) => editGoal(s.id) }), 100);
const GOAL_MAX = 2000; // goals.ts MAX_GOAL_COMMAND

// ---- scheduled messages: public/app.d/schedules.js (Stage 5.0m; Stage 2.5k's list in #ctx-dialog became its sheet)

// ---- the session's context by hand (Stage 2.2d): instructions, compact, a new context (POST /api/sessions/:id/
// instructions | compact | reset). Opened from the session ⋯ menu, the usage meter's context panel (app.d/context-panel.js,
// Stage 3.9i) and the instructions chip.
// #ctx-dialog is a modal like #confirm with a text field: Esc / the backdrop / Cancel close it, Tab stays inside, the
// form's submit runs o.submit(text, checked), which returns an error text function to show (the dialog stays open) or
// nothing. o.option {label, hint?, checked}: a checkbox under the text (its state is submit's `checked`).
let cx = null; // { o: {title, lead: () => [[class, text]], label?, ok, max, text, optional, option?}, opener, busy }
const CX_MAX = { instructions: 8000, compact: 8000, reset: 20000 }; // agent.ts MAX_INSTRUCTIONS / MAX_HANDOFF
function renderCtxDialog() {
  if (!cx) return;
  const o = cx.o;
  $("cx-title").textContent = o.title();
  $("cx-lead").replaceChildren(...o.lead().map(([cls, text]) => el("p", cls, text)));
  // a list the opener gives (scheduled messages): its rows, refilled only when they change (a focused Cancel stays)
  $("cx-list").hidden = !o.list;
  if (o.list) {
    const sig = `${I18N.locale()}|${JSON.stringify(o.listSig ? o.listSig() : null)}`;
    if ($("cx-list").__sig !== sig) { $("cx-list").__sig = sig; $("cx-list").replaceChildren(...o.list()); }
  }
  $("cx-label").textContent = o.label();
  $("cx-text").placeholder = o.placeholder ? o.placeholder() : "";
  $("cx-ok").textContent = o.ok();
  $("cx-cancel").textContent = t("ctx.cancel");
  $("cx-opt").hidden = !o.option;
  if (o.option) { $("cx-opt-text").textContent = o.option.label(); $("cx-opt").title = o.option.hint ? o.option.hint() : ""; }
  syncCtxCount();
  if (cx.msg) $("cx-msg").textContent = cx.msg();
}
App.on("state", (state) => { $("instr-chip").hidden = !state.instructions; }, 130);
App.on("sessionOpen", () => { $("instr-chip").hidden = true; }, 170);
App.on("sessionClose", () => { $("instr-chip").hidden = true; }, 130);
App.on("relocalize", renderCtxDialog, 200); // the open context dialog, if any (its typed text stays)
function syncCtxCount() {
  if (!cx) return;
  const n = $("cx-text").value.trim().length, max = cx.o.max;
  $("cx-count").textContent = t("ctx.count", { count: n, max });
  $("cx-count").classList.toggle("over", n > max);
  $("cx-ok").disabled = cx.busy || n > max;
}
function openCtxDialog(o) {
  closeCtxDialog();
  App.closeOverlays("open:ctx-dialog");
  const a = document.activeElement;
  cx = { o, opener: a && a !== document.body ? a : null, busy: false, msg: null };
  $("cx-text").value = o.text || "";
  $("cx-list").__sig = undefined;
  $("cx-opt-box").checked = !!(o.option && o.option.checked);
  $("cx-msg").textContent = "";
  renderCtxDialog();
  $("ctx-dialog").hidden = false;
  backStack.open("ctx-dialog", closeCtxDialog);
  $("app").inert = true;
  $("cx-text").focus();
}
function closeCtxDialog() {
  if (!cx) return;
  const { opener } = cx;
  cx = null;
  backStack.close("ctx-dialog");
  $("ctx-dialog").hidden = true;
  $("app").inert = false;
  syncInert();
  focusBack(opener);
}
App.overlay("ctx-dialog", { close: closeCtxDialog, closeOn: { login: 30 } });
$("cx-text").addEventListener("input", syncCtxCount);
$("cx-cancel").onclick = () => closeCtxDialog();
$("cx-backdrop").onclick = () => { if (cx && !cx.busy) closeCtxDialog(); };
$("ctx-dialog").addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); closeCtxDialog(); }
  else if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.isComposing) { e.preventDefault(); $("cx-form").requestSubmit(); }
  // a list's buttons (scheduled messages: Cancel), the text field, the option when shown, and the two buttons (a
  // disabled OK is skipped; Cancel is always there)
  else if (e.key === "Tab") cycleTab(e, [...$("cx-list").querySelectorAll("button"), $("cx-text"), $("cx-opt-box"), $("cx-cancel"), $("cx-ok")].filter((x) => !x.disabled && !x.closest("[hidden]")));
});
$("cx-form").onsubmit = async (e) => {
  e.preventDefault();
  if (!cx || cx.busy) return;
  const mine = cx, value = $("cx-text").value;
  if (value.trim().length > mine.o.max) return;
  mine.busy = true; mine.msg = null; $("cx-msg").textContent = ""; syncCtxCount();
  let err;
  try { err = await mine.o.submit(value, $("cx-opt-box").checked); } catch (x) { err = () => requestErrorText(x.code, x.message, x.params); }
  if (cx !== mine) return; // closed meanwhile (login, Esc)
  mine.busy = false;
  if (err) { mine.msg = err; $("cx-msg").textContent = err(); syncCtxCount(); $("cx-text").focus(); return; }
  closeCtxDialog();
};
/** The error of a request made from the dialog: a 401 already showed the login form (the dialog closed with it). */
const cxFailed = (err) => () => requestErrorText(err.code, err.message, err.params);
const sessionName = (id) => { const s = knownSessions().find((x) => x.id === String(id)); return s ? sessionTitle(s.title) : `#${id}`; };

async function editInstructions(id) {
  let cur = "", masked = false;
  try { const r = await api(`/api/sessions/${id}/instructions`); cur = String(r.text || ""); masked = r.masked === true; }
  catch (err) { if (!loggedOut(err)) notice(() => t("ctx.loadFailed", { error: requestErrorText(err.code, err.message, err.params) })); return; }
  const name = sessionName(id);
  openCtxDialog({
    title: () => t("ctx.instructionsTitle", { title: name }),
    // parts hidden by the display mask: saving them unchanged keeps them; an edit must retype or remove them (server)
    lead: () => [["", t("ctx.instructionsLead")], ...(masked ? [["cf-warn", t("ctx.instructionsMasked")]] : []), ["cf-note", t("ctx.instructionsNote")]],
    label: () => t("ctx.instructionsLabel"),
    placeholder: () => t("ctx.instructionsPlaceholder"),
    ok: () => t("ctx.save"),
    max: CX_MAX.instructions, text: cur,
    submit: (text) => saveInstructions(id, text),
  });
}
App.on("sessionMenu", (menu) => menu.item({ act: "instructions", icon: "file", label: "menu.instructions", run: (s) => editInstructions(s.id) }), 80);
App.on("launcher", (L) => { if (current) L.act(t("menu.instructions"), "file", () => { leaveSettings(); editInstructions(current); }); }, 60);
/** POST the session's instructions ("" clears them) and say so; the error's text when it failed (the dialog's submit, /instructions). */
async function saveInstructions(id, text) {
  const name = sessionName(id);
  try {
    const r = await api(`/api/sessions/${id}/instructions`, { method: "POST", body: JSON.stringify({ text }) });
    notice(() => t(r.text ? "ctx.instructionsSaved" : "ctx.instructionsCleared", { title: name }), "info");
  } catch (err) { return cxFailed(err); }
}
/**
 * Manual compactions that were still summarizing when POST /compact answered (202 with their task id), by session id;
 * their end is told from the session's state (render -> watchCompaction), also for a session opened only later: its
 * compactionFailure with that task id -> failed, else compacting false -> compacted. Stop removes the entry (aborted).
 */
const compactPending = new Map(); // session id -> compaction task id
const seenFailures = new Map(); // session id -> the compactionFailure taskId already known (shown or there before)
function watchCompaction(state) {
  if (!current) return;
  if (compactPending.has(current)) compactEnded(current, compactPending.get(current), state);
  const f = state.compactionFailure, known = seenFailures.get(current); // (after compactEnded: it may have told f)
  const fid = f && typeof f.taskId === "number" ? f.taskId : null;
  // the first state of a session only learns the failure that is already there (it was shown before, or never ours)
  if (known === undefined) seenFailures.set(current, fid);
  else if (fid !== null && fid !== known) {
    seenFailures.set(current, fid);
    notice(() => t("ctx.compactFailed", { error: f.error || "" }));
  }
}
App.on("state", watchCompaction, 160);
/** Whether pending compaction `task` of session `id` has ended in `state` (then told once and forgotten). */
function compactEnded(id, task, state) {
  const f = state.compactionFailure;
  if (f && f.taskId === task) {
    compactPending.delete(id);
    if (seenFailures.get(id) !== task) { seenFailures.set(id, task); notice(() => t("ctx.compactFailed", { error: f.error || "" })); }
    return true;
  }
  if (state.compacting) return false;
  compactPending.delete(id);
  notice(() => t("ctx.compacted"), "info");
  return true;
}
function compactDialog(id) {
  const name = sessionName(id);
  openCtxDialog({
    title: () => t("ctx.compactTitle", { title: name }),
    lead: () => [["", t("ctx.compactLead")], ["cf-note", t("ctx.compactNote")]],
    label: () => t("ctx.compactLabel"),
    placeholder: () => t("ctx.compactPlaceholder"),
    ok: () => t("ctx.compactOk"),
    max: CX_MAX.compact, text: "",
    submit: (text) => runCompact(id, text),
  });
}
App.on("sessionMenu", (menu) => menu.item({ act: "compact", icon: "shrink", label: "menu.compact", run: (s) => compactDialog(s.id) }), 120);
/** POST /compact (optional instructions) and tell how it went; the error's text when the request failed (dialog, /compact). */
async function runCompact(id, text) {
  let r;
  try { r = await api(`/api/sessions/${id}/compact`, { method: "POST", body: JSON.stringify(text.trim() ? { instructions: text } : {}) }); }
  catch (err) { return cxFailed(err); }
  if (r.outcome === "started") {
    const sid = String(id);
    compactPending.set(sid, r.task);
    // the open session's state may already have ended it (in the time this answer took): told from that state
    if (sid === current && lastState && !lastState.compacting && compactEnded(sid, r.task, lastState)) return;
    notice(() => t("ctx.compacting"), "info");
  }
  else if (r.outcome === "done") notice(() => t("ctx.compacted"), "info");
  else if (r.outcome === "nothing") notice(() => t("ctx.nothing"), "info");
  else if (r.outcome === "aborted") notice(() => t("ctx.compactAborted"), "info");
  else { const error = String(r.error || ""); notice(() => t("ctx.compactFailed", { error })); }
}
function resetDialog(id) {
  const name = sessionName(id);
  openCtxDialog({
    title: () => t("ctx.resetTitle", { title: name }),
    lead: () => [["", t("ctx.resetLead")], ["cf-warn", t("ctx.resetWarn")], ["cf-note", t("ctx.resetNote")]],
    label: () => t("ctx.resetLabel"),
    placeholder: () => t("ctx.resetPlaceholder"),
    ok: () => t("ctx.resetOk"),
    max: CX_MAX.reset, text: "",
    submit: (text) => runReset(id, text),
  });
}
App.on("sessionMenu", (menu) => menu.item({ act: "reset", icon: "rotate-ccw", label: "menu.reset", run: (s) => resetDialog(s.id) }), 130);
/** POST /reset (optional handoff note); the error's text when it failed (the dialog's submit, /reset). */
async function runReset(id, text) {
  try { await api(`/api/sessions/${id}/reset`, { method: "POST", body: JSON.stringify(text.trim() ? { handoff: text } : {}) }); }
  catch (err) { return cxFailed(err); }
  notice(() => t("ctx.resetDone"), "info");
}
$("instr-chip").onclick = () => { if (current) editInstructions(current); };

// ---- the confirmation of a destructive action (#confirm): a modal over everything (#app inert behind it, like the
// folder picker). Cancel has the focus; Esc, the backdrop and Cancel answer false, the red button true; Tab stays on
// the two buttons. The texts are functions (a language switch re-renders them). confirmDanger(o) -> Promise<boolean>.
// Every confirmation goes through it (no window.confirm / alert / prompt left, Stage 2.5q).
let cf = null; // { o: {title, body: () => [[class, text]], ok, cancel, plain?}, resolve, opener, again }
function renderConfirm() {
  if (!cf) return;
  $("cf-title").textContent = cf.o.title();
  $("cf-body").replaceChildren(...cf.o.body().map(([cls, text]) => el("p", cls, text)));
  $("cf-ok").textContent = cf.o.ok();
  $("cf-ok").className = cf.o.plain ? "btn btn-primary" : "btn sp-danger"; // plain: a confirmation of nothing destructive
  $("cf-cancel").textContent = cf.o.cancel();
}
App.on("relocalize", renderConfirm, 190); // the open confirmation, if any
function confirmDanger(o) {
  closeConfirm(false);
  App.closeOverlays("open:overlay");
  const a = document.activeElement;
  // a sidebar row's or project header's ⋯: a list re-render while the dialog is open (a new title, a locale switch)
  // replaces it, so closeConfirm finds the new one by this selector (Stage 3.5h)
  const row = a && a.matches("#sessions .s-row .s-more") ? a.closest(".s-row") : null, head = a && !row && a.matches("#sessions .proj-head .proj-more") ? a.closest(".proj-head") : null;
  const again = row ? `.s-row[data-id="${CSS.escape(row.dataset.id)}"] .s-more` : head ? `.proj-head[data-project="${CSS.escape(head.dataset.project)}"] .proj-more` : null;
  return new Promise((resolve) => {
    cf = { o, resolve, opener: a && a !== document.body ? a : null, again };
    renderConfirm();
    $("confirm").hidden = false;
    backStack.open("confirm", () => closeConfirm(false)); // Back answers no
    $("app").inert = true;
    $("cf-cancel").focus();
  });
}
function closeConfirm(answer) {
  if (!cf) return;
  const { resolve, opener: o0, again } = cf;
  cf = null;
  backStack.close("confirm");
  $("confirm").hidden = true;
  $("app").inert = !$("changes").hidden; // a confirmation over the Changes view (Revert): the app stays behind it
  syncInert(); // the drawer / settings state of the sidebar and the chat
  const opener = o0 && !o0.isConnected && again ? $("sessions").querySelector(again) : o0; // its row drawn again (gone: none)
  focusBack(opener);
  resolve(answer);
}
App.overlay("confirm", { close: () => closeConfirm(false), closeOn: { login: 20, "open:ctx-dialog": 10 } });
$("cf-cancel").onclick = () => closeConfirm(false);
$("cf-backdrop").onclick = () => closeConfirm(false);
$("cf-ok").onclick = () => closeConfirm(true);
$("confirm").addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); closeConfirm(false); } // not settings, not the drawer
  else if (e.key === "Tab") {
    e.preventDefault(); // two buttons: Tab and Shift+Tab both move to the other one
    ($("cf-cancel") === document.activeElement ? $("cf-ok") : $("cf-cancel")).focus();
  }
});

$("sp-add").onclick = () => openPicker("add");
$("sp-list").addEventListener("click", (e) => {
  const b = e.target.closest("[data-act]"), r = e.target.closest(".sp-row");
  if (!b || !r) return;
  const p = (spRows || projects).find((x) => x.id === r.dataset.project);
  if (!p) return;
  const act = b.dataset.act;
  if (act === "rename") { spColor = null; spModel = null; renameProjectInRow(p); }
  else if (act === "color") { spModel = null; spColor = spColor === p.id ? null : p.id; renderSettingsProjects({ id: p.id, act: spColor ? `c:${p.colorAuto ? "" : p.color}` : "color" }); }
  else if (act === "model") {
    spColor = null;
    spModel = spModel === p.id ? null : p.id;
    renderSettingsProjects({ id: p.id, act: spModel ? "m:" : "model" });
    if (spModel) loadModels().then(() => { if (spModel === p.id && page === "settings" && settingsTab === "projects") renderSettingsProjects(); }).catch(() => {});
  }
  else if (act === "remove") { if (b.getAttribute("aria-disabled") === "true") return; spColor = null; spModel = null; deleteProject(p, "settings"); }
});
// a project's model list: arrows move between the rows (modelRadioKeys), a change saves
$("sp-list").addEventListener("change", (e) => {
  const input = e.target, r = input && input.closest(".sp-row");
  if (!r || input.name !== "sp-model") return;
  const p = (spRows || projects).find((x) => x.id === r.dataset.project);
  if (!p) return;
  if (!input.value) { setProjectModel(p, { model: null }, "m:"); return; }
  const m = (modelRows || []).find((x) => modelKey(x.provider, x.id) === input.value);
  if (!m) return;
  // keep the project's thinking level when the new model has it (else the default's level for that model applies)
  const lv = p.defaultModel && p.defaultModel.thinkingLevel;
  const keep = lv && m.reasoning && Array.isArray(m.thinkingLevels) && m.thinkingLevels.includes(lv);
  setProjectModel(p, { provider: m.provider, modelId: m.id, ...(keep ? { thinkingLevel: lv } : {}) }, `m:${input.value}`);
});
$("sp-list").addEventListener("keydown", (e) => {
  const r0 = e.target.closest && e.target.closest(".sp-row");
  if (r0 && e.target.name === "sp-model") { modelRadioKeys(e, r0, "sp-model"); if (e.defaultPrevented) return; }
  if (e.key !== "Escape" || e.isComposing || e.keyCode === 229) return;
  const r = e.target.closest(".sp-row");
  if (!r || !(spColor || spModel)) return;
  e.preventDefault(); e.stopPropagation(); // closes the palette / model list, not settings
  if (e.target.dataset && e.target.dataset.mq && e.target.value) { e.target.value = ""; e.target.dispatchEvent(new Event("input")); return; }
  const id = r.dataset.project, was = spModel ? "model" : "color";
  spColor = null; spModel = null;
  renderSettingsProjects({ id, act: was });
});

// ---- the launcher (Stage 2.5u; after pi-pocket's launcher (MIT)): Ctrl+K / ⌘K (or the sidebar's button) opens one box
// over everything that searches the sessions (the lists this tab has: recent, per project, archived), the projects and
// the actions (a new session, one in each project, add a project, the settings tabs, appearance, the shortcuts list;
// with a session open: find, Changes, export, instructions). lib.js rankLauncher ranks them (fuzzy, "> @ #" pick a
// kind); ↑/↓ move, Enter runs, Esc / the backdrop / Ctrl+K again close it (Esc is consumed: no Esc-Esc stop, settings
// stay). A modal like #ctx-dialog: #app inert behind it, a back-stack layer, the focus back to its opener on close.
// Rows are built with el() (marks for the matched letters); the texts are sessions' and projects' own names.
const { rankLauncher, markHits, isTyping, shortcutAction, SHORTCUTS, shortcutKeys } = window.PiaynLib;
let ln = null; // { opener, items, rows: [{item, hits}], i }
function syncLaunchBtn() {
  const keys = isMac ? "⌘K" : "Ctrl K", label = t("launcher.button", { keys });
  $("search-kbd").textContent = keys;
  $("launch-btn").title = label;
  $("launch-btn").setAttribute("aria-label", label);
}
syncLaunchBtn();
/** The session row of the open session, from the lists this tab has (a stand-in when it is in none). */
const currentRow = () => knownSessions().find((s) => s.id === current) || { id: current, title: $("title").textContent };
/**
 * The launcher's entries, from its hook (Stage 3.0o): every feature registers its entries next to its own code, one line
 * at column 0: App.on("launcher", (L) => ..., order). L.add(item) adds { kind: "session" | "project" | "action", label,
 * icon, detail?, keywords?, keys?, run }; L.act(label, icon, run, more) an action. Asked each time the launcher opens
 * (and on a language switch while it shows), so a handler decides then whether its entry shows (with a session open).
 * The order with an empty query is the registration order (rankLauncher keeps it among equal ranks).
 */
function launcherItems() {
  const items = [];
  App.emit("launcher", { add: (item) => items.push(item), act: (label, icon, run, more = {}) => items.push({ kind: "action", label, icon, run, ...more }) });
  return items;
}
/** The sessions of the lists this tab has, each once: the active list (newest first), the projects' own lists (older ones), the archived last. */
function launcherSessions(L) {
  const ids = new Set();
  const sessionItem = (s, archived) => {
    if (!s || ids.has(s.id)) return;
    ids.add(s.id);
    const p = projectOfSession(s), label = sessionTitle(s.title);
    L.add({ kind: "session", icon: "message", label, detail: [p ? projectLabel(p) : "", archived ? t("launcher.archived") : "", `#${s.id}`].filter(Boolean).join(" · "), keywords: (p ? p.path : "") + window.PiaynLib.sessionWords(s), run: () => { leaveSettings(); openSession(s.id, label); setDrawer(false); } }); // (sessionWords: a feature's words, Stage 3.8h: its tags)
  };
  for (const s of sessionList) sessionItem(s, false);
  for (const e of Object.values(projLists)) if (Array.isArray(e.rows)) for (const s of e.rows) sessionItem(s, false);
  for (const s of archivedList) sessionItem(s, true);
}
App.on("launcher", launcherSessions, 10);
App.on("launcher", (L) => { const target = projectById(newTarget()); L.act(t("session.new"), "plus", () => newSession(), { detail: target ? projectLabel(target) : "", keys: "Alt N" }); }, 20);
// (30-60: the open session's find, Changes, export, instructions, next to their features)
App.on("launcher", (L) => { for (const p of projects) if (p.available !== false) L.act(t("project.newSession", { name: projectLabel(p) }), "plus", () => newSession(p.id), { detail: p.display || p.path || "" }); }, 70);
App.on("launcher", (L) => L.act(t("project.add"), "folder-plus", () => { leaveSettings(); openPicker("new"); }), 80);
// (after the launcher's own Back entry is gone: openSettings would wait for it, and the card must be shown to scroll to)
App.on("launcher", (L) => L.act(t("settings.appearance"), "monitor", () => backStack.whenIdle(() => { openSettings("general"); $("sg-look-h").scrollIntoView({ block: "nearest" }); }), { keywords: "font text size width density theme" }), 90);
App.on("launcher", (L) => { for (const tab of SETTINGS_TABS) L.act(t("launcher.settings", { tab: t(`settings.${tab}`) }), "settings", () => openSettings(tab)); }, 100);
// (110: the shortcuts list, next to openKeys)
App.on("launcher", (L) => { for (const p of projects) L.add({ kind: "project", icon: "folder", label: projectLabel(p), detail: p.display || p.path || "", run: () => { leaveSettings(); showProject(p.id); } }); }, 120);
const LAUNCHER_KIND = { session: "launcher.kindSession", project: "launcher.kindProject", action: "launcher.kindAction" };
function renderLauncher() {
  if (!ln) return;
  ln.rows = rankLauncher(ln.items, $("ln-q").value);
  ln.i = Math.min(Math.max(ln.i, 0), Math.max(ln.rows.length - 1, 0));
  const list = $("ln-list"), out = [];
  ln.rows.forEach((r, i) => {
    const li = el("li", "ln-opt");
    li.id = `ln-opt-${i}`;
    li.setAttribute("role", "option");
    li.setAttribute("aria-selected", String(i === ln.i));
    li.dataset.i = String(i);
    const label = el("span", "ln-label");
    for (const [text, hit] of markHits(r.item.label, r.hits)) label.append(hit ? el("mark", "", text) : document.createTextNode(text));
    const body = el("span", "ln-text");
    body.append(label);
    if (r.item.detail) body.append(el("span", "ln-detail", r.item.detail));
    li.append(icon(r.item.icon || "chevron"), body);
    if (r.item.keys) li.append(el("kbd", "", shortcutKeys(r.item.keys, isMac).map(([k]) => k).join(" ")));
    li.append(el("span", "ln-kind", t(LAUNCHER_KIND[r.item.kind])));
    out.push(li);
  });
  if (!out.length) { const li = el("li", "ln-empty", t("launcher.empty")); li.setAttribute("role", "option"); li.setAttribute("aria-disabled", "true"); out.push(li); }
  list.replaceChildren(...out);
  syncLauncherActive();
}
function syncLauncherActive() {
  if (!ln) return;
  for (const li of $("ln-list").querySelectorAll(".ln-opt")) li.setAttribute("aria-selected", String(Number(li.dataset.i) === ln.i));
  const on = ln.rows.length ? $(`ln-opt-${ln.i}`) : null;
  if (on) { $("ln-q").setAttribute("aria-activedescendant", on.id); on.scrollIntoView({ block: "nearest" }); }
  else $("ln-q").removeAttribute("aria-activedescendant");
}
function openLauncher() {
  if (ln) return;
  App.closeOverlays("open:launcher");
  const a = document.activeElement;
  if (document.body.classList.contains("drawer-open")) setDrawer(false); // (a phone: its button is in the drawer)
  ln = { opener: a && a !== document.body ? a : null, items: launcherItems(), rows: [], i: 0 };
  $("ln-q").value = "";
  renderLauncher();
  $("launcher").hidden = false;
  backStack.open("launcher", () => closeLauncher(true));
  $("app").inert = true;
  $("ln-q").focus();
}
/** Closes it; refocus: the focus goes back to where it was opened from (not when a row runs: the row's action places it). */
function closeLauncher(refocus) {
  if (!ln) return;
  const { opener } = ln;
  ln = null;
  backStack.close("launcher");
  $("launcher").hidden = true;
  $("ln-list").replaceChildren();
  $("app").inert = false;
  syncInert();
  if (!refocus) return;
  if (focusBack(opener)) return;
  if (page !== "settings" && !mobile.matches) text.focus();
}
App.overlay("launcher", { close: () => closeLauncher(), closeOn: { login: 40 } });
function runLauncher(i) {
  const r = ln && ln.rows[i];
  if (!r) return;
  closeLauncher(false);
  r.item.run();
}
function relocalizeLauncher() {
  if (ln) { ln.items = launcherItems(); renderLauncher(); }
  if (keysOpen) renderKeys();
}
App.on("relocalize", () => { syncLaunchBtn(); relocalizeLauncher(); }, 210); // the button and, when open, the rows (the typed query stays); the "?" list
$("launch-btn").onclick = () => openLauncher();
$("ln-backdrop").onclick = () => closeLauncher(true);
$("ln-q").addEventListener("input", () => { if (ln) { ln.i = 0; renderLauncher(); $("ln-list").scrollTop = 0; } });
$("launcher").addEventListener("keydown", (e) => {
  if (!ln || e.isComposing || e.keyCode === 229) return;
  const n = ln.rows.length;
  if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeLauncher(true); }
  else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    if (n) { ln.i = (ln.i + (e.key === "ArrowDown" ? 1 : -1) + n) % n; syncLauncherActive(); }
  }
  else if ((e.key === "PageDown" || e.key === "PageUp") && n) { e.preventDefault(); ln.i = Math.min(n - 1, Math.max(0, ln.i + (e.key === "PageDown" ? 8 : -8))); syncLauncherActive(); }
  else if (e.key === "Enter") { e.preventDefault(); runLauncher(ln.i); }
  else if (e.key === "Tab") { e.preventDefault(); $("ln-q").focus(); } // one field: the focus stays in it
});
// the pointer picks a row as it moves over it (not as the list opens under a resting pointer); a click runs it
$("ln-list").addEventListener("mousemove", (e) => {
  const li = e.target.closest(".ln-opt");
  if (ln && li && Number(li.dataset.i) !== ln.i) { ln.i = Number(li.dataset.i); syncLauncherActive(); }
});
$("ln-list").addEventListener("mousedown", (e) => e.preventDefault()); // the focus stays in the box
$("ln-list").addEventListener("click", (e) => { const li = e.target.closest(".ln-opt"); if (li) runLauncher(Number(li.dataset.i)); });

// ---- the keyboard shortcuts list ("?" while not typing, the launcher, settings > general; Stage 2.5u): lib.js
// SHORTCUTS in a modal like #confirm. Esc, the backdrop and Close close it (Esc consumed); the focus goes back.
let keysOpen = null; // { opener } while it shows
function renderKeys() {
  const out = [];
  for (const [title, rows] of SHORTCUTS) {
    const g = el("section", "keys-group"), dl = el("dl", "keys-list");
    g.append(el("h3", "", t(title)));
    for (const [keys, what] of rows) {
      const dt = el("dt");
      for (const [k, isKey] of shortcutKeys(keys, isMac)) dt.append(isKey ? el("kbd", "", k) : el("span", "keys-sep", k));
      dl.append(dt, el("dd", "", t(what)));
    }
    g.append(dl);
    out.push(g);
  }
  $("keys-body").replaceChildren(...out);
}
function openKeys() {
  if (keysOpen) return;
  App.closeOverlays("open:overlay");
  const a = document.activeElement;
  keysOpen = { opener: a && a !== document.body ? a : null };
  renderKeys();
  $("keys").hidden = false;
  backStack.open("keys", closeKeys);
  $("app").inert = true;
  $("keys-close").focus();
}
App.on("launcher", (L) => L.act(t("keys.title"), "keyboard", () => openKeys(), { keys: "?" }), 110);
function closeKeys() {
  if (!keysOpen) return;
  const { opener } = keysOpen;
  keysOpen = null;
  backStack.close("keys");
  $("keys").hidden = true;
  $("app").inert = false;
  syncInert();
  focusBack(opener);
}
App.overlay("keys", { close: closeKeys, closeOn: { login: 50 } });
$("keys-close").onclick = () => closeKeys();
$("keys-backdrop").onclick = () => closeKeys();
$("keys").addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); closeKeys(); }
  else if (e.key === "Tab") { e.preventDefault(); $("keys-close").focus(); } // one button
});

/** A language switch: every text built here is rebuilt in place (a running sign-in and its typed input survive). */
function relocalizeProviders() {
  syncReady();
  if (provMsg) setProvMsg(provMsg.fn, provMsg.kind);
  if (page === "settings") renderProvRows();
  if (smMsg) setSmMsg(smMsg.fn, smMsg.kind); // also while another tab shows: the models tab is not redrawn on return
  if (page === "settings" && settingsTab === "models") renderSettingsModels();
  if (flow) renderFlow(flow);
  if (!$("model-menu").hidden) { renderModelMenu(); if (modelMsg) setModelMsg(modelMsg.fn, modelMsg.kind); }
}
App.on("relocalize", relocalizeProviders, 130); // providers list, sign-in card, model chip and menu

// Boot, queued as a microtask: it starts once this whole script has run. src/static.ts serves this file with the
// public/app.d/*.js fragments appended, so their top-level code (declarations, registrations) always comes first
// (Stage 3.0h; before, boot started here and only its first await let the code after it load in time).
queueMicrotask(async () => {
  const r = await fetch("/api/me", { credentials: "same-origin" }).catch(() => null);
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
    await showApp();
    if (page === "settings" && !$("app").hidden) $(`st-tab-${settingsTab}`).focus();
  }
  else showLogin();
});
