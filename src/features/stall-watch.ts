/**
 * The stall watch (Stage 5.0g, D265; after pi-pocket (MIT) e3aa23d1, eb847968, 0b86ac49, 1d788305, without its hard stop,
 * MAX_STOPS, its owner alert and push: nothing is stopped). One timer for the whole server (STALL_LOOK_MS, unref'd; a look
 * still running skips the next tick), not a durable task per parent as pi-pocket's: what it judges by (agent.activity's
 * busy, limited and asking sets) is the server's, and "once" is kept by the mark it stores with the news.
 *
 * Each look: the sessions at work (agent.activity) that are linked (meta.parent: a subagent, or since Stage 5.0i a team
 * member, whoever started its run: a person's message too), each one's pi.live and its newest ACTIVITY_ENTRIES entries; src/stall.ts stallStep says which made no progress
 * for data/stall.json's time (or the running call's own timeout, when longer) and were not told yet. A subagent's news
 * goes to its parent in one commit with its mark (agent.tellSubagentsStalled -> subagents.ts tellStalled: a report
 * through the parent's courier, which wakes an idle parent; one batch for one look). A wait for a person (Ask) or for a
 * provider's limit is no stall and no quiet time (a member that waits stays watched). A message to it starts its wait
 * over (ChildRecord.askedAt, TeamMember.askedAt). A team member's news goes to its lead (agent.tellTeamStalled -> teams.ts
 * tellStalled: the mark, then a team message from it, note "stalled", not counted toward the relay count).
 *
 * Each look also gives agent.activity the sessions stalled now (Stage 5.0j: the rows' and Running now's marks, the
 * Priority view's Needs you; Stage 5.6a, D291: the subagents board's and the subagent tool's list's too, which no
 * longer judge for themselves), which it drops at once when one stops working. The first look runs at once when the
 * server starts (Stage 5.6a): a stall told before a restart is marked again without waiting a look's time (stallStep
 * continues its stored spell).
 *
 * Tests: PIAYN_STALL_LOOK_MS (a look every that many ms), PIAYN_SUBAGENT_STALLED_MS (src/stall.ts).
 */
import { LiveDoc } from "@earendil-works/pi-durable";
import { context, SessionMeta, type Agent } from "../agent.ts";
import { linkKind } from "../links.ts";
import { maskAll } from "../mask.ts";
import { ACTIVITY_ENTRIES, callTimeoutMs, lastProgressAt, progressPrint, STALL_LOOK_MS, stallStep, waitingOn, type StallItem, type StallSeen, type StallSettings } from "../stall.ts";
import { SubagentsDoc, type ChildRecord, type StallNews } from "../subagents.ts";
import { TeamDoc, type TeamMember } from "../teams.ts";
import type { Log } from "./route.ts";
import { NUM_ID as ID } from "../ids.ts";

const own = (o: Record<string, any> | undefined, k: string) => (o && Object.hasOwn(o, k) ? o[k] : undefined);

/** One linked session at work, as a look read it: whose it is and what it waits on. */
type Watched = StallItem & { kind: "subagent" | "team"; parent: string; name: string; on: string };

export type StallWatchDeps = { agent: Agent; log: Log; stall: StallSettings; lookMs?: number };

export function registerStallWatch({ agent, log, stall, lookMs }: StallWatchDeps): { look: () => Promise<void>; marks: () => readonly { key: string; since: number }[] } {
  const every = lookMs ?? (Number(process.env.PIAYN_STALL_LOOK_MS) > 0 ? Number(process.env.PIAYN_STALL_LOOK_MS) : STALL_LOOK_MS);
  const snap = (doc: any, id: unknown): Promise<any> => agent.harness.snapshot(doc, Number(id) as any, context).catch(() => undefined);
  let seen: StallSeen = {};
  let marks: { key: string; since: number }[] = [];
  let failures = 0;

  /** A linked session at work, read for the look; undefined: not one the watch looks at. */
  const read = async (id: string): Promise<Watched | undefined> => {
    const meta = await snap(SessionMeta, id);
    const link = meta?.parent;
    if (!meta?.createdAt || meta.deletedAt || !link || link.ended || !ID.test(String(link.sessionId))) return undefined;
    const kind = linkKind(link);
    if (kind !== "subagent" && kind !== "team") return undefined;
    const parent = String(Number(link.sessionId)), name = String(link.name ?? "");
    // (Stage 5.0i) a team member's record is its lead's TeamDoc's
    const rec = (kind === "subagent" ? own((await snap(SubagentsDoc, parent))?.agents, name) : own((await snap(TeamDoc, parent))?.members, name)) as (ChildRecord | TeamMember) | undefined;
    if (!rec || rec.deletedAt || String(rec.sessionId) !== id) return undefined;
    const live = await snap(LiveDoc, id);
    if (live?.run === undefined) return undefined;
    const conv: any = await agent.harness.conversation(Number(id) as any, context).catch(() => undefined);
    const items: any[] = conv ? ((await conv.entries({ order: "descending" }, ACTIVITY_ENTRIES, undefined, context).catch(() => undefined))?.items ?? []) : [];
    const on = waitingOn(live);
    const f = agent.activity.field(id);
    const timeoutMs = callTimeoutMs(items, on.callId);
    const lastAt = lastProgressAt(items);
    return {
      key: id, print: progressPrint(live), kind, parent, name, on: on.what,
      paused: f.limited === true || f.asking === true || live.generation?.deferred !== undefined,
      ...(lastAt !== undefined ? { lastAt } : {}), ...(rec.askedAt ? { askedAt: rec.askedAt } : {}),
      ...(timeoutMs !== undefined ? { timeoutMs } : {}), ...(rec.stall ? { stored: rec.stall } : {}),
    };
  };

  let running: Promise<void> | undefined;
  const look = async (): Promise<void> => {
    const watched: Watched[] = [];
    for (const id of agent.activity.snapshot().busy) {
      const w = await read(String(id)).catch(() => undefined);
      if (w) watched.push(w);
    }
    const step = stallStep(seen, watched, Date.now(), stall.ms());
    seen = step.seen;
    marks = step.marks;
    // (Stage 5.0j) the rows' marks: each stalled session's own (a team member's row is listed), and a subagent's on its
    // parent's row (the list leaves subagents out); the lead's row names nobody
    agent.activity.setStalled(marks.map((m) => { const w = watched.find((x) => x.key === m.key)!; return { id: m.key, since: m.since, ...(w.kind === "subagent" ? { parent: w.parent, name: maskAll(w.name).slice(0, 60) } : {}) }; }));
    if (!step.tell.length) return;
    // one commit per parent (a subagent's) or lead (a team member's): its news in one batch
    const byParent = new Map<string, { kind: Watched["kind"]; parent: string; news: StallNews[] }>();
    for (const t of step.tell) {
      const w = watched.find((x) => x.key === t.key)!;
      const k = `${w.kind}:${w.parent}`;
      const g = byParent.get(k) ?? { kind: w.kind, parent: w.parent, news: [] };
      g.news.push({ name: w.name, sessionId: w.key, quiet: t.quiet, on: w.on, mark: t.mark });
      byParent.set(k, g);
    }
    for (const { kind, parent, news } of byParent.values()) {
      try {
        const told = kind === "subagent" ? await agent.tellSubagentsStalled(parent, news) : await agent.tellTeamStalled(parent, news);
        for (const n of told) log(`session ${parent}: ${kind === "subagent" ? "subagent" : "team member"} ${maskAll(n).slice(0, 60)} stalled (no progress), ${kind === "subagent" ? "its parent" : "its lead"} told`);
      } catch (e: any) {
        if (failures++ < 5) log(`stall watch: session ${parent} not told: ${maskAll(String(e?.message ?? e)).slice(0, 200)}`);
      }
    }
  };
  const tick = () => {
    if (running) return; // the last look still runs
    running = look().catch((e: any) => { if (failures++ < 5) log(`stall watch: ${maskAll(String(e?.message ?? e)).slice(0, 200)}`); }).finally(() => { running = undefined; });
  };
  const timer = setInterval(tick, every);
  (timer as any).unref?.();
  tick(); // (Stage 5.6a) the first look now, not a look's time after the start
  const closed: any = (agent.harness as any).closed; // (the harness's close ends the watch)
  if (closed && typeof closed.then === "function") closed.then(() => clearInterval(timer), () => clearInterval(timer));
  return { look: () => (running ??= look().finally(() => { running = undefined; })), marks: () => marks };
}
