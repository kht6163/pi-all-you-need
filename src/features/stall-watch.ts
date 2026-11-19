/**
 * The stall watch (Stage 5.0g, D265; after pi-pocket (MIT) e3aa23d1, eb847968, 0b86ac49, 1d788305, without its hard stop,
 * MAX_STOPS, its owner alert and push: nothing is stopped). One timer for the whole server (STALL_LOOK_MS, unref'd; a look
 * still running skips the next tick), not a durable task per parent as pi-pocket's: what it judges by (agent.activity's
 * busy, limited and asking sets) is the server's, and "once" is kept by the mark it stores with the news.
 *
 * Each look: the sessions at work (agent.activity) that are linked (meta.parent: a subagent; Stage 5.0i adds a team's
 * members), each one's pi.live and its newest ACTIVITY_ENTRIES entries; src/stall.ts stallStep says which made no progress
 * for data/stall.json's time (or the running call's own timeout, when longer) and were not told yet. A subagent's news
 * goes to its parent in one commit with its mark (agent.tellSubagentsStalled -> subagents.ts tellStalled: a report
 * through the parent's courier, which wakes an idle parent; one batch for one look). A wait for a person (Ask) or for a
 * provider's limit is no stall and no quiet time. A message to it starts its wait over (ChildRecord.askedAt).
 *
 * Tests: PIAYN_STALL_LOOK_MS (a look every that many ms), PIAYN_SUBAGENT_STALLED_MS (src/stall.ts).
 */
import { LiveDoc } from "@earendil-works/pi-durable";
import { context, SessionMeta, type Agent } from "../agent.ts";
import { linkKind } from "../links.ts";
import { maskAll } from "../mask.ts";
import { ACTIVITY_ENTRIES, callTimeoutMs, lastProgressAt, progressPrint, STALL_LOOK_MS, stallStep, waitingOn, type StallItem, type StallSeen, type StallSettings } from "../stall.ts";
import { SubagentsDoc, type ChildRecord, type StallNews } from "../subagents.ts";
import type { Log } from "./route.ts";

const ID = /^\d{1,15}$/;
const own = (o: Record<string, any> | undefined, k: string) => (o && Object.hasOwn(o, k) ? o[k] : undefined);

/** One linked session at work, as a look read it: whose it is and what it waits on. */
type Watched = StallItem & { kind: "subagent"; parent: string; name: string; on: string };

export type StallWatchDeps = { agent: Agent; log: Log; stall: StallSettings; lookMs?: number };

export function registerStallWatch({ agent, log, stall, lookMs }: StallWatchDeps): { look: () => Promise<void>; marks: () => readonly string[] } {
  const every = lookMs ?? (Number(process.env.PIAYN_STALL_LOOK_MS) > 0 ? Number(process.env.PIAYN_STALL_LOOK_MS) : STALL_LOOK_MS);
  const snap = (doc: any, id: unknown): Promise<any> => agent.harness.snapshot(doc, Number(id) as any, context).catch(() => undefined);
  let seen: StallSeen = {};
  let marks: string[] = [];
  let failures = 0;

  /** A linked session at work, read for the look; undefined: not one the watch looks at. */
  const read = async (id: string): Promise<Watched | undefined> => {
    const meta = await snap(SessionMeta, id);
    const link = meta?.parent;
    if (!meta?.createdAt || meta.deletedAt || !link || link.ended || !ID.test(String(link.sessionId))) return undefined;
    if (linkKind(link) !== "subagent") return undefined;
    const parent = String(Number(link.sessionId)), name = String(link.name ?? "");
    const rec = own((await snap(SubagentsDoc, parent))?.agents, name) as ChildRecord | undefined;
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
      key: id, print: progressPrint(live), kind: "subagent", parent, name, on: on.what,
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
    if (!step.tell.length) return;
    // one commit per parent: its children's news in one batch
    const byParent = new Map<string, StallNews[]>();
    for (const t of step.tell) {
      const w = watched.find((x) => x.key === t.key)!;
      const list = byParent.get(w.parent) ?? [];
      list.push({ name: w.name, sessionId: w.key, quiet: t.quiet, on: w.on, mark: t.mark });
      byParent.set(w.parent, list);
    }
    for (const [parent, news] of byParent) {
      try {
        const told = await agent.tellSubagentsStalled(parent, news);
        for (const n of told) log(`session ${parent}: subagent ${maskAll(n).slice(0, 60)} stalled (no progress), its parent told`);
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
  const closed: any = (agent.harness as any).closed; // (the harness's close ends the watch)
  if (closed && typeof closed.then === "function") closed.then(() => clearInterval(timer), () => clearInterval(timer));
  return { look: () => (running ??= look().finally(() => { running = undefined; })), marks: () => marks };
}
