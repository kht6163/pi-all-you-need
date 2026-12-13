/**
 * Remove the session's worktree: its route (Stage 2.3b; moved out of src/server.ts in Stage 5.7s11, review R8 S9,
 * unchanged): DELETE /api/sessions/<id>/worktree, registered by registerWorktreeRoutes with src/server.ts sessionRoute
 * where the handler was. The worktree's state field stays in server.ts (its sessionState.register line). GET (Stage
 * 6.0k, D333): what deleting the session would lose with it (src/worktree-loss.ts), for the delete confirmation.
 * sweepWorktreeClaims (Stage 6.9a, D368): at a server's start, what worktree makes that did not end left.
 * makeSessionWorktree (Stage 11.4m): a new session's, a fork's or a resend's own worktree, under its lock.
 */
import { attachWorktree, clearWorktreeClaim, deleteSession, deleteSessionLocked, detachWorktree, noteSetupCut, pendingWorktreeSessions, SessionGone, sessionOccupied, sessionProject, sessionRow, sessionWorktree, withSessionLock, worktreeSharers, type Agent } from "../agent.ts";
import type { Backends, ProjectBackend } from "../backend.ts";
import { errLine, maskAll } from "../mask.ts";
import type { Project, ProjectStore } from "../projects.ts";
import { worktreeLoss } from "../worktree-loss.ts";
import { branchText, madeBranch, nestedLoss } from "../worktree-life.ts";
import { nameBranch, setupEnv } from "../worktree-finish.ts";
import type { FullWorktreeSettings } from "../worktree-settings.ts";
import { createWorktree, discardWorktree, dropClaim, dropText, releaseClaim, removeWorktree, WorktreeError, type RemoveDone, type WorktreeCheck, type WorktreeMakeStep, type WorktreePlan } from "../worktrees.ts";
import type { CodedError, Json, Log, SessionRouteFn } from "./route.ts";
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
    if (m) await discardWorktree(b, root, m.worktree).then(() => releaseClaim(b, root, sid, m.worktree)).then(() => { dropped = true; }, () => {});
    await deleteSessionLocked(conv, { trash: false }).catch(() => {});
    if (dropped) await clearWorktreeClaim(conv, o.claim).catch(() => {});
    log(`session ${o.who}: no worktree (${maskAll(String(e?.message ?? e))}); the session was deleted`);
    if (e instanceof WorktreeError) throw e;
    throw refuse(WorktreeError, "worktree_failed", String(e?.message ?? e), { status: 500 });
  }
}

export type WorktreeRouteDeps = {
  sessionRoute: SessionRouteFn; json: Json; log: Log; agent: Agent; codedError: CodedError;
  projects: Pick<ProjectStore, "resolveFor">; backends: Pick<Backends, "get">;
};

/**
 * Removes session `conv`'s own worktree (DELETE below; the archived sessions' cleanup, Stage 6.0l): under its lock,
 * refused (WorktreeError) when it has none (404 no_worktree), works (409 session_busy) or its linked sessions work there
 * (409 subagents_in_worktree {count}); the folder goes, the session works in the project root again (a note). 409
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
    try { done = await removeWorktree(backends.get(p), p.path, { path: wt.path, ...(made ? { made } : {}) }, o); } catch (e: any) {
      log(`session ${id}: removing its worktree failed: ${maskAll(String(e?.message ?? e))}`);
      if (e instanceof WorktreeError && e.code === "nested_worktrees") throw e; // (Stage 11.9p, D596: 409, nothing removed)
      throw refuse(WorktreeError, "worktree_remove_failed", String(e?.message ?? e), { status: 500 });
    }
    await detachWorktree(conv, p.path, wt, { branchGone: done.branch?.gone === true && done.branch.name === wt.branch, nested: done.nested.length });
    return { wt, done };
  });
  log(`session ${id}: worktree removed (${branchText(out.wt.branch, out.done)}${out.done.nested.length ? `; ${out.done.nested.length} worktree(s) inside it removed${o.discardNested ? ", forced" : ""}` : ""})`);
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

export function registerWorktreeRoutes({ sessionRoute, json, log, agent, codedError, projects, backends }: WorktreeRouteDeps): void {
  // Remove the session's worktree (Stage 2.3b): DELETE, so the global checks apply (Origin, application/json); no
  // body. Under the session lock: refused while the session works (409 session_busy: an answer, queued messages or a
  // "!" command, agent.ts sessionOccupied, Stage 3.3a; its tools would lose their
  // folder), 409 subagents_in_worktree {count} while linked sessions of it work there (Stage 3.2h), 404 no_worktree, 409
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
  // of the repository inside it — with something to lose the folder stays); 404 no_worktree (none of its own: none, or a linked session's in its parent's), 409
  // project_unavailable. No lock: a look, not a change (git with no optional locks, in the project's folder or on its
  // SSH host). The worktree may still stay after a delete (a team member that stays works in it): this says what would go.
  sessionRoute("worktree", {}, async ({ req, len, conv, id, gone, smallJson }) => {
    if (req.method === "GET") {
      try {
        const wt = await sessionWorktree(agent, conv);
        if (!wt || wt.shared) throw refuse(WorktreeError, "no_worktree", "this session has no worktree", { status: 404 });
        const p = projects.resolveFor({ conversationId: conv.id, projectId: (await sessionProject(agent, conv)) || null });
        const b = backends.get(p);
        const [loss, nested] = await Promise.all([worktreeLoss(b, wt.path, { copied: wt.copied, source: wt.source }), nestedLoss(b, p.path, wt.path).catch(() => ({ count: 0, changes: 0, env: 0, unknown: 1, locked: 0 }))]);
        return json(200, { branch: maskAll(wt.branch), loss: { ...loss, nested } });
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
