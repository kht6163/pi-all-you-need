/**
 * Remove the session's worktree: its route (Stage 2.3b; moved out of src/server.ts in Stage 5.7s11, review R8 S9,
 * unchanged): DELETE /api/sessions/<id>/worktree, registered by registerWorktreeRoutes with src/server.ts sessionRoute
 * where the handler was. The worktree's state field stays in server.ts (its sessionState.register line). GET (Stage
 * 6.0k, D333): what deleting the session would lose with it (src/worktree-loss.ts), for the delete confirmation.
 * sweepWorktreeClaims (Stage 6.9a, D368): at a server's start, what worktree makes that did not end left.
 * makeSessionWorktree (Stage 11.4m): a new session's, a fork's or a resend's own worktree, under its lock.
 * (Stage 11.9w, D605; design-worktree-life §4.10) A worktree folder deleted outside piayn: goneLook (the state's
 * worktreeGone) and POST {action: "remake" | "detach"}, the banner's two ways on (remakeSessionWorktree, removeSessionWorktree).
 */
import { attachWorktree, clearWorktreeClaim, context, deleteSession, deleteSessionLocked, detachWorktree, noteSetupCut, pendingWorktreeSessions, SessionGone, sessionOccupied, sessionProject, sessionRow, SessionMeta, sessionWorktree, withSessionLock, worktreeSharers, type Agent } from "../agent.ts";
import type { Backends, ProjectBackend } from "../backend.ts";
import { refuseOthersIn } from "../live-folders.ts";
import { errLine, maskAll } from "../mask.ts";
import type { Project, ProjectStore } from "../projects.ts";
import { worktreeLoss } from "../worktree-loss.ts";
import { recordedPaths } from "../worktree-track.ts";
import { branchText, branchVerdict, keptText, listWorktrees, madeBranch, nestedLoss } from "../worktree-life.ts";
import { copyPlan, nameBranch, setupEnv } from "../worktree-finish.ts";
import { fullWorktreeSettings, type FullWorktreeSettings } from "../worktree-settings.ts";
import { createWorktree, discardWorktree, dropClaim, dropText, newClaim, releaseClaim, remakeWorktree, removeWorktree, WorktreeError, type RemoveDone, type WorktreeCheck, type WorktreeMakeStep, type WorktreePlan } from "../worktrees.ts";
import { reattachWorktree, setWorktreeClaim } from "../session-folder.ts";
import { POSIX_PATHS } from "../path-flavor.ts";
import type { SessionWorktree } from "../session-base.ts";
import type { CodedError, Json, Log, SessionRouteFn } from "./route.ts";
import type { RefreshStateFn, RegisterStateFn } from "./state.ts";
import { runSetupCommand } from "./shell.ts";
import { refuse } from "../refusal.ts";

export type Made = Awaited<ReturnType<typeof createWorktree>>;

/**
 * A new session's own worktree (POST /api/sessions, src/server.ts newSession; a fork's or a resend's, src/features/fork.ts
 * branchOff — one block since Stage 11.4m, AU2 #2), made under the session's lock the caller holds, from folder `from`
 * with `claim`, the one its meta's first commit holds with worktreePending (Stage 6.8j, D365; 6.9a, D368: a server that
 * stops meanwhile deletes the session and drops what the make left at its next start, sweepWorktreeClaims). Then it is
 * attached, its claim released, its branch named (Stage 10.3b, D488) and the project's setup command run (D487: its
 * failure, stop or timeout is its entry's, never the session's). A failure: what was made goes (folder and branch, then
 * the claim; a backend that asks nobody, `quiet`, for what a failed make left), the session is deleted (never in the
 * trash, Stage 9.5g1), WorktreeError. `who`: the session as the log names it.
 */
export async function makeSessionWorktree(o: {
  b: ProjectBackend; root: string; conv: any; from: string; claim: string; log: Log; who: string; quiet: () => ProjectBackend | undefined;
  set: FullWorktreeSettings; checked?: WorktreeCheck; plan?: WorktreePlan; branch?: string; setup?: { command: string; timeoutS: number };
  step?: (s: WorktreeMakeStep | "setup") => void; fetchFailed?: (line: string) => void;
}): Promise<Made> {
  const { b, root, conv, log } = o, sid = String(conv.id);
  let made: Made | undefined;
  let dropped = false; // (what a make that fails left is gone: the meta's claim goes too)
  try {
    made = await createWorktree(b, root, sid, o.from, { checked: o.checked, claim: o.claim, plan: o.plan, dropWith: o.quiet, fetchFailed: o.fetchFailed, step: o.step,
      dropped: (t, done) => { dropped = done; if (t) log(`session ${sid}: what its worktree make left: ${t}${done ? "" : "; the next start tries again"}`); } });
    await attachWorktree(conv, { ...made.worktree, ...(made.copiedFiles?.length ? { copied: made.copiedFiles } : {}) }, made.skipped.length);
    void releaseClaim(b, root, sid, made.worktree).catch(() => {});
    const kept = await nameBranch(b, root, conv, made, o.set, o.branch, log);
    if (kept) made = { ...made, branchKept: kept };
    if (o.setup) {
      o.step?.("setup");
      const d = await runSetupCommand(conv, o.setup.command, o.setup.timeoutS * 1000, setupEnv(root, made, sid)); // (its env: Stage 10.3f)
      made = { ...made, setup: { status: d.status, code: d.code } };
    }
    return made;
  } catch (e: any) {
    // (a session deleted meanwhile never had it: folder and branch go, then its claim)
    const m = made;
    let kept = "";
    if (m) await discardWorktree(b, root, m.worktree).then((k) => { kept = k; return releaseClaim(b, root, sid, m.worktree); }).then(() => { dropped = true; }, () => {});
    await deleteSessionLocked(conv, { trash: false }).catch(() => {});
    if (dropped) await clearWorktreeClaim(conv, o.claim).catch(() => {});
    log(`session ${o.who}: no worktree (${maskAll(String(e?.message ?? e))}); the session was deleted${kept}`);
    if (e instanceof WorktreeError) throw e;
    throw refuse(WorktreeError, "worktree_failed", String(e?.message ?? e), { status: 500 });
  }
}

export type WorktreeRouteDeps = {
  sessionRoute: SessionRouteFn; json: Json; log: Log; agent: Agent; codedError: CodedError;
  projects: Pick<ProjectStore, "resolveFor" | "lookupFor">; backends: Pick<Backends, "get">;
  /** (Stage 11.9w) a project's backend that asks nobody (an SSH project's while its host is ready; else undefined) */
  quiet?: (p: Project) => ProjectBackend | undefined;
  /** (Stage 11.9w) the state's worktreeGone (src/features/state.ts) and its refresh */
  registerState?: RegisterStateFn; refreshState?: RefreshStateFn;
};

/**
 * (Stage 11.9w, D605) What the session state's worktreeGone says: the folder (relative to the root, masked), its branch
 * (masked) and what is left of it — "kept" (`unique`: commits only it has; none: all of them are in other refs),
 * "missing" (a remake makes a new one from the project's HEAD), "in_use" (another worktree has it checked out: a
 * remake is refused), "unknown".
 */
export type GoneLook = { path: string; branch: string; left: "kept" | "missing" | "in_use" | "unknown"; unique?: number };
/**
 * (Stage 11.9w, D605; design §4.10) Whether session `wt`'s own worktree folder is gone: one look at it (`b` undefined —
 * an SSH host not ready: never connected for this, not known — undefined), and only then its branch's verdict (git's
 * worktree list without the gone folder's record, src/worktree-life.ts branchVerdict). undefined: there, or not known.
 */
export async function goneLook(b: ProjectBackend | undefined, root: string, wt: SessionWorktree): Promise<GoneLook | undefined> {
  if (!b || wt.shared) return undefined;
  if (await b.pathKind(wt.path).catch(() => undefined) !== "missing") return undefined;
  const P = b.path ?? POSIX_PATHS;
  const at = { path: maskAll(P.rel(root, wt.path) || wt.path), branch: maskAll(wt.branch) };
  try {
    const list = await listWorktrees(b, root);
    const entries = "unknown" in list ? undefined : list.entries.filter((e) => !e.prunable && !P.same(e.path, wt.path));
    if (!entries) return { ...at, left: "unknown" };
    const v = await branchVerdict(b, root, wt.branch, { entries });
    if ("ok" in v) return { ...at, left: "kept" };
    if (v.why === "commits") return { ...at, left: "kept", ...(v.unique !== undefined ? { unique: v.unique } : {}) };
    return { ...at, left: v.why === "missing" ? "missing" : v.why === "checked_out" ? "in_use" : "unknown" };
  } catch { return { ...at, left: "unknown" }; }
}

/**
 * (Stage 11.9w, D605; design §4.10 [Make it again]) Session `conv`'s own worktree, its folder deleted outside piayn,
 * made again under its lock: refused like Remove worktree (404 no_worktree, 409 session_busy) and 409 worktree_not_gone
 * while its folder is there. Its branch (meta.worktree.branch: the one the folder had, its last commits) still there
 * and not checked out elsewhere: the same folder on it (src/worktrees.ts remakeWorktree; 409 worktree_unavailable
 * {reason: branch_checked_out} otherwise). The branch gone too: a new worktree as a new session's (claimed first,
 * D368) from the project's HEAD, without the root's uncommitted changes, on branch piayn/<id>[-n]. Either way the
 * project's ignored-file copy (D486) and setup command (D487) as for a new one, then a note the agent reads.
 */
export async function remakeSessionWorktree(d: Pick<WorktreeRouteDeps, "log" | "agent" | "projects" | "backends" | "quiet">, conv: any, id: string): Promise<{ branch: string; fresh: boolean }> {
  const sid = String(conv.id);
  const out = await withSessionLock(sid, async () => {
    const wt = await sessionWorktree(d.agent, conv);
    if (!wt || wt.shared) throw refuse(WorktreeError, "no_worktree", "this session has no worktree", { status: 404 });
    if (await sessionOccupied(conv)) throw refuse(WorktreeError, "session_busy", "the session is working: stop it first", { status: 409 });
    const p = d.projects.resolveFor({ conversationId: conv.id, projectId: (await sessionProject(d.agent, conv)) || null });
    const b = d.backends.get(p), set = fullWorktreeSettings(p.worktree), copy = copyPlan(set);
    const again = await remakeWorktree(b, p.path, wt, { ...(copy ? { copy } : {}) });
    let made: Made;
    if (!again.missing) {
      made = { worktree: { path: wt.path, branch: wt.branch, source: wt.source || p.path }, skipped: [], stats: { checksMs: 0, addMs: 0, carryMs: 0, commands: 0, fileCalls: 0, calls: [] }, ...(again.copied ? { copied: again.copied, copiedFiles: again.copiedFiles } : {}) };
    } else {
      // (its branch gone: a new worktree, as a new session's, claimed in the meta first)
      const claim = newClaim();
      await setWorktreeClaim(conv, claim);
      let dropped = false;
      try {
        made = await createWorktree(b, p.path, sid, p.path, { claim, plan: { base: { kind: "head" }, carry: false, ...(copy ? { copy } : {}) }, dropWith: () => (d.quiet ? d.quiet(p) : b),
          dropped: (t, done) => { dropped = done; if (t) d.log(`session ${sid}: what its worktree remake left: ${t}${done ? "" : "; the next start tries again"}`); } });
      } catch (e) {
        if (dropped) await clearWorktreeClaim(conv, claim).catch(() => {}); // (else the next start drops it: sweepWorktreeClaims)
        throw e;
      }
      void releaseClaim(b, p.path, sid, made.worktree).catch(() => {});
    }
    await reattachWorktree(conv, { ...made.worktree, ...(made.copiedFiles?.length ? { copied: made.copiedFiles } : {}) }, { fresh: !!again.missing, was: wt.branch });
    if (set.setup) await runSetupCommand(conv, set.setup.command, set.setup.timeoutS * 1000, setupEnv(p.path, made, sid));
    return { branch: made.worktree.branch, fresh: !!again.missing };
  });
  d.log(`session ${id}: its gone worktree folder made again ${out.fresh ? `on a new branch ${maskAll(out.branch)} from the project's HEAD` : `from its branch ${maskAll(out.branch)}`}`);
  return out;
}

/**
 * Removes session `conv`'s own worktree (DELETE below; the archived sessions' cleanup, Stage 6.0l): under its lock,
 * refused (WorktreeError) when it has none (404 no_worktree), works (409 session_busy) or its linked sessions work there
 * (409 subagents_in_worktree {count}) or, its folder there, any other session does (Stage 13.1d: 409 sessions_in_folder
 * {count}, sessions_unread; Stage 13.3a, D674: 409 trash_in_folder {count, title, project, more} while one in the trash that can still be
 * restored worked there; src/live-folders.ts refuseOthersIn); the folder goes, the session works in the project root again (a note). 409
 * nested_worktrees {count, changes, env, unknown, locked} (Stage 11.9p, D596): worktrees of the repository inside it
 * have something to lose (src/worktree-life.ts), nothing removed — `discardNested` (Stage 11.9t, D602: the person saw
 * that and chose it) removes them too, forced. (D601) The branch piayn made for it goes when none of its commits is its
 * own, as the removed inner ones' do; the others stay. 500 worktree_remove_failed: nothing changed in the session.
 * Returns the worktree it had and what the removal did.
 */
export async function removeSessionWorktree({ log, agent, projects, backends }: Pick<WorktreeRouteDeps, "log" | "agent" | "projects" | "backends">, conv: any, id: string, o: { discardNested?: boolean } = {}): Promise<{ wt: { path: string; branch: string }; done: RemoveDone }> {
  const out = await withSessionLock(String(conv.id), async () => {
    const wt = await sessionWorktree(agent, conv);
    if (!wt || wt.shared) throw refuse(WorktreeError, "no_worktree", "this session has no worktree", { status: 404 }); // (shared: a linked session in its parent's, Stage 3.2h)
    if (await sessionOccupied(conv)) throw refuse(WorktreeError, "session_busy", "the session is working: stop it first", { status: 409 });
    // its linked sessions (subagents, Stage 3.2h; team members, 3.3g) working in it: their folder would go under them; moving them out would
    // take their locks while this one's is held. None can be spawned meanwhile: only this session's model spawns (not working).
    const kids = (await worktreeSharers(agent, String(conv.id), wt.path)).length;
    if (kids) throw refuse(WorktreeError, "subagents_in_worktree", "linked sessions of this session work in its worktree: delete them first", { status: 409, params: { count: kids } });
    const p = projects.resolveFor({ conversationId: conv.id, projectId: (await sessionProject(agent, conv)) || null });
    const made = madeBranch(wt, String(conv.id));
    let done: RemoveDone;
    try {
      const b = backends.get(p);
      if (await b.pathKind(wt.path).catch(() => undefined) !== "missing") await refuseOthersIn(WorktreeError, agent, projects, wt.path, String(conv.id), { host: p.host, P: b.path, trash: true });
      done = await removeWorktree(b, p.path, { path: wt.path, ...(made ? { made } : {}) }, o);
    } catch (e: any) {
      log(`session ${id}: removing its worktree failed: ${maskAll(String(e?.message ?? e))}`);
      if (e instanceof WorktreeError) throw e; // (nested_worktrees, Stage 11.9p, D596; the other sessions': 409, nothing removed)
      throw refuse(WorktreeError, "worktree_remove_failed", String(e?.message ?? e), { status: 500 });
    }
    await detachWorktree(conv, p.path, wt, { branchGone: done.branch?.gone === true && done.branch.name === wt.branch, nested: done.nested.length });
    return { wt, done };
  });
  log(`session ${id}: worktree removed (${branchText(out.wt.branch, out.done)}${out.done.nested.length ? `; ${out.done.nested.length} worktree(s) inside it removed${o.discardNested ? ", forced" : ""}` : ""}${keptText(out.done.kept)})`);
  return out;
}

export type WorktreeSweepDeps = {
  log: Log; agent: Agent; projects: Pick<ProjectStore, "get">;
  /** a project's backend for work nobody waits for (an SSH project's asks no login question; undefined: its host is not ready) */
  backend: (p: Project) => ProjectBackend | undefined;
  /** whether an SSH host is ready now; `fn` each time one becomes ready (the unsubscribe) */
  hostReady: (hostId: string) => boolean;
  onHostReady: (fn: (hostId: string) => void) => () => void;
};

/**
 * At a server's start, before any request (Stage 6.8j, D365): a session whose worktree the previous run was making when
 * it stopped (meta.worktreePending; it held the session's lock, so nothing ran in it) is deleted, as a failure would
 * delete it. (Stage 6.9a, D368) Then, after this returns, what each worktree make whose claim is still set left
 * (meta.worktreeClaim: those sessions, and one whose make failed while its drop could not finish) goes
 * (src/worktrees.ts dropClaim), one at a time: a local project's at once, an SSH project's once its host is ready —
 * none connects for this (no login question), and a host's probe has reaped the steps its previous connection left
 * by then. Dropped, the meta's claim goes; a failure keeps it for the next start; a project removed meanwhile drops it
 * (its folder is not reachable from here).
 * (Stage 10.3f) A session whose worktree's setup command the previous run was running when it stopped
 * (meta.setupPending): its entry says so now (src/session-folder.ts noteSetupCut); the session stays.
 */
export async function sweepWorktreeClaims(d: WorktreeSweepDeps): Promise<void> {
  const found = await pendingWorktreeSessions(d.agent).catch(() => []);
  const left: (typeof found[number] & { claim: string })[] = [];
  for (const s of found) {
    if (s.pending) {
      try { await deleteSession(s.conv, { trash: false }); } catch { continue; } // (Stage 9.5g1: never in the trash)
      d.log(`session ${s.id}: its worktree was still being made when the server stopped; the session was deleted${s.claim ? "" : " (a folder or branch git made for it stays)"}`);
    } else if (s.setup) {
      try { await noteSetupCut(s.conv, s.setup); d.log(`session ${s.id}: its worktree setup command did not finish (the server stopped); noted`); }
      catch (e) { d.log(`session ${s.id}: the note of its cut-short setup command was not written (${errLine(e, 200)})`); }
    }
    if (s.claim) left.push(s as typeof left[number]);
  }
  const drop = async (s: typeof left[number]) => {
    const p = d.projects.get(s.projectId);
    try {
      if (!p) d.log(`session ${s.id}: its project is gone: what its worktree make left (if anything) stays`);
      else {
        const b = d.backend(p);
        if (!b) throw new Error("its host is not connected");
        const r = await dropClaim(b, p.path, s.id, s.claim);
        if (r.claim) d.log(`session ${s.id}: what its worktree make left: ${dropText(r)}`);
      }
      await clearWorktreeClaim(s.conv, s.claim);
    } catch (e) { d.log(`session ${s.id}: what its worktree make left was not dropped (${errLine(e, 200)}); tried again at the next start`); }
  };
  let chain = Promise.resolve();
  const later = (s: typeof left[number]) => { chain = chain.then(() => drop(s)); };
  const waiting = new Map<string, (typeof left)>();
  for (const s of left) {
    const host = d.projects.get(s.projectId)?.host;
    if (host && !d.hostReady(host)) waiting.set(host, [...(waiting.get(host) ?? []), s]);
    else later(s);
  }
  if (!waiting.size) return;
  const off = d.onHostReady((hostId) => {
    const list = waiting.get(hostId);
    if (!list) return;
    waiting.delete(hostId);
    for (const s of list) later(s);
    if (!waiting.size) off();
  });
}

export function registerWorktreeRoutes({ sessionRoute, json, log, agent, codedError, projects, backends, quiet, registerState, refreshState }: WorktreeRouteDeps): void {
  // (Stage 11.9w, D605) worktreeGone (state order 35, hub): its own folder deleted outside piayn, for the banner — one
  // look when its hub opens or this is refreshed (an SSH project's only while its host is ready: goneLook); absent
  // otherwise. A folder deleted while the session is open: its next run's end looks again (its open streams only).
  registerState?.("worktreeGone", { order: 35, hub: true, load: async (conv) => {
    const wt = await sessionWorktree(agent, conv);
    if (!wt || wt.shared) return {};
    try { const p = projects.resolveFor({ conversationId: conv.id, projectId: (await sessionProject(agent, conv)) || null }); const g = await goneLook(quiet ? quiet(p) : backends.get(p), p.path, wt); return g ? { worktreeGone: g } : {}; } catch { return {}; }
  } });
  const refresh = (id: string) => { if (refreshState) void refreshState(id, "worktreeGone").catch(() => {}); };
  if (refreshState) agent.activity?.onChange((e: any) => { for (const id of Object.keys(e?.ended ?? {})) refresh(id); });
  // Remove the session's worktree (Stage 2.3b): DELETE, so the global checks apply (Origin, application/json); no
  // body. Under the session lock: refused while the session works (409 session_busy: an answer, queued messages or a
  // "!" command, agent.ts sessionOccupied, Stage 3.3a; its tools would lose their
  // folder), 409 subagents_in_worktree {count} while linked sessions of it work there (Stage 3.2h), 409
  // sessions_in_folder {count} / sessions_unread for any other session there (Stage 13.1d), 409 trash_in_folder {count,
  // title, project, more} for one in the trash that worked there (Stage 13.3a), 404 no_worktree, 409
  // project_unavailable. The folder goes (forced: uncommitted changes in it too) and
  // git prunes its record; (Stage 11.9t, D601) the branch piayn made for it goes when none of its commits is its own,
  // else it stays. The session works in the project root again, and a note says so.
  // (Stage 11.9p, D596) The repository's worktrees inside it go first, only when none has anything to lose: else 409
  // nested_worktrees {count, changes, env, unknown, locked} and nothing is removed; body {nested: "discard"} (Stage
  // 11.9t, D602, after the person saw that) removes them too, forced (anything else: 400 bad_worktree {reason: bad_nested}).
  // -> 200 {ok, branch, branchGone (its branch went too), nested (worktrees removed inside it), session (the list row)};
  // 500 worktree_remove_failed (nothing changed in the session).
  // What deleting the session would lose with its worktree (Stage 6.0k, D333): GET -> 200 {branch, loss}
  // (src/worktree-loss.ts worktreeLoss: its uncommitted changes, the env files git ignores; a part not known: null; a
  // folder already gone: loss.gone; Stage 11.9p, D596: loss.nested {count, changes, env, unknown, locked}, the worktrees
  // of the repository inside it — with something to lose the folder stays; Stage 13.1n: nested.made {the same}, the
  // ones the session's commands made, which its finish removes first, changes too: not in nested's own numbers); 404 no_worktree (none of its own: none, or a linked session's in its parent's), 409
  // project_unavailable. No lock: a look, not a change (git with no optional locks, in the project's folder or on its
  // SSH host). The worktree may still stay after a delete (a team member that stays works in it): this says what would go.
  sessionRoute("worktree", {}, async ({ req, len, conv, id, gone, smallJson }) => {
    if (req.method === "GET") {
      try {
        const wt = await sessionWorktree(agent, conv);
        if (!wt || wt.shared) throw refuse(WorktreeError, "no_worktree", "this session has no worktree", { status: 404 });
        const p = projects.resolveFor({ conversationId: conv.id, projectId: (await sessionProject(agent, conv)) || null });
        const b = backends.get(p);
        // (Stage 13.1n: its meta not read: refused, as a look that failed — not "it made none")
        const made = recordedPaths(b, !!p.host, await agent.harness.snapshot(SessionMeta, conv.id, context));
        const [loss, nested] = await Promise.all([worktreeLoss(b, wt.path, { copied: wt.copied, source: wt.source }), made.then((paths) => nestedLoss(b, p.path, wt.path, paths)).catch(() => ({ count: 0, changes: 0, env: 0, unknown: 1, locked: 0 }))]);
        return json(200, { branch: maskAll(wt.branch), loss: { ...loss, nested } });
      } catch (e) {
        if (e instanceof SessionGone) return gone();
        return codedError(e);
      }
    }
    // (Stage 11.9w, D605) the gone folder's banner: POST {action: "remake"} -> 200 {ok, branch, fresh (a new branch from
    // the project's HEAD: the old one was gone too), session}; 409 worktree_not_gone (its folder is there), 409
    // worktree_unavailable {reason: branch_checked_out}, 500 worktree_failed. {action: "detach"} -> Remove worktree's
    // answer (the folder gone: git's record pruned, the branch rule, the session in the root). Else 400 bad_worktree
    // {reason: bad_action}. Under the session lock; 404 no_worktree, 409 session_busy as DELETE.
    if (req.method === "POST") {
      if (len > 1024) return json(413, { error: "request too large" });
      const { body, error } = await smallJson(1024);
      if (error) return error;
      try {
        if (body?.action === "remake") {
          const r = await remakeSessionWorktree({ log, agent, projects, backends, quiet }, conv, id).catch((e) => {
            if (e instanceof WorktreeError || e instanceof SessionGone) throw e;
            log(`session ${id}: making its worktree again failed: ${maskAll(String(e?.message ?? e))}`);
            throw refuse(WorktreeError, "worktree_failed", String(e?.message ?? e), { status: 500 });
          });
          refresh(id);
          return json(200, { ok: true, branch: maskAll(r.branch), fresh: r.fresh, session: await sessionRow(agent, conv) });
        }
        if (body?.action === "detach") {
          const { wt, done } = await removeSessionWorktree({ log, agent, projects, backends }, conv, id);
          refresh(id);
          return json(200, { ok: true, branch: maskAll(wt.branch), branchGone: done.branch?.gone === true && done.branch.name === wt.branch, nested: done.nested.length, session: await sessionRow(agent, conv) });
        }
        throw refuse(WorktreeError, "bad_worktree", 'action must be "remake" or "detach"', { status: 400, params: { reason: "bad_action" } });
      } catch (e) {
        if (e instanceof SessionGone) return gone();
        return codedError(e);
      }
    }
    if (req.method !== "DELETE") return;
    if (len > 1024) return json(413, { error: "request too large" });
    // (Stage 11.9t, D602) body {nested: "discard"} (none: {}): the worktrees inside it go too, forced
    const { body, error } = await smallJson(1024);
    if (error) return error;
    try {
      if (body?.nested !== undefined && body.nested !== "discard") throw refuse(WorktreeError, "bad_worktree", 'nested must be "discard"', { status: 400, params: { reason: "bad_nested" } });
      const { wt, done } = await removeSessionWorktree({ log, agent, projects, backends }, conv, id, { discardNested: body?.nested === "discard" });
      return json(200, { ok: true, branch: maskAll(wt.branch), branchGone: done.branch?.gone === true && done.branch.name === wt.branch, nested: done.nested.length, session: await sessionRow(agent, conv) });
    } catch (e) {
      if (e instanceof SessionGone) return gone();
      return codedError(e);
    }
  });
}
