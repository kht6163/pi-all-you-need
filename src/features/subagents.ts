/**
 * Subagents in the server (Stage 3.2h, src/subagents.ts): the session state's field, live status, and the deletes.
 * Registered by registerSubagentRoutes with src/server.ts registerState / refreshState.
 *
 * State (/state and the SSE state, order 89, hub):
 * - a parent: {subagents: [{name, id, status, asked?, askedAt?, answeredAt?, error?, model?, toolset?}]} (status
 *   working | idle | failed | stopped | deleted; asked: what it was asked last, display-masked, at most 300 characters;
 *   model (Stage 3.4s): {provider, modelId} of a live child whose own model is not the parent's current one, none under
 *   a --model pin; toolset (Stage 3.4v): "read-only" for a live child spawned so, from its meta), in spawn order; absent
 *   for a session that never had one. (Stage 12.5d, D645) waking: true on an idle child one of its own background tasks
 *   will wake (agent.bgWaking; pushed again when that turns).
 * - a child: {subagentOf: {sessionId, name, title, ownTitle, gone, toolset?, workflow?}} (title: the parent's, display-masked;
 *   ownTitle: the child's own, its name until a rename, which the header shows: children are in no list; gone: the
 *   parent deleted; toolset: "read-only" when it is, Stage 3.4v; workflow: {run, node} of a workflow node's child, Stage 5.2h).
 * Pushed again when a child is spawned, messaged, stopped or reports (src/agent.ts onSubagents), when a person changes
 * the parent's or a child's model (src/agent.ts onModelChanged, Stage 3.5u), and when one starts or stops working
 * (agent.activity: only for children a load has seen, so other sessions' activity costs nothing).
 * Stage 5.2b (D273): a child asked and not yet at work has status `queued` (src/subagents.ts childQueued; childStatus
 * says idle). State linkedProgress (order 81, hub): {linkedProgress: {[childId]: RunProgress}} (src/live-now.ts
 * runProgress: turns, tools, more?, since?, now?; Stage 11.9s, D600, the agent map's cards: tokens?, ctxTokens?, lastAt?,
 * and here stalled? (since when the stall watch calls it stalled, agent.activity's mark as the board's, D291) and todo?
 * {done, total} (its own plan's row, its meta.progress); Stage 12.2c, D622, the cards' badges: work? {files, commits,
 * testsPass?, testsFail?} of the run, src/work-detail.ts) for the session's subagents and team members at work now (a
 * lead's: its members'); absent when none works. Loaded again every PROGRESS_MS (PIAYN_SUBAGENT_PROGRESS_MS in tests) for the
 * parents and leads of the linked sessions at work, once more when they stop: refreshState loads only for open hubs,
 * and pushes only what changed.
 * Deleting a parent deletes its children (onSessionDeleted `after`: once the parent's lock is released and it is aborted,
 * before its delete returns, so its worktree folder goes only after them; a child's lock is never taken while the
 * parent's is held; each child's open streams end with `event: gone`); deleting a child marks it deleted in its parent's
 * record (a running one's reporter reports it stopped). Children are left out of GET /api/sessions unless `?all=1`
 * (agent.ts listSessions). Only links of kind "subagent" are children here (src/links.ts linkKind, Stage 3.3f): a team
 * member (kind "team") gets no subagentOf, is in no SubagentsDoc and has no subagents of its own (Agent Teams).
 */
import { LiveDoc } from "@earendil-works/pi-durable";
import { context, getSession, onModelChanged, onSessionDeleted, onSessionRestored, SessionMeta, type Agent } from "../agent.ts";
import { linkKind } from "../links.ts";
import { runProgress, type RunProgress } from "../live-now.ts";
import { errLine, maskAll, maskClip } from "../mask.ts";
import { childQueued, childStatus, SubagentsDoc, type ChildRecord } from "../subagents.ts";
import { TeamDoc, type TeamMember } from "../teams.ts";
import { wakeWorkflows } from "../workflows.ts";
import { busyTouches, deleteLinked } from "./linked.ts";
import type { Log } from "./route.ts";
import type { RefreshStateFn, RegisterStateFn } from "./state.ts";
import { NUM_ID as ID } from "../ids.ts";
import { stubEnv } from "../stub-env.ts";

export type SubagentRouteDeps = {
  log: Log; agent: Agent;
  registerState: RegisterStateFn; refreshState: RefreshStateFn;
  /** src/server.ts closeStreamsOf: a deleted session's open streams end with `event: gone`. */
  closeStreamsOf: (id: string) => void;
};

const MAX_ASKED = 300;

/**
 * The state's `subagents` (a parent) or `subagentOf` (a child) of `conv` (see the header); `seen` gets each live child's
 * parent (the activity listener's map). (Stage 5.3h) A child its record marks deleted is "deleted" whatever its meta
 * says (childStatus), so its meta is not read: a parent with many deleted children (a workflow's attempts) read each
 * one's at every load.
 */
export async function subagentsField(agent: Pick<Agent, "harness" | "pinnedRef" | "activity"> & Partial<Pick<Agent, "bgWaking">>, conv: any, seen: Map<string, string> = new Map()): Promise<Record<string, unknown>> {
  const metaOf = (id: unknown): Promise<any> => agent.harness.snapshot(SessionMeta, Number(id) as any, context).catch(() => undefined);
  const meta = await metaOf(conv.id);
  const link = meta?.parent;
  if (link && linkKind(link) === "subagent" && typeof link.sessionId === "string") {
    const pm = await metaOf(link.sessionId);
    const gone = !pm?.createdAt || !!pm.deletedAt;
    return { subagentOf: { sessionId: link.sessionId, name: String(link.name ?? ""), title: gone ? "" : maskAll(String(pm.title ?? "")), ownTitle: maskAll(String(meta.title ?? "")), gone, ...(meta.toolset === "read-only" ? { toolset: "read-only" } : {}), ...(typeof meta.workflow?.run === "string" && typeof meta.workflow?.node === "string" ? { workflow: { run: meta.workflow.run, node: meta.workflow.node } } : {}) } };
  }
  const doc: any = await agent.harness.snapshot(SubagentsDoc, conv.id, context).catch(() => undefined);
  const recs = Object.entries((doc?.agents ?? {}) as Record<string, ChildRecord>).sort((a, b) => (a[1].spawnedAt ?? 0) - (b[1].spawnedAt ?? 0));
  if (!recs.length) return {};
  // the parent's model now (Stage 3.4s: a child on another one says which; a pin runs every session on the pin)
  const pm: any = agent.pinnedRef() ? undefined : (await conv.agent(context).catch(() => undefined))?.model;
  const other = (m: any) => !agent.pinnedRef() && typeof m?.ownModel?.provider === "string" && typeof m.ownModel.modelId === "string" && (m.ownModel.provider !== pm?.provider || m.ownModel.modelId !== pm?.modelId);
  const subagents = [];
  for (const [name, r] of recs) {
    const m = r.deletedAt ? undefined : await metaOf(r.sessionId);
    const deleted = !m?.createdAt || !!m.deletedAt;
    if (!deleted) seen.set(String(r.sessionId), String(conv.id));
    const busy = !deleted && agent.activity.field(String(r.sessionId)).busy === true;
    const status = childStatus(r, { deleted, busy });
    const shown = status === "idle" && childQueued(r, busy) ? "queued" : status;
    subagents.push({
      name, id: String(r.sessionId), status: shown,
      // (Stage 12.5d, D645) an idle one its own background task will wake: its plan node is still at work (todoLive)
      ...(shown === "idle" && agent.bgWaking?.of(String(r.sessionId)) ? { waking: true } : {}),
      ...(typeof r.asked === "string" ? { asked: maskClip(r.asked, MAX_ASKED) } : {}),
      ...(r.askedAt ? { askedAt: r.askedAt } : {}), ...(r.answeredAt ? { answeredAt: r.answeredAt } : {}),
      ...(r.status === "failed" && r.error ? { error: maskClip(r.error, 300) } : {}),
      ...(!deleted && other(m) ? { model: { provider: maskAll(m.ownModel.provider), modelId: maskAll(m.ownModel.modelId) } } : {}),
      ...(!deleted && m?.toolset === "read-only" ? { toolset: "read-only" } : {}),
    });
  }
  return { subagents };
}
/** (Stage 11.9s, D600) A linked session at work as its parent's map shows it: its run so far, its stall mark, its plan's row. */
export type LinkedProgress = RunProgress & { stalled?: number; todo?: { done: number; total: number } };

/**
 * The state's `linkedProgress` of `conv` (see the header): its subagents' and team members' at work now, keyed by their
 * session ids; {} for a linked session, a deleted one, or none at work.
 */
export async function linkedProgressField(agent: Pick<Agent, "harness" | "activity">, conv: any): Promise<Record<string, unknown>> {
  const metaOf = (id: unknown): Promise<any> => agent.harness.snapshot(SessionMeta, Number(id) as any, context).catch(() => undefined);
  const meta = await metaOf(conv.id);
  if (!meta?.createdAt || meta.deletedAt || meta.parent) return {};
  const ids: string[] = [];
  const sub: any = await agent.harness.snapshot(SubagentsDoc, conv.id, context).catch(() => undefined);
  for (const r of Object.values((sub?.agents ?? {}) as Record<string, ChildRecord>)) if (!r.deletedAt) ids.push(String(r.sessionId));
  const team: any = await agent.harness.snapshot(TeamDoc, conv.id, context).catch(() => undefined);
  for (const r of Object.values((team?.members ?? {}) as Record<string, TeamMember>)) if (!r.deletedAt) ids.push(String(r.sessionId));
  const out: Record<string, LinkedProgress> = {};
  for (const id of ids) {
    const act = ID.test(id) ? agent.activity.field(id) : undefined;
    if (act?.busy !== true) continue;
    const live = await agent.harness.snapshot(LiveDoc, Number(id) as any, context).catch(() => undefined);
    const p = await runProgress(agent.harness, String(Number(id)), live, context, { usage: true, work: true }).catch(() => undefined);
    if (!p) continue;
    const row = (await metaOf(id))?.progress;
    const todo = row && Number.isSafeInteger(row.total) && row.total > 0 && Number.isSafeInteger(row.done) && row.done >= 0 ? { done: Math.min(row.done, row.total), total: row.total } : undefined;
    out[String(Number(id))] = { ...p, ...(typeof act.stalled === "number" ? { stalled: act.stalled } : {}), ...(todo ? { todo } : {}) };
  }
  return Object.keys(out).length ? { linkedProgress: out } : {};
}

/** How often the progress of linked sessions at work is loaded again for their parents' open streams (Stage 5.2b). */
export const PROGRESS_MS = 3000;

const listeners: ((parentId: string) => void)[] = [];
/**
 * (Stage 5.6a, D291) Called whenever a parent's subagents changed (spawned, messaged, stopped, reported, a stall told,
 * a child deleted, a failure dismissed): src/features/priority.ts counts its failedAgents again. As
 * src/features/workflows.ts onWorkflowsChanged.
 */
export function onSubagentsChanged(fn: (parentId: string) => void): void { listeners.push(fn); }
/** Tells the listeners that `parentId`'s subagents changed (the state push is registerSubagentRoutes' changed). */
export function noteSubagentsChanged(parentId: string): void {
  for (const fn of listeners) { try { fn(String(Number(parentId))); } catch {} }
}

export function registerSubagentRoutes({ log, agent, registerState, refreshState, closeStreamsOf }: SubagentRouteDeps): { changed: (parentId: string) => void } {
  /** Children a load has seen, by id: their parent's id (activity changes push only those parents). */
  const parents = new Map<string, string>();
  const touches = busyTouches(parents);
  const changed = (parentId: string) => { void refreshState(String(Number(parentId)), "subagents").catch(() => {}); noteSubagentsChanged(parentId); };
  const metaOf = (id: unknown): Promise<any> => agent.harness.snapshot(SessionMeta, Number(id) as any, context).catch(() => undefined);

  registerState("subagents", { order: 89, hub: true, load: (conv) => subagentsField(agent, conv, parents) });

  // (Stage 5.2b, D273) how far the linked sessions at work have come: a parent's subagents, a lead's members
  registerState("linkedProgress", { order: 81, hub: true, load: (conv) => linkedProgressField(agent, conv) });
  // every PROGRESS_MS while a linked session works: its parent's (or lead's) progress again; once more when it stops
  const progressMs = Number(stubEnv("PIAYN_SUBAGENT_PROGRESS_MS")) > 0 ? Number(stubEnv("PIAYN_SUBAGENT_PROGRESS_MS")) : PROGRESS_MS;
  /** A session's parent or lead (meta.parent), or null: kept for the sessions seen at work (bounded). */
  const linkOf = new Map<string, string | null>();
  let progressTimer: ReturnType<typeof setInterval> | undefined;
  let workedBefore = new Set<string>();
  const tick = async () => {
    const working = new Set<string>();
    for (const id of agent.activity.busyIds()) {
      if (!linkOf.has(id)) {
        if (linkOf.size > 5000) linkOf.clear();
        const link = (await metaOf(id))?.parent;
        linkOf.set(id, link && (linkKind(link) === "subagent" || linkKind(link) === "team") && ID.test(String(link.sessionId)) ? String(Number(link.sessionId)) : null);
      }
      const p = linkOf.get(id);
      if (p) working.add(p);
    }
    for (const p of new Set([...working, ...workedBefore])) await refreshState(p, "linkedProgress").catch(() => {});
    workedBefore = working;
    if (!working.size && progressTimer) { clearInterval(progressTimer); progressTimer = undefined; }
  };
  let ticking = false;
  const startProgress = () => {
    if (progressTimer) return;
    progressTimer = setInterval(() => { if (ticking) return; ticking = true; void tick().catch(() => {}).finally(() => { ticking = false; }); }, progressMs);
    (progressTimer as any).unref?.();
  };

  // a child started or stopped working: its parent's cards and list follow
  agent.activity.onChange((e) => {
    if (e.busy.length) startProgress();
    for (const p of touches(e)) changed(p);
  });
  // (Stage 12.5d, D645) a child's waking turned (its own background task started, ended, was told): its parent follows
  agent.bgWaking.on((id) => {
    const p = parents.get(String(Number(id)));
    if (p) changed(p);
  });

  // a person changed a session's model (Stage 3.5u, D123): a parent's chips compare its children with its model now, so
  // its field and (for a child) its parent's are loaded again; one that loads the same value pushes nothing
  onModelChanged(async (cid) => {
    const id = String(Number(cid));
    changed(id);
    const link = parents.has(id) ? undefined : (await metaOf(id))?.parent;
    const p = parents.get(id) ?? (link && linkKind(link) === "subagent" && ID.test(String(link.sessionId)) ? String(Number(link.sessionId)) : undefined);
    if (p) changed(p);
  });

  onSessionDeleted(async (cid) => {
    const meta = await metaOf(cid);
    const link = meta?.parent;
    if (link && linkKind(link) === "subagent" && typeof link.sessionId === "string" && ID.test(link.sessionId)) {
      // a child: marked deleted in its parent's record (its name can be used again)
      parents.delete(String(Number(cid)));
      const pconv = await agent.harness.conversation(Number(link.sessionId) as any, context).catch(() => undefined);
      await pconv?.commit(async (tx: any) => {
        const doc = await tx.doc(SubagentsDoc, pconv.id);
        const r = Object.hasOwn(doc.agents, link.name) ? doc.agents[link.name] : undefined;
        // (Stage 10.4g, D495) the parent's workflow scheduler, asleep, passes again (a node's child gone; since Stage
        // 10.9t there are no slots, so a plain child's wake only costs a pass)
        if (r && r.sessionId === String(Number(cid))) { r.deletedAt = Date.now(); await wakeWorkflows(tx, pconv.id); }
      }, context).catch((e: any) => log(`session ${cid}: its parent's record not updated: ${errLine(e)}`));
      changed(link.sessionId);
    }
  });
  // (Stage 9.5g1, D449) a child back from the trash: its mark in its parent's record goes, while its name is still its own
  onSessionRestored(async (cid) => {
    const link = (await metaOf(cid))?.parent;
    if (!link || linkKind(link) !== "subagent" || typeof link.sessionId !== "string" || !ID.test(link.sessionId)) return;
    const pconv = await getSession(agent, link.sessionId);
    await pconv?.commit(async (tx: any) => {
      const doc = await tx.doc(SubagentsDoc, pconv.id);
      const r = Object.hasOwn(doc.agents, link.name) ? doc.agents[link.name] : undefined;
      if (r && r.sessionId === String(Number(cid))) { delete r.deletedAt; await wakeWorkflows(tx, pconv.id); }
    }, context).catch((e: any) => log(`session ${cid}: its parent's record not updated: ${errLine(e)}`));
    changed(link.sessionId);
  });
  // a parent: its children go with it (after its lock is released: deleteSession takes each child's). A linked session
  // (a subagent, a team member) starts no subagents (subagents.ts tool), so it has none to delete.
  onSessionDeleted(async (cid) => {
    if ((await metaOf(cid))?.parent) return;
    const doc: any = await agent.harness.snapshot(SubagentsDoc, Number(cid) as any, context).catch(() => undefined);
    for (const r of Object.values((doc?.agents ?? {}) as Record<string, ChildRecord>)) {
      const child = await getSession(agent, String(r.sessionId));
      if (child) await deleteLinked(child, String(r.sessionId), { log, closeStreamsOf, of: `subagent of ${cid}`, deleted: `a subagent of deleted session ${cid}` });
    }
  }, { after: true });
  return { changed };
}
