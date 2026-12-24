// The page itself (Stage 8.8m, D429; design 8.8 §2.3 P3; was public/app.js with its public/app.d fragments): the head,
// the stores' names, the session lists, the open session, the device cache, the top bar, /api/me and the composer made
// once, the vanilla hub's registrations that are the page's own, and the adapters what the React parts still call by
// name (web/core/page/lent.ts, read through web/core/page-ref.ts page). No React: web/core/early.ts puts pageApp on window.PiaynLib (lib.js), so this
// and the page modules it calls (sessions.ts's module state above all) exist once, in lib.js; the module bundle's
// web/core/boot.ts calls it before any feature registers (web/core/page-start.ts), then boots (web/core/boot.ts).
// What a feature, the e2e (window.__piayn: web/core/test-window.ts) and lent.ts read: the page object pageMade().
//
// Hooks (Stage 3.0i; lib.js hookRegistry, made by web/core/page-head.ts): the hub functions emit, the features register
// next to their own code with App.on(name, fn, order) (React: web/core/lifecycle.ts, bridge.ts hook). Orders run
// ascending; today's are pinned by tests/orders.test.ts (the runtime lists, tests/helpers/web-registries.ts), and a new
// handler takes a free number between the ones it must follow and precede. The names and what each carries: the list in
// web/core/page-head.ts and the hub's comments there.
import { onViewportResize, followOpener } from "../viewport.ts";
import { pageDeviceCache } from "../device-cache.ts";
import { pageList } from "../list.ts";
import { pageHead } from "../page-head.ts";
import { prefsInit, setAppearance, setFoldActivity, setShowThinking, setTheme } from "../prefs.ts";
import { pageSession } from "../session.ts";
import { pageStores } from "../stores.ts";
import { pageTopbar } from "../topbar.ts";
import { pageModelCommands } from "./commands.ts";
import { pageComposerPart } from "./composer.ts";
import { pageLent } from "./lent.ts";
import { meMade, pageMe } from "./me.ts";
import { callPort } from "../ports.ts";
import { pageSessions } from "./sessions.ts";
import { checkSession, projectLabel } from "../../lib/core-sessions.ts";

const KEY = "__piaynPage";
const g = () => globalThis as unknown as Record<string, any>;

/**
 * Store-backed names (Stage 8.5a, D421; design 8.5 §2.2): each reads and writes a field of the page's stores (the React
 * parts subscribe to the same ones), as accessors of the page object (were app.js's window accessors). A change in
 * place (x.push, a Set's add) would bypass the store: the list's actions (web/core/list.ts) do those.
 */
export const STORE_VARS: Record<string, [string, string]> = {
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
  homeEnv: ["ui", "homeEnv"],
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
  sessionInfo: ["me", "sessionModel"],
};

/** The hub as the page registers on it (its handlers' arguments: any). */
type Hub = {
  on(name: string, fn: (...a: any[]) => unknown, order: number): void;
  onSse(event: string, fn: (ev: any) => unknown, o: { stream: string; order: number }): void;
  overlay(name: string, o: { close: () => void; closeOn: Record<string, number> }): void;
  [k: string]: any;
};

/** Puts STORE_VARS on `target` as accessors over `stores`' fields (the same value again: no write, Stage 8.6a). */
export function storeAccessors<T extends object>(target: T, stores: Record<string, { getState(): any; setState(p: any): void }>): T {
  for (const [name, [s, field]] of Object.entries(STORE_VARS)) {
    const st = stores[s]!;
    Object.defineProperty(target, name, { get: () => st.getState()[field], set: (v) => { if (!Object.is(st.getState()[field], v)) st.setState({ [field]: v }); }, enumerable: true });
  }
  return target;
}

/** The page object: every name above as an accessor, the page's functions and objects (makeApp). */
export type PageApp = Record<string, any>;

/** The page's one (web/core/page-start.ts makes it before the features; a second call returns the same one). */
export function pageApp(): PageApp {
  return (g()[KEY] ??= makeApp());
}
/** The page once made (none in a component test). */
export function pageMade(): PageApp | undefined { return g()[KEY]; }

function makeApp(): PageApp {
  const STORES: any = pageStores();
  // P: the page object. Its store-backed names first (the same value again: no write, Stage 8.6a)
  const P: PageApp = storeAccessors({}, STORES);
  const M = () => meMade()!;
  /** The page's render (a state through the page: web/core/page/sessions.ts drawState): window.__piayn.render replaces it. */
  let render = (state: any, cached?: boolean): void => { drawState(state, cached); };
  /** The session ensureSession is making (one shared promise; the composer reads it too). */
  let creating: Promise<string> | null = null;
  /** Copy: window.copyText (the e2e replaces it; #log's copy button and the lent copyText call it). */
  const copyText = (s: string): Promise<boolean> => g().copyText(s);

  // The page's head (Stage 8.8e): the back stack, the hub App (hooks, overlays, slash commands, aux streams), the SSE hub
  // and the helpers. What it calls here runs only once the page does.
  const { $, I18N, backStack, App: AppAny, hub, api, loggedOut, el, icon, uuid, sheetOpener, focusBack } = pageHead({
    current: () => P.current, resume: (id) => DC.stream(id), render: (s) => render(s), setStatus: (key, working) => setStatus(key, working),
    showLogin: () => showLogin(), probe: (id) => checkSession(id, [], fetchState).then((r: any) => r.status, () => "error"), setDrawer: (open) => setDrawer(open),
  }) as any;
  const App = AppAny as Hub;
  App.overlay("aux-streams", { close: () => App.closeAux("login"), closeOn: { login: 67 } }); // the login form: every aux stream ends (owners reopen theirs)

  // The session lists and the open session's way (web/core/page/sessions.ts, Stage 8.8j)
  const S = pageSessions({
    copyText, creating: () => creating, setCreating: (p) => { creating = p; },
    providerReady: () => M().s.providerReady, anyConfigured: () => M().s.anyConfigured, blockText: () => blockText(), chipRef: () => chipRef(), lastModel: () => M().s.lastModel,
  });
  const {
    sessionProjects, sessionWorktrees, sessionPrepares, wtHeard, unknownBusy, knownSessions, projectById, projectOfSession, currentProjectId,
    loadProjects, ensureSession, renderSessions, syncHeader, fetchState, refreshSessions, loadingSessions,
    onActivity, onTitleEvent, onHashChange, keepAsked, renameInRow, shownRow, editHeaderTitle, renameSession, setDeleting, deletingNow,
    forgetSession, openSession, openTitle, sessionGone, onLogClick, working, readyModelText, setView, sessionName, resetEarlier, drawState, syncBusy,
    branchPickable, openInWorktree, branchSwitched, syncBranchPicker,
  } = S as any;
  // The sidebar's data actions (web/core/list.ts): the lists' order rules, the projects, the seen marks
  const LIST: any = pageList({ api: (p: string, init?: RequestInit) => api(p, init), storage: () => store(), onProjects: () => syncReady() } as any);
  // The open session's actions (web/core/session.ts, Stage 8.6a, D424): what they do to the page
  const SESSION: any = pageSession({
    notAPage: (id: string) => { if (!App.first("notAPage", id)) return false; syncHash(); return true; },
    title: (id: string, title: string) => openTitle(id, title),
    streamOpen: () => !!hub.session && hub.session.readyState !== EventSource.CLOSED,
    park: (id: string) => parkComposer(id),
    opened: (id: string) => App.emit("sessionOpen", id),
    focus: (opened: boolean) => { if (opened && desktop()) $("text")?.focus(); }, // desktop: ready to type in (a phone would pop its keyboard over the transcript)
    stream: (id: string) => hub.openSession(id),
    closeStream: () => hub.closeSession(),
    forget: (id: string) => forgetSession(id),
    goneNotice: (id: string) => { if (id !== deletingNow()) notice(() => I18N.t("session.deleted")); }, // (not for this tab's own delete)
    syncList: () => hub.syncList(),
    refresh: () => { refreshSessions().catch(() => {}); },
  } as any);
  // The session cache on the device (web/core/device-cache.ts, Stage 4.3d, D206; D425)
  const DC: any = pageDeviceCache({
    me: () => M().s.lastMe, current: () => P.current, lastState: () => P.lastState,
    listed: (id: string) => knownSessions().some((s: any) => s.id === id),
    logEmpty: () => !$("col").childElementCount,
    paint: (state: any) => { render(state, true); setView(false); $("log").dataset.cached = "1"; if (P.stick) callPort("logToEnd"); },
    unmark: () => { delete $("log").dataset.cached; },
    render: (state: any) => render(state),
    reopen: (id: string) => { hub.session?.close(); SESSION.open(id); }, // (not a person's open: openSession, Stage 9.2a)
  } as any);
  App.on("sessionOpen", (id) => DC.show(id), 157); // (after 150's empty view)
  App.on("state", (state) => DC.saw(state), 197);
  App.on("sessionClose", () => DC.closed(), 187);
  App.on("sessionForget", (id) => DC.forget(id), 77);
  // The top bar's data (web/core/topbar.ts, Stage 8.7j)
  const TOPBAR: any = pageTopbar({
    current: () => P.current, entry: (id: string) => knownSessions().find((s: any) => s.id === id), lastState: () => P.lastState, setLastState: (s: any) => { P.lastState = s; },
    extraTitle: (id: string) => P.extraTitle[id], worktree: (id: string) => sessionWorktrees[id], preparing: (id: string) => sessionPrepares.has(id),
    projectId: () => (P.current ? currentProjectId() : newTarget()), project: (pid: string) => projectById(pid), lastModel: () => M().s.lastModel, t: I18N.t,
    after: () => { syncNewTarget(); syncTab(); },
  } as any);
  App.overlay("device-cache", { close: () => DC.signedOut(), closeOn: { login: 87 } }); // (not a layer: what the login form ends, as aux-streams)
  App.onSse("open", () => { DC.ctx(); }, { stream: "both", order: 137 }); // a load's first stream: prune and warm up (or delete when off)
  addEventListener("pagehide", () => DC.flushAll(true));
  document.addEventListener("visibilitychange", () => { if (document.hidden) DC.flushAll(true); });

  // The composer, /api/me, the send gate and the model chip (Stage 8.8i): web/core/page/me.ts and composer.ts
  const { applyMe, refreshMe, blockText, syncReady, refreshSessionModel, chipRef, renderChip, loadModels, closeModelMenu, onSignInChange, onUpdate, afterProviderChange, showSettings, hideSettings, syncHash, openSettings, closeSettings, leaveSettings } = pageMe({
    api, currentProjectId, newTarget: () => newTarget(), projectById: (id) => projectById(id), ensureSession: () => ensureSession(), askedForProject: (err) => askedForProject(err),
    loadProjects: () => loadProjects(), showLogin: () => showLogin(), loggedOut, readyModelText, syncComposer: () => syncComposer(), notice: (msg, kind, action) => notice(msg, kind, action), noticeAction: () => noticeNow().action,
  }) as any;
  const mobile = matchMedia("(max-width: 899px)");
  const coarse = matchMedia("(pointer: coarse)");
  const desktop = () => !mobile.matches && !coarse.matches; // (a touch screen at any width counts as a phone)
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  const { COMPOSER, ATTS, store, addFiles, closeCommands, updateCommands, syncComposer, setBusyMode, notice, noticeNow, clearNotice, stop, hideEscHint } = pageComposerPart({
    api, uuid, first: App.first, emit: App.emit, showLogin: () => showLogin(), mac: () => isMac, touch: () => coarse.matches, mobile: () => mobile.matches,
    creating: () => creating, ensureSession, askedForProject: (err) => askedForProject(err), refreshSessions: () => { refreshSessions().catch(() => {}); },
  }) as any;
  App.on("sessionForget", (id) => ATTS.forget(id), 20); // its uploads (files stay in the project folder) and its kept references
  App.on("state", (state) => ATTS.restore(state), 184); // (Stage 4.6b, D213) its finished uploads back after a reload
  App.on("sessionForget", (id) => COMPOSER.forgetPastes(id), 40); // a forgotten session's pastes (the open one's go with its text)

  // this browser's display choices (theme, thinking, keep activity folded, appearance): web/core/prefs.ts (Stage 8.7i)
  prefsInit();
  // a language switch: each feature registers its rebuild next to its own code (App.on("relocalize", ...))
  /** A language switch: each feature registers its rebuild next to its own code (App.on("relocalize", ...)). */
  function relocalize() { App.emit("relocalize"); }
  I18N.onChange(relocalize);

  // the sidebar's drawer, what is inert, the login form: web/features/frame (Stage 8.7i). Every 401 lands in showLogin
  // (the "login" occasion's overlays close first, Stage 3.0s); showApp: the lists, then the session
  function setDrawer(open: boolean) { callPort("setDrawer", open); }
  function syncInert() { callPort("syncInert"); }
  function showLogin() { callPort("showLogin"); }
  function showApp(pre?: unknown): Promise<unknown> { return Promise.resolve(callPort("showApp", pre)); }

  // (the lists' state, their refresh, the projects: web/core/list.ts and page/sessions.ts; read from storage once here)
  LIST.load();
  // (Stage 8.5l) the new-session flow: web/features/new-session/model.ts; these names stay for the page's callers
  const newPending = { has: (pid: string) => !!callPort("newBusy", pid) };
  /** Where "New session" creates the session (null: none). */
  const newTarget = (): string | null => callPort("newTarget") ?? null;
  /** (Stage 8.5j) The folder picker (web/features/picker): "new" adds a folder and starts a session there, "add" only adds it. */
  function openPicker(mode: string, opts?: unknown) { callPort("openPicker", mode, opts); }
  /** ensureSession's error when it had to ask for a project instead: the caller shows nothing more. */
  const askedForProject = (err: any): boolean => !!(err && err.askedForProject);
  App.on("relocalize", renderSessions, 70); // also syncs the header title of an open session
  App.on("sessionClose", renderSessions, 180);
  App.on("state", syncHeader, 40);
  /** The lists' order rules (web/core/list.ts, D237–D243). */
  const listOrder = LIST.order;

  // ---- Row status, tab title and favicon (Stage 2.5c; web/features/sidebar/marks.ts since 8.5f)
  function syncRowStates() { callPort("syncRowStates"); }
  function syncTab() { callPort("syncTab"); }
  App.onSse("sessions", (ev) => { try { onActivity(JSON.parse(ev.data)); } catch {} }, { stream: "both", order: 10 }); // every session's busy / ended
  App.onSse("title", (ev) => onTitleEvent(ev.data), { stream: "both", order: 30 }); // the model wrote a session's title (Stage 2.5r)
  // With no session open the list's own feed (GET /api/sessions/events) carries the `sessions` events (hub.syncList)
  App.onSse("logout", () => { hub.closeList(); showLogin(); }, { stream: "list", order: 40 }); // the server ended the feed: logged out or token rotated
  App.on("sessionClose", () => hub.syncList(), 190); // its stream carried the list's events

  // back/forward or an edited URL: the #hash's session or settings (web/core/page/sessions.ts onHashChange)
  addEventListener("hashchange", onHashChange);
  /**
   * A new session in a project (default: the new-session target), opened at once (web/features/new-session); its id.
   * `at`: the button that asked (a project that asks each time: its menu there, Stage 12.4m; none: under New session).
   */
  function newSession(projectId?: string, at?: Element | null): Promise<unknown> { return Promise.resolve(callPort("newSession", projectId, at)); }
  $("new").onclick = () => newSession(); // (a project that asks: its menu under whichever shows)
  $("new-top").onclick = () => newSession();
  function syncNewTarget() { callPort("syncNewTarget"); }
  /** The project chooser (web/features/menus/ProjectMenu.tsx). */
  function closeProjectMenu(refocus?: boolean) { callPort("closeProjectMenu", refocus); }
  // The session menu and the project header menu (web/features/menus, web/core/menus.ts)
  function openMenu(s: unknown, btn: unknown, at?: unknown) { callPort("menuOpen", "session", s, btn, at); }
  function openHeadMenu(p: unknown, btn: unknown) { callPort("menuOpen", "head", p, btn); }
  App.on("sessionMenu", (menu, s) => menu.item({ act: "rename", icon: "pencil", label: "menu.rename", hidden: !!s.rowless && s.id !== P.current && !shownRow(s.id), run: (x: any, row: any) => row ? renameInRow(x, row) : x.id === P.current ? editHeaderTitle() : renameInRow(x, shownRow(x.id)), refocus: false }), 10); // (a rowless menu — a card's ⋯, Stage 3.3e — renames the open session in the header, another in its sidebar row, else has no rename)
  // (Stage 8.5a, D421) out of every list, its own title gone, and (D242) left out of a list asked before it went
  App.on("sessionForget", (id) => LIST.forget(id), 10);
  // what was typed there stays in the composer, now the new-session one; (Stage 10.6at) the person's home unless deleted (sessionClosed)
  App.on("sessionClose", () => { hub.closeSession(); SESSION.closed(); S.sessionClosed(); P.shownFor = null; }, 10); // (sessionClosed reads whose text the box holds)
  App.on("sessionClose", () => SESSION.idle(), 30);

  /** The composer moves to session `id` (web/core/composer.ts park): whether it held another session's text. */
  function parkComposer(id: string): boolean { return COMPOSER.park(id); }
  /** Words and files into session `sid`'s composer (Stage 4.1g, D195; web/core/composer.ts put). */
  function putInComposer(sid: string, put: unknown = {}) { COMPOSER.put(sid, put); }
  App.on("sessionOpen", () => hub.sessionOpened(), 81); // (Stage 5.7f2) an open ends the stream's rest; opened while hidden, its minute starts
  App.on("sessionClose", () => hub.sessionClosed(), 11);
  App.onSse("logout", () => { hub.session?.close(); showLogin(); }, { stream: "session", order: 40 }); // server closed the stream: logged out or token rotated
  // The session was deleted (here or in another tab): the same outcome as a 404 "missing", never the login form.
  App.onSse("gone", sessionGone, { stream: "session", order: 50 });
  App.on("sessionOpen", () => { hub.session?.close(); SESSION.opening(); }, 80); // (the new session's state brings its own queue)
  App.on("sessionOpen", () => { P.stick = true; setView(true); }, 150);
  App.on("sessionClose", () => setView(true), 170);

  // #log: web/features/transcript (Stage 8.6d). What the vanilla callers still call on its rows:
  function setUserFold(u: any, open: boolean) { callPort("userFold", u.dataset.key, open ? u.__text : null); }
  // Copy: a global function, the e2e replaces window.copyText (web/core/page/sessions.ts clipboardCopy)
  g().copyText = (s: string) => S.clipboardCopy(s);
  // On #log: an answer's fork, a message's edit / resend, a code block's fold and copy (sessions.ts onLogClick)
  $("log").addEventListener("click", onLogClick);
  // The reader's fold choices by the open session and row key (web/features/transcript/folds.ts)
  const groupChoiceKey = (n: any) => `${P.current}\u0000${n.dataset.key}`;
  const groupChoice = { get: (k: string) => callPort("groupChoiceGet", k), set: (k: string, open: boolean) => callPort("groupChoiceSet", k, open) };
  const groupWhole = { has: (k: string) => !!callPort("groupWholeHas", k) };
  function showGroupWhole(n: any, focus: boolean) { callPort("groupShowWhole", n.dataset.key, focus); }
  function showFullOutput(b: any): Promise<unknown> { return (typeof b.__load === "function" ? b.__load() : Promise.resolve()); }
  function landLog(scroll: unknown) { callPort("landLog", scroll); }
  function loadEarlier(): Promise<unknown> { return callPort("loadEarlier") || Promise.resolve(); }
  /** Status word in the top bar, by dictionary key (web/features/topbar). */
  function setStatus(key: string, working: boolean) { TOPBAR.status(key, working); }
  App.on("sessionClose", () => setStatus("status.idle", false), 50);
  // The session's context (web/features/ctx, Stage 8.7e)
  function openCtxDialog(o: unknown) { callPort("openCtxDialog", o); }
  function renderCtxDialog() { callPort("renderCtxDialog"); }
  const cxFailed = (err: unknown) => callPort("cxFailed", err);
  App.on("sessionOpen", () => { P.liveSeen = undefined; }, 140); // (its working row starts its own clock)
  App.on("sessionClose", () => { P.liveSeen = undefined; }, 110);
  // the earlier messages (Stage 2.3d): resetEarlier (sessions.ts)
  App.on("sessionOpen", resetEarlier, 120);
  App.on("sessionClose", () => resetEarlier(null), 90);
  // the log's view: the empty state when there is nothing to show (no item, no working row)
  App.on("state", (state) => setView(!state.items.length && !working(state)), 50);
  App.on("state", syncBusy, 110);
  // The header title's tooltip: the session's id and its last answer's model when it is not the default (web/core/topbar.ts tip)
  App.on("state", (state) => TOPBAR.tip(state), 170);
  // (Stage 3.3e) the open session's cached worktree follows its branch, then the branch picker
  App.on("state", syncBranchPicker, 185);
  App.on("relocalize", () => { if (P.current && P.lastState) render(P.lastState); }, 100); // every item refilled in place
  App.on("relocalize", syncComposer, 110); // (the send's blocked reason is this page's text)
  App.on("sessionForget", (id) => COMPOSER.dropDraft(id), 30); // its text, parked or stored, goes with it
  App.on("sessionOpen", syncHash, 50); // replace, not push: reloads and switches don't pile up history entries
  App.on("sessionClose", syncHash, 20); // no #id left (#settings/<tab> stays while settings is open)
  App.on("relocalize", () => { if (M().s.lastMe) applyMe(M().s.lastMe); }, 60);
  App.on("sessionOpen", refreshSessionModel, 200); // the chip: this session's own model or the default
  App.onSse("providers", (ev) => onSignInChange(ev.data), { stream: "both", order: 20 }); // a provider's sign-in expired or works again
  App.onSse("update", (ev) => onUpdate(ev.data), { stream: "both", order: 128 }); // (Stage 10.9o, D548) a newer release, an update's step
  /** The confirmation of a destructive action (web/features/frame confirm.ts): true when the person said yes. */
  function confirmDanger(o: unknown): Promise<boolean> { return callPort("confirmDanger", o) || Promise.resolve(false); }
  App.on("relocalize", syncReady, 130); // the send gate
  // the slash commands that read the model state (/model, /thinking, ...): web/core/page/commands.ts
  const { thinkingArgs } = pageModelCommands({ api, knownSessions: () => knownSessions() });
  /** (Stage 8.3l) The design canvas's opening function for other parts and window.__piayn.App.design (web/features/design). */
  App.design = { open: (want: unknown, sid: unknown) => callPort("designOpen", want, sid) };

  const names: Record<string, unknown> = {
    $, I18N, t: I18N.t, backStack, App, hub, api, loggedOut, el, icon, uuid, sheetOpener, focusBack, STORES, S, LIST, SESSION, DC, TOPBAR,
    sessionProjects, sessionWorktrees, sessionPrepares, wtHeard, unknownBusy, knownSessions, projectById, projectOfSession, currentProjectId,
    loadProjects, ensureSession, renderSessions, syncHeader, fetchState, refreshSessions, loadingSessions, keepAsked, renameInRow, shownRow, editHeaderTitle,
    renameSession, setDeleting, deletingNow, forgetSession, openSession, openTitle, sessionGone, working, readyModelText, setView, sessionName,
    resetEarlier, drawState, syncBusy, branchPickable, openInWorktree, branchSwitched, syncBranchPicker,
    applyMe, refreshMe, blockText, syncReady, refreshSessionModel, chipRef, renderChip, loadModels, closeModelMenu, onSignInChange, afterProviderChange,
    showSettings, hideSettings, syncHash, openSettings, closeSettings, leaveSettings,
    COMPOSER, ATTS, store, addFiles, closeCommands, updateCommands, syncComposer, setBusyMode, notice, noticeNow, clearNotice, stop, hideEscHint,
    mobile, coarse, desktop, isMac, setDrawer, syncInert, showLogin, showApp, newPending, newTarget, openPicker, askedForProject, listOrder,
    syncRowStates, syncTab, newSession, syncNewTarget, closeProjectMenu, openMenu, openHeadMenu, parkComposer, putInComposer, setUserFold, copyText,
    groupChoiceKey, groupChoice, groupWhole, showGroupWhole, showFullOutput, landLog, loadEarlier, setStatus, openCtxDialog, renderCtxDialog, cxFailed,
    confirmDanger, thinkingArgs, projectLabel, onViewportResize, followOpener, setTheme, setAppearance, setShowThinking, setFoldActivity,
  };
  Object.assign(P, names);
  Object.defineProperty(P, "render", { get: () => render, set: (v) => { render = v; }, enumerable: true });
  Object.defineProperty(P, "creating", { get: () => creating, set: (v) => { creating = v; }, enumerable: true });
  // /api/me's values (web/core/page/me.ts ME_VARS and the rest of its state)
  for (const k of ["lastMe", "anyConfigured", "meDefault", "mePinned", "meSeq", "providerReady", "lastModel", "vision", "uploadMax"]) {
    Object.defineProperty(P, k, { get: () => (M().s as any)[k], set: (v) => { (M().s as any)[k] = v; }, enumerable: true });
  }
  P.lent = pageLent(P);
  return P;
}
