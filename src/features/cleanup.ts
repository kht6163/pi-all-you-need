/**
 * Deleting sessions and what goes with their worktrees: /api/cleanup.
 * - What deleting sessions would lose with their worktrees, added up (Stage 6.0k, D333): GET /api/cleanup/worktrees
 *   ?project=<id> for a project delete's confirmation (every session of the project goes, src/server.ts purgeSessions).
 * - The archived sessions' cleanup (Stage 6.0l, D334; after pi-pocket (MIT) 0.30.0 #367 8b5f6197, 87252bef): GET
 *   /api/cleanup?days= picks the archived sessions not used for that many days (0: any), the oldest first, at most
 *   CLEANUP_MAX, each with its worktree's look and size; POST /api/cleanup {ids, mode} removes their worktrees only
 *   (features/worktree.ts removeSessionWorktree, as Remove worktree) or deletes the sessions (src/server.ts deleteWhole,
 *   as Delete: into the trash). A branch with a commit of its own stays, the one piayn made without any goes (D601).
 * Each look is src/worktree-loss.ts (worktreeLoss, folderBytes) through the project's backend (git and du in its
 * folder on this computer, or on its SSH host): the server reads none of the worktrees' files itself.
 * - (Stage 11.2d, D568) The sessions left without their parent: GET /api/cleanup/orphans lists them (orphanOf: a team
 *   member whose lead is deleted or whose team ended (D124), a hidden subagent or workflow node whose parent is deleted —
 *   left by a delete that failed); POST /api/cleanup/orphans {ids} puts each in the trash (as Delete) with `by` = its
 *   parent, so the parent's restore (while it is in the trash) brings it back too. One at work stays.
 * - (Stage 11.9v, D604) One project's repository: GET /api/cleanup/git?project=<id> looks at the worktrees no session
 *   uses and the piayn branches no session's worktree holds (src/cleanup-git.ts lookGit), POST /api/cleanup/git removes
 *   the picked ones, looked at again (actGit) in the repository's gate. This home's sessions of the project (live and
 *   deleted: whose worktree is whose, live ones' folders) come from here (gitHome).
 * - (Stage 12.1v, D624) The sessions' temporary folders (<root>/.piayn/tmp/<id>, src/session-tmp.ts) of every local
 *   project: GET /api/cleanup/tmp lists them, POST /api/cleanup/tmp removes the picked ones (a live session's only
 *   when the request says `live`: a command of it may be writing there). (Stage 12.3g, D627) An SSH project's too, on
 *   its host by its helper when the host is ready (quietBackend); one that is not: a line of its own, not waited for.
 * (The old per-project HOME folders' cleanup, GET / POST /api/cleanup/homes and src/old-homes.ts (Stage 6.5o, D354), is
 * gone since Stage 7.0d, D377.)
 */
import { context, getSession, projectSessions, SessionGone, SessionMeta, sessionOccupied, trashByProject, type Agent } from "../agent.ts";
import { actGit, GIT_ITEMS_MAX, lookGit, type GitHome, type GitMade, type GitOwner, type GitPick, type GitSession } from "../cleanup-git.ts";
import { DeletedDoc, type Deleted, stepEnded, trashState } from "../deleted-doc.ts";
import { failingRead, keptFolders, liveFolders, namedTrashed, placeIn, shownName, workersIn } from "../live-folders.ts";
import type { PathFlavor } from "../path-flavor.ts";
import type { Backends, ProjectBackend } from "../backend.ts";
import { NUM_ID } from "../ids.ts";
import { hiddenLink, linkKind } from "../links.ts";
import { errLine, maskAll } from "../mask.ts";
import { PROJECT_ID, ProjectError, type Project, type ProjectStore } from "../projects.ts";
import { Refusal, refusalReply, refuse } from "../refusal.ts";
import { addLosses, folderBytes, lossesWithin, worktreeLoss, type WorktreeLoss } from "../worktree-loss.ts";
import { lookTmp, removeSessionTmp, sessionTmpDir, tmpSessionIds, type TmpLook } from "../session-tmp.ts";
import { WORKTREE_REMOVE_MS, withRepoGate, WorktreeError } from "../worktrees.ts";
import type { CodedError, Json, Log, RouteFn } from "./route.ts";
import { removeSessionWorktree } from "./worktree.ts";
import { SubagentsDoc } from "../subagents.ts";
import { TeamDoc } from "../teams.ts";
import { WorkflowDefsDoc, WorkflowDoc } from "../workflows.ts";
import { keptText, othersInside } from "../worktree-life.ts";
import { lookRecorded, markMadeGone } from "../worktree-track.ts";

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
  projects: Pick<ProjectStore, "get" | "resolveFor" | "lookupFor" | "list" | "listAll">; backends: Pick<Backends, "get">;
  /** (Stage 12.3g) an SSH project's backend once its host is ready, else undefined (src/server.ts quietBackend) */
  quietBackend?: (p: Project) => ProjectBackend | undefined;
  /**
   * src/server.ts deleteWhole: a session's delete as POST /api/sessions/:id/delete does it (its worktree goes too); `by`
   * (Stage 11.2d): its trash item's, as if that session's delete had taken it along.
   */
  deleteWhole: (conv: any, id: string, o?: { by?: string }) => Promise<void>;
};

/** (Stage 11.2d, D568) Why a session is left without its parent, and which: its link's session id; member (a team's) or subagent (a hidden link: a subagent or a workflow node). */
export type Orphan = { why: "parent_deleted" | "team_ended"; parent: string; kind: "member" | "subagent" };
/**
 * Whether the live session `m` (its meta) is left without its parent (`pm`: the parent's meta, undefined when there is
 * none): its parent deleted (in the trash or for good), or (a team member) its link marked ended (its lead was deleted:
 * D124; a lead restored before Stage 11.2c kept it). A top-level session, PiP's or a deleted one: undefined.
 */
export function orphanOf(m: any, pm: any): Orphan | undefined {
  const p = m?.parent;
  if (!m?.createdAt || m.deletedAt || m.pip || !p || !NUM_ID.test(String(p.sessionId))) return undefined;
  const parent = String(Number(p.sessionId)), kind = linkKind(p) === "team" ? "member" : "subagent";
  if (!pm?.createdAt || pm.deletedAt) return { why: "parent_deleted", parent, kind };
  if (kind === "member" && p.ended) return { why: "team_ended", parent, kind };
  return undefined;
}

/** (Stage 12.9c) A meta's made worktree records not gone (src/worktree-track.ts MadeWorktree), as the git look takes them. */
export function madeRecords(m: any): GitMade[] {
  const l = Array.isArray(m?.madeWorktrees) ? m.madeWorktrees : [];
  return l.filter((x: any) => x && !x.gone && typeof x.common === "string" && typeof x.admin === "string" && typeof x.mark === "string")
    .map((x: any) => ({ path: String(x.path ?? ""), common: x.common, admin: x.admin, at: Number(x.at) || 0, mark: x.mark, how: x.how, ...(typeof x.branch === "string" ? { branch: x.branch } : {}), ...(typeof x.made === "string" ? { made: x.made } : {}) }));
}

const KEY = /^[0-9a-f]{16}$/, TIP = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
/** (Stage 11.9v) A POST /api/cleanup/git body's picks, or undefined when it is not one. */
export function gitPick(body: any): GitPick | undefined {
  if (!body || typeof body !== "object" || typeof body.project !== "string") return undefined;
  const { worktrees = [], branches = [], prune, force } = body;
  if (!Array.isArray(worktrees) || !Array.isArray(branches) || worktrees.length > GIT_ITEMS_MAX || branches.length > GIT_ITEMS_MAX) return undefined;
  if ((prune !== undefined && typeof prune !== "boolean") || (force !== undefined && typeof force !== "boolean")) return undefined;
  if (!worktrees.every((w: any) => w && typeof w.key === "string" && KEY.test(w.key) && typeof w.head === "string" && TIP.test(w.head) && (w.loss === undefined || typeof w.loss === "boolean"))) return undefined;
  if (!branches.every((x: any) => x && typeof x.name === "string" && x.name.length > 0 && x.name.length <= 255 && typeof x.tip === "string" && TIP.test(x.tip))) return undefined;
  if (!worktrees.length && !branches.length && !prune) return undefined;
  return { worktrees: worktrees.map((w: any) => ({ key: w.key, head: w.head, ...(w.loss ? { loss: true as const } : {}) })), branches: branches.map((x: any) => ({ name: x.name, tip: x.tip })), prune: !!prune, force: !!force };
}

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

export function registerCleanupRoutes({ route, json, log, codedError, agent, projects, backends, deleteWhole, quietBackend }: CleanupRouteDeps): void {
  /**
   * What goes with these sessions of project `pid`: each one's own worktree (a linked session's in its parent's is the
   * parent's) and (Stage 13.1e, D672) the ones its commands made (removed forced at its finish too: src/features/
   * deleted.ts dropMade; one that is not the recorded one any more is left alone, so not counted), each looked at.
   * `made`: how many of them its commands made. (Stage 13.2a) `open`: the deleted ones not finished — what is still
   * tried of them; `offline`: its SSH host not connected (after the looks, which may connect it): deleted so, they stay
   * there; `nested`: another worktree is inside one of them, which may keep it (or git's list is not known). A meta not
   * read throws (the page says it could not look).
   */
  const losses = async (pid: string, ids: readonly string[], open: ReadonlyMap<string, Deleted>): Promise<{ list: (WorktreeLoss | undefined)[]; made: number; nested: boolean; offline: boolean }> => {
    const own: (() => Promise<WorktreeLoss | null>)[] = [], made: typeof own = [], going: string[] = [];
    for (const id of ids) {
      const m = await metaRead(id), wt = m?.worktree, it = open.get(id);
      const at = () => { const p = projects.resolveFor({ conversationId: Number(id) as any, projectId: pid }); return { p, b: backends.get(p) }; };
      if (wt && !wt.shared && typeof wt.path === "string" && typeof wt.branch === "string" && !stepEnded(it?.wt)) {
        going.push(wt.path);
        own.push(async () => worktreeLoss(at().b, wt.path, { copied: Array.isArray(wt.copied) ? wt.copied : undefined, source: String(wt.source ?? "") }));
      }
      if (!stepEnded(it?.mw)) for (const rec of madeRecords(m)) made.push(async () => {
        const { p, b } = at(), look = await lookRecorded(b, !!p.host, rec);
        if ("not" in look) return null;
        if ("unread" in look) { going.push(rec.path); return { changes: null, env: null }; } // (Stage 13.2v: there or not, not checked)
        going.push(look.path);
        return worktreeLoss(b, look.path, { from: p.path }); // (it may be outside the project's folder)
      });
    }
    const looks = await lossesWithin([...own, ...made], { budgetMs: LOOK_BUDGET_MS, parallel: LOOK_PARALLEL });
    const there = (l: (WorktreeLoss | null | undefined)[]) => l.filter((x): x is WorktreeLoss | undefined => x !== null);
    const p = projects.get(pid), offline = !!p?.host && !quietBackend?.(p);
    const nested = !!p && !offline && await (async () => othersInside(backends.get(p), p.path, going))().catch(() => true);
    return { list: there(looks), made: there(looks.slice(own.length)).length, nested, offline };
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
    if (e instanceof WorktreeError) return e.code === "session_busy" ? "busy" : ["subagents_in_worktree", "sessions_in_folder", "sessions_unread", "trash_in_folder"].includes(e.code) ? "in_use" : e.code === "no_worktree" ? "no_worktree" : e.code === "nested_worktrees" ? "nested" : "failed"; // (nested: Stage 11.9p, D596)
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
    if (await sessionOccupied(conv)) throw refuse(WorktreeError, "session_busy", "the session is working", { status: 409 });
    await deleteWhole(conv, id);
  };
  /** A session's meta for what is only shown (a read that failed: undefined); a removal's check reads with metaRead. */
  const metaOf = (id: unknown): Promise<any> => agent.harness.snapshot(SessionMeta, Number(id) as any, context).catch(() => undefined);
  /** (Stage 12.9g) A session's meta for a removal's check: a read that failed throws (not known is not gone). */
  const metaRead = (id: unknown): Promise<any> => agent.harness.snapshot(SessionMeta, Number(id) as any, context);
  /** (Stage 11.2d) Every session left without its parent, the most recently used first, at most CLEANUP_MAX: one scan. */
  const orphans = async () => {
    const found: { id: string; m: any; o: Orphan }[] = [];
    const parents = new Map<string, any>();
    let cursor: any;
    for (let pages = 0; pages < 100_000; pages++) {
      const c0 = cursor;
      const page: any = await agent.harness.commit((tx: any) => tx.scanConversations({ order: "descending" }, 200, c0), context);
      for (const c of page.items as any[]) {
        if (c.owner) continue;
        const m = await metaOf(c.id);
        if (!m?.parent || !m.createdAt || m.deletedAt) continue;
        const pid = String(Number(m.parent.sessionId));
        if (!parents.has(pid)) parents.set(pid, await metaOf(pid));
        const o = orphanOf(m, parents.get(pid));
        if (o) found.push({ id: String(c.id), m, o });
      }
      if (!page.next) break;
      cursor = page.next;
    }
    found.sort((a, b) => (Number(b.m.updatedAt) || 0) - (Number(a.m.updatedAt) || 0) || Number(b.id) - Number(a.id));
    const items = ((await agent.harness.snapshot(DeletedDoc, context).catch(() => undefined)) as any)?.items ?? {};
    const now = Date.now();
    const sessions = found.slice(0, CLEANUP_MAX).map(({ id, m, o }) => {
      const pm = parents.get(o.parent), it = items[o.parent];
      const busy = agent.activity.field(id).busy === true;
      return {
        id, title: maskAll(m.title || "") || "(untitled)", projectId: agent.projectOf(m), updatedAt: Number(m.updatedAt) || 0,
        kind: o.kind, why: o.why, ...(typeof m.parent.name === "string" ? { name: maskAll(m.parent.name) } : {}),
        parent: { id: o.parent, ...(pm?.createdAt ? { title: maskAll(pm.title || "") || "(untitled)" } : {}), ...(it && trashState(it, now) === "trash" ? { trash: true } : {}) },
        ...(busy ? { busy: true } : {}),
      };
    });
    return { sessions, more: found.length > sessions.length };
  };
  /** (Stage 11.2d) One orphan of a run: in the trash, `by` its parent; throws why it stays. */
  const takeOrphan = async (id: string): Promise<void> => {
    const conv = await getSession(agent, id);
    // (Stage 12.9g) a meta not read (its parent's too) throws: it stays (failed), not taken for an orphan
    const m = conv ? await metaRead(conv.id) : undefined;
    if (!conv || !m?.createdAt || m.deletedAt) throw new SessionGone("no such session");
    const o = orphanOf(m, m.parent && NUM_ID.test(String(m.parent.sessionId)) ? await metaRead(m.parent.sessionId) : undefined);
    if (!o) throw Object.assign(new Error("not an orphan"), { stays: "not_orphan" });
    if (await sessionOccupied(conv)) throw Object.assign(new Error("the session is working"), { stays: "busy" });
    await deleteWhole(conv, id, { by: o.parent });
  };
  /**
   * (Stage 11.9v) This home's sessions of project `pid` for the git look: every live one (its worktree, its folder) and
   * every deleted one whose meta is still there (its trash item's worktree: held while restorable or its finish has not
   * ended); `owner` of a session id not among them (a piayn folder's or branch's number). (Stage 12.9f, D663) `inUse`:
   * any session not deleted of any project on its host works in that folder, or one was not read (fail closed) —
   * src/live-folders.ts, the trash's finish's check; its scan once for the request (a look, a removal's look).
   * (Stage 12.9g, D663) A session's meta or the trash's record this look could not read: an owner not known (it may be
   * in the trash, or own a row as another group) — every worktree in_use for this request (fail closed), not one a
   * forced removal may take (before: read as gone — an owner deleted, `confirm`). Test reads that fail: PIAYN_LIVE_READ_FAIL's
   * `sheet <id>` and `sheet trash` lines. (Stage 13.3a, D674) `trashed`: the session in the trash that worked in that
   * folder and can still be restored (one not read: in_use, as a live one's); `project`: the project in the list whose
   * folder it is, or that is in it.
   */
  const gitHome = async (pid: string, P?: PathFlavor): Promise<GitHome> => {
    const host = projects.get(pid)?.host || undefined;
    const all = await liveFolders(agent, projects, { deleted: true });
    let unread = "";
    const sheetRead = async <T,>(what: string, read: () => Promise<T>): Promise<T | undefined> => {
      try { failingRead("sheet", what); return await read(); } catch (e: any) {
        if (!unread) log(`cleanup of project ${pid}'s worktrees: ${what === "trash" ? "the trash" : `session ${what}'s meta`} not read (${errLine(e, 200)}): every worktree in use this time`);
        unread ||= what;
        return undefined;
      }
    };
    const metaOf = (id: unknown) => sheetRead(String(id), () => metaRead(id));
    const items: Record<string, any> = ((await sheetRead("trash", () => agent.harness.snapshot(DeletedDoc, context))) as any)?.items ?? {};
    const now = Date.now();
    const sessions: GitSession[] = [];
    const wtOf = (w: any) => (w && typeof w.path === "string" && typeof w.branch === "string" && !w.shared ? { path: w.path, branch: w.branch, ...(typeof w.made === "string" ? { made: w.made } : {}) } : undefined);
    const madeOf = (m: any) => { const l = madeRecords(m); return l.length ? { made: l } : {}; };
    let cursor: any;
    for (let pages = 0; pages < 100_000; pages++) {
      const c0 = cursor;
      const page: any = await agent.harness.commit((tx: any) => tx.scanConversations({ order: "descending" }, 200, c0), context);
      for (const c of page.items as any[]) {
        if (c.owner) continue;
        const m = await metaOf(c.id);
        if (!m?.createdAt || agent.projectOf(m) !== pid) continue;
        const id = String(c.id), title = maskAll(m.title || "") || "(untitled)";
        if (m.deletedAt) {
          const it = items[id], w = wtOf(it?.worktree ?? m.worktree);
          const inTrash = !!it && trashState(it, now) === "trash";
          sessions.push({ id, title, state: inTrash ? "trash" : "deleted", ...(w ? { worktree: w } : {}), holds: !!w && !!it && (inTrash || it.wt === "kept" || !stepEnded(it.wt)), ...madeOf(m), ...(it?.mw && typeof it.mw === "object" && "left" in it.mw && !it.mw.kept && it.mw.why !== "project" ? { left: true as const } : {}) });
          continue;
        }
        const w = wtOf(m.worktree);
        sessions.push({ id, title, state: "live", ...(w ? { worktree: w } : {}), holds: !!w, ...madeOf(m) });
      }
      if (!page.next) break;
      cursor = page.next;
    }
    const owner = async (id: string): Promise<GitOwner | undefined> => {
      const m = await metaOf(id);
      if (!m?.createdAt) return undefined;
      const state = !m.deletedAt ? "live" : items[id] && trashState(items[id], now) === "trash" ? "trash" : "deleted";
      return { id, title: maskAll(m.title || "") || "(untitled)", state };
    };
    const kept = await keptFolders(agent, all, items), gone = new Set(kept.rows.filter((r) => r.deleted).map((r) => r.id));
    const at = { ...(host ? { host } : {}), ...(P ? { P } : {}) }, workers = (path: string) => workersIn(kept, path, at);
    const project = (path: string) => { const p = placeIn(projects.listAll(), path, at); return p && shownName(p); };
    const inUse = (path: string) => { if (unread) return true; const w = workers(path); return w.ids.some((x) => !gone.has(x)) || w.unread.length > 0; };
    const trashed = (path: string) => namedTrashed(items, projects, workers(path).ids.filter((x) => gone.has(x)));
    return { sessions, owner, inUse, trashed, project };
  };
  /**
   * (Stage 12.9c, D662) How many worktrees a session's delete takes along at its trash's end: its own (piayn's, not one
   * it shares) and the ones it made (its records not gone); its children's the same, the children its delete takes as
   * the delete does (a top-level session's: the subagents its record names, src/features/subagents.ts, and the workflow
   * nodes and pruned runs' sessions, src/features/workflows.ts — live ones); its team members' each (the web picks the
   * ones GET /team says go with it: inWorktree, the delete's own test).
   */
  const deleteCount = async (id: string) => {
    const m = await metaOf(id);
    if (!m?.createdAt || m.deletedAt) return undefined;
    const own = (x: any) => (x?.worktree && typeof x.worktree.path === "string" && !x.worktree.shared ? 1 : 0);
    const live = async (sid: string) => { const x = await metaOf(sid); return x?.createdAt && !x.deletedAt && (await getSession(agent, sid)) ? x : undefined; };
    const children = { own: 0, made: 0 }, members: { id: string; own: number; made: number }[] = [];
    if (!m.parent) {
      const ids = new Set<string>();
      const sub: any = await agent.harness.snapshot(SubagentsDoc, Number(id) as any, context).catch(() => undefined);
      for (const r of Object.values((sub?.agents ?? {}) as Record<string, any>)) if (NUM_ID.test(String(r?.sessionId))) ids.add(String(Number(r.sessionId)));
      const wf: any = await agent.harness.snapshot(WorkflowDoc, Number(id) as any, context).catch(() => undefined);
      const defs: any = await agent.harness.snapshot(WorkflowDefsDoc, Number(id) as any, context).catch(() => undefined);
      for (const s of defs?.pruned ?? []) if (NUM_ID.test(String(s))) ids.add(String(Number(s)));
      for (const run of Object.values((wf?.runs ?? {}) as Record<string, any>)) for (const n of Object.values((run?.nodes ?? {}) as Record<string, any>)) for (const s of [...(n?.attempts ?? []), ...(n?.sessionId ? [n.sessionId] : [])]) if (NUM_ID.test(String(s))) ids.add(String(Number(s)));
      for (const sid of ids) { const x = await live(sid); if (x) { children.own += own(x); children.made += madeRecords(x).length; } }
      const team: any = await agent.harness.snapshot(TeamDoc, Number(id) as any, context).catch(() => undefined);
      for (const r of Object.values((team?.members ?? {}) as Record<string, any>)) {
        if (r?.deletedAt || !NUM_ID.test(String(r?.sessionId))) continue;
        const x = await live(String(Number(r.sessionId)));
        if (x) members.push({ id: String(Number(r.sessionId)), own: own(x), made: madeRecords(x).length });
      }
    }
    return { own: own(m), made: madeRecords(m).length, children, members };
  };
  /** (Stage 11.9v) A project of a git request (404 no_such_project) and its backend (409 project_unavailable: its host). */
  const gitProject = (pid: unknown) => {
    const p = typeof pid === "string" && PROJECT_ID.test(pid) ? projects.get(pid) : undefined;
    if (!p) throw refuse(ProjectError, "no_such_project", "no such project", { status: 404 });
    return { p, b: backends.get(p) };
  };
  /**
   * (Stage 12.1v, D624) Every local project's session temporary folders: each with its session's title and state (live,
   * trash, deleted: its meta gone or deleted) and its look (lookTmp: size, files, newest change; null when the budget
   * ran out first), the most recently changed first, at most CLEANUP_MAX.
   */
  const tmpPlan = async () => {
    const t0 = Date.now();
    const items: Record<string, any> = ((await agent.harness.snapshot(DeletedDoc, context).catch(() => undefined)) as any)?.items ?? {};
    // (Stage 12.3g, D627) an SSH project's folders: listed and looked at on its host (its look within the budget); its
    // host not ready: {projectId, why: offline}, its list failing: why failed — not waited for
    const found: { projectId: string; root: string; id: string; look?: TmpLook | null }[] = [];
    const hosts: { projectId: string; why: "offline" | "failed" }[] = [];
    const all = projects.listAll();
    await Promise.all(all.filter((p) => p.host).map(async (p) => {
      const b = quietBackend?.(p);
      if (!b?.tmp) { hosts.push({ projectId: p.id, why: "offline" }); return; }
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const r = await Promise.race([b.tmp.list({ ms: PLAN_BUDGET_MS - 2_000 }), new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error("timed out")), PLAN_BUDGET_MS); })]);
        for (const f of r.folders) found.push({ projectId: p.id, root: p.path, id: f.id, look: f.look ?? null });
      } catch (e: any) {
        hosts.push({ projectId: p.id, why: "failed" });
        log(`cleanup of sessions' temporary folders: the host of project ${p.id}: ${errLine(e)}`);
      } finally { clearTimeout(timer); }
    }));
    for (const p of all) if (!p.host) for (const id of await tmpSessionIds(p.path)) found.push({ projectId: p.id, root: p.path, id });
    const picked = found.slice(0, CLEANUP_MAX);
    const looks = await lossesWithin<TmpLook>(picked.map((f) => () => (f.look !== undefined ? Promise.resolve(f.look as TmpLook) : lookTmp(sessionTmpDir(f.root, f.id)))), { budgetMs: PLAN_BUDGET_MS, parallel: LOOK_PARALLEL });
    const now = Date.now();
    const folders = await Promise.all(picked.map(async (f, i) => {
      const m = await metaOf(f.id);
      const state = m?.createdAt && !m.deletedAt ? "live" : items[f.id] && trashState(items[f.id], now) === "trash" ? "trash" : "deleted";
      const l = looks[i];
      return {
        projectId: f.projectId, id: f.id, state, ...(m?.createdAt ? { title: maskAll(m.title || "") || "(untitled)" } : {}),
        ...(state === "live" && agent.activity.field(f.id).busy === true ? { busy: true } : {}),
        bytes: l ? l.bytes : null, files: l ? l.files : null, modifiedAt: l ? l.modifiedAt : null, ...(l?.more ? { partial: true } : {}),
      };
    }));
    folders.sort((a, b) => (b.modifiedAt ?? 0) - (a.modifiedAt ?? 0) || Number(b.id) - Number(a.id));
    hosts.sort((a, b) => a.projectId.localeCompare(b.projectId));
    return { ms: Date.now() - t0, folders, more: found.length > picked.length, hosts };
  };
  route("/api/cleanup", { tree: true }, async ({ req, url, smallJson }) => {
    try {
      // (Stage 12.1v, D624) GET /api/cleanup/tmp -> {ms, folders: [{projectId, id, state: live | trash | deleted, title?,
      // busy?, bytes | null, files | null, modifiedAt | null, partial? (a limit cut its look: at least these)}], more,
      // hosts: [{projectId, why: offline | failed}] (Stage 12.3g: an SSH project whose host was not looked at)};
      // POST {folders: [{projectId, id}] (1 to CLEANUP_MAX), live?: true} -> {done: [{projectId, id}], stayed:
      // [{projectId, id, why: live (asked without live) | no_such_project | offline (its host not ready) | failed}]};
      // 400 bad_cleanup.
      if (url.pathname === "/api/cleanup/tmp") {
        if (req.method === "GET") return json(200, await tmpPlan());
        if (req.method !== "POST") return json(405, { error: "method not allowed" });
        const { body, error } = await smallJson(64 * 1024);
        if (error) return error;
        const list = body?.folders, live = body?.live;
        if (!Array.isArray(list) || !list.length || list.length > CLEANUP_MAX || (live !== undefined && typeof live !== "boolean")
          || !list.every((x: any) => x && typeof x.projectId === "string" && PROJECT_ID.test(x.projectId) && typeof x.id === "string" && NUM_ID.test(x.id))) {
          return json(...refusalReply(refuse(Refusal, "bad_cleanup", `send {folders: 1 to ${CLEANUP_MAX} {projectId, id}, live?: true}`, { status: 400 }), "none"));
        }
        const done: { projectId: string; id: string }[] = [], stayed: { projectId: string; id: string; why: string }[] = [];
        for (const { projectId, id } of list as { projectId: string; id: string }[]) {
          const p = projects.get(projectId);
          if (!p) { stayed.push({ projectId, id, why: "no_such_project" }); continue; }
          const hb = p.host ? quietBackend?.(p) : undefined;
          if (p.host && !hb?.tmp) { stayed.push({ projectId, id, why: "offline" }); continue; }
          // (Stage 12.9g) its meta not read: not known whether it is live — it stays (failed)
          let m: any;
          try { m = await metaRead(id); } catch (e: any) { log(`cleanup of sessions' temporary folders: session ${id}'s meta not read (${errLine(e, 200)})`); stayed.push({ projectId, id, why: "failed" }); continue; }
          if (m?.createdAt && !m.deletedAt && !live) { stayed.push({ projectId, id, why: "live" }); continue; }
          const r = hb?.tmp ? await hb.tmp.remove(id).catch(() => ({ left: "failed" })) : await removeSessionTmp(p.path, id);
          if (r === "done") done.push({ projectId, id }); else stayed.push({ projectId, id, why: "failed" });
        }
        log(`cleanup of sessions' temporary folders: ${done.length} removed, ${stayed.length} stayed${live ? " (live sessions' too)" : ""}`);
        return json(200, { done, stayed });
      }
      // (Stage 11.9v, D604) GET /api/cleanup/git?project=<id> -> {project, ms, worktrees: [{key, path (relative to the
      // root when inside it), group: nested | piayn | agent (12.9c) | outside, owner?: {id, title, state: live | trash | deleted}, branch?,
      // head?, detached?, loss: {changes, env, unknown, inner, locked} | null (its own and every worktree's inside it),
      // bytes | null, locked: {reason?} | null, remove: clean | confirm | manual | in_use, why?: changes | locked | unknown
      // (manual's), unlock? (a locked one's terminal line), trash? (13.3a: {count, title, project, more}, a session in the
      // trash that worked there: never clean), project? (13.3a: the name of the project in the list whose folder it is or
      // holds: not picked at first)}], records: {prunable, locked: [{path, reason?, unlock}], gone:
      // [{id, title}] (a live session's own folder gone: its banner)}, branches: [{name, tip, unique | null, last: {subject,
      // at} | null, owner?, why: unused | owner_gone | no_worktree, remove: safe | confirm | checked_out | manual, where?,
      // unlock?, agent? (12.9c: a record's made branch)}], unknown: [why], more} (at most GIT_ITEMS_MAX of each). POST {project, worktrees?: [{key, head, loss?: true (13.3a: the person saw that it loses something)}], branches?:
      // [{name, tip}], prune?: true, force?: true} (looked at again: src/cleanup-git.ts actGit) -> {done: [{key} | {name} |
      // {prune}], stayed: [{key | name | prune, why: moved | in_use | trash (13.3a: not forced) | dirty | locked | checked_out | commits | not_offered |
      // look_failed | failed, message?}]}; 400 bad_cleanup, 404 no_such_project.
      if (url.pathname === "/api/cleanup/git") {
        const t0 = Date.now();
        if (req.method === "GET") {
          const pid = url.searchParams.get("project") ?? "";
          const { p, b } = gitProject(pid);
          const look = await lookGit(b, p.path, await gitHome(pid, b.path), { budgetMs: PLAN_BUDGET_MS, parallel: LOOK_PARALLEL });
          return json(200, { project: pid, ms: Date.now() - t0, worktrees: look.worktrees, records: look.records, branches: look.branches, unknown: look.unknown, more: look.more });
        }
        if (req.method !== "POST") return json(405, { error: "method not allowed" });
        const { body, error } = await smallJson(64 * 1024);
        if (error) return error;
        const pick = gitPick(body);
        if (!pick) return json(...refusalReply(refuse(Refusal, "bad_cleanup", `send {project, worktrees?: [{key, head}], branches?: [{name, tip}], prune?: true, force?: true} (at most ${GIT_ITEMS_MAX} of each, something to do)`, { status: 400 }), "none"));
        const { p, b } = gitProject(body.project);
        const home = await gitHome(body.project, b.path);
        const { madeGone, kept, ...out } = await withRepoGate(b, p.path, () => actGit(b, p.path, home, pick, { budgetMs: PLAN_BUDGET_MS, parallel: LOOK_PARALLEL, slowMs: WORKTREE_REMOVE_MS }));
        // (Stage 12.9e) an agent's worktree removed here: its record gone on its owner's meta (in the trash too), as a finish marks it
        for (const [sid, recs] of Map.groupBy(madeGone, (x) => x.id)) await markMadeGone(agent.harness, sid, recs.map((x) => x.m), log);
        log(`cleanup of project ${body.project}'s worktrees and branches: ${out.done.length} done, ${out.stayed.length} stayed${pick.force ? " (forced where offered)" : ""}${keptText(kept)}`);
        return json(200, out);
      }
      // (Stage 12.9c, D662) GET /api/cleanup/session-worktrees?id=<session> -> {own, made, children: {own, made},
      // members: [{id, own, made}]} (deleteCount above: the delete confirmation's line); 400 bad_cleanup, 404 no_such_session.
      if (url.pathname === "/api/cleanup/session-worktrees") {
        if (req.method !== "GET") return json(405, { error: "method not allowed" });
        const id = url.searchParams.get("id") ?? "";
        if (!NUM_ID.test(id)) return json(...refusalReply(refuse(Refusal, "bad_cleanup", "send ?id=<session id>", { status: 400 }), "none"));
        const n = await deleteCount(String(Number(id)));
        if (!n) return json(...refusalReply(refuse(Refusal, "no_such_session", "no such session", { status: 404, params: { session: id } }), "none"));
        return json(200, n);
      }
      // (Stage 11.2d, D568) GET /api/cleanup/orphans -> {sessions: [{id, title, projectId, updatedAt, kind: member |
      // subagent, why: parent_deleted | team_ended, name?, parent: {id, title? (its meta still there), trash? (restorable
      // from the trash)}, busy?}] (the most recently used first, at most CLEANUP_MAX), more}; POST {ids} -> {done, stayed:
      // [{id, why: gone | not_orphan | busy | failed}]}; 400 bad_cleanup.
      if (url.pathname === "/api/cleanup/orphans") {
        if (req.method === "GET") return json(200, await orphans());
        if (req.method !== "POST") return json(405, { error: "method not allowed" });
        const { body, error } = await smallJson(64 * 1024);
        if (error) return error;
        const ids = body?.ids;
        if (!Array.isArray(ids) || !ids.length || ids.length > CLEANUP_MAX || !ids.every((x: unknown) => typeof x === "string" && NUM_ID.test(x))) {
          return json(...refusalReply(refuse(Refusal, "bad_cleanup", `send {ids: 1 to ${CLEANUP_MAX} session ids}`, { status: 400 }), "none"));
        }
        const done: string[] = [], stayed: { id: string; why: string }[] = [];
        for (const id of [...new Set(ids as string[])]) {
          try { await takeOrphan(id); done.push(id); } catch (e: any) { stayed.push({ id, why: e?.stays ?? (e instanceof SessionGone ? "gone" : "failed") }); }
        }
        log(`cleanup of sessions without their parent: ${done.length} in the trash, ${stayed.length} stayed`);
        return json(200, { done, stayed });
      }
      // GET /api/cleanup/worktrees?project=<id>: what deleting every session of the project loses with their
      // worktrees, added up -> {worktrees, changes, changesMore?, env, unknown, made?} (addLosses; Stage 13.1e: its
      // sessions in the trash and the worktrees their commands made too, `made` of them when some; Stage 13.2a: those of
      // its deleted sessions not finished too, nested?: true, offline?: true — losses); 404 no_such_project.
      if (url.pathname === "/api/cleanup/worktrees") {
        if (req.method !== "GET") return json(405, { error: "method not allowed" });
        const pid = url.searchParams.get("project") ?? "";
        if (!PROJECT_ID.test(pid) || !projects.get(pid)) throw refuse(ProjectError, "no_such_project", "no such project", { status: 404 });
        const open = new Map((await trashByProject(agent)).get(pid)?.open ?? []);
        const { list, made, nested, offline } = await losses(pid, [...new Set([...(await projectSessions(agent, pid)).map((s) => s.id), ...open.keys()])], open);
        return json(200, { ...addLosses(list), ...(made ? { made } : {}), ...(nested ? { nested: true } : {}), ...(offline ? { offline: true } : {}) });
      }
      if (url.pathname !== "/api/cleanup") return json(404, { error: "not found" });
      // GET /api/cleanup?days=<0|7|30|90>: the plan -> {days, sessions: [{id, title, projectId, updatedAt, worktree?:
      // {branch, bytes|null, loss|null}}] (the oldest first, at most CLEANUP_MAX), more (older ones left out), totals
      // {sessions, worktrees, changes, changesMore?, env, unknown, bytes, bytesUnknown}}; 400 bad_days.
      if (req.method === "GET") {
        const days = Number(url.searchParams.get("days") ?? "30");
        if (!(CLEANUP_DAYS as readonly number[]).includes(days)) return json(...refusalReply(refuse(Refusal, "bad_days", "days must be 0, 7, 30 or 90", { status: 400 }), "none"));
        return json(200, await plan(days));
      }
      // POST /api/cleanup {ids (at most CLEANUP_MAX session ids, from a plan), mode: "worktrees" | "sessions"}: each, in
      // order, if it is still archived: its worktree removed (as Remove worktree) or the session deleted (as Delete) ->
      // {done: [ids], stayed: [{id, why: gone | not_archived | no_worktree | busy | in_use | nested (11.9p) | project_unavailable |
      // failed}]}; 400 bad_cleanup. A person's request: Origin, application/json and the body cap apply (fetch()).
      if (req.method !== "POST") return json(405, { error: "method not allowed" });
      const { body, error } = await smallJson(64 * 1024);
      if (error) return error;
      const ids = body?.ids, mode = body?.mode;
      if (!Array.isArray(ids) || !ids.length || ids.length > CLEANUP_MAX || !ids.every((x: unknown) => typeof x === "string" && NUM_ID.test(x)) || (mode !== "worktrees" && mode !== "sessions")) {
        return json(...refusalReply(refuse(Refusal, "bad_cleanup", `send {ids: 1 to ${CLEANUP_MAX} session ids, mode: "worktrees" or "sessions"}`, { status: 400 }), "none"));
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
