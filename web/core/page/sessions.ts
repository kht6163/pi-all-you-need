// The page's session list and open-session flow (Stage 8.8j, D429; design 8.8 §2.3 P2b): what app.js declared for the
// sidebar's lists (their refresh, the projects, the per-session objects of sessions no list holds yet), opening a session
// (its title, its end, its rename), the #hash route, the log's clicks and a state's way through the page (render's body,
// the empty view, the busy word) and what the branch picker needs of the lists (was app.d/branch.js). No React: web/core/early.ts puts pageSessions on window.PiaynLib (lib.js), and app.js
// takes the names it used to declare from one call,
//   const { refreshSessions, openSession, renderSessions, ... } = window.PiaynLib.pageSessions({ ...its page functions });
// so app.js and app.d read them by their bare names as before (P3 moves the boot and drops the vanilla files). The page
// has one (a globalThis key, as pageHead). The data actions themselves stay web/core/list.ts (LIST) and session.ts
// (SESSION), the header's web/core/topbar.ts, the composer's composer.ts: this calls them. The registrations (App.on,
// App.onSse, one line at column 0) stay in app.js, where tests/hooks.test.ts and the orders read them.
// `render` is not here as such: app.js keeps `function render(state, cached) { drawState(state, cached); }`, a binding
// the e2e's window.__piayn.render replaces (a test double), and every page caller calls that name.
import { callPort } from "../ports.ts";
import { pageComposerOf } from "../composer.ts";
import { pageList } from "../list.ts";
import { headMade } from "../page-head.ts";
import { pageSession } from "../session.ts";
import { pageStores } from "../stores.ts";
import { pageTopbarOf } from "../topbar.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { setFold } from "../../lib/core-markdown.ts";
import { settingsRoute } from "../../lib/core-models.ts";
import { checkSession, normalizeTitle, pruneSeen, rawTitle, rawTitleFromState, resolveHash, sessionListFull, sessionProject, sessionTitle } from "../../lib/core-sessions.ts";

/** What app.js still owns (its functions and the `let`s of its other parts), read only when called. */
export type PageSessionsEnv = {
  /** app.js's copyText (a global binding the e2e replaces: window.copyText), which #log's copy button calls. */
  copyText(s: string): Promise<boolean>;
  /** ensureSession's promise on its way (app.js's `creating`, which the composer reads too). */
  creating(): Promise<string> | null;
  setCreating(p: Promise<string> | null): void;
  /** The send gate's word (app.js: providerReady, anyConfigured, blockText) and the chip's model, the default's name. */
  providerReady(): boolean;
  anyConfigured(): boolean;
  blockText(): string;
  chipRef(): { ref: { provider: string; modelId: string } | null };
  lastModel(): string;
};

const g = () => globalThis as unknown as Record<string, any>;

// What the page keeps here: module state, one per page (only lib.js bundles this module; the ESM bundle reaches it
// through app.js's names and the bridge's legacy, never by import, so there is one copy).
let pageEnv: PageSessionsEnv | undefined;
const env = (): PageSessionsEnv => pageEnv!;
/** session id -> project id, for sessions not (yet) in a list: just created, or an #id older than the list */
const sessionProjects: Record<string, string> = {};
/** session id -> its worktree {branch} (POST /api/sessions, /state), for sessions not (yet) in a list */
const sessionWorktrees: Record<string, any> = {};
/** (Stage 6.8k, D365) the new sessions whose worktree is being made (POST /api/sessions answered worktreePending, /state; a
 * list row says it too), and the last `event: worktree` bodies by id (web/features/new-session: how one ended, also for an
 * answer that comes after it) */
const sessionPrepares = new Set<string>(), wtHeard = new Map<string, unknown>();
/** working sessions no list held: fetched once each (a subagent never shows up) */
const unknownBusy = new Set<string>();
let unknownTimer: ReturnType<typeof setTimeout> | 0 = 0;
/** the open session outside both lists the archived list was loaded for (once per opened session) */
let archivedLookup: string | null = null;
/** refreshSessions' request until GET /api/sessions has answered once (sessionsLoaded, store-backed): targetReady waits for it */
let sessionsLoading: Promise<unknown> | null = null;
/** the session this tab is deleting: its own `gone` event shows no notice */
let deleting: string | null = null;
/** stale piayn.draft.* keys (and the seen marks) are removed once per load (refreshSessions) */
let draftsPruned = false, seenPruned = false;
/** (Stage 9.1a, D441) the #id the newest hashchange is resolving (resolveHash on its way), else null: keepAsked. (Stage
 * 9.2a) A person's open after it (openSession: a row, the launcher, a fork...) is newer: null again. */
let resolving: string | null = null;
/**
 * (Stage 10.6at) How the open session last closed — what a refresh's "none open: the most recent opens" may do. "next"
 * (the load's start; the open one deleted, here or in another tab: forgetSession; a #id the refresh itself dropped,
 * missing or PiP's): the most recent opens, as before. "home": the person left it for the home (a sessionClose not
 * through forgetSession: PiP took it, a close), the home being the no-session view's own place (Stage 10.0b, D469): no
 * refresh opens one — neither one on its way since before the close (a question's send, landing late) nor one after it.
 * Every way to no session sets it again; a session open meanwhile is never replaced (the open needs none open).
 */
let leftFor: "next" | "home" = "next";
/** forgetSession's sessionClose on its way (sessionClosed: a deleted one, not the person's home) */
let forgetting = false;
/** The open session closed (sessionClose 10, web/core/page/app.ts): the person's home unless forgetSession closes it. */
function sessionClosed(): void { leftFor = forgetting ? "next" : "home"; }
/** Whether the person's home is kept from the lists' refreshes (leftFor). */
const homeKept = (): boolean => leftFor === "home";

/** The page's one (made by app.js while it loads; a second call keeps the first env): the names app.js takes. */
export function pageSessions(e: PageSessionsEnv) {
  pageEnv ??= e;
  return {
    sessionProjects, sessionWorktrees, sessionPrepares, wtHeard, unknownBusy,
    knownSessions, projectById, projectOfSession, currentProjectId, loadProjects,
    ensureSession, renderSessions, syncHeader, fetchState, refreshSessions, loadingSessions,
    onActivity, onTitleEvent, onHashChange, keepAsked,
    renameInRow, shownRow, editHeaderTitle, renameSession, setDeleting, deletingNow,
    forgetSession, sessionClosed, homeKept, openSession, openTitle, sessionGone, clipboardCopy: copyText, onLogClick,
    working, readyModelText, setView, sessionName, resetEarlier, drawState, syncBusy,
    branchPickable, openInWorktree, branchSwitched, syncBranchPicker,
  };
}
export type PageSessions = ReturnType<typeof pageSessions>;
/** Whether app.js made the page's one. */
export function sessionsMade(): boolean { return !!pageEnv; }
/** Test only: the once-per-load prune runs again. */
export function prunedNot(): void { draftsPruned = false; seenPruned = true; }


/** A session's state request (the route's check, the SSE hub's probe): no auth header, the cookie. */
export const fetchState = (path: string): Promise<Response> => fetch(path, { credentials: "same-origin" });

/**
 * Copy: navigator.clipboard needs a secure context (https/localhost); over plain http (Tailscale IP) fall back to a
 * hidden textarea + document.execCommand("copy").
 */
export async function copyText(s: string): Promise<boolean> {
  if (navigator.clipboard && window.isSecureContext) {
    try { await navigator.clipboard.writeText(s); return true; } catch { /* fall through */ }
  }
  const focus = document.activeElement as HTMLElement | null;
  const ta = document.createElement("textarea");
  ta.className = "copy-buffer";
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

/**
 * The working row (adapted from pi-pocket (MIT) LiveLine: at the end of the live turn while the agent works, and while
 * a compaction runs in an idle session, a manual one): what it does, for how long.
 */
export function working(state: { busy?: unknown; compacting?: unknown }): boolean { return !!state.busy || !!state.compacting; }

/**
 * Edit a title in an <input>: Enter or leaving the field saves, Esc cancels (never during IME composition). `done`
 * guards the second call (Enter, then the blur caused by re-rendering). save(t) gets the normalized title, or nothing
 * happens when it is empty, too long or unchanged. opts.allowEmpty: an emptied field saves "" (a project's name: back to
 * the automatic one).
 */
export function editTitle(input: HTMLInputElement, old: string, save: (t: string) => unknown, finish: () => void, opts: { allowEmpty?: boolean } = {}): void {
  let done = false;
  const end = async (commit: boolean) => {
    if (done) return;
    done = true;
    const t = normalizeTitle(input.value);
    try { if (commit && (t || opts.allowEmpty) && t !== old) await save(t); } finally { finish(); }
  };
  input.addEventListener("keydown", (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter") { e.preventDefault(); void end(true); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); void end(false); }
  });
  input.addEventListener("blur", () => { void end(true); });
  input.focus();
  input.select();
}

const S = () => pageStores();
const head = () => headMade()!;
const t = (k: string, p?: Record<string, unknown>): string => head().t(k, p);
const $ = (id: string): any => document.getElementById(id);
const LIST = () => pageList();
const SESSION = () => pageSession();
const TOPBAR = () => pageTopbarOf()!;
const COMPOSER = () => pageComposerOf()!;
const current = (): string | null => S().session.getState().sid;
const setCurrent = (id: string | null) => { if (!Object.is(S().session.getState().sid, id)) S().session.setState({ sid: id }); };
const list = () => S().list.getState();
const storage = (): Storage | null => { try { return localStorage; } catch { return null; } };

const knownSessions = (): any[] => LIST().knownSessions();
const projectById = (id: string | null | undefined): any => list().projects.find((p: any) => p.id === id);
const projectOfSession = (s: any): any => projectById(sessionProject(s));
/** The open session's project id (its list row, else what its creation or /state said), or null. */
function currentProjectId(): string | null {
  const cur = current();
  if (!cur) return null;
  const e = knownSessions().find((s) => s.id === cur);
  return e ? sessionProject(e) : sessionProjects[cur] || null;
}
/** GET /api/projects (one at a time; syncReady after it: LIST's onProjects). `via`: boot's own api. */
const loadProjects = (via?: unknown): Promise<unknown> => LIST().loadProjects(via as any);

/**
 * The open session, or one made for a first message, attachment or !cmd (one shared promise: files added before the
 * first session exists all go into the one it creates). No project yet: the folder picker asks (`ask`: what waits there).
 */
function ensureSession(title?: string, ask?: unknown): Promise<string> {
  const cur = current();
  if (cur) return Promise.resolve(cur);
  let creating = env().creating();
  if (!creating) {
    creating = (async () => {
      const wait = callPort("targetReady") ?? null; // the lists may still be loading (as newSession; web/features/new-session)
      if (wait) {
        await wait;
        if ($("app").hidden) throw new Error("unauthorized"); // a 401 meanwhile: the login shows (as api() throws it), no picker
        const now = current();
        if (now) return now; // a session opened meanwhile
      }
      const pid: string | null = callPort("newTarget") ?? null;
      if (!pid) { callPort("askForProject", ask === undefined ? {} : ask); throw Object.assign(new Error("project_required"), { askedForProject: true }); }
      // (Stage 6.8g) one at a time per project, as newSession: a session on its way there (a click) is the one
      return callPort("newOnce", pid, async () => {
        const r = await callPort("postSession", pid), id = r.id;
        // (Stage 6.8k) its worktree not made after all (heard first): the notice said why
        if (!callPort("tookSession", r, pid)) throw Object.assign(new Error("worktree_failed"), { code: "worktree_failed", askedForProject: true });
        head().App.emit("sessionCreated", String(id)); // (Stage 3.8h) e.g. the tag filter's tags
        openSession(id, title || t("session.new"));
        refreshSessions().catch(() => {});
        return String(id);
      });
    })().finally(() => { env().setCreating(null); });
    env().setCreating(creating);
  }
  return creating;
}

/**
 * The sidebar's list drawn again now (web/features/sidebar drawList, Stage 8.5d: React, its rows keyed by session id;
 * the search box's text goes with it), with the page parts that follow it: the open session's last answer seen, the
 * row menu kept on its row (S2's closeRowMenu / keepRowMenu) and the header.
 */
function renderSessions(): void {
  callPort("seeOpen"); // the open session's last answer is seen before its row is drawn (Stage 2.5c)
  const menuKept = callPort("menuCloseRow") || ""; // a row menu stays on its row's ⋯ (keepRowMenu)
  callPort("drawList");
  if (menuKept) callPort("menuKeepRow", menuKept); // (Stage 4.1k) the row menu moves to its new row's ⋯ (none: it closes)
  syncHeader();
}
/**
 * Keep the header in step with the open session (list refresh, state updates), not only on openSession: its title,
 * project chip, archived and branch pills (web/core/topbar.ts sync, Stage 8.7j). (A state given here is the last one.)
 */
function syncHeader(state?: unknown): void { TOPBAR().sync(state as any); }

/**
 * Can the session named by #id be opened? The list holds only the most recent 200, so an id outside it is checked
 * with its state endpoint (PiaynLib.checkSession): only a 404 drops it ("missing"); a 401 shows the login form and
 * keeps the #id ("login"); any other failure keeps it and shows an error ("ok").
 */
export async function sessionUsable(id: string): Promise<string> {
  const r = await checkSession(id, knownSessions(), fetchState); // a known archived session needs no request
  if (r.status === "login") { callPort("showLogin"); return "login"; }
  if (r.status === "missing") return "missing";
  // (Stage 4.7z, D236) a session another view shows (PiP: the panel), by the server's word: never opened as a page
  if (r.state && head().App.first("notAPage", id, r.state)) return "elsewhere";
  if (r.status === "error") COMPOSER().notice(() => t("session.checkFailed", { id, error: r.error }));
  if (r.state && !list().titles[id]) LIST().setTitle(id, rawTitleFromState(r.state)); // (a title kept already wins: see extraTitle)
  if (r.state && typeof r.state.projectId === "string") sessionProjects[id] = r.state.projectId; // the topbar chip
  if (r.state) { if (r.state.worktree) sessionWorktrees[id] = r.state.worktree; else delete sessionWorktrees[id]; } // the branch pill
  if (r.state) { if (r.state.worktreePending) sessionPrepares.add(id); else sessionPrepares.delete(id); } // (Stage 6.8k) its worktree being made
  return "ok";
}

/**
 * The lists again (and the page after them: the open session checked, the first one opened when none is — not over the
 * person's home, Stage 10.6at: leftFor). `pre`: boot's
 * requests already on their way ({ list: LIST.startActive(..), projects }), taken in place of new ones. The lists' order
 * rules (asked / taken, the events heard meanwhile, a session forgotten meanwhile): web/core/list.ts (D237–D243).
 */
async function refreshSessions(pre?: { list?: any; projects?: Promise<unknown> }): Promise<void> {
  // in parallel; the list renders with whatever projects are known. (One step after the request, as targetReady's wait:
  // a New session clicked while both load goes on after this refresh opened the most recent session, Stage 3.0l)
  const pl = (pre && pre.projects ? pre.projects : loadProjects()).catch(() => {});
  const start = pre && pre.list ? pre.list : LIST().startActive(), ask = start.ask;
  const lp = pre && pre.list ? start.answer.catch(() => head().api("/api/sessions")) : start.answer;
  if (!list().loaded) sessionsLoading = lp; // targetReady waits for it
  const listed = await lp;
  callPort("noteServerClock", listed && listed.now); // (Stage 5.0n: the server's clock, web/features/schedules)
  LIST().takeActive(ask, listed); // (not when a newer refresh's list was taken already: it stays)
  await pl;
  // The archived list is loaded while it is shown, and also when the open session is in neither list (e.g. a reload on
  // the #id of an archived session): then its user-set title and the archived pill are known, and no /state check is needed.
  // Once per opened session: one outside both lists (older than the 200 most recent) does not reload it on every refresh.
  const cur = current();
  const lookup = !!cur && cur !== archivedLookup && !knownSessions().some((s) => s.id === cur);
  if (lookup) archivedLookup = cur;
  if (list().view === "archived" || lookup) await LIST().loadArchived(); // (the same order)
  // a #hash naming a session that does not exist (deleted, another home, typo: 404): drop it instead of opening a
  // dead stream. A session merely older than the list (200 most recent) is kept.
  const checked = current(), usable = checked ? await sessionUsable(checked) : "ok";
  if (usable === "login") return; // signed out: keep the #id and current; showApp() reopens it after the login
  // missing, or shown elsewhere ("notAPage": dropped as a missing one is, without a notice; its view opened it)
  if ((usable === "missing" || usable === "elsewhere") && current() === checked) {
    if (usable === "missing") LIST().forgotten(checked!); // (an older list that still has it: left out, as a deleted one)
    head().hub.closeSession(); setCurrent(null); leftFor = "next"; // (not the person's: the first listed opens below)
    // as forgetSession: the composer's text is now the no-session one (else the next open parks it under the dead id)
    COMPOSER().missing(checked!); // (its stored draft goes; its pastes go with the text, Stage 2.5n)
    callPort("syncHash"); // (written once the back stack's own go(-n) has landed, if one is under way)
  }
  LIST().catchUp(ask); // (D240, D243: a sessions, title or tags event newer than the ask)
  renderSessions(); // (the fork's lineage line follows the lists: web/features/fork, Stage 8.6i)
  pruneStaleDrafts().catch(() => {}); // not awaited: the first open does not wait for the archived list
  // only the active list: sessionList holds the server's active sessions, so an archived one is never auto-opened
  const first = list().sessions[0];
  // (not a person's: openSession) — (Stage 10.6at) nor over the person's home, whenever this refresh started (leftFor)
  if (!current() && first && leftFor !== "home") SESSION().open(first.id, sessionTitle(first.title));
  if (!current()) {
    COMPOSER().showNewDraft(); TOPBAR().none(); SESSION().closed(); resetEarlier(null);
    if (S().session.getState().liveSeen !== undefined) S().session.setState({ liveSeen: undefined });
    setView(true);
  }
  if (!current()) head().hub.syncList(); // none open (or the open one was missing): the list's own feed (an open one: openSession)
}

/** A `sessions` event: rows patched; a working session no list holds brings the list again (once per id). */
function onActivity(ev: any): void {
  callPort("noteServerClock", ev && ev.now); // (Stage 5.0n)
  const r = LIST().applyActivity(ev); // (kept for the lists on their way, D240; since from the server's clock)
  const fresh = r.unknown.filter((id: string) => !unknownBusy.has(id));
  for (const id of fresh) unknownBusy.add(id);
  if (fresh.length && !unknownTimer) unknownTimer = setTimeout(() => { unknownTimer = 0; refreshSessions().catch(() => {}); }, 300);
  callPort("syncRowStates");
}
/**
 * `event: title` {id, title} (Stage 2.5r): the model wrote a session's title; its rows (either list, a project's list)
 * and the header follow. The open session outside every list (opened via #id) keeps it as its extra title.
 */
function onTitleEvent(data: string): void {
  let ev: any;
  try { ev = JSON.parse(data); } catch { return; }
  if (LIST().applyTitle(ev)) { renderSessions(); return; } // (also the open session's header; kept for the lists on their way, D243)
  const cur = current();
  if (ev && ev.id === cur && typeof ev.title === "string" && ev.title && !knownSessions().some((s) => s.id === cur)) {
    LIST().setTitle(cur!, rawTitle(ev.title));
    syncHeader();
  }
}

/**
 * back/forward or an edited URL: open the session the #hash names (an unknown one is dropped by refreshSessions), or
 * settings (#settings, #settings/<tab>; the old #provider is rewritten to #settings/providers in place)
 */
function onHashChange(): void {
  head().App.closeOverlays("hashchange"); // the picker, the viewer, the Changes view: an edited URL, a Back past their entry, another session
  resolving = null; // (Stage 9.1a: a newer address; an earlier one's resolution is stale, keepAsked leaves it)
  const h = location.hash.slice(1), tab = settingsRoute(h);
  if (tab) { callPort("showSettings", tab); return; }
  if (S().ui.getState().page === "settings") callPort("hideSettings"); // Back from settings (or an edited URL) returns to the chat
  if (!/^\d+$/.test(h) || h === current()) return;
  // resolveHash returns "stale" if the hash changed again while the list or the id check was loading: then the newer
  // hashchange handles it, and this (earlier) one must not open its session.
  resolving = h;
  const done = () => { if (resolving === h) resolving = null; };
  resolveHash(h, refreshSessions, sessionUsable, () => location.hash.slice(1)).then((r: string) => {
    done();
    if (r === "ok") SESSION().open(h, "");
    else if (r === "login") setCurrent(h); // login form shown, hash kept: opened after signing in
    else if (r === "missing" && current()) callPort("syncHash"); // no such session (404): stay (#current, once our go(-n) has landed)
    else if (r === "elsewhere") callPort("syncHash"); // another view shows it (PiP's panel, "notAPage"): the address back to what is open
  }).catch(() => { done(); });
}

/**
 * (Stage 9.1a, D441) showApp's open (the boot's: the #id the page loaded on, once the lists came) after the person went
 * to another #id meanwhile: that open's syncHash (a replaceState: no hashchange) wrote its own #id over the person's,
 * while the hashchange's resolution still waits for its lists, which then found the address moved ("stale": nothing, the
 * move lost). The person's address back: the resolution reads it as its own and goes on as after the boot (opened; a
 * missing one or PiP's: the address back to the open session). Only the newest hashchange's, while it is on its way.
 * (Stage 9.2a) `open`: showApp's open itself, done here first — the boot's, not a person's (openSession): the address
 * on its way stays asked. A person's open meanwhile (a row clicked after the edit) is newer: nothing put back.
 */
function keepAsked(open?: string | null): void {
  if (open) SESSION().open(open, "");
  const run = () => { if (resolving && location.hash !== `#${resolving}`) history.replaceState(history.state, "", `#${resolving}`); };
  const stack = head().backStack as { whenIdle?: (f: () => void) => void } | undefined;
  if (stack?.whenIdle) stack.whenIdle(run); else run(); // (after syncHash's write, which waits for our go(-n) the same way)
}

/** A row's rename box (web/features/sidebar: list.renaming, Stage 8.5d); `row` its .s-row (none: nothing). */
function renameInRow(s: { id: string }, row: unknown): void { if (row) callPort("renameRow", s.id); }
/** A session's sidebar row while it can be used (not in the closed phone drawer). */
const shownRow = (id: string): HTMLElement | null => { const r = $("sessions").querySelector(`.s-row[data-id="${CSS.escape(id)}"]`); return r && !r.closest("[inert]") && r.getClientRects().length ? r : null; };
/** The header's title edited in place (its button, the session menu's Rename on a card): #title-input over the button
 * (web/features/topbar hides it while TOPBAR's editing, and takes the focus back when the edit ends with it nowhere). */
function editHeaderTitle(): void {
  const id = current();
  if (!id) return;
  const input = $("title-input");
  const shown = TOPBAR().title(), old = shown === t("session.new") ? "" : shown;
  TOPBAR().editing(true);
  const fresh = input.cloneNode(false); // drop the listeners of an earlier edit
  input.replaceWith(fresh);
  fresh.value = old;
  fresh.hidden = false;
  editTitle(fresh, old, (tt) => renameSession(id, tt), () => { fresh.hidden = true; TOPBAR().editing(false); });
}
async function renameSession(id: string, title: string): Promise<void> {
  try {
    const { session } = await head().api(`/api/sessions/${id}/rename`, { method: "POST", body: JSON.stringify({ title }) });
    const found = list().sessions.some((x: any) => x.id === id) || list().archived.some((x: any) => x.id === id);
    LIST().patchRow(id, session); // (every list that holds it)
    LIST().setTitle(id, found ? undefined : rawTitle(session.title)); // opened via #id, outside the known lists: its own title
    renderSessions();
    syncHeader();
  } catch (err: any) { COMPOSER().notice(() => t("rename.failed", { error: requestErrorText(err.code, err.message, err.params) })); }
}

/**
 * Drop a deleted session everywhere in this tab; if it is the open one, close it (the next refresh opens another).
 * render false: the caller re-renders the list once (a project delete forgets many sessions).
 * Stage 3.0p: each feature registers its part next to its own code: App.on("sessionForget", fn(id), order) drops what
 * it keeps for the session (any session), App.on("sessionClose", fn(id), order) resets what showed it (the open one).
 */
function forgetSession(id: string, render = true): void {
  head().App.emit("sessionForget", id);
  if (current() !== id) { if (render) renderSessions(); return; }
  forgetting = true; // (sessionClosed: a deleted one — the next refresh opens another, not the home)
  try { head().App.emit("sessionClose", id); } finally { forgetting = false; }
}

/**
 * Opens session `id` (web/core/session.ts open, Stage 8.6a, D424): (Stage 4.7z, D236) a session another view shows
 * ("notAPage": PiP's id as this page knows it) is never a page: no stream, none of a page's requests; what is open
 * stays, its address too. Then the title; the open one with its stream stays; else the composer moves, the parts reset
 * (App.on("sessionOpen", ...)), the session's stream (the hub's), with what this tab kept of it (the device cache).
 * (Stage 9.2a) The page's lent name: a person's open (a row, the launcher, a fork, a first message), newer than an
 * edited #id still resolving, which keepAsked then leaves. The page's own opens (refreshSessions' first, a resolved
 * #id, showApp's through keepAsked, the device cache's reopen) take SESSION.open.
 */
function openSession(id: string, title?: string): void { resolving = null; SESSION().open(id, title as any); }
function openTitle(id: string, title?: string): void {
  if (!title) { const s = knownSessions().find((x) => x.id === id); title = s ? sessionTitle(s.title) : list().titles[id] || ""; }
  TOPBAR().opening(id, title!); // (the header: web/core/topbar.ts, Stage 8.7j)
}
/** The session was deleted (here or in another tab): the same outcome as a 404 "missing", never the login form (web/core/session.ts gone). */
function sessionGone(): void { SESSION().gone(); }

/** A click on #log (the live items in #col and the earlier ones in #hist): an answer's fork, a message's edit / resend, a code block's fold and copy. */
async function onLogClick(e: MouseEvent): Promise<void> {
  const tg = e.target as HTMLElement;
  if (tg.closest("[data-path]")) return; // a file path (Stage 2.4a): web/features/rich paths.ts opens the viewer
  const fk = tg.closest(".ans-fork") as any;
  if (fk) { callPort("forkOpen", fk, fk.closest(".msg-assistant").__entryId); return; } // (web/features/fork, Stage 8.6i)
  const ed = tg.closest(".msg-edit");
  if (ed) { const u = ed.closest(".msg-user") as any; callPort("editResend", current(), u.__entryId, u.__text); return; }
  const rs = tg.closest(".msg-resend, .note-retry");
  if (rs) { callPort("resendOpen", rs, (rs.closest(".msg-user, .note") as any).__entryId, rs.classList.contains("note-retry")); return; }
  const f = tg.closest(".cb-fold");
  if (f) {
    const w = f.closest(".codeblock") as HTMLElement, open = w.dataset.fold !== "open";
    setFold(w, open, true); // by hand: carryFold keeps it through streaming ticks and the fence's close
    // collapsing a long block whose top is above the view: bring its top back instead of leaving the reader far below it
    if (!open && w.getBoundingClientRect().top < $("log").getBoundingClientRect().top) w.scrollIntoView({ block: "start" });
    return;
  }
  const b = tg.closest(".cb-copy") as any;
  if (!b) return;
  const wrap = b.closest(".codeblock");
  const ok = await env().copyText(typeof wrap.__code === "string" ? wrap.__code : wrap.querySelector("pre code").textContent); // (__code: a diff fence's source)
  const label = b.querySelector("span");
  const icon = head().icon;
  b.replaceChildren(icon(ok ? "check" : "alert"), label);
  label.textContent = t(ok ? "code.copied" : "code.copyFailed");
  clearTimeout(b.__t);
  b.__t = setTimeout(() => { b.replaceChildren(icon("copy"), label); label.textContent = t("code.copy"); }, 1500);
}

/** The empty state's model: the one the open session's next message uses (the chip's), else the default. */
function readyModelText(): string {
  let r: { provider: string; modelId: string } | null = null;
  try { r = env().chipRef().ref; } catch { r = null; } // before the chip's state exists (start-up)
  return r ? `${r.provider}/${r.modelId}` : env().lastModel();
}
/** The log's view: the empty state (empty) or the chat; the empty state's line under it. */
function setView(empty: boolean): void {
  document.documentElement.dataset.view = empty ? "empty" : "chat";
  callPort("syncJump");
  $("empty-sub").textContent = env().providerReady() ? readyModelText() : env().anyConfigured() ? env().blockText() : t("empty.noModel");
}
/** A session's title as the dialogs, the schedules sheet and incoming name it (its row's, else #id). */
const sessionName = (id: string | number): string => { const s = knownSessions().find((x) => x.id === String(id)); return s ? sessionTitle(s.title) : `#${id}`; };
/** The earlier messages start again for session `sid` (null: none open); another session's find matches go. */
function resetEarlier(sid: string | null): void {
  if (sid !== S().session.getState().earlier.sid) callPort("findClose", false); // another session (or none): its matches are not this one's (web/features/find, Stage 8.6i)
  SESSION().resetEarlier(sid); // (#hist and its button follow: web/features/transcript)
}
/**
 * render's body (app.js `render(state, cached)` calls it; cached: a state kept on the device, only the log shows it,
 * nothing follows it). Its data (web/core/session.ts take): the queued count, compacting, the working row's clock, the
 * open session's last state, what the log shows; the log (web/features/transcript) is drawn before this goes on.
 */
function drawState(state: any, cached?: boolean): void {
  const take = () => SESSION().take(state, !!cached);
  if (!callPort("transcriptDraw", take)) take();
  if (cached) return;
  // the rest of the page follows the state: each feature registers its part next to its own code (App.on("state", ...))
  head().App.emit("state", state);
}
/** busy and the top bar's status word follow the state. */
function syncBusy(state: any): void {
  const busy = !!state.busy;
  if (S().session.getState().busy !== busy) S().session.setState({ busy });
  // (compacting is set in render) a manual compaction of an idle session is not busy; Stop still shows (web/features/composer).
  // Idle ends the Esc hint and an unused Interrupt (it is for the run it was chosen in, Stage 3.8b): web/core/composer.ts
  TOPBAR().status(state.compacting ? "status.compacting" : busy ? "status.working" : "status.idle", busy || !!state.compacting);
}
/**
 * Once per load, remove stored drafts of sessions that no longer exist (deleted from another tab, browser or the CLI
 * while this page was closed: only forgetSession here removes one). Only with complete lists: neither the active nor the
 * archived list stopped short at the server (its `more`, Stage 5.0b; the archived one is fetched for this if it was not
 * loaded). The open and parked sessions' drafts always stay (COMPOSER.pruneDrafts).
 */
export async function pruneStaleDrafts(): Promise<void> {
  const L0 = list();
  if (draftsPruned || sessionListFull(L0.sessions, L0.more)) return;
  draftsPruned = true;
  let archived = L0.archived, more = L0.archivedMore;
  if (L0.view !== "archived") { try { ({ sessions: archived, more } = await head().api("/api/sessions?archived=1")); } catch { return; } }
  if (!Array.isArray(archived) || sessionListFull(archived, more)) return;
  const ids = [...list().sessions, ...archived].map((s: any) => s.id);
  COMPOSER().pruneDrafts(ids);
  if (!seenPruned) { seenPruned = true; pruneSeen(storage(), ids.concat(current())); } // (row status marks too)
}

/** refreshSessions' first request until the list has answered once (targetReady waits for it). */
function loadingSessions(): Promise<unknown> | null { return sessionsLoading; }
/** The session this tab deletes (its own `gone` shows no notice). */
function setDeleting(id: string | null): void { deleting = id; }
function deletingNow(): string | null { return deleting; }

// ---- the session lists after a branch switch (Stage 3.1e, 3.2c, 3.2i, 3.3e; was app.d/branch.js until Stage 8.8j; the
// picker itself is web/features/branch, the header's pill web/features/topbar): what the picker needs of the page's
// session lists, lent to it by the bridge (legacy branchPickable, openInWorktree, branchSwitched; state 185 in app.js).

/** Can the open session's branch be switched from here? (the pill shows a branch: its folder is in git; not while its worktree is made, Stage 6.8k) */
function branchPickable(): boolean { return TOPBAR().branchPickable(); }
/** Does the open session work in its own worktree? (its list row, else what its creation or /state said, as the pill) */
function openInWorktree(): boolean {
  const cur = current(), e = cur ? knownSessions().find((s) => s.id === cur) : undefined;
  return !!(e ? e.worktree : cur && sessionWorktrees[cur]);
}
/**
 * A switch answered: a worktree session's row names the branch its worktree is on now, and so does its owner's for a
 * subagent's switch (Stage 3.2i: res.owner, the worktree they share), and the cached worktree of every other session
 * working there that this tab knows (Stage 3.3e: res.sharers; one it does not know stays unknown); the notice says
 * what happened.
 */
function branchSwitched(sid: string, res: any): void {
  const wts = sessionWorktrees;
  if (res.session) {
    wts[sid] = res.session.worktree;
    LIST().patchRow(sid, res.session); // (every list that holds it)
    const o = res.owner;
    if (o && o.id !== sid) {
      wts[o.id] = o.worktree;
      LIST().patchRow(o.id, o);
    }
    for (const x of Array.isArray(res.sharers) ? res.sharers : []) if (x && x.worktree && wts[x.id]) wts[x.id] = x.worktree;
    renderSessions();
  }
  COMPOSER().notice(() => t(res.created ? "branch.created" : "branch.switched", { branch: res.branch }), "info");
}
/**
 * The open session's state (state 185): its cached worktree follows the branch it is on (Stage 3.3e: a switch from
 * another tab, or by another session sharing the worktree); then the picker (its busy line, and its list again when the
 * branch changed).
 */
function syncBranchPicker(state: any): void {
  const cur = current(), wts = sessionWorktrees, wt = cur && wts[cur];
  if (cur && wt && state && !state.branchPending && !state.detached && typeof state.branch === "string" && state.branch && wt.branch !== state.branch) wts[cur] = { ...wt, branch: state.branch };
  callPort("branchState", state, !!S().session.getState().busy);
}
