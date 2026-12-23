/**
 * The session list's failures (Stage 4.1e, D193; adapted from pi-pocket (MIT) 0.27.0 app.ts #failed / failedSubagents,
 * e45df854): what the Priority view's "Needs you" group shows besides a waiting Ask card (src/features/ask.ts).
 *
 * - failed: a session whose last run ended without an answer (Stage 4.7l, D224: pi-durable 1.5's pi.live.runFailure,
 *   a reason a Continue resumes: the model or the provider failed, no model, a fault, crashes, the turn limit; not Stop,
 *   not a reset, not a request the limit gate handed back to be sent again; agent.ts runFailureWhy), with why
 *   (display-masked, at most FAILURE_TEXT characters). Cleared when the session's next run starts. (Before 4.7l: its
 *   last answer's stopReason "error" only.)
 * - failedAgents: a session whose subagents need someone: their names (at most FAILED_AGENTS, the latest failures).
 *   Stage 5.6a (D291): from the parent's durable records, the judgement the subagents board shows too (src/subagents.ts
 *   childNeedsYou: a failure nobody dismissed, not at work, a workflow node's once its run is over or paused, Stage
 *   5.2l), counted again when its subagents change (onSubagentsChanged: a report, a dismissal, a delete), its workflows
 *   move on (onWorkflowsChanged) or a child starts or stops working, and at start-up for every parent the shared scan
 *   finds (src/features/subagent-parents.ts), so a failure and a dismissal hold after a restart. A team member is a row
 *   of its own (its failure is its row's). A run a person started in a child (not in its record) is not counted.
 *
 * Both go through agent.activity (src/activity.ts): the list rows (listSessions), every `sessions` event (all of them, as
 * `limited`) and the browser's applyActivity. Kept in this process, as busy / endedAt; `failed` comes back after a
 * restart (Stage 4.7l: pi.live keeps runFailure; one read of each listed session's pi.live at start-up, as pi-pocket
 * e55e001d recovers its line), and failedAgents does (above). The check reads the ended session's meta and pi.live
 * once per run end (no per-row reads in the list).
 *
 * - linkedBusy (Stage 4.3b, D204; after pi-pocket (MIT) 71416647, f48b175c): a session whose linked sessions (subagents,
 *   which the list leaves out, and team members), at any depth, work. It waits for their reports while nothing runs in
 *   it, so it counts as at work too: the Priority view's Working group and its row's mark in every view. Each working
 *   session's parent is read from its meta once (kept, LINK_KEEP); the set is worked out again at every busy change.
 */
import { LiveDoc } from "@earendil-works/pi-durable";
import { context, listSessions, runFailureWhy, SessionMeta, type Agent } from "../agent.ts";
import { hiddenLink } from "../links.ts";
import { errLine, maskAll, maskClip } from "../mask.ts";
import { childNeedsYou, SubagentsDoc, type ChildRecord } from "../subagents.ts";
import { runActive, WorkflowDoc } from "../workflows.ts";
import { subagentParents } from "./subagent-parents.ts";
import { onSubagentsChanged } from "./subagents.ts";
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
  return maskClip(raw, FAILURE_TEXT, { tidy: (s) => s.replace(/\s+/g, " ").trim(), more: "…" });
}

/**
 * (Stage 5.6a, D291) The names of a parent's subagents that need someone (childNeedsYou), the latest failures last, at
 * most FAILED_AGENTS: from its SubagentsDoc (`agents`), its WorkflowDoc's runs (a node's), `busy` (agent.activity).
 */
export function needsYouNames(agents: Record<string, ChildRecord> | undefined, runs: Record<string, any> | undefined, busy: (id: string) => boolean): string[] {
  const out: { name: string; at: number }[] = [];
  for (const [name, r] of Object.entries(agents ?? {})) {
    const run = r.workflow && runs && Object.hasOwn(runs, r.workflow.run) ? runs[r.workflow.run] : undefined;
    const runSettled = !run || !runActive(run) || run.status === "paused";
    if (childNeedsYou(r, { busy: busy(String(r.sessionId)), runSettled })) out.push({ name: maskClip(name, 60), at: r.answeredAt ?? 0 });
  }
  return out.sort((a, b) => a.at - b.at).slice(-FAILED_AGENTS).map((x) => x.name);
}

/** The returned function (Stage 13.0i): the masking switch changed, so the failures and names kept masked are read again. */
export function registerPriority({ agent, log }: { agent: Agent; log: Log }): () => void {
  // (Stage 5.6a, D291) a parent's subagents that need someone, from its records (the board's judgement); a count that a
  // later one overtook is dropped
  const counting = new Map<string, number>();
  let countSeq = 0;
  const recount = async (parent: string) => {
    const n = ++countSeq;
    counting.set(parent, n);
    const doc: any = await agent.harness.snapshot(SubagentsDoc, Number(parent) as any, context).catch(() => undefined);
    const agents = (doc?.agents ?? {}) as Record<string, ChildRecord>;
    const nodes = Object.values(agents).some((r) => r.workflow && r.status === "failed");
    const wf: any = nodes ? await agent.harness.snapshot(WorkflowDoc, Number(parent) as any, context).catch(() => undefined) : undefined;
    if (counting.get(parent) !== n) return;
    counting.delete(parent);
    agent.activity.setFailedAgents(parent, needsYouNames(agents, wf?.runs, (id) => agent.activity.field(id).busy === true));
  };
  const recountLater = (parent: string) => { void recount(String(Number(parent))).catch(() => {}); };
  onSubagentsChanged(recountLater);
  onWorkflowsChanged(recountLater);
  // at start-up: every parent the shared scan finds, one after another (the listen is not held up)
  const parents = subagentParents(agent);
  void (async () => {
    await parents.ensure();
    for (const p of [...parents.list()]) await recount(p).catch(() => {});
  })().catch((e) => log(`failed subagents not counted: ${errLine(e)}`));
  const check = async (id: string, again = false) => {
    const conv = await agent.harness.conversation(Number(id) as any, context).catch(() => undefined);
    if (!conv) return;
    const meta: any = await agent.harness.snapshot(SessionMeta, conv.id, context).catch(() => undefined);
    if (agent.activity.field(id).busy) return; // a next run started meanwhile
    const live: any = await agent.harness.snapshot(LiveDoc, conv.id, context).catch(() => undefined);
    if (!live || agent.activity.field(id).busy) return;
    const why = lastRunFailure(live);
    // (a subagent's failure is its parent's failedAgents, counted from the parent's records: recount)
    if (meta?.parent && hiddenLink(meta.parent)) return;
    if (!meta?.createdAt || meta.deletedAt || meta.pip) return;
    agent.activity.setFailed(id, why);
    if (why && !again) log(`session ${id}: its run failed`);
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
  void relink(agent.activity.busyIds()).catch(() => {});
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
  // (Stage 5.6a) a child that starts or stops working: its parent counted again (one at work needs nobody)
  let wasBusy = new Set<string>();
  const parentAgain = async (id: string) => {
    if (!parentOf.has(id)) {
      const meta: any = await agent.harness.snapshot(SessionMeta, Number(id) as any, context).catch(() => undefined);
      if (!meta) return;
      parentOf.set(id, linkParent(meta.parent));
      while (parentOf.size > LINK_KEEP) parentOf.delete(parentOf.keys().next().value!);
    }
    const p = parentOf.get(id);
    if (p) await recount(p);
  };
  agent.activity.onChange((e) => {
    void relink(e.busy).catch(() => {});
    const now = new Set(e.busy);
    for (const id of e.busy) {
      if (agent.activity.field(id).failed !== undefined) agent.activity.setFailed(id, undefined);
      if (!wasBusy.has(id)) void parentAgain(id).catch(() => {});
    }
    for (const id of wasBusy) if (!now.has(id)) void parentAgain(id).catch(() => {});
    wasBusy = now;
    for (const id of Object.keys(e.ended ?? {})) void check(id).catch(() => {});
  });
  return () => {
    const { failed, failedAgents } = agent.activity.snapshot();
    for (const id of Object.keys(failed ?? {})) void check(id, true).catch(() => {});
    for (const id of Object.keys(failedAgents ?? {})) recountLater(id);
  };
}
