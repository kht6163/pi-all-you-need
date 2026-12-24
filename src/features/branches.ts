/**
 * The branch picker's session routes (Stage 3.1e, src/branches.ts; decisions D87), registered by registerBranchRoutes
 * with src/server.ts sessionRoute:
 * - GET /api/sessions/<id>/branches -> 200 {folder: "worktree" | "root", shared?, head?, upstream?, branches, more,
 *   changed}: the session folder's local branches (src/branches.ts listBranches; names and subjects display-masked, a
 *   name the mask changed comes with masked: true and cannot be picked). upstream {name, ahead, behind} (Stage 3.2c):
 *   the current branch's upstream and HEAD's distance from it, from local refs only (never a fetch); absent without one. folder "root": the session has no worktree and works in the
 *   project root, which `shared` other sessions work in too: the project's (none with a worktree) and those of any
 *   project whose folder is inside the root or holds it (projects may nest). folder "worktree": `shared` only when other
 *   sessions work in it too (Stage 3.2i: a worktree's owner and the subagents working in it, D94; from either side).
 * - POST /api/sessions/<id>/branches {name, create?} -> 200 {ok, changed, created, from, branch, notified, session?, owner?,
 *   sharers?}:
 *   switches the folder to the branch `name`, or (create: true) to a new branch made from HEAD. Locks: the folder's
 *   first (one switch at a time per folder), then the session's and every other session's working in that folder (the
 *   project root's; a worktree's owner and its subagents there), in numeric id order, held across the checks, the switch
 *   and every note. Refused while the session works (409 session_busy) and while another session working in that folder
 *   runs (409 sessions_busy {busy, title, project, archived, more}; (Stage 13.3d) only its own subagents: subagents_busy
 *   {busy}; src/live-folders.ts refuseBusy), and in a worktree while a session of another project works there, idle too (Stage
 *   13.1d: 409 sessions_in_folder {count}, sessions_unread; refuseOthers); "works" is agent.ts sessionOccupied (Stage 3.3a): an answer running, messages
 *   waiting or a send gate's own work, a "!" command (Stage 3.2i); the rest of the refusals are src/branches.ts BranchError's. A switch writes a
 *   transcript note with a model message (agent.ts noteBranch) into the session and into every other session working
 *   there (`notified`), so each model's next request knows; the cached heads of every project involved go and every open
 *   stream reads its head again (headsChanged), so the branch pill follows in every tab. In a worktree, its owner's
 *   meta.worktree.branch follows (agent.ts setWorktreeBranch; a subagent's switch too, since the owner's meta holds it),
 *   and the answer carries the session's new list row (`session`, its worktree filled in for a subagent, whose own meta
 *   has none) and, for a subagent's switch, its owner's (`owner`), so the UI names the new branch in both; `sharers` (Stage
 *   3.3e) lists every other session working in that worktree as {id, worktree} (the open tabs' cached worktrees follow).
 * - (Stage 11.1n, D572) GET's `remote` [{name "<remote>/<branch>", remote, branch, at?, subject?, masked?}] and
 *   `remoteMore`: the remote-tracking branches with no local branch of their name (newest first). POST {track:
 *   "<remote>/<branch>"} (without name and create) makes that local branch tracking it and switches to it, under the
 *   same locks, refusals and notes (the note says a switch: the files are the branch's).
 * - (Stage 11.1n, D572) POST /api/sessions/<id>/branches/fetch -> 200 {ok, remotes, skipped?}: src/branches.ts
 *   fetchFolder in the session's folder (git fetch of every remote, refs/remotes only); one at a time per repository
 *   (409 fetch_running), allowed while sessions work there (no lock: HEAD, the local branches and the files stay);
 *   409 fetch_no_remote, 502 fetch_failed / fetch_auth / fetch_timeout {remote, line}.
 */
import { getSession, noteBranch, projectSessions, sessionOccupied, sessionRow, sessionWorktree, SessionGone, setWorktreeBranch, withSessionLock, worktreeField, worktreeSharers, type Agent } from "../agent.ts";
import { BranchError, fetchFolder, headLabel, listBranches, switchBranch } from "../branches.ts";
import { refuseBusy, refuseOthersIn } from "../live-folders.ts";
import { maskAll, maskClip } from "../mask.ts";
import type { ProjectStore } from "../projects.ts";
import type { ProjectBackend } from "../backend.ts";
import type { CodedError, Json, Log, SessionRouteFn } from "./route.ts";
import { isJsonObject, OBJECT_REQUIRED, Refusal, refusalReply, refuse } from "../refusal.ts";

/** A session's folder: its project (id, backend, root) and where it works (its worktree, else the root). */
export type BranchFolder = {
  pid: string; runner: ProjectBackend; root: string; cwd: string; worktree: boolean;
  /** Its project's SSH host (none: this computer). */
  host?: string;
  /** A worktree the session shares (a subagent in its parent's, Stage 3.2h): the session that owns it. */
  owner?: string;
};

export type BranchRouteDeps = {
  sessionRoute: SessionRouteFn; json: Json; log: Log; agent: Agent; codedError: CodedError;
  projects: Pick<ProjectStore, "resolveFor" | "lookupFor">;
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

/**
 * The other sessions working in a session's folder (Stage 3.2i; exported for Changes revert, Stage 3.3a): `sharing(f,
 * except)` gives the project ids involved and the sessions, but `except`, that work in `f` (the project root's, or a
 * worktree's owner and its subagents there). Every check that must not change a folder under another session's work
 * asks it (a branch switch, a revert).
 */
export function folderSharing(agent: Agent, sharedProjects: BranchRouteDeps["sharedProjects"]): (f: BranchFolder, except: string) => Promise<{ pids: string[]; sessions: any[] }> {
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
  /**
   * The other sessions that work in the worktree `f.cwd` (Stage 3.2i, D94): its owner (the session itself, or the parent
   * of a linked session sharing it) and the owner's live linked sessions working there (agent.ts worktreeSharers), but
   * `except`. A switch from any of them changes the folder for all, so it is the same as the owner's.
   */
  const worktreeSessions = async (f: BranchFolder, except: string): Promise<{ pids: string[]; sessions: any[] }> => {
    const owner = f.owner ?? except, sessions: any[] = [];
    if (owner !== except) { const o = await getSession(agent, owner); if (o) sessions.push(o); }
    for (const c of await worktreeSharers(agent, owner, f.cwd)) if (String(c.id) !== except) sessions.push(c);
    return { pids: [f.pid], sessions };
  };
  return (f, except) => f.worktree ? worktreeSessions(f, except) : rootSessions(f, except);
}

/**
 * (Stage 13.1d) In a worktree: refused (src/live-folders.ts refuseOthersIn) while a session outside the owner and its
 * linked ones works there (folderSharing's worktreeSessions knows only those): one a person opened in that folder as
 * another project. The project root's other sessions are folderSharing's.
 */
export async function refuseOthers(Cls: typeof Refusal, agent: Agent, projects: Pick<ProjectStore, "resolveFor" | "lookupFor">, f: BranchFolder, sid: string): Promise<void> {
  if (f.worktree) await refuseOthersIn(Cls, agent, projects, f.cwd, f.owner ?? sid, { host: f.host, P: f.runner.path });
}

export function registerBranchRoutes({ sessionRoute, json, log, agent, codedError, projects, folderOf, headsChanged, sharedProjects }: BranchRouteDeps): void {
  const sharing = folderSharing(agent, sharedProjects);
  // one switch at a time per folder (two sessions of the project root, or two tabs)
  const folderLocks = new Map<string, Promise<unknown>>();
  const oneAtATime = <T>(key: string, fn: () => Promise<T>): Promise<T> => {
    const prev = folderLocks.get(key) ?? Promise.resolve();
    const next = prev.catch(() => {}).then(fn);
    folderLocks.set(key, next);
    void next.finally(() => { if (folderLocks.get(key) === next) folderLocks.delete(key); }).catch(() => {});
    return next;
  };
  /**
   * Runs fn holding every session lock of `ids`, taken one inside the other in numeric id order (no lock-order deadlock:
   * ids are 1-15 digit decimals; any one total order would do, as this is the only place that nests session locks).
   */
  const withLocks = <T>(ids: string[], fn: () => Promise<T>): Promise<T> => {
    const sorted = [...new Set(ids)].sort((a, b) => Number(a) - Number(b));
    const take = (i: number): Promise<T> => i === sorted.length ? fn() : withSessionLock(sorted[i]!, () => take(i + 1));
    return take(0);
  };
  const refusal = (e: unknown, gone: () => Response): Response => {
    if (e instanceof BranchError) return json(...refusalReply(e, "message"));
    if (e instanceof SessionGone) return gone();
    return codedError(e);
  };

  sessionRoute("branches", { sub: /^fetch$/ }, async ({ req, smallJson, conv, id, gone, sub }) => {
    if (sub === "fetch") {
      // (Stage 11.1n, D572) Fetch: refs/remotes only, so no lock and no busy check (see fetchFolder)
      if (req.method !== "POST") return;
      try {
        const f = await folderOf(conv);
        const r = await fetchFolder(`${f.pid}\0${f.root}`, f.runner, f.cwd);
        log(`session ${id}: fetched ${r.remotes.length} remote(s) in ${f.worktree ? "its worktree" : "the project folder"}${r.skipped ? ` (${r.skipped} more left out)` : ""}`);
        return json(200, { ok: true, remotes: r.remotes.map((x) => maskAll(x)), ...(r.skipped ? { skipped: r.skipped } : {}) });
      } catch (e) {
        if (e instanceof BranchError) { log(`session ${id}: fetch refused: ${e.code}`); return json(...refusalReply(e, "all")); }
        return refusal(e, gone);
      }
    }
    if (req.method === "GET") {
      try {
        const f = await folderOf(conv);
        const list = await listBranches(f.runner, f.root, f.cwd);
        const n = (await sharing(f, String(conv.id))).sessions.length;
        const shared = f.worktree && !n ? undefined : n;
        const head = !list.head ? {} : "branch" in list.head ? { head: { branch: maskAll(list.head.branch) } } : { head: { detached: maskAll(list.head.detached) } };
        const branches = list.branches.map((b) => {
          const name = maskAll(b.name);
          return { name, current: b.current, ...(b.at ? { at: b.at } : {}), ...(b.subject ? { subject: maskClip(b.subject, SUBJECT_MAX) } : {}), ...(b.elsewhere ? { elsewhere: b.elsewhere } : {}), ...(name !== b.name ? { masked: true } : {}) };
        });
        const upstream = list.upstream ? { upstream: { name: maskAll(list.upstream.name), ahead: list.upstream.ahead, behind: list.upstream.behind } } : {};
        const remote = list.remote.map((b) => {
          const name = maskAll(b.name);
          return { name, remote: maskAll(b.remote), branch: maskAll(b.branch), ...(b.at ? { at: b.at } : {}), ...(b.subject ? { subject: maskClip(b.subject, SUBJECT_MAX) } : {}), ...(name !== b.name ? { masked: true } : {}) };
        });
        return json(200, { folder: f.worktree ? "worktree" : "root", ...(shared !== undefined ? { shared } : {}), ...head, ...upstream, branches, more: list.more, changed: list.changed, remote, remoteMore: list.remoteMore });
      } catch (e) { return refusal(e, gone); }
    }
    if (req.method !== "POST") return;
    const { body, error } = await smallJson(4096);
    if (error) return error;
    if (!isJsonObject(body)) return json(...refusalReply(refuse(Refusal, "bad_branch", OBJECT_REQUIRED, { status: 400 }), "none"));
    if (body.create !== undefined && typeof body.create !== "boolean") return json(...refusalReply(refuse(Refusal, "bad_branch", "create must be true or false", { status: 400 }), "none"));
    if (body.track !== undefined && (body.name !== undefined || body.create !== undefined)) return json(...refusalReply(refuse(Refusal, "bad_branch", "track goes without name and create", { status: 400 }), "none"));
    const sid = String(conv.id);
    /**
     * One try: the folder's lock (outermost: two switches of one folder never interleave, and nothing else takes it), then
     * the session locks, the caller's and every other session's working in the folder (the project root's, or the
     * worktree's owner and subagents: a subagent's switch is its owner's), in numeric id order. Everything
     * happens under them: the busy checks, the switch, the notes. So no message or scheduled task of a session working
     * there starts a run while the files change, and every session's notes come in the order of the switches. null: the
     * session's folder changed (its worktree came or went), or another session came to work in it, before the locks
     * were held; the caller tries again.
     */
    const attempt = async () => {
      const f0 = await folderOf(conv);
      return oneAtATime(f0.cwd, async () => {
        const shared = await sharing(f0, sid);
        const locked = new Set([sid, ...shared.sessions.map((c) => String(c.id))]);
        return withLocks([...locked], async () => {
          if (!(await getSession(agent, sid))) throw new SessionGone("no such session");
          const f = await folderOf(conv);
          if (f.cwd !== f0.cwd || f.worktree !== f0.worktree || f.owner !== f0.owner) return null;
          // a session that came to work there before the locks were held (a new one, a subagent spawned): try again
          if ((await sharing(f, sid)).sessions.some((c) => !locked.has(String(c.id)))) return null;
          if (await sessionOccupied(conv)) throw refuse(BranchError, "session_busy", "the session is working: stop it first", { status: 409 });
          const others: any[] = [];
          for (const c of shared.sessions) if (await getSession(agent, String(c.id))) others.push(c);
          const busy: string[] = [];
          for (const c of others) if (await sessionOccupied(c)) busy.push(String(c.id));
          await refuseBusy(BranchError, agent, projects, busy, sid);
          await refuseOthers(BranchError, agent, projects, f, sid);
          const r = await switchBranch(f.runner, f.root, f.cwd, body.track !== undefined ? { track: body.track } : { name: body.name, create: body.create === true });
          let notified = 0, owner: any;
          if (r.changed) {
            for (const pid of shared.pids) headsChanged(pid);
            // the owner's row and Remove worktree texts name the branch its worktree is on (its lock is held: it is the
            // caller or one of `others`; none when the owner is gone)
            owner = !f.worktree ? undefined : f.owner === undefined ? conv : others.find((c) => String(c.id) === f.owner);
            if (owner) await setWorktreeBranch(owner, r.to);
            // (a remote branch picked: made, but the files are its, so the note says a switch)
            const note = { from: headLabel(r.from), to: r.to, created: r.created && r.track === undefined };
            await noteBranch(conv, note);
            for (const c of others) {
              try { await noteBranch(c, { ...note, by: sid }); notified++; } catch {}
            }
          }
          return { f, r, notified, owner, others };
        });
      });
    };
    try {
      let done = await attempt();
      for (let i = 0; !done && i < 2; i++) done = await attempt();
      if (!done) throw refuse(BranchError, "switch_failed", "the session's folder, or the sessions working in it, changed meanwhile: try again", { status: 409 });
      const { f, r, notified, owner, others } = done;
      if (r.changed) log(`session ${id}: ${r.track !== undefined ? `made the branch tracking ${maskAll(r.track)} and switched to it:` : r.created ? "made the branch" : "switched to the branch"} ${maskAll(r.to)} (from ${maskAll(headLabel(r.from)) || "none"}) in ${f.worktree ? "its worktree" : "the project folder"}${notified ? `; ${notified} other session(s) told` : ""}`);
      // the rows name the branch the worktree is on now: the session's (a subagent's own meta has no worktree: its
      // shared one, as /state shows it) and, for a subagent's switch, its owner's; `sharers` (Stage 3.3e): every other
      // session working there, with that worktree, so a tab that knows one of them by id names the new branch too
      const row = !(f.worktree && r.changed) ? {} : {
        session: { ...await sessionRow(agent, conv), ...worktreeField({ worktree: await sessionWorktree(agent, conv) }) },
        ...(owner && owner !== conv ? { owner: await sessionRow(agent, owner) } : {}),
        sharers: (await Promise.all(others.map(async (c) => ({ id: String(c.id), ...worktreeField({ worktree: await sessionWorktree(agent, c) }) })))).filter((x) => x.worktree),
      };
      return json(200, { ok: true, changed: r.changed, created: r.created, from: maskAll(headLabel(r.from)), branch: maskAll(r.to), notified, ...row });
    } catch (e) { return refusal(e, gone); }
  });
}
