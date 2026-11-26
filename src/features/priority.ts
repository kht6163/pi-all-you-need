/**
 * The session list's failures (Stage 4.1e, D193; adapted from pi-pocket (MIT) 0.27.0 app.ts #failed / failedSubagents,
 * e45df854): what the Priority view's "Needs you" group shows besides a waiting Ask card (src/features/ask.ts).
 *
 * - failed: a session whose last run ended without an answer (Stage 4.7l, D224: pi-durable 1.5's pi.live.runFailure,
 *   a reason a Continue resumes: the model or the provider failed, no model, a fault, crashes, the turn limit; not Stop,
 *   not a reset, not a request the limit gate handed back to be sent again; agent.ts runFailureWhy), with why
 *   (display-masked, at most FAILURE_TEXT characters). Cleared when the session's next run starts. (Before 4.7l: its
 *   last answer's stopReason "error" only.)
 * - failedAgents: a session whose subagent's last run failed: the subagents' names (at most FAILED_AGENTS), cleared for
 *   one when its next run starts. A team member is a row of its own (its failure is its row's). A workflow's node
 *   (Stage 5.2l, D276) counts only once its run is over or paused (the agent deals with failures while it runs): its
 *   failed nodes then, from the run's state, cleared when a retry or an amendment starts it again.
 *
 * Both go through agent.activity (src/activity.ts): the list rows (listSessions), every `sessions` event (all of them, as
 * `limited`) and the browser's applyActivity. Kept in this process, as busy / endedAt; `failed` comes back after a
 * restart (Stage 4.7l: pi.live keeps runFailure; one read of each listed session's pi.live at start-up, as pi-pocket
 * e55e001d recovers its line), failedAgents does not. The check reads the ended session's meta and pi.live once per
 * run end (no per-row reads in the list).
 *
 * - linkedBusy (Stage 4.3b, D204; after pi-pocket (MIT) 71416647, f48b175c): a session whose linked sessions (subagents,
 *   which the list leaves out, and team members), at any depth, work. It waits for their reports while nothing runs in
 *   it, so it counts as at work too: the Priority view's Working group and its row's mark in every view. Each working
 *   session's parent is read from its meta once (kept, LINK_KEEP); the set is worked out again at every busy change.
 */
import { LiveDoc } from "@earendil-works/pi-durable";
import { context, listSessions, runFailureWhy, SessionMeta, type Agent } from "../agent.ts";
import { hiddenLink } from "../links.ts";
import { maskAll } from "../mask.ts";
import { runActive, WorkflowDoc } from "../workflows.ts";
import { onWorkflowsChanged } from "./workflows.ts";
import type { Log } from "./route.ts";
import { NUM_ID } from "../ids.ts";

/** How much of why a run failed each row carries (the list goes to every tab). */
export const FAILURE_TEXT = 120;
/** The most failed subagents a row names. */
export const FAILED_AGENTS = 5;

/** How many sessions' parents (or none) are kept for linkedBusy. */
export const LINK_KEEP = 5000;

/** The session a link points to (its parent), "" for none: no link, a team whose lead was deleted (ended), a bad id. */
export function linkParent(link: any): string {
  return link && !link.ended && NUM_ID.test(String(link.sessionId)) ? String(Number(link.sessionId)) : "";
}

/**
 * The sessions whose linked sessions, at any depth, work: every ancestor of a working session (parentOf: a session's
 * parent, or ""/undefined for none). A cycle or a long chain ends (each session once).
 */
export function linkedAtWork(busy: Iterable<string>, parentOf: (id: string) => string | undefined): Set<string> {
  const team = new Set<string>();
  for (const id of busy) {
    let p = parentOf(String(id));
    while (p && !team.has(p)) { team.add(p); p = parentOf(p); }
  }
  return team;
}

/** Why a conversation's last run failed, from its pi.live (agent.ts runFailureWhy), masked and cut: undefined when it did not. */
export function lastRunFailure(live: any): string | undefined {
  const raw = runFailureWhy(live);
  if (raw === undefined) return undefined;
  const why = maskAll(raw).replace(/\s+/g, " ").trim();
  return why.length > FAILURE_TEXT ? `${why.slice(0, FAILURE_TEXT - 1)}…` : why;
}

export function registerPriority({ agent, log }: { agent: Agent; log: Log }): void {
  /** A subagent's session -> its parent and name (learned when its run ended). */
  const childOf = new Map<string, { parent: string; name: string }>();
  /** A parent -> its failed subagents' names, in the order they failed. */
  const failedKids = new Map<string, string[]>();
  const setKid = (parent: string, name: string, failed: boolean) => {
    const was = failedKids.get(parent) ?? [];
    let next = was.filter((n) => n !== name);
    if (failed) next = [...next, name].slice(-FAILED_AGENTS);
    if (next.length) failedKids.set(parent, next); else failedKids.delete(parent);
    agent.activity.setFailedAgents(parent, next);
  };
  const check = async (id: string) => {
    const conv = await agent.harness.conversation(Number(id) as any, context).catch(() => undefined);
    if (!conv) return;
    const meta: any = await agent.harness.snapshot(SessionMeta, conv.id, context).catch(() => undefined);
    if (agent.activity.field(id).busy) return; // a next run started meanwhile
    const live: any = await agent.harness.snapshot(LiveDoc, conv.id, context).catch(() => undefined);
    if (!live || agent.activity.field(id).busy) return;
    const why = lastRunFailure(live);
    const link = meta?.parent;
    if (meta?.workflow) return; // (Stage 5.2l: a node's failure is its run's, below)
    if (link && hiddenLink(link) && !link.ended && NUM_ID.test(String(link.sessionId))) {
      const parent = String(Number(link.sessionId)), name = maskAll(String(link.name ?? `#${id}`)).slice(0, 60);
      childOf.set(id, { parent, name });
      while (childOf.size > 2000) childOf.delete(childOf.keys().next().value!);
      setKid(parent, name, why !== undefined);
      return;
    }
    if (!meta?.createdAt || meta.deletedAt || meta.pip) return;
    agent.activity.setFailed(id, why);
    if (why) log(`session ${id}: its run failed`);
  };
  // (Stage 4.3b, D204) linkedBusy: each working session's parents, up its chain, read once each
  const parentOf = new Map<string, string>();
  let linkGen = 0;
  const relink = async (busy: readonly string[]) => {
    const gen = ++linkGen;
    const todo = [...busy], looked = new Set<string>();
    while (todo.length) {
      const id = todo.pop()!;
      if (looked.has(id)) continue;
      looked.add(id);
      if (!parentOf.has(id)) {
        let meta: any;
        try { meta = await agent.harness.snapshot(SessionMeta, Number(id) as any, context); } catch { continue; } // (read again next time)
        parentOf.set(id, linkParent(meta?.parent));
        while (parentOf.size > LINK_KEEP) parentOf.delete(parentOf.keys().next().value!);
      }
      const p = parentOf.get(id);
      if (p) todo.push(p);
    }
    if (gen === linkGen) agent.activity.setLinkedBusy(linkedAtWork(busy, (id) => parentOf.get(id)));
  };
  void relink(agent.activity.snapshot().busy).catch(() => {});
  // (Stage 4.7l) a failed run's line after a restart: each listed session's pi.live, read once (a run that started or
  // ended meanwhile has said its own)
  const recover = async () => {
    for (const row of await listSessions(agent)) {
      const id = String(row.id), f = agent.activity.field(id);
      if (f.busy || f.endedAt !== undefined || f.failed !== undefined) continue;
      const live: any = await agent.harness.snapshot(LiveDoc, Number(id) as any, context).catch(() => undefined);
      const why = live ? lastRunFailure(live) : undefined;
      const now = agent.activity.field(id);
      if (why && !now.busy && now.endedAt === undefined && now.failed === undefined) agent.activity.setFailed(id, why);
    }
  };
  void recover().catch((e) => log(`run failures not read: ${maskAll(String(e?.message ?? e))}`));
  // (Stage 5.2l) a parent's workflow moved on: its nodes that failed in a run that is over or paused need someone
  onWorkflowsChanged((parent) => {
    void (async () => {
      const doc: any = await agent.harness.snapshot(WorkflowDoc, Number(parent) as any, context).catch(() => undefined);
      for (const [rid, run] of Object.entries((doc?.runs ?? {}) as Record<string, any>)) {
        const settled = !runActive(run) || run.status === "paused";
        for (const [node, n] of Object.entries((run?.nodes ?? {}) as Record<string, any>)) {
          if (!n?.sessionId) continue;
          const name = maskAll(`${rid}-${node}`).slice(0, 60);
          const failed = settled && n.state === "failed";
          if (failed !== (failedKids.get(parent)?.includes(name) ?? false)) setKid(parent, name, failed);
        }
      }
    })().catch(() => {});
  });
  agent.activity.onChange((e) => {
    void relink(e.busy).catch(() => {});
    for (const id of e.busy) {
      if (agent.activity.field(id).failed !== undefined) agent.activity.setFailed(id, undefined);
      const kid = childOf.get(id);
      if (kid && failedKids.get(kid.parent)?.includes(kid.name)) setKid(kid.parent, kid.name, false);
    }
    for (const id of Object.keys(e.ended ?? {})) void check(id).catch(() => {});
  });
}
