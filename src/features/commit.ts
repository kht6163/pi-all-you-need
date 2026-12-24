/**
 * The Changes view's commit (Stage 9.9e, D474-D476; the flow is src/commit.ts): GET / POST /api/sessions/<id>/commit,
 * registered by registerCommitRoutes with src/server.ts sessionRoute. No switch (a commit is the owner's, like a revert:
 * it changes only the folder's own repository and can be undone).
 * - GET -> 200 {ok, git, branch?, base?, head?, identity?: {name, email, from: repo | global}, hooks: [...], signing,
 *   unavailable?: not_git | detached | in_progress | subagent} (no write: the folder's git read).
 * - POST {action: "preview", paths: [{path, from?}]} -> 200 {preview: {head, branch, tree, files, stats, warnings,
 *   identity?, hooks}} (a temporary index only: also while the session works).
 * - POST {action: "commit", paths, message, head, tree, acks?, author?} -> 200 {ok, commit: {sha, short, branch, subject,
 *   files}, indexStale?}; POST {action: "undo", sha} -> 200 {ok, undone: {sha, branch}}. Both under the session lock,
 *   refused while the session works (409 session_busy) or another session working in the same folder does (409
 *   sessions_busy {busy, title, project, archived, more}: src/live-folders.ts namedWorkers; (Stage 13.2t) only its
 *   own subagents: 409 subagents_busy {busy}), as the revert
 *   (src/features/changes.ts); (Stage 13.2i) of any project (one opened in a session's worktree folder, and that session
 *   seen from it). An idle one holds nothing back (the folder stays), nor one that cannot be read (only logged). Each leaves a transcript entry (piayn.commit) whose
 *   model message tells the agent, and a log line with the peer's address; the commit is the session's LastCommitDoc
 *   (the one an undo may take back).
 * - Refusals {error, code, params?} (src/commit.ts CommitError, masked); git's words only in the log (masked). A
 *   session that works for another (a subagent, a team member) cannot commit (409 commit_unavailable {reason: subagent}).
 * The answers are maskDeep'd. Nothing here imports src/server.ts.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { context, getSession, SessionGone, SessionMeta, sessionOccupied, withSessionLock, type Agent } from "../agent.ts";
import { ChangesError } from "../changes.ts";
import { COMMIT_BODY_MAX, COMMIT_ENTRY_KIND, commitInfo, CommitError, commitNoteText, LastCommitDoc, makeCommit, previewCommit, undoCommit, undoNoteText, type CommitTarget, type LastCommit } from "../commit.ts";
import { liveFolders, namedWorkers, unreadText, workerText, workersIn } from "../live-folders.ts";
import { errLine, maskAll, maskDeep } from "../mask.ts";
import { POSIX_PATHS } from "../path-flavor.ts";
import type { ProjectStore } from "../projects.ts";
import { isJsonObject, Refusal, refusalReply, refuse } from "../refusal.ts";
import { SshError } from "../ssh/errors.ts";
import type { BranchFolder } from "./branches.ts";
import { gitMayHaveDied, goneMeanwhile } from "./changes.ts";
import type { CodedError, Json, Log, SessionRouteFn } from "./route.ts";

export type CommitRouteDeps = {
  sessionRoute: SessionRouteFn; json: Json; log: Log; agent: Agent; codedError: CodedError;
  projects: Pick<ProjectStore, "resolveFor" | "lookupFor">;
  /** src/server.ts folderOf / folderSessions (as the revert's). */
  folderOf: (conv: any) => Promise<BranchFolder>;
  folderSessions: (f: BranchFolder, except: string) => Promise<{ pids: string[]; sessions: any[] }>;
  /** $PIAYN_HOME/data: data/push.json (what piayn pushed; an undo of a pushed commit is refused). */
  dataDir: string;
};

const OID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/; // SHA-1 and SHA-256 repositories (SR1 S6)
/** The shas data/push.json records for project `pid` (read defensively: anything odd is left out). */
export function pushedShas(dataDir: string, pid: string): string[] {
  try {
    const j = JSON.parse(readFileSync(join(dataDir, "push.json"), "utf8"));
    const b = j?.projects?.[pid]?.branches;
    return Array.isArray(b) ? b.map((x: any) => x?.sha).filter((s: unknown): s is string => typeof s === "string" && OID.test(s)) : [];
  } catch { return []; }
}

/** A local project's owner's global git config files (the server's git reads none itself: GIT_CONFIG_GLOBAL=/dev/null). */
function globalFiles(f: BranchFolder): string[] {
  const r: any = f.runner;
  if (r.kind !== "local" || typeof r.homePath !== "string") return [];
  const xdg = typeof r.env?.XDG_CONFIG_HOME === "string" && r.env.XDG_CONFIG_HOME.startsWith("/") ? r.env.XDG_CONFIG_HOME : join(r.homePath, ".config");
  return [join(xdg, "git/config"), join(r.homePath, ".gitconfig")]; // git's order: the later wins
}
/**
 * The system git config a local project's owner's git reads (SR1 F1): GIT_CONFIG_SYSTEM as the server has it (it runs
 * as the owner; tests give a file of their own), else git's own (/etc/gitconfig). An SSH host's: the account's git's own.
 */
function systemFile(f: BranchFolder): string | undefined {
  const s = process.env.GIT_CONFIG_SYSTEM;
  return (f.runner as any).kind === "local" && typeof s === "string" && s.startsWith("/") && !/[\0\n]/.test(s) ? s : undefined;
}
const targetOf = (f: BranchFolder): CommitTarget => {
  const sys = systemFile(f);
  return { runner: f.runner, root: f.root, ...(f.worktree ? { cwd: f.cwd } : {}), globalFiles: globalFiles(f), ...(sys ? { systemFile: sys } : {}) };
};

export function registerCommitRoutes({ sessionRoute, json, log, agent, codedError, projects, folderOf, folderSessions, dataDir }: CommitRouteDeps): void {
  const isSub = async (conv: any) => !!((await agent.harness.snapshot(SessionMeta, conv.id, context).catch(() => undefined)) as any)?.parent;
  /** The transcript entry (and the agent's note) of a commit or an undo. */
  const note = async (conv: any, data: Record<string, unknown>, text: string) => {
    const at = Date.now();
    await conv.submit({ type: "write", entry: { kind: COMMIT_ENTRY_KIND, data: { ...data, at }, model: [{ role: "user", content: [{ type: "text", text }], timestamp: at }] } }, context);
  };
  const setLast = (conv: any, last: LastCommit | undefined) => conv.commit(async (tx: any) => { const d = await tx.doc(LastCommitDoc, conv.id); if (last) d.last = last; else delete d.last; }, context);

  /** 409 sessions_busy while another session works in the folder `f` (the head comment). */
  const refuseBusy = async (f: BranchFolder, cid: string, id: string) => {
    const live = await liveFolders(agent, projects), P = f.runner.path ?? POSIX_PATHS, at = { host: f.host, P, except: cid };
    if (live.unread.length) log(`session ${id}: commit: not every session's folder was read (${unreadText(live.unread)})`);
    // (the worktrees of sessions below it are checkouts of their own, as features/branches.ts rootSessions has it)
    const apart = new Set(workersIn(live, P.join(f.cwd, ".piayn", "worktrees"), at).ids);
    const convs = new Map<string, any>((await folderSessions(f, cid)).sessions.map((c) => [String(c.id), c]));
    for (const x of workersIn(live, f.cwd, at).ids) if (!apart.has(x) && !convs.has(x)) { const c = await getSession(agent, x); if (c) convs.set(x, c); }
    const busy: string[] = [];
    for (const [x, c] of convs) if (await sessionOccupied(c)) busy.push(x);
    if (!busy.length) return;
    const n = await namedWorkers(agent, projects, busy, undefined, cid);
    if (n.own) throw refuse(ChangesError, "subagents_busy", "this session's subagents are working in this folder: stop them first", { status: 409, params: { busy: busy.length } });
    const named = n.named ?? { title: `#${busy[0]}`, project: "?", archived: 0 as const, more: busy.length - 1 };
    throw refuse(ChangesError, "sessions_busy", `another session working in this folder is busy (${workerText(named)}): stop it first`, { status: 409, params: { busy: n.count || busy.length, ...named } });
  };

  sessionRoute("commit", {}, async ({ req, srv, len, smallJson, conv, id, gone }) => {
    if (req.method !== "GET" && req.method !== "POST") return undefined;
    const cid = String(conv.id);
    try {
      if (req.method === "GET") {
        const f = await folderOf(conv);
        const info = await commitInfo(targetOf(f), { worktree: f.worktree });
        return json(200, maskDeep({ ok: true, ...info, ...(await isSub(conv) ? { unavailable: "subagent" } : {}) }));
      }
      if (len > COMMIT_BODY_MAX) return json(413, { error: "request too large" });
      const { body, error } = await smallJson(COMMIT_BODY_MAX);
      if (error) return error;
      if (!isJsonObject(body) || !["preview", "commit", "undo"].includes(body.action)) return json(...refusalReply(refuse(Refusal, "bad_commit", "bad commit request", { status: 400 }), "none"));
      if (await isSub(conv)) throw refuse(CommitError, "commit_unavailable", "a session that works for another cannot commit", { status: 409, params: { reason: "subagent" } });
      if (body.action === "preview") return json(200, maskDeep({ preview: await previewCommit(targetOf(await folderOf(conv)), body) }));
      const peer = srv.requestIP(req)?.address ?? "?";
      const done = await withSessionLock(cid, async () => {
        if (await sessionOccupied(conv)) throw refuse(ChangesError, "session_busy", "the session is working: stop it first", { status: 409 });
        const f = await folderOf(conv);
        await refuseBusy(f, cid, id);
        if (body.action === "commit") {
          const c = await makeCommit(targetOf(f), body);
          await setLast(conv, { sha: c.sha, parent: c.parent, ref: c.ref, at: Date.now() });
          await note(conv, { event: "commit", sha: c.sha, branch: c.branch, subject: c.subject, files: c.files }, commitNoteText(c));
          log(`session ${id}: committed ${c.short} on ${maskAll(c.branch)} (${c.files} file${c.files === 1 ? "" : "s"}${c.indexStale ? ", index not matched" : ""}; peer ${peer})`);
          return { ok: true, commit: { sha: c.sha, short: c.short, branch: c.branch, subject: c.subject, files: c.files }, ...(c.indexStale ? { indexStale: true } : {}) };
        }
        const last = ((await agent.harness.snapshot(LastCommitDoc, conv.id, context).catch(() => undefined)) as any)?.last as LastCommit | undefined;
        const u = await undoCommit(targetOf(f), last, body.sha, pushedShas(dataDir, f.pid));
        await setLast(conv, undefined);
        await note(conv, { event: "undo", sha: u.sha, branch: u.branch, parent: u.parent }, undoNoteText(u));
        log(`session ${id}: undid commit ${u.sha.slice(0, 7)} on ${maskAll(u.branch)} (peer ${peer})`);
        return { ok: true, undone: { sha: u.sha, branch: u.branch } };
      });
      return json(200, maskDeep(done));
    } catch (e) {
      if (gitMayHaveDied(e)) { const meanwhile = await goneMeanwhile({ agent, projects, codedError }, conv, id, gone); if (meanwhile) return meanwhile; }
      if (e instanceof CommitError) return json(...refusalReply(e, "all"));
      if (e instanceof ChangesError) {
        // git's own words (paths, config values) only in the log (SR1 S1; design 06a §6.1f)
        if (e.code === "git_failed") { log(`session ${id}: commit: ${maskAll(e.message)}`); return json(...refusalReply(refuse(Refusal, "git_failed", "git failed (see the server log)", { status: 500 }), "none")); }
        return json(...refusalReply(e, "all"));
      }
      if (e instanceof SessionGone) return gone();
      if (e instanceof SshError) return json(...refusalReply(e));
      if ((e as any)?.status !== undefined) return codedError(e);
      log(`session ${id}: commit failed: ${errLine(e)}`);
      return json(...refusalReply(refuse(Refusal, "git_failed", "the commit failed (see the server log)", { status: 500 }), "none"));
    }
  });
}
