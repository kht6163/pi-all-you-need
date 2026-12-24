// A new session (Stage 2.2b; 3.0l the lists' wait; 6.8g one at a time; 6.8h busy; 6.8k D365 its worktree made after;
// React-side since Stage 8.5l; was app.js's new-session section and app.d/worktree-prep.js). In the first chunk: a click
// on New session runs here at once. The vanilla page calls these by their old names (app.js's one-line shims through
// bridgeCall): newSession, postSession, newOnce, tookSession, targetReady, newTarget, askForProject, syncNewTarget.
// The page's per-session objects (sessionProjects, sessionWorktrees, sessionPrepares, wtHeard) stay app.js's and are
// changed in place here, as before.
import { createStore } from "zustand/vanilla";
import { api } from "../../core/api.ts";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { pageComposerOf } from "../../core/composer.ts";
import { page } from "../../core/page-ref.ts";
import { t } from "../../core/i18n.ts";
import { stores } from "../../core/store.ts";
import { openPicker } from "../picker/store.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { newSessionTarget, projectAskReason, projectLabel } from "../../lib/core-sessions.ts";
import { chunk } from "../../core/chunk.ts";
import { openWorktreeSheet, type WtOpts } from "../worktree-setup/store.ts";
import { open as openMenu } from "../../core/menus.ts";

type Row = { id: string; projectId?: string; worktree?: { branch: string }; worktreePending?: boolean; skipped?: unknown[] };
type Heard = { id: string; branch?: string; step?: string; skipped?: number; failed?: { error: string; code: string; params?: Record<string, unknown> }; [k: string]: unknown };
type Msg = (() => string) & { newFor?: string; wtWait?: string };
const errText = (e: ApiError) => requestErrorText(e.code || "", e.message, e.params);
const $ = (id: string) => document.getElementById(id);

/** The projects with a session on its way (aria-busy on their controls); a new Set on each change. */
export const ns = createStore<{ pending: ReadonlySet<string>; steps: Record<string, string> }>(() => ({ pending: new Set(), steps: {} }));
/** (Stage 10.3e) A worktree being made: its step (event: worktree {id, step}: fetch, add, copy, setup); undefined: done. */
const setStep = (id: string, step?: string) => ns.setState((s) => { const steps = { ...s.steps }; if (step) steps[id] = step; else delete steps[id]; return { steps }; });
/** (Stage 10.3e) What did not go as asked in a new worktree (the notes: a lazy chunk). */
export function madeNotes(b: Record<string, unknown>): void {
  if (b.copied || b.branchKept || b.fetched || b.setup) { void chunk(import("../worktree-setup/notes.ts")).then((m) => m.madeNotes(b)); return; }
  const n = Array.isArray(b.skipped) ? b.skipped.length : Number(b.skipped);
  if (n > 0) page.notice(() => t("worktree.skipped", { count: n }), "info");
}
const running = new Map<string, Promise<string | undefined>>();
export const NEW_SAY_MS = 1000;
export const newBusy = (pid: string): boolean => running.has(pid);

// ---- What a new session starts in (Stage 10.3d, D484; was the browser-wide "Own git worktree", Stage 2.3b): each
// project's own (its worktree settings' env, in its list row: here | worktree | ask; Stage 12.4m, D638: never picked,
// the server says ask where a worktree can be made, here elsewhere), the home's chip choosing for this tab's next
// session in a project (ui.homeEnv, with the home sheet's choices: opts). "ask": the immediate ways open a small menu
// (Stage 12.4m, D638; the "New worktree session" sheet at once since 10.3e): This folder / New worktree / Worktree
// settings… (that sheet); the home's first message starts in this folder.
type Env = "here" | "worktree" | "ask";
/** A project's env from its list row (a server before Stage 10.3a has none: here). */
export function projectEnv(pid: string | null | undefined): Env {
  const p = pid ? stores().list.getState().projects.find((y) => y.id === pid) as { worktree?: { env?: string } } | undefined : undefined;
  const e = p?.worktree?.env;
  return e === "worktree" || e === "ask" ? e : "here";
}
/** What this tab's next session in `pid` starts in: the home's pick for that project, else the project's own. */
export function envFor(pid: string | null | undefined): Env {
  const h = stores().ui.getState().homeEnv;
  return h && pid && h.pid === pid ? h.env : projectEnv(pid);
}
/**
 * (Stage 10.3d, the owner's answer 4) The old browser-wide option is dropped, not carried over: its key goes; where it
 * was on, one info line once the projects are known says where the choice is now (each project's settings).
 */
export function dropOldOption(): void {
  let was: string | null = null;
  try { was = localStorage.getItem("piayn.ownWorktree"); localStorage.removeItem("piayn.ownWorktree"); } catch {}
  if (was !== "1") return;
  const say = () => page.notice(() => t("worktree.moved"), "info");
  if (stores().list.getState().projectsLoaded) { say(); return; }
  const off = stores().list.subscribe((s) => { if (s.projectsLoaded) { off(); say(); } });
}
/**
 * (Stage 6.8k, D365: background) the server answers once the session exists; its worktree is made after (event:
 * worktree). The web says which (Stage 10.3d): a worktree, or worktree false where the server's default (the
 * project's env) would be one; nothing more where it would not (as a server before Stage 10.3a takes it).
 */
export const newSessionBody = (pid: string, worktree = envFor(pid) === "worktree", opts?: WtOpts): string =>
  JSON.stringify(worktree ? { projectId: pid, worktree: true, background: true, ...opts } : projectEnv(pid) === "worktree" ? { projectId: pid, worktree: false } : { projectId: pid });

/**
 * POST /api/sessions for project `pid`, in what envFor says (the home's pick then used up). With a worktree, a project
 * that cannot have one (400 worktree_unavailable) gets a normal session instead, and an info notice says why. Any
 * other failure throws.
 */
export async function postSession(pid: string, opts?: WtOpts): Promise<Row> {
  const h = stores().ui.getState().homeEnv, o = opts ?? (h && h.pid === pid ? h.opts : undefined);
  const wt = !!opts || envFor(pid) === "worktree";
  let r: Row;
  try { r = await api("/api/sessions", { method: "POST", body: newSessionBody(pid, wt, o) }) as Row; } catch (e) {
    const err = e as ApiError;
    if (!wt || o || err.code !== "worktree_unavailable") throw err; // (the sheet's choices: its own refusal)
    page.notice(() => t("worktree.fallback", { error: errText(err) }), "info");
    r = await api("/api/sessions", { method: "POST", body: newSessionBody(pid, false) }) as Row;
  }
  if (stores().ui.getState().homeEnv?.pid === pid) stores().ui.setState({ homeEnv: null });
  return r;
}

/**
 * What POST /api/sessions answered for this tab's new session: its project and worktree (or that one is being made).
 * False when its worktree was not made after all (the event came first): the notice says why, and it is not opened.
 */
export function tookSession(r: Row, pid: string): boolean {
  const id = String(r.id), heard = page.wtHeard?.get(id), projects = page.sessionProjects, worktrees = page.sessionWorktrees;
  if (projects) projects[id] = r.projectId || pid;
  if (r.worktree && worktrees) worktrees[id] = r.worktree;
  if (!r.worktreePending) return true;
  if (!heard) page.sessionPrepares?.add(id);
  else if (heard.failed) { const f = heard.failed; page.notice(() => t("worktree.prepareFailed", { error: requestErrorText(f.code, f.error, f.params) })); return false; }
  else if (worktrees) worktrees[id] = { branch: heard.branch! };
  return true;
}

/** The notice "Creating a new session in <project>…" while one is on its way there. */
function newSay(pid: string): void {
  if (!running.has(pid)) return;
  const msg: Msg = () => { const p = stores().list.getState().projects.find((y) => y.id === pid); return t("project.creating", { name: p ? projectLabel(p) : pid }); };
  msg.newFor = pid;
  page.notice(msg, "info");
}
function setPending(): void { ns.setState({ pending: new Set(running.keys()) }); syncNewBusy(); }

/**
 * (Stage 6.8g) One new session at a time per project: newOnce(pid, make) runs make() (POST, then open; it resolves to
 * the id) unless one is on its way in that project, and then hands back that one's promise (a repeated "+", New session,
 * Alt N, menu or launcher entry, or a first attachment sends nothing more). (Stage 6.8h) Meanwhile that project's
 * controls are aria-busy, and after NEW_SAY_MS (or at once on a repeated call) the notice line says it.
 */
export function newOnce(pid: string, make: () => Promise<string | undefined>): Promise<string | undefined> {
  let run = running.get(pid);
  if (run) { newSay(pid); return run; }
  const say = setTimeout(() => newSay(pid), NEW_SAY_MS);
  run = make().finally(() => {
    clearTimeout(say);
    running.delete(pid);
    setPending();
    const m = page.noticeMsg;
    if (m && typeof m === "function" && m.newFor === pid) page.notice("");
  });
  running.set(pid, run);
  setPending();
  return run;
}

const busyMark = (b: Element | null, on: boolean) => { if (!b) return; if (on) b.setAttribute("aria-busy", "true"); else b.removeAttribute("aria-busy"); };
/** aria-busy on the new-session controls whose project has a session on its way (the sidebar and the chooser follow too). */
export function syncNewBusy(): void {
  // (marked at once, in the click's task: the sidebar draws the same when it next renders)
  for (const b of document.querySelectorAll("#sessions .proj-head[data-project] .proj-plus")) busyMark(b, running.has((b.closest(".proj-head") as HTMLElement).dataset.project!));
  for (const b of document.querySelectorAll("#project-menu .proj-opt[data-project]")) busyMark(b, running.has((b as HTMLElement).dataset.project!));
  const target = newTarget(), on = !!target && running.has(target);
  busyMark($("new"), on); busyMark($("new-top"), on);
  stores().list.setState((s) => ({ rev: s.rev + 1 })); // (the sidebar's "+" reads newBusy when it draws)
}

/**
 * Where "New session" (button, shortcut, a first message or attachment with no session open) creates the session (null: none).
 * (Stage 10.0b, D469) With none open, the project the home's composer picked (ui.homeProject, this tab) while it can take one.
 */
export function newTarget(): string | null {
  const l = stores().list.getState();
  return newSessionTarget(page.currentSession() ? page.currentProjectId() || null : (stores().ui.getState() as { homeProject?: string }).homeProject, l.projects, l.sessions) ?? null;
}

/**
 * Waits for whichever of the two lists has not arrived yet (the requests already in flight; a failure leaves what is
 * known). null when both are known: the caller goes on in the same task (newSession's history / drawer order).
 */
export function targetReady(): Promise<unknown> | null {
  const l = stores().list.getState();
  if (l.projectsLoaded && l.loaded) return null;
  return Promise.allSettled([l.projectsLoaded ? null : page.loadProjects(), l.loaded ? null : page.sessionsLoading]);
}

/**
 * No project can take a new session: the folder picker opens with a line saying why (none added yet / only unusable
 * ones); projects.json unreadable: adding a project fails too (503), so only a notice says so and no picker opens.
 * opts.files / opts.pasted: files dropped or pasted meanwhile, attached to the new session after Open.
 */
export function askForProject(opts: { files?: File[]; pasted?: boolean } = {}): void {
  const l = stores().list.getState(), why = projectAskReason(l.projects, l.projectsUnreadable);
  if (why === "unreadable") { page.notice(() => t("err.projects_unreadable")); return; }
  page.setDrawer(false); page.leaveSettings();
  openPicker("new", { first: why, files: opts.files, pasted: !!opts.pasted });
}

/** POST, then open it (newOnce's make); `opts`: a new worktree with the sheet's choices. */
async function make(pid: string, opts?: WtOpts, before?: () => void): Promise<string | undefined> {
  const r = await postSession(pid, opts);
  if (!tookSession(r, pid)) return undefined;
  before?.();
  page.emit("sessionCreated", String(r.id)); // (Stage 3.8h) e.g. the tag filter's tags
  page.setDrawer(false);
  page.openSessionAs(String(r.id), t("session.new"));
  pageComposerOf()?.takeNew(String(r.id)); // (Stage 13.1q) the words that waited for a new session
  madeNotes(r);
  void page.refreshSessions();
  if (!matchMedia("(max-width: 899px)").matches) $("text")?.focus(); // (app.js mobile)
  return String(r.id);
}
/**
 * (Stage 10.3e) The sheet's "Create": a new worktree session in `pid` with its choices; rejects with the server's refusal
 * (the sheet says it). `before`: once it exists, before it opens (the sheet closes).
 */
export const newWorktreeSession = (pid: string, opts: WtOpts, before?: () => void): Promise<string | undefined> => newOnce(pid, () => make(pid, opts, before));

/**
 * A new session in `pid` in `env`: this tab's next session there (ui.homeEnv, as the home chip's pick: envFor says it,
 * postSession uses it up), the pick gone again when it was not used (a failure: the next + asks again).
 */
async function start(pid: string, env: "here" | "worktree"): Promise<string | undefined> {
  const pick = { pid, env };
  stores().ui.setState({ homeEnv: pick } as never);
  try { return await newSession(pid); } finally { if (stores().ui.getState().homeEnv === pick) stores().ui.setState({ homeEnv: null } as never); }
}
/** Shown on the screen now (a button in the closed phone drawer or a hidden bar is not). */
const shows = (el: Element | null): el is HTMLElement => {
  if (!el || !el.isConnected) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && r.right > 0 && r.left < innerWidth && r.bottom > 0 && r.top < innerHeight;
};
/**
 * (Stage 12.4m, D638) The env menu of a project that asks (web/core/menus.ts kind "env", drawn as the other menus: ↑ ↓
 * Home End, Esc and Tab close it with the focus back, a pointer down outside closes it): This folder, New worktree (by
 * the project's worktree settings: base, copy, setup command, branch prefix; one that cannot be made: this folder, and
 * why), and after a line Worktree settings… (the "New worktree session" sheet). The home chip's words. Under `at` (the
 * + or New session that asked); none (Alt N, the launcher, the project chooser): under New session where it shows (the
 * sidebar's, else the top bar's), else near the top.
 */
export function openEnvMenu(pid: string, at?: Element | null): void {
  const button = at?.isConnected ? at : [$("new"), $("new-top")].find(shows) ?? null;
  const item = (act: string, icon: string, label: string, run: (p: string) => unknown) => ({ act, icon, label, hidden: false, refocus: false, run });
  openMenu("env", pid, button ? { button } : { at: { x: Math.max(8, Math.round(innerWidth / 2) - 100), y: 64 } }, [
    item("here", "folder", "home.envHere", (p) => start(p, "here")),
    item("worktree", "git-branch", "home.envWorktree", (p) => start(p, "worktree")),
    { sep: true },
    item("settings", "settings", "home.envSettings", (p) => { page.setDrawer(false); openWorktreeSheet(p); }),
  ]);
}
let waiting = false;
/**
 * A new session in a project (default: the new-session target), opened at once; resolves to its id (undefined: none).
 * A project whose new sessions ask each time (Stage 12.4m, D638; the sheet at once since 10.3e): the env menu opens
 * instead, under `at` (the button that asked; again: it closes).
 */
export async function newSession(projectId?: string, at?: Element | null): Promise<string | undefined> {
  // the drawer closes in the same task as openSession (below), as a row tap: its history entry then stays as the new
  // session's, and Back returns to the one before
  page.leaveSettings(); page.closeProjectMenu(false);
  // no project named: the target needs the projects and the session list; a 401 meanwhile shows the login. Nothing
  // shows while they load, so a repeated click or Alt N meanwhile is dropped: one session, not one per call.
  const wait = typeof projectId === "string" ? null : targetReady();
  if (wait) {
    if (waiting) return;
    waiting = true; await wait; waiting = false;
    if ($("app")?.hidden) return;
  }
  const pid = typeof projectId === "string" ? projectId : newTarget();
  if (!pid) { page.setDrawer(false); askForProject(); return; }
  if (envFor(pid) === "ask" && !running.has(pid)) { openEnvMenu(pid, at); return; }
  const first = !running.has(pid); // (Stage 6.8g) else the one on its way there: nothing is sent again
  try {
    return await newOnce(pid, () => make(pid));
  } catch (err) {
    if (!first) return; // (the call that sent it says why)
    page.setDrawer(false);
    if (loggedOut(err)) return;
    page.notice(() => t("project.openFailed", { error: errText(err as ApiError) }));
    page.reloadProjects(); // a project gone or unusable meanwhile: show its state
  }
}

/**
 * The new-session buttons name their target project in the tooltip. (Stage 10.3d: no worktree word any more — the
 * browser-wide option went; what a project's sessions start in is its settings' row.)
 */
export function syncNewTarget(): void {
  const id = newTarget(), p = id ? stores().list.getState().projects.find((y) => y.id === id) : undefined;
  const label = p ? t("project.newSessionIn", { name: projectLabel(p) }) : t("session.new");
  const nb = $("new"), top = $("new-top");
  if (nb && top && nb.title !== label) { nb.title = label; top.title = label; top.setAttribute("aria-label", label); }
  const on = !!p && running.has(p.id); // (Stage 6.8h) its target has a session on its way
  busyMark(nb, on); busyMark(top, on);
}

// ---- worktree-prep (Stage 6.8k, D365): a new session opens before its git worktree is made. POST answers once the
// session exists; tookSession keeps it in sessionPrepares and the header's pill says "Preparing its folder". A message
// can be sent meanwhile: the server holds it until the folder is made. `event: worktree` (every stream) says how it
// ended: made, the pill shows its branch (and the files too big to copy); not made, the server deleted the session: a
// tab showing it leaves it with the reason, and the tab that made it says so too; every list follows.
/** The last bodies kept by id (an answer that comes after its event: tookSession). */
export const WT_HEARD_MAX = 20;
/** event: worktree {id, branch, skipped?} | {id, failed: {error, code, params?}}. */
export function wtPrepEvent(ev: { data: unknown }): void {
  let b: Heard;
  try { b = JSON.parse(String(ev.data)); } catch { return; }
  if (!b || typeof b.id !== "string") return;
  // (Stage 10.3e; the server's 10.3f) a step of its make (fetch, add, copy, setup): still being made, the pill says which
  if (typeof b.step === "string" && typeof b.branch !== "string" && !b.failed) { setStep(b.id, b.step); return; }
  setStep(b.id);
  const id = b.id, mine = !!page.sessionPrepares?.has(id), cur = page.currentSession() || "";
  const heard = page.wtHeard;
  if (heard) { heard.set(id, b); if (heard.size > WT_HEARD_MAX) heard.delete(heard.keys().next().value!); }
  page.sessionPrepares?.delete(id);
  if (b.failed && typeof b.failed === "object") {
    const f = b.failed, say = () => t("worktree.prepareFailed", { error: requestErrorText(f.code, f.error, f.params) });
    if (cur === id) { page.sessionGone(); page.notice(say); } // (its stream ends: no `gone` after this one)
    else if (mine) page.notice(say);
  } else if (typeof b.branch === "string") {
    const worktrees = page.sessionWorktrees;
    if (worktrees) worktrees[id] = { branch: b.branch };
    const m = page.noticeMsg;
    if (m && typeof m === "function" && m.wtWait === id) page.notice(""); // (its message starts now)
    if (cur === id) page.syncHeader(null);
    if (cur === id || mine) madeNotes(b); // (what did not go as asked: too big, a fetch, a copy, the branch's name, the setup command)
  }
  page.refreshSessions().catch(() => {});
}
/**
 * A message sent while the open session's folder is made: the server starts it after (the notice says so, once the send
 * is under way: the submit clears the notice line first, and a send it refuses says its own).
 */
export function wtPrepSend(c: { phase: string; sid: string }): void {
  if (c.phase !== "send" || !page.currentSession() || !$("wt-pill")?.classList.contains("preparing")) return;
  const msg: Msg = () => t("worktree.sendWaits");
  msg.wtWait = c.sid;
  queueMicrotask(() => { const hold = page.sendHold; if (page.sending && hold && hold.sid === c.sid) page.notice(msg, "info"); });
}
