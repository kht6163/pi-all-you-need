// A new session (Stage 2.2b; 3.0l the lists' wait; 6.8g one at a time; 6.8h busy; 6.8k D365 its worktree made after;
// React-side since Stage 8.5l; was app.js's new-session section and app.d/worktree-prep.js). In the first chunk: a click
// on New session runs here at once. The vanilla page calls these by their old names (app.js's one-line shims through
// bridgeCall): newSession, postSession, newOnce, tookSession, targetReady, newTarget, askForProject, syncNewTarget.
// The page's per-session objects (sessionProjects, sessionWorktrees, sessionPrepares, wtHeard) stay app.js's and are
// changed in place here, as before.
import { createStore } from "zustand/vanilla";
import { api } from "../../core/api.ts";
import { legacy, loggedOut, pageLib, type ApiError } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
import { stores } from "../../core/store.ts";

type Row = { id: string; projectId?: string; worktree?: { branch: string }; worktreePending?: boolean; skipped?: unknown[] };
type Heard = { id: string; branch?: string; skipped?: number; failed?: { error: string; code: string; params?: Record<string, unknown> } };
type Msg = (() => string) & { newFor?: string; wtWait?: string };
type Lent = {
  notice?: (m: Msg | string, kind?: string) => void; noticeMsg?: Msg | ""; leaveSettings?: () => void; closeProjectMenu?: (refocus: boolean) => void;
  setDrawer?: (open: boolean) => void; openSessionAs?: (id: string, title: string) => void; emit?: (name: string, ...a: unknown[]) => void;
  refreshSessions?: () => Promise<void>; reloadProjects?: () => void; loadProjects?: () => Promise<void>; sessionsLoading?: Promise<unknown> | null;
  currentSession?: () => string; currentProjectId?: () => string; sessionGone?: () => void; syncHeader?: (s: unknown) => void;
  sessionProjects?: Record<string, string>; sessionWorktrees?: Record<string, { branch: string }>; sessionPrepares?: Set<string>; wtHeard?: Map<string, Heard>;
  sending?: boolean; sendHold?: { sid: string } | null;
};
const lent = () => legacy() as Lent;
const L = () => pageLib();
const bridged = (name: string, ...a: unknown[]): any => { const f = (globalThis as any).PiaynBridge?.provided?.[name]; return typeof f === "function" ? f(...a) : undefined; };
const errText = (e: ApiError) => L().requestErrorText(e.code || "", e.message, e.params);
const $ = (id: string) => document.getElementById(id);

/** The projects with a session on its way (aria-busy on their controls); a new Set on each change. */
export const ns = createStore<{ pending: ReadonlySet<string> }>(() => ({ pending: new Set() }));
const running = new Map<string, Promise<string | undefined>>();
export const NEW_SAY_MS = 1000;
export const newBusy = (pid: string): boolean => running.has(pid);

// ---- "Own git worktree" (Stage 2.3b; the project chooser's checkbox, remembered): every new session gets a git
// worktree and branch of its own where the project can have one; elsewhere a normal session (postSession)
/** Read once at load (app.js's store-backed `ownWorktree` is ui.ownWorktree). */
export function loadOwnWorktree(): void {
  let on = false;
  try { on = localStorage.getItem("piayn.ownWorktree") === "1"; } catch {}
  stores().ui.setState({ ownWorktree: on });
}
const ownWorktree = () => stores().ui.getState().ownWorktree;
/** (Stage 6.8k, D365: background) the server answers once the session exists; its worktree is made after (event: worktree). */
export const newSessionBody = (pid: string, worktree = ownWorktree()): string => JSON.stringify(worktree ? { projectId: pid, worktree: true, background: true } : { projectId: pid });

/**
 * POST /api/sessions for project `pid`. With the worktree option on, a project that cannot have a worktree (400
 * worktree_unavailable) gets a normal session instead, and an info notice says why. Any other failure throws.
 */
export async function postSession(pid: string): Promise<Row> {
  try { return await api("/api/sessions", { method: "POST", body: newSessionBody(pid) }) as Row; } catch (e) {
    const err = e as ApiError;
    if (!ownWorktree() || err.code !== "worktree_unavailable") throw err;
    lent().notice?.(() => t("worktree.fallback", { error: errText(err) }), "info");
    return await api("/api/sessions", { method: "POST", body: newSessionBody(pid, false) }) as Row;
  }
}

/**
 * What POST /api/sessions answered for this tab's new session: its project and worktree (or that one is being made).
 * False when its worktree was not made after all (the event came first): the notice says why, and it is not opened.
 */
export function tookSession(r: Row, pid: string): boolean {
  const x = lent(), id = String(r.id), heard = x.wtHeard?.get(id);
  if (x.sessionProjects) x.sessionProjects[id] = r.projectId || pid;
  if (r.worktree && x.sessionWorktrees) x.sessionWorktrees[id] = r.worktree;
  if (!r.worktreePending) return true;
  if (!heard) x.sessionPrepares?.add(id);
  else if (heard.failed) { const f = heard.failed; x.notice?.(() => t("worktree.prepareFailed", { error: L().requestErrorText(f.code, f.error, f.params) })); return false; }
  else if (x.sessionWorktrees) x.sessionWorktrees[id] = { branch: heard.branch! };
  return true;
}

/** The notice "Creating a new session in <project>…" while one is on its way there. */
function newSay(pid: string): void {
  if (!running.has(pid)) return;
  const msg: Msg = () => { const p = stores().list.getState().projects.find((y) => y.id === pid); return t("project.creating", { name: p ? L().projectLabel(p) : pid }); };
  msg.newFor = pid;
  lent().notice?.(msg, "info");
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
    const m = lent().noticeMsg;
    if (m && typeof m === "function" && m.newFor === pid) lent().notice?.("");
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

/** Where "New session" (button, shortcut, a first message or attachment with no session open) creates the session (null: none). */
export function newTarget(): string | null {
  const x = lent(), l = stores().list.getState();
  return L().newSessionTarget(x.currentSession?.() ? x.currentProjectId?.() || null : null, l.projects, l.sessions) ?? null;
}

/**
 * Waits for whichever of the two lists has not arrived yet (the requests already in flight; a failure leaves what is
 * known). null when both are known: the caller goes on in the same task (newSession's history / drawer order).
 */
export function targetReady(): Promise<unknown> | null {
  const l = stores().list.getState();
  if (l.projectsLoaded && l.loaded) return null;
  return Promise.allSettled([l.projectsLoaded ? null : lent().loadProjects?.(), l.loaded ? null : lent().sessionsLoading]);
}

/**
 * No project can take a new session: the folder picker opens with a line saying why (none added yet / only unusable
 * ones); projects.json unreadable: adding a project fails too (503), so only a notice says so and no picker opens.
 * opts.files / opts.pasted: files dropped or pasted meanwhile, attached to the new session after Open.
 */
export function askForProject(opts: { files?: File[]; pasted?: boolean } = {}): void {
  const l = stores().list.getState(), why = L().projectAskReason(l.projects, l.projectsUnreadable);
  if (why === "unreadable") { lent().notice?.(() => t("err.projects_unreadable")); return; }
  lent().setDrawer?.(false); lent().leaveSettings?.();
  bridged("openPicker", "new", { first: why, files: opts.files, pasted: !!opts.pasted });
}

let waiting = false;
/** A new session in a project (default: the new-session target), opened at once; resolves to its id (undefined: none). */
export async function newSession(projectId?: string): Promise<string | undefined> {
  const x = lent();
  // the drawer closes in the same task as openSession (below), as a row tap: its history entry then stays as the new
  // session's, and Back returns to the one before
  x.leaveSettings?.(); x.closeProjectMenu?.(false);
  // no project named: the target needs the projects and the session list; a 401 meanwhile shows the login. Nothing
  // shows while they load, so a repeated click or Alt N meanwhile is dropped: one session, not one per call.
  const wait = typeof projectId === "string" ? null : targetReady();
  if (wait) {
    if (waiting) return;
    waiting = true; await wait; waiting = false;
    if ($("app")?.hidden) return;
  }
  const pid = typeof projectId === "string" ? projectId : newTarget();
  if (!pid) { x.setDrawer?.(false); askForProject(); return; }
  const first = !running.has(pid); // (Stage 6.8g) else the one on its way there: nothing is sent again
  try {
    return await newOnce(pid, async () => {
      const r = await postSession(pid);
      if (!tookSession(r, pid)) return undefined;
      x.emit?.("sessionCreated", String(r.id)); // (Stage 3.8h) e.g. the tag filter's tags
      x.setDrawer?.(false);
      x.openSessionAs?.(String(r.id), t("session.new"));
      if (Array.isArray(r.skipped) && r.skipped.length) { const n = r.skipped.length; x.notice?.(() => t("worktree.skipped", { count: n }), "info"); }
      void x.refreshSessions?.();
      if (!matchMedia("(max-width: 899px)").matches) $("text")?.focus(); // (app.js mobile)
      return String(r.id);
    });
  } catch (err) {
    if (!first) return; // (the call that sent it says why)
    x.setDrawer?.(false);
    if (loggedOut(err)) return;
    x.notice?.(() => t("project.openFailed", { error: errText(err as ApiError) }));
    x.reloadProjects?.(); // a project gone or unusable meanwhile: show its state
  }
}

/** The new-session buttons name their target project in the tooltip (and the remembered worktree option). */
export function syncNewTarget(): void {
  const id = newTarget(), p = id ? stores().list.getState().projects.find((y) => y.id === id) : undefined;
  const base = p ? t("project.newSessionIn", { name: L().projectLabel(p) }) : t("session.new");
  const label = ownWorktree() ? `${base} · ${t("worktree.option")}` : base;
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
  const x = lent(), id = b.id, mine = !!x.sessionPrepares?.has(id), cur = x.currentSession?.() || "";
  const heard = x.wtHeard;
  if (heard) { heard.set(id, b); if (heard.size > WT_HEARD_MAX) heard.delete(heard.keys().next().value!); }
  x.sessionPrepares?.delete(id);
  if (b.failed && typeof b.failed === "object") {
    const f = b.failed, say = () => t("worktree.prepareFailed", { error: L().requestErrorText(f.code, f.error, f.params) });
    if (cur === id) { x.sessionGone?.(); x.notice?.(say); } // (its stream ends: no `gone` after this one)
    else if (mine) x.notice?.(say);
  } else if (typeof b.branch === "string") {
    if (x.sessionWorktrees) x.sessionWorktrees[id] = { branch: b.branch };
    const m = x.noticeMsg;
    if (m && typeof m === "function" && m.wtWait === id) x.notice?.(""); // (its message starts now)
    if (cur === id) {
      x.syncHeader?.(null);
      if (Number(b.skipped) > 0) x.notice?.(() => t("worktree.skipped", { count: Number(b.skipped) }), "info");
    }
  }
  x.refreshSessions?.().catch(() => {});
}
/**
 * A message sent while the open session's folder is made: the server starts it after (the notice says so, once the send
 * is under way: the submit clears the notice line first, and a send it refuses says its own).
 */
export function wtPrepSend(c: { phase: string; sid: string }): void {
  if (c.phase !== "send" || !lent().currentSession?.() || !$("wt-pill")?.classList.contains("preparing")) return;
  const msg: Msg = () => t("worktree.sendWaits");
  msg.wtWait = c.sid;
  queueMicrotask(() => { const x = lent(); if (x.sending && x.sendHold && x.sendHold.sid === c.sid) x.notice?.(msg, "info"); });
}
