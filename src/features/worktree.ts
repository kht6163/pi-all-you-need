/**
 * Remove the session's worktree: its route (Stage 2.3b; moved out of src/server.ts in Stage 5.7s11, review R8 S9,
 * unchanged): DELETE /api/sessions/<id>/worktree, registered by registerWorktreeRoutes with src/server.ts sessionRoute
 * where the handler was. The worktree's state field stays in server.ts (its sessionState.register line). GET (Stage
 * 6.0k, D333): what deleting the session would lose with it (src/worktree-loss.ts), for the delete confirmation.
 */
import { detachWorktree, SessionGone, sessionOccupied, sessionProject, sessionRow, sessionWorktree, withSessionLock, worktreeSharers, type Agent } from "../agent.ts";
import type { Backends } from "../backend.ts";
import { maskAll } from "../mask.ts";
import type { ProjectStore } from "../projects.ts";
import { worktreeLoss } from "../worktree-loss.ts";
import { removeWorktree, WorktreeError } from "../worktrees.ts";
import type { CodedError, Json, Log, SessionRouteFn } from "./route.ts";

export type WorktreeRouteDeps = {
  sessionRoute: SessionRouteFn; json: Json; log: Log; agent: Agent; codedError: CodedError;
  projects: Pick<ProjectStore, "resolveFor">; backends: Pick<Backends, "get">;
};

/**
 * Removes session `conv`'s own worktree (DELETE below; the archived sessions' cleanup, Stage 6.0l): under its lock,
 * refused (WorktreeError) when it has none (404 no_worktree), works (409 session_busy) or its linked sessions work there
 * (409 subagents_in_worktree {count}); the folder goes, the branch stays, the session works in the project root again
 * (a note). 500 worktree_remove_failed: nothing changed in the session. Returns the worktree it had.
 */
export async function removeSessionWorktree({ log, agent, projects, backends }: Pick<WorktreeRouteDeps, "log" | "agent" | "projects" | "backends">, conv: any, id: string): Promise<{ path: string; branch: string }> {
  const wt = await withSessionLock(String(conv.id), async () => {
    const wt = await sessionWorktree(agent, conv);
    if (!wt || wt.shared) throw new WorktreeError(404, "no_worktree", "this session has no worktree"); // (shared: a linked session in its parent's, Stage 3.2h)
    if (await sessionOccupied(conv)) throw new WorktreeError(409, "session_busy", "the session is working: stop it first");
    // its linked sessions (subagents, Stage 3.2h; team members, 3.3g) working in it: their folder would go under them; moving them out would
    // take their locks while this one's is held. None can be spawned meanwhile: only this session's model spawns (not working).
    const kids = (await worktreeSharers(agent, String(conv.id), wt.path)).length;
    if (kids) throw new WorktreeError(409, "subagents_in_worktree", "linked sessions of this session work in its worktree: delete them first", { count: kids });
    const p = projects.resolveFor({ conversationId: conv.id, projectId: (await sessionProject(agent, conv)) || null });
    try { await removeWorktree(backends.get(p), p.path, wt); } catch (e: any) {
      log(`session ${id}: removing its worktree failed: ${maskAll(String(e?.message ?? e))}`);
      throw new WorktreeError(500, "worktree_remove_failed", String(e?.message ?? e));
    }
    await detachWorktree(conv, p.path, wt);
    return wt;
  });
  log(`session ${id}: worktree removed (branch ${maskAll(wt.branch)} kept)`);
  return wt;
}

export function registerWorktreeRoutes({ sessionRoute, json, log, agent, codedError, projects, backends }: WorktreeRouteDeps): void {
  // Remove the session's worktree (Stage 2.3b): DELETE, so the global checks apply (Origin, application/json); no
  // body. Under the session lock: refused while the session works (409 session_busy: an answer, queued messages or a
  // "!" command, agent.ts sessionOccupied, Stage 3.3a; its tools would lose their
  // folder), 409 subagents_in_worktree {count} while linked sessions of it work there (Stage 3.2h), 404 no_worktree, 409
  // project_unavailable. The folder goes (forced: uncommitted changes in it too) and
  // git prunes its record; the branch stays. The session works in the project root again, and a note says so.
  // -> 200 {ok, branch, session (the list row)}; 500 worktree_remove_failed (nothing changed in the session).
  // What deleting the session would lose with its worktree (Stage 6.0k, D333): GET -> 200 {branch, loss}
  // (src/worktree-loss.ts worktreeLoss: its uncommitted changes, the env files git ignores; a part not known: null; a
  // folder already gone: loss.gone); 404 no_worktree (none of its own: none, or a linked session's in its parent's), 409
  // project_unavailable. No lock: a look, not a change (git with no optional locks, in the project's sandbox or on its
  // SSH host). The worktree may still stay after a delete (a team member that stays works in it): this says what would go.
  sessionRoute("worktree", {}, async ({ req, len, conv, id, gone }) => {
    if (req.method === "GET") {
      try {
        const wt = await sessionWorktree(agent, conv);
        if (!wt || wt.shared) throw new WorktreeError(404, "no_worktree", "this session has no worktree");
        const p = projects.resolveFor({ conversationId: conv.id, projectId: (await sessionProject(agent, conv)) || null });
        return json(200, { branch: maskAll(wt.branch), loss: await worktreeLoss(backends.get(p), wt.path) });
      } catch (e) {
        if (e instanceof SessionGone) return gone();
        return codedError(e);
      }
    }
    if (req.method !== "DELETE") return;
    if (len > 1024) return json(413, { error: "request too large" });
    try {
      const wt = await removeSessionWorktree({ log, agent, projects, backends }, conv, id);
      return json(200, { ok: true, branch: maskAll(wt.branch), session: await sessionRow(agent, conv) });
    } catch (e) {
      if (e instanceof SessionGone) return gone();
      return codedError(e);
    }
  });
}
