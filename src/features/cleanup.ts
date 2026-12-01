/**
 * Deleting sessions and what goes with their worktrees: /api/cleanup.
 * - What deleting sessions would lose with their worktrees, added up (Stage 6.0k, D333): GET /api/cleanup/worktrees
 *   ?project=<id> for a project delete's confirmation (every session of the project goes, src/server.ts purgeSessions).
 * - The archived sessions' cleanup (Stage 6.0l, D334; after pi-pocket (MIT) 0.30.0 #367 8b5f6197, 87252bef): GET
 *   /api/cleanup?days= picks the archived sessions not used for that many days (0: any), the oldest first, at most
 *   CLEANUP_MAX, each with its worktree's look and size; POST /api/cleanup {ids, mode} removes their worktrees only
 *   (features/worktree.ts removeSessionWorktree, as Remove worktree) or deletes the sessions (src/server.ts deleteWhole,
 *   as Delete: the worktree goes, the branch and the uploads stay).
 * Each look is src/worktree-loss.ts (worktreeLoss, folderBytes) through the project's backend (git and du in its
 * folder on this computer, or on its SSH host): the server reads none of the worktrees' files itself.
 * - The old per-project HOME folders (Stage 6.5o, D354): $PIAYN_HOME/homes/<project id>, each project's HOME while the
 *   sandbox gave it one (before Stage 6.4a; 6.4f kept them for the owner to look at). GET /api/cleanup/homes says how
 *   many and their size, POST /api/cleanup/homes deletes them (Settings > Projects' cleanup card, after a confirmation).
 *   src/old-homes.ts reads and deletes them (only real folders named like a project id; never homes/archify-<id> or
 *   homes/design-<id>, a link, or homes/ itself when it is a link): this module reads no file itself.
 */
import { context, getSession, projectSessions, SessionGone, SessionMeta, sessionOccupied, sessionProject, sessionWorktree, type Agent } from "../agent.ts";
import type { Backends } from "../backend.ts";
import { NUM_ID } from "../ids.ts";
import { hiddenLink } from "../links.ts";
import { maskAll } from "../mask.ts";
import { deleteOldHomes, oldHomesView } from "../old-homes.ts";
import { PROJECT_ID, ProjectError, type ProjectStore } from "../projects.ts";
import { addLosses, folderBytes, lossesWithin, worktreeLoss, type WorktreeLoss } from "../worktree-loss.ts";
import { WorktreeError } from "../worktrees.ts";
import type { CodedError, Json, Log, RouteFn } from "./route.ts";
import { removeSessionWorktree } from "./worktree.ts";

/** A look at several worktrees: at most this many at once, and none started after LOOK_BUDGET_MS (those: not known). */
export const LOOK_PARALLEL = 3;
export const LOOK_BUDGET_MS = 6_000;
/** The cleanup's plan looks longer (each worktree's size too): none started after this. */
export const PLAN_BUDGET_MS = 15_000;
/** The archived sessions one plan names and one run takes, at most (the oldest first). */
export const CLEANUP_MAX = 500;
/** The ages the plan takes (days not used; 0: any). */
export const CLEANUP_DAYS = [0, 7, 30, 90] as const;
const DAY_MS = 24 * 60 * 60 * 1000;


export type CleanupRouteDeps = {
  route: RouteFn; json: Json; log: Log; codedError: CodedError; agent: Agent;
  projects: Pick<ProjectStore, "get" | "resolveFor">; backends: Pick<Backends, "get">;
  /** src/server.ts deleteWhole: a session's delete as POST /api/sessions/:id/delete does it (its worktree goes too). */
  deleteWhole: (conv: any, id: string) => Promise<void>;
  /** $PIAYN_HOME/homes (Stage 6.5o): its old per-project HOME folders. */
  homesDir: string;
};

/** An archived session the cleanup may take: its row and its own worktree's path (a linked session's in its parent's is not its own). */
type Archived = { id: string; title: string; projectId: string; updatedAt: number; worktree?: { path: string; branch: string } };

/**
 * Every archived session (not deleted, not a subagent's conversation, not PiP's) last used before `before`, the oldest
 * first: one scan of every conversation, with no cap (as projectSessions: deletes are tombstones).
 */
async function archivedSessions(agent: Agent, before: number): Promise<Archived[]> {
  const out: Archived[] = [];
  let cursor: any;
  for (;;) {
    const c0 = cursor;
    const page: any = await agent.harness.commit((tx: any) => tx.scanConversations({ order: "descending" }, 200, c0), context);
    for (const c of page.items as any[]) {
      if (c.owner) continue;
      const m: any = await agent.harness.snapshot(SessionMeta, c.id, context);
      if (!m?.createdAt || m.deletedAt || !m.archivedAt || m.pip || hiddenLink(m.parent)) continue;
      const updatedAt = Number(m.updatedAt) || 0;
      if (updatedAt > before) continue;
      const w = m.worktree;
      out.push({ id: String(c.id), title: maskAll(m.title || "") || "(untitled)", projectId: agent.projectOf(m), updatedAt, ...(w && typeof w.path === "string" && typeof w.branch === "string" ? { worktree: { path: w.path, branch: w.branch } } : {}) });
    }
    if (!page.next) break;
    cursor = page.next;
  }
  return out.sort((a, b) => a.updatedAt - b.updatedAt || Number(a.id) - Number(b.id));
}

export function registerCleanupRoutes({ route, json, log, codedError, agent, projects, backends, deleteWhole, homesDir }: CleanupRouteDeps): void {
  /** The worktrees of these sessions' own (a linked session's in its parent's is the parent's), each looked at. */
  const losses = async (ids: readonly string[]): Promise<(WorktreeLoss | undefined)[]> => {
    const jobs: (() => Promise<WorktreeLoss>)[] = [];
    for (const id of ids) {
      const conv = await getSession(agent, id);
      const wt = conv ? await sessionWorktree(agent, conv) : undefined;
      if (!conv || !wt || wt.shared) continue;
      jobs.push(async () => {
        const p = projects.resolveFor({ conversationId: conv.id, projectId: (await sessionProject(agent, conv)) || null });
        return worktreeLoss(backends.get(p), wt.path);
      });
    }
    return lossesWithin(jobs, { budgetMs: LOOK_BUDGET_MS, parallel: LOOK_PARALLEL });
  };
  /** The plan: the archived sessions `days` old or older, each worktree's look and size (not known: null), added up. */
  const plan = async (days: number) => {
    const all = await archivedSessions(agent, days ? Date.now() - days * DAY_MS : Infinity);
    const picked = all.slice(0, CLEANUP_MAX);
    const withWt = picked.filter((s) => s.worktree);
    const looked = await lossesWithin(withWt.map((s) => async () => {
      const p = projects.resolveFor({ conversationId: s.id, projectId: s.projectId || null });
      const b = backends.get(p);
      const [loss, bytes] = await Promise.all([worktreeLoss(b, s.worktree!.path), folderBytes(b, s.worktree!.path)]);
      return { loss, bytes };
    }), { budgetMs: PLAN_BUDGET_MS, parallel: LOOK_PARALLEL });
    const of = new Map(withWt.map((s, i) => [s.id, looked[i]]));
    const sessions = picked.map((s) => {
      if (!s.worktree) return { id: s.id, title: s.title, projectId: s.projectId, updatedAt: s.updatedAt };
      const l = of.get(s.id);
      return { id: s.id, title: s.title, projectId: s.projectId, updatedAt: s.updatedAt, worktree: { branch: maskAll(s.worktree.branch), bytes: l?.bytes ?? null, loss: l?.loss ?? null } };
    });
    const totals = {
      sessions: sessions.length,
      ...addLosses(withWt.map((s) => of.get(s.id)?.loss)),
      bytes: sessions.reduce((n, s) => n + (s.worktree?.bytes ?? 0), 0),
      bytesUnknown: sessions.filter((s) => s.worktree && s.worktree.bytes === null && !s.worktree.loss?.gone).length,
    };
    return { days, sessions, more: all.length > picked.length, totals };
  };
  /** Why a session of a run stays (its id's outcome), from what the removal threw. */
  const why = (e: unknown): string => {
    if (e instanceof SessionGone) return "gone";
    if (e instanceof WorktreeError) return e.code === "session_busy" ? "busy" : e.code === "subagents_in_worktree" ? "in_use" : e.code === "no_worktree" ? "no_worktree" : "failed";
    if (e instanceof ProjectError) return "project_unavailable";
    return "failed";
  };
  /** One archived session of a run: its worktree removed, or the session deleted; throws why it stays. */
  const take = async (id: string, mode: "worktrees" | "sessions"): Promise<void> => {
    const conv = await getSession(agent, id);
    const m: any = conv ? await agent.harness.snapshot(SessionMeta, conv.id, context) : undefined;
    if (!conv || !m?.createdAt || m.deletedAt) throw new SessionGone("no such session");
    if (!m.archivedAt || m.pip || hiddenLink(m.parent)) throw Object.assign(new Error("not archived"), { stays: "not_archived" });
    if (mode === "worktrees") { await removeSessionWorktree({ log, agent, projects, backends }, conv, id); return; }
    if (await sessionOccupied(conv)) throw new WorktreeError(409, "session_busy", "the session is working");
    await deleteWhole(conv, id);
  };
  route("/api/cleanup", { tree: true }, async ({ req, url, smallJson, peer }) => {
    try {
      // (Stage 6.5o) GET /api/cleanup/homes -> {folders, bytes|null}: homes/'s old per-project HOME folders, their size
      // (null: not known within HOMES_COUNT_MAX entries / HOMES_COUNT_MS); POST /api/cleanup/homes {} deletes each that is
      // still a real folder -> {removed, failed}. A person's request: Origin, application/json and the body cap apply.
      if (url.pathname === "/api/cleanup/homes") {
        if (req.method === "GET") return json(200, await oldHomesView(homesDir));
        if (req.method !== "POST") return json(405, { error: "method not allowed" });
        const { error } = await smallJson(1024);
        if (error) return error;
        const { removed, failed } = await deleteOldHomes(homesDir);
        log(`cleanup: deleted ${removed} old per-project HOME folder(s) from homes/${failed ? ` (${failed} could not be deleted)` : ""} (from ${peer ?? "?"})`);
        return json(200, { removed, failed });
      }
      // GET /api/cleanup/worktrees?project=<id>: what deleting every session of the project loses with their
      // worktrees, added up -> {worktrees, changes, changesMore?, env, unknown} (addLosses); 404 no_such_project.
      if (url.pathname === "/api/cleanup/worktrees") {
        if (req.method !== "GET") return json(405, { error: "method not allowed" });
        const pid = url.searchParams.get("project") ?? "";
        if (!PROJECT_ID.test(pid) || !projects.get(pid)) throw new ProjectError(404, "no_such_project", "no such project");
        const ids = (await projectSessions(agent, pid)).map((s) => s.id);
        return json(200, addLosses(await losses(ids)));
      }
      if (url.pathname !== "/api/cleanup") return json(404, { error: "not found" });
      // GET /api/cleanup?days=<0|7|30|90>: the plan -> {days, sessions: [{id, title, projectId, updatedAt, worktree?:
      // {branch, bytes|null, loss|null}}] (the oldest first, at most CLEANUP_MAX), more (older ones left out), totals
      // {sessions, worktrees, changes, changesMore?, env, unknown, bytes, bytesUnknown}}; 400 bad_days.
      if (req.method === "GET") {
        const days = Number(url.searchParams.get("days") ?? "30");
        if (!(CLEANUP_DAYS as readonly number[]).includes(days)) return json(400, { error: "days must be 0, 7, 30 or 90", code: "bad_days" });
        return json(200, await plan(days));
      }
      // POST /api/cleanup {ids (at most CLEANUP_MAX session ids, from a plan), mode: "worktrees" | "sessions"}: each, in
      // order, if it is still archived: its worktree removed (as Remove worktree) or the session deleted (as Delete) ->
      // {done: [ids], stayed: [{id, why: gone | not_archived | no_worktree | busy | in_use | project_unavailable |
      // failed}]}; 400 bad_cleanup. A person's request: Origin, application/json and the body cap apply (fetch()).
      if (req.method !== "POST") return json(405, { error: "method not allowed" });
      const { body, error } = await smallJson(64 * 1024);
      if (error) return error;
      const ids = body?.ids, mode = body?.mode;
      if (!Array.isArray(ids) || !ids.length || ids.length > CLEANUP_MAX || !ids.every((x: unknown) => typeof x === "string" && NUM_ID.test(x)) || (mode !== "worktrees" && mode !== "sessions")) {
        return json(400, { error: `send {ids: 1 to ${CLEANUP_MAX} session ids, mode: "worktrees" or "sessions"}`, code: "bad_cleanup" });
      }
      const done: string[] = [], stayed: { id: string; why: string }[] = [];
      for (const id of [...new Set(ids as string[])]) {
        try { await take(id, mode); done.push(id); } catch (e: any) { stayed.push({ id, why: e?.stays ?? why(e) }); }
      }
      log(`cleanup of archived sessions (${mode}): ${done.length} done, ${stayed.length} stayed`);
      return json(200, { done, stayed });
    } catch (e) { return codedError(e); }
  });
}
