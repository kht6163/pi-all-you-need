/**
 * Which sessions are subagents' parents (Stage 5.6a, D291; was src/features/subagents-board.ts's own scan, Stage 3.8i):
 * one instance per agent, which the subagents board (its sessions) and src/features/priority.ts (its failedAgents
 * after a restart) both read.
 *
 * A child's meta names its parent (meta.parent, kind "subagent"). ensure() scans the newest BOARD_SCAN conversations'
 * metas (one snapshot each, as GET /api/sessions does) and keeps the parents it found, again once SCAN_TTL_MS passed; a
 * session that starts working after a scan is looked at once (agent.activity: a new child works at once), so its
 * parent joins without another scan, and so does a session whose subagents changed (onSubagentsChanged: a spawn, a
 * report; Stage 5.6b: a child whose run failed at once was in no busy set the activity pushed, and its parent was left
 * off the board until the next scan: after a restart always). Stage 5.6e: what joins while a scan runs stays after it.
 */
import { context, SessionMeta, type Agent } from "../agent.ts";
import { NUM_ID as ID } from "../ids.ts";
import { linkKind } from "../links.ts";
import { onSubagentsChanged } from "./subagents.ts";

/** How many conversations (newest first) the parent scan looks at. */
export const BOARD_SCAN = 1000;
/** How long a scan's parents are trusted before the next ensure() scans again. */
export const SCAN_TTL_MS = 60_000;

export type SubagentParents = {
  /** Scans when there was none or the last one is older than SCAN_TTL_MS (one at a time). */
  ensure: () => Promise<void>;
  /** The parents known now. */
  list: () => ReadonlySet<string>;
};

/** A session's parent from its meta: a live subagent's (kind "subagent"), else undefined. */
export const subagentParentOf = (m: any): string | undefined => (m?.parent && linkKind(m.parent) === "subagent" && ID.test(String(m.parent.sessionId)) && m.createdAt && !m.deletedAt ? String(Number(m.parent.sessionId)) : undefined);

const instances = new WeakMap<object, SubagentParents>();

/** The parents of `agent`'s sessions (one instance per agent: its activity listener once). */
export function subagentParents(agent: Pick<Agent, "harness" | "activity">): SubagentParents {
  const had = instances.get(agent);
  if (had) return had;
  const parents = new Set<string>();
  let scannedAt = 0;
  let scanning: Promise<void> | undefined;
  /** Sessions looked at since the last scan (a new busy one is read once): bounded, cleared by each scan. */
  const looked = new Set<string>();
  /**
   * (Stage 5.6e) The parents heard of while a scan runs (a spawn, a child at work): kept over its result. The scan reads
   * the newest conversations first, so a child made after it read that page is not in it, and its parent, added by the
   * spawn's change, went with the scan's clear until the next scan (60 s; the server's start-up scan runs as people
   * already work).
   */
  let during: Set<string> | undefined;
  const add = (p: string) => { parents.add(p); during?.add(p); };
  const scan = async () => {
    const found = new Set<string>();
    during = new Set();
    try {
      let cursor: any, seen = 0;
      while (seen < BOARD_SCAN) {
        const c0 = cursor;
        const page: any = await agent.harness.commit((tx: any) => tx.scanConversations({ order: "descending" }, 200, c0), context);
        for (const c of page.items as any[]) {
          if (++seen > BOARD_SCAN) break;
          if (c.owner) continue;
          const p = subagentParentOf(await agent.harness.snapshot(SessionMeta, c.id, context).catch(() => undefined));
          if (p) found.add(p);
        }
        if (!page.next) break;
        cursor = page.next;
      }
      parents.clear();
      for (const p of [...found, ...during]) parents.add(p);
      looked.clear();
      scannedAt = Date.now();
    } finally { during = undefined; }
  };
  const ensure = async () => {
    if (scannedAt && Date.now() - scannedAt < SCAN_TTL_MS) return;
    scanning ??= scan().finally(() => { scanning = undefined; });
    await scanning;
  };
  // a session that starts working after the scan, or while the first one runs (Stage 5.6e): a new child names its parent
  // (looked at once)
  agent.activity.onChange((e) => {
    if (!scannedAt && !scanning) return;
    for (const id of e.busy) {
      if (looked.has(id) || parents.has(id)) continue;
      if (looked.size > 5000) looked.clear();
      looked.add(id);
      void agent.harness.snapshot(SessionMeta, Number(id) as any, context).then((m: any) => { const p = subagentParentOf(m); if (p) add(p); }).catch(() => {});
    }
  });
  onSubagentsChanged((p) => { if (ID.test(p)) add(p); });
  const it: SubagentParents = { ensure, list: () => parents };
  instances.set(agent, it);
  return it;
}
