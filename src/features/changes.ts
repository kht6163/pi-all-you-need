/**
 * The Changes view's route (Stage 2.5a, src/changes.ts; moved out of src/server.ts in Stage 5.7s12, review R8 S9,
 * unchanged): GET /api/sessions/<id>/changes, /changes/diff, POST /changes/revert, registered by registerChangesRoutes
 * with src/server.ts sessionRoute where the handler was.
 */
import { getSession, noteRevert, SessionGone, sessionEdits, sessionOccupied, sessionProject, sessionWorktree, withSessionLock, type Agent } from "../agent.ts";
import type { Backends, ProjectBackend } from "../backend.ts";
import { changesIn, ChangesError, diffOf, maskChanges, revertFile, type Changes, type ChangesTarget } from "../changes.ts";
import { refuseBusy } from "../live-folders.ts";
import { maskAll, maskAllClipped } from "../mask.ts";
import { ProjectError, type ProjectStore } from "../projects.ts";
import { refusalReply, refuse } from "../refusal.ts";
import type { EditsSeen } from "../session-folder.ts";
import { refuseOthers, type BranchFolder } from "./branches.ts";
import type { CodedError, Json, Log, SessionRouteFn } from "./route.ts";

/** Sessions whose edits are remembered between looks (registerChangesRoutes' editsSeen). */
const EDITS_KEEP = 64;

export type ChangesRouteDeps = {
  sessionRoute: SessionRouteFn; json: Json; log: Log; agent: Agent; codedError: CodedError;
  projects: Pick<ProjectStore, "resolveFor" | "lookupFor">; backends: Pick<Backends, "get">;
  /** An SSH host connected now (src/ssh/transport.ts live; false without the SSH feature): a run end's recount only then. */
  hostLive: (hostId: string) => boolean;
  /** src/server.ts folderOf: the session's folder (its worktree, else the project root) and its backend. */
  folderOf: (conv: any) => Promise<BranchFolder>;
  /** src/server.ts folderSessions (features/branches.ts folderSharing): the other sessions working in that folder. */
  folderSessions: (f: BranchFolder, except: string) => Promise<{ pids: string[]; sessions: any[] }>;
};

/**
 * (Stage 6.6v, D360) Whether a failure of the session folder's git (500 git_failed, or a command that could not run any
 * more) came from the session or its project going while it ran: removing a project (its sessions with it) kills its
 * commands in flight (src/project-runner.ts release), so a look under way ended "git status failed: " with no reason, a
 * 500 and a log line. The answer a request made after it gets: the session's 404 (`gone`), else the project's 409
 * project_unavailable {reason}; undefined when both are still there (the failure stands). The Changes view's routes and
 * the Files marks (src/features/files-tree.ts).
 */
export async function goneMeanwhile(d: { agent: Agent; projects: Pick<ProjectStore, "resolveFor">; codedError: CodedError }, conv: any, id: string, gone: () => Response): Promise<Response | undefined> {
  if (!(await getSession(d.agent, id))) return gone();
  try { d.projects.resolveFor({ conversationId: conv.id, projectId: (await sessionProject(d.agent, conv)) || null }); }
  catch (e) { if (e instanceof ProjectError) return d.codedError(e); throw e; }
  return undefined;
}
/** The failures goneMeanwhile looks behind: git_failed, or anything but a refusal of the request itself. */
export const gitMayHaveDied = (e: unknown): boolean => (e instanceof ChangesError ? e.code === "git_failed" : !(e instanceof ProjectError || e instanceof SessionGone || (e as any)?.status !== undefined));

/** (Stage 10.0e, D468) A look's changed lines [added, removed] (git's files; none without git): the sidebar row's +n −m. */
export const diffOfChanges = (c: Changes): [number, number] | undefined => {
  if (!c.git) return undefined;
  let a = 0, r = 0;
  for (const f of c.files) { a += f.added ?? 0; r += f.removed ?? 0; }
  return [a, r];
};

/**
 * (Stage 10.3x) A backend whose commands (run, batch) go on only while `live()`: each looks first, in the same turn as
 * the call's own wait for the host (no await between), so a host disconnected or gone meanwhile is never started again
 * by it — the call fails ssh_unreachable instead and the host's state stays as it is. What changesIn calls only.
 */
export function standingBackend(b: ProjectBackend, live: () => boolean): ProjectBackend {
  const down = () => Object.assign(new Error("ssh_unreachable: the host is not connected (not started for a recount)"), { code: "ssh_unreachable" });
  const gate = <F extends (...a: any[]) => Promise<any>>(f: F): F => ((...a: any[]) => (live() ? f(...a) : Promise.reject(down()))) as F;
  const batch = b.batch && Object.fromEntries(Object.entries(b.batch).map(([k, f]) => [k, typeof f === "function" ? gate((f as any).bind(b.batch)) : f]));
  return Object.assign(Object.create(b), { run: gate(b.run.bind(b)), ...(batch ? { batch } : {}) });
}

/**
 * (Stage 10.4x) One look at a session's changes: the answer, and its lines to `setDiff` (the sidebar row) only when no
 * command of the look threw. changesIn reads a git that could not run as "not a repository" (src/changes.ts repoOf), so
 * a look that could not reach the host would have dropped the row's lines (a run end's recount across a disconnect:
 * standingBackend refused it) — and with them the next run end's recount (only a session whose lines are known is
 * counted again). Such a look leaves the lines as they were, as a failed look does.
 */
export async function lookChanges(target: ChangesTarget, edits: Parameters<typeof changesIn>[1], setDiff: (d: [number, number] | undefined) => void): Promise<Changes> {
  let threw = false;
  const b = target.runner;
  const note = <F extends (...a: any[]) => Promise<any>>(f: F): F => ((...a: any[]) => {
    try { return f(...a).catch((e: unknown) => { threw = true; throw e; }); } catch (e) { threw = true; throw e; }
  }) as F;
  const batch = b.batch && Object.fromEntries(Object.entries(b.batch).map(([k, f]) => [k, typeof f === "function" ? note((f as any).bind(b.batch)) : f]));
  const runner: ProjectBackend = Object.assign(Object.create(b), { run: note(b.run.bind(b)), ...(batch ? { batch } : {}) });
  const c = maskChanges(await changesIn({ ...target, runner }, edits));
  if (!threw) setDiff(diffOfChanges(c));
  return c;
}

export function registerChangesRoutes({ sessionRoute, json, log, agent, codedError, projects, backends, hostLive, folderOf, folderSessions }: ChangesRouteDeps): void {
  const changesLooks = new Map<string, Promise<Changes>>(); // GET /api/sessions/:id/changes under way, by session
  // (Stage 11.4o) each session's edits as last read (sessionEdits goes on from there), the most recently used EDITS_KEEP
  const editsSeen = new Map<string, EditsSeen>();
  const editsOf = async (conv: any, id: string): Promise<EditsSeen["out"]> => {
    const now = await sessionEdits(conv, editsSeen.get(id));
    const kept = editsSeen.get(id);
    if (!kept || kept.lastId <= now.lastId) { editsSeen.delete(id); editsSeen.set(id, now); }
    if (editsSeen.size > EDITS_KEEP) editsSeen.delete(editsSeen.keys().next().value!);
    return now.out;
  };
  // One look per session at a time (a second request shares it); (Stage 10.0e) its lines go to the list rows
  // (agent.activity.setDiff: a `sessions` event when they changed). `quiet` (a run end's recount, no person asked):
  // an SSH project's host is used only while it is ready, never started (undefined: not looked at). (Stage 10.3x) A
  // recount that started the master of a host the owner had just disconnected, or that had gone down, failed it
  // unreachable with its backoff: the project's new sessions and every request on the host were refused until then.
  const lookFor = async (conv: any, id: string, quiet = false): Promise<Changes | undefined> => {
    let look = changesLooks.get(id);
    if (!look) {
      const p = projects.resolveFor({ conversationId: conv.id, projectId: (await sessionProject(agent, conv)) || null });
      if (quiet && p.host && !hostLive(p.host)) { log(`session ${id}: its changed lines not counted again (its host is not connected)`); return undefined; }
      const standing = quiet && !!p.host;
      const runner = standing ? standingBackend(backends.get(p), () => hostLive(p.host!)) : backends.get(p);
      const target = { runner, root: p.path, cwd: (await sessionWorktree(agent, conv))?.path };
      look = (async () => lookChanges(target, await editsOf(conv, id), (d) => agent.activity?.setDiff(id, d)))();
      if (!standing) changesLooks.set(id, look); // (a person's look never shares one that would not start the host)
      look.finally(() => { if (changesLooks.get(id) === look) changesLooks.delete(id); }).catch(() => {});
    }
    return look;
  };
  // (Stage 10.0e) A session whose lines are known is counted again when its run ends, so its row follows without a tab
  // asking (one look per run end; a session never looked at runs no git here). A failure keeps the lines it had.
  agent.activity?.onChange((e) => {
    for (const id of Object.keys(e.ended)) {
      if (!agent.activity.hasDiff(id)) continue;
      void getSession(agent, id).then((conv) => conv && lookFor(conv, id, true)).catch(() => {});
    }
  });
  // The Changes view (Stage 2.5a, src/changes.ts): the session folder's uncommitted changes (git through the project's
  // backend, in the session's folder: its worktree if any) and the files the agent edited in the session (its tool
  // calls; also outside git). GET /changes -> {git, noCommits?, files: [{path, from?, status: M|A|D|R|??, added?,
  // removed?, byPi, masked?}], more, piOnly: [{path, entryId, masked?}]} (paths display-masked; a masked one cannot be
  // asked for). One look at a time per session (a second request shares it). GET /changes/diff?path= -> {path,
  // status, diff, truncated} (git diff HEAD / --no-index for a new file, --no-ext-diff --no-textconv, at most
  // MAX_DIFF bytes, display-masked). POST /changes/revert {path} -> {ok, path, kind: restored | deleted}: under the
  // session lock, refused while the session works (409 session_busy; an answer, queued messages or a "!" command:
  // agent.ts sessionOccupied, Stage 3.3a) and while another session working in the same folder does (409 sessions_busy
  // {busy, title, project, archived, more}, only its own subagents: subagents_busy {busy} (Stage 13.3d, src/live-folders.ts
  // refuseBusy): the project root's sessions, or a worktree's owner and its linked sessions; features/branches.ts folderSharing);
  // (Stage 13.1d) in a worktree, 409 sessions_in_folder {count} / sessions_unread for any other session there (refuseOthers).
  // Only the caller's lock is held (nested session locks are branches.ts' withLocks' alone): another session can start
  // work right after the check, as it could right after the revert. A transcript note tells the agent.
  // 404 no_such_change (not a path git lists as changed), 409 not_revertible {reason}, 400 bad_path, 500 git_failed (Stage 6.6v,
  // D360: the session's 404 or the project's 409 project_unavailable when it went while git ran, goneMeanwhile).
  sessionRoute("changes", { sub: /^(?:diff|revert)$/ }, async ({ req, url, len, smallJson, conv, id, sub, gone }) => {
    if (!((req.method === "GET" && sub !== "revert") || (req.method === "POST" && sub === "revert"))) return;
    try {
      const p = projects.resolveFor({ conversationId: conv.id, projectId: (await sessionProject(agent, conv)) || null });
      const target = { runner: backends.get(p), root: p.path, cwd: (await sessionWorktree(agent, conv))?.path };
      if (sub === undefined) return json(200, await lookFor(conv, id));
      if (sub === "diff") {
        const d = await diffOf(target, url.searchParams.get("path"));
        const shown = maskAllClipped(d.diff);
        return json(200, { path: maskAll(d.path), status: d.status, diff: shown.text, truncated: d.truncated || shown.truncated });
      }
      if (len > 8192) return json(413, { error: "request too large" });
      const { body, error } = await smallJson(8192);
      if (error) return error;
      const path = (body as any)?.path;
      const kind = await withSessionLock(String(conv.id), async () => {
        if (await sessionOccupied(conv)) throw refuse(ChangesError, "session_busy", "the session is working: stop it first", { status: 409 });
        // One look at the folder for the check and the revert (a Remove worktree before the lock changes it).
        const f = await folderOf(conv);
        const busy: string[] = [];
        for (const c of (await folderSessions(f, String(conv.id))).sessions) if (await sessionOccupied(c)) busy.push(String(c.id));
        await refuseBusy(ChangesError, agent, projects, busy, String(conv.id));
        await refuseOthers(ChangesError, agent, projects, f, String(conv.id)); // (Stage 13.1d)
        const kind = await revertFile({ runner: f.runner, root: f.root, cwd: f.worktree ? f.cwd : undefined }, path);
        await noteRevert(conv, path, kind);
        return kind;
      });
      changesLooks.delete(id);
      log(`session ${id}: reverted ${maskAll(String(path))} (${kind})`);
      return json(200, { ok: true, path: maskAll(String(path)), kind });
    } catch (e) {
      if (gitMayHaveDied(e)) { const meanwhile = await goneMeanwhile({ agent, projects, codedError }, conv, id, gone); if (meanwhile) return meanwhile; }
      if (e instanceof ChangesError) {
        if (e.code === "git_failed") log(`session ${id}: changes: ${maskAll(e.message)}`);
        return json(...refusalReply(e, "message"));
      }
      if (e instanceof SessionGone) return gone();
      return codedError(e);
    }
  });
}
