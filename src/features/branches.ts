/**
 * The branch picker's session routes (Stage 3.1e, src/branches.ts; decisions D87), registered by registerBranchRoutes
 * with src/server.ts sessionRoute:
 * - GET /api/sessions/<id>/branches -> 200 {folder: "worktree" | "root", shared?, head?, upstream?, branches, more,
 *   changed}: the session folder's local branches (src/branches.ts listBranches; names and subjects display-masked, a
 *   name the mask changed comes with masked: true and cannot be picked). upstream {name, ahead, behind} (Stage 3.2c):
 *   the current branch's upstream and HEAD's distance from it, from local refs only (never a fetch); absent without one. folder "root": the session has no worktree and works in the
 *   project root, which `shared` other sessions work in too: the project's (none with a worktree) and those of any
 *   project whose folder is inside the root or holds it (projects may nest).
 * - POST /api/sessions/<id>/branches {name, create?} -> 200 {ok, changed, created, from, branch, notified, session?}:
 *   switches the folder to the branch `name`, or (create: true) to a new branch made from HEAD. Locks: the folder's
 *   first (one switch at a time per folder), then the session's and, for the project root, every other root session's,
 *   in sorted id order, held across the checks, the switch and every note. Refused while the session works (409
 *   session_busy) and, in the project root, while another session working there runs (409 sessions_busy {busy}); the
 *   rest of the refusals are src/branches.ts BranchError's. A switch writes a transcript note with a model message
 *   (agent.ts noteBranch) into the session and, for the project root, into every other session working there
 *   (`notified`), so each model's next request knows; the cached heads of every project involved go and every open
 *   stream reads its head again (headsChanged), so the branch pill follows in every tab. A worktree session's
 *   meta.worktree.branch follows (agent.ts setWorktreeBranch), and the answer carries its new list row (`session`).
 */
import { getSession, noteBranch, projectSessions, sessionRow, sessionWorking, sessionWorktree, SessionGone, setWorktreeBranch, withSessionLock, type Agent } from "../agent.ts";
import { BranchError, headLabel, listBranches, switchBranch } from "../branches.ts";
import { maskAll } from "../mask.ts";
import type { ProjectSandbox } from "../project-sandbox.ts";
import type { CodedError, Json, Log, SessionRouteFn } from "./route.ts";

/** A session's folder: its project (id, sandbox, root) and where it works (its worktree, else the root). */
export type BranchFolder = { pid: string; sb: ProjectSandbox; root: string; cwd: string; worktree: boolean };

export type BranchRouteDeps = {
  sessionRoute: SessionRouteFn; json: Json; log: Log; agent: Agent; codedError: CodedError;
  /** The session's folder (throws ProjectError 409 project_unavailable). */
  folderOf: (conv: any) => Promise<BranchFolder>;
  /** src/server.ts headsChanged: the project's cached heads go and every open stream reads its head again. */
  headsChanged: (pid: string) => void;
  /**
   * The other projects whose folder overlaps the project folder `root` (inside it, outside its session worktrees, or
   * holding it): a switch of `root` changes their files too.
   */
  sharedProjects: (pid: string, root: string) => string[];
};

/** The longest subject a branch row carries. */
const SUBJECT_MAX = 200;

export function registerBranchRoutes({ sessionRoute, json, log, agent, codedError, folderOf, headsChanged, sharedProjects }: BranchRouteDeps): void {
  /**
   * The other sessions that work in the project folder `f.root` (no worktree of their own), not deleted: the project's,
   * and those of every project whose folder is inside it or holds it (projects may nest: the switch changes their files
   * too); not those in a session worktree (<root>/.piayn/worktrees/<sid>, its own checkout).
   */
  const rootSessions = async (f: BranchFolder, except: string): Promise<{ pids: string[]; sessions: any[] }> => {
    const pids = [f.pid, ...sharedProjects(f.pid, f.root).filter((p) => p !== f.pid)];
    const sessions: any[] = [], seen = new Set([except]);
    for (const pid of pids) {
      for (const { id } of await projectSessions(agent, pid)) {
        if (seen.has(id)) continue;
        seen.add(id);
        const c = await getSession(agent, id);
        if (c && !(await sessionWorktree(agent, c))) sessions.push(c);
      }
    }
    return { pids, sessions };
  };
  // one switch at a time per folder (two sessions of the project root, or two tabs)
  const folderLocks = new Map<string, Promise<unknown>>();
  const oneAtATime = <T>(key: string, fn: () => Promise<T>): Promise<T> => {
    const prev = folderLocks.get(key) ?? Promise.resolve();
    const next = prev.catch(() => {}).then(fn);
    folderLocks.set(key, next);
    void next.finally(() => { if (folderLocks.get(key) === next) folderLocks.delete(key); }).catch(() => {});
    return next;
  };
  /** Runs fn holding every session lock of `ids`, taken one inside the other in sorted order (no lock-order deadlock). */
  const withLocks = <T>(ids: string[], fn: () => Promise<T>): Promise<T> => {
    const sorted = [...new Set(ids)].sort();
    const take = (i: number): Promise<T> => i === sorted.length ? fn() : withSessionLock(sorted[i]!, () => take(i + 1));
    return take(0);
  };
  const refusal = (e: unknown, gone: () => Response): Response => {
    if (e instanceof BranchError) return json(e.status, { error: maskAll(e.message), code: e.code, ...(e.params ? { params: e.params } : {}) });
    if (e instanceof SessionGone) return gone();
    return codedError(e);
  };

  sessionRoute("branches", {}, async ({ req, smallJson, conv, id, gone }) => {
    if (req.method === "GET") {
      try {
        const f = await folderOf(conv);
        const list = await listBranches(f.sb, f.root, f.cwd);
        const shared = f.worktree ? undefined : (await rootSessions(f, String(conv.id))).sessions.length;
        const head = !list.head ? {} : "branch" in list.head ? { head: { branch: maskAll(list.head.branch) } } : { head: { detached: maskAll(list.head.detached) } };
        const branches = list.branches.map((b) => {
          const name = maskAll(b.name);
          return { name, current: b.current, ...(b.at ? { at: b.at } : {}), ...(b.subject ? { subject: maskAll(b.subject).slice(0, SUBJECT_MAX) } : {}), ...(b.elsewhere ? { elsewhere: b.elsewhere } : {}), ...(name !== b.name ? { masked: true } : {}) };
        });
        const upstream = list.upstream ? { upstream: { name: maskAll(list.upstream.name), ahead: list.upstream.ahead, behind: list.upstream.behind } } : {};
        return json(200, { folder: f.worktree ? "worktree" : "root", ...(shared !== undefined ? { shared } : {}), ...head, ...upstream, branches, more: list.more, changed: list.changed });
      } catch (e) { return refusal(e, gone); }
    }
    if (req.method !== "POST") return;
    const { body, error } = await smallJson(4096);
    if (error) return error;
    if (body === null || typeof body !== "object" || Array.isArray(body)) return json(400, { error: "a JSON object is required", code: "bad_branch" });
    if (body.create !== undefined && typeof body.create !== "boolean") return json(400, { error: "create must be true or false", code: "bad_branch" });
    const sid = String(conv.id);
    /**
     * One try: the folder's lock (outermost: two switches of one folder never interleave, and nothing else takes it), then
     * the session locks, the caller's and (the project root) every other root session's, in sorted order. Everything
     * happens under them: the busy checks, the switch, the notes. So no message or scheduled task of a session working
     * there starts a run while the files change, and every session's notes come in the order of the switches. null: the
     * session's folder changed (its worktree came or went) before the locks were held; the caller tries again.
     */
    const attempt = async () => {
      const f0 = await folderOf(conv);
      return oneAtATime(f0.cwd, async () => {
        const shared = f0.worktree ? { pids: [f0.pid], sessions: [] as any[] } : await rootSessions(f0, sid);
        return withLocks([sid, ...shared.sessions.map((c) => String(c.id))], async () => {
          if (!(await getSession(agent, sid))) throw new SessionGone("no such session");
          const f = await folderOf(conv);
          if (f.cwd !== f0.cwd || f.worktree !== f0.worktree) return null;
          if (await sessionWorking(conv)) throw new BranchError(409, "session_busy", "the session is working: stop it first");
          const others: any[] = [];
          for (const c of shared.sessions) if (await getSession(agent, String(c.id))) others.push(c);
          let busy = 0;
          for (const c of others) if (await sessionWorking(c)) busy++;
          if (busy) throw new BranchError(409, "sessions_busy", "another session working in the project folder is running: stop it first", { busy });
          const r = await switchBranch(f.sb, f.root, f.cwd, { name: body.name, create: body.create === true });
          let notified = 0;
          if (r.changed) {
            for (const pid of shared.pids) headsChanged(pid);
            if (f.worktree) await setWorktreeBranch(conv, r.to); // its row and the Remove worktree texts name the branch it is on
            const note = { from: headLabel(r.from), to: r.to, created: r.created };
            await noteBranch(conv, note);
            for (const c of others) {
              try { await noteBranch(c, { ...note, by: sid }); notified++; } catch {}
            }
          }
          return { f, r, notified };
        });
      });
    };
    try {
      let done = await attempt();
      for (let i = 0; !done && i < 2; i++) done = await attempt();
      if (!done) throw new BranchError(409, "switch_failed", "the session's folder changed meanwhile: try again");
      const { f, r, notified } = done;
      if (r.changed) log(`session ${id}: ${r.created ? "made the branch" : "switched to the branch"} ${maskAll(r.to)} (from ${maskAll(headLabel(r.from)) || "none"}) in ${f.worktree ? "its worktree" : "the project folder"}${notified ? `; ${notified} other session(s) told` : ""}`);
      const row = f.worktree && r.changed ? { session: await sessionRow(agent, conv) } : {};
      return json(200, { ok: true, changed: r.changed, created: r.created, from: maskAll(headLabel(r.from)), branch: maskAll(r.to), notified, ...row });
    } catch (e) { return refusal(e, gone); }
  });
}
