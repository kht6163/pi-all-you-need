/**
 * The subagents board (Stage 3.8i, D152; after pi-pocket (MIT) "Subagents board", 638e8f5 / 242bbbf): every subagent
 * of every session in one answer, for public/app.d/subagents-board.js.
 *
 * GET /api/subagents/board -> {sessions: [{id, title, archived, projectId, agents: [...], older: {done, stopped, failed}}],
 *   finishedCap, now}. One entry per parent session (a session that started subagents: kind "subagent" links only, not
 *   a team's members), read from its SubagentsDoc (src/subagents.ts); a child is {name, id, state, asked?, askedAt?,
 *   answeredAt?, error?, dismissed?, now?, queued?, lastAt?, stalled?, model?}: state working | failed | stopped | done (a child that answered and went
 *   idle); deleted children are left out. `now` (a working child only): what it does this moment, from its pi.live doc
 *   — {tool, arg} for the call it runs (a nested codemode call before its script), {text} for the answer it writes (its
 *   last characters), {thinking: true} before either, {compacting: true}. Stage 4.9j (D254): `queued` its waiting
 *   messages; `lastAt` (a working child with `now` read) its transcript's last activity, `stalled` once that is
 *   data/stall.json's time ago (src/stall.ts; not while it waits for a provider's limit). Stage 5.0k (D267): `model`
 *   {provider, modelId, thinking?, other?} the model it runs on now, always (not only when it differs: the session bar's
 *   chip keeps D111's "only when other"). Stage 5.2b (D273): state `queued` (asked, not yet at work: src/subagents.ts
 *   childQueued), and a working child's `progress` {turns, tools, more?, since?} (src/live-now.ts runProgress: its run so
 *   far; `since` its start, which a steer does not move as it moves askedAt). Every string is display-masked (maskAll)
 *   before it is cut. Bounded: a session keeps its BOARD_FINISHED newest finished children (done, stopped, a failure
 *   someone dismissed), the older ones only counted in `older`; a failure nobody dismissed always shows. An archived
 *   parent is listed only while one of its children works. At most BOARD_SESSIONS sessions (those with work or a
 *   failure first, then the most recent), and the `now` of at most BOARD_NOW children per answer.
 * GET / POST /api/subagents/settings {stalledMinutes} (Stage 4.9i, D254): when a child at work counts as stalled
 *   (1..10080 minutes, data/stall.json; 400 bad_stall_setting).
 * POST /api/subagents/dismiss {parent, name, at} -> {dismissed: true} | {dismissed: false, newer: true}: a failure
 *   someone dealt with. Stored durably in the parent's record (ChildRecord.dismissed = the failure's answeredAt), so it
 *   holds after a restart, and a newer failure (another answeredAt) needs someone again by itself. 404
 *   no_such_subagent (no such parent or child, or deleted), 409 subagent_not_failed, 400 bad_dismiss.
 *
 * Which sessions are parents: a child's meta names its parent (meta.parent). The first request scans the newest
 * BOARD_SCAN conversations' metas (one snapshot each, as GET /api/sessions does) and keeps the parents it found; a
 * session that starts working afterwards is looked at once (agent.activity: a new child works at once), and the scan is
 * done again after SCAN_TTL_MS. Live updates: the browser refetches while the board shows, on the `sessions` event
 * (which already names every working session, children included) and on a timer; no stream of its own.
 */
import { InboxDoc, LiveDoc } from "@earendil-works/pi-durable";
import { context, SessionMeta, type Agent } from "../agent.ts";
import { LINK_NAME, linkKind } from "../links.ts";
import { boardNow, callArgsIn, runProgress, type BoardNow, type RunProgress } from "../live-now.ts";
import { maskAll } from "../mask.ts";
import { childQueued, childStatus, SubagentsDoc, type ChildRecord } from "../subagents.ts";
import { ACTIVITY_ENTRIES, lastProgressAt, MAX_STALLED_MINUTES, STALLED_MINUTES, validStalledMinutes, type StallSettings } from "../stall.ts";
import type { Json, Log, RouteFn } from "./route.ts";

/** The finished children a session keeps on the board (pi-pocket BOARD_FINISHED): the newest; older ones are counted. */
export const BOARD_FINISHED = 24;
/** The most sessions in one answer. */
export const BOARD_SESSIONS = 100;
/** The most working children whose `now` one answer reads (each one or two reads). */
export const BOARD_NOW = 40;
/** How many conversations (newest first) the parent scan looks at. */
export const BOARD_SCAN = 1000;
/** How long a scan's parents are trusted before the next request scans again. */
export const SCAN_TTL_MS = 60_000;
/** The characters of asked / error / now kept (after masking). */
const TEXT = 200;
const ID = /^\d{1,15}$/;

/** (Stage 5.2b, D273) queued: asked and not yet at work (src/subagents.ts childQueued). */
export type BoardState = "working" | "queued" | "failed" | "stopped" | "done";
// (Stage 4.9i: what a working session does now lives in src/live-now.ts, which src/subagents.ts reads too)
export { argLine, boardNow, type BoardNow } from "../live-now.ts";
export type BoardAgent = {
  name: string; id: string; state: BoardState; asked?: string; askedAt?: number; answeredAt?: number; error?: string;
  dismissed?: true; now?: BoardNow;
  /** (Stage 4.9j, D254) its queued messages (any state); a working one's last activity (its transcript's newest model
   * timestamp) and whether that is `stalledMs` ago or more (never while it waits for a provider's limit). */
  queued?: number; lastAt?: number; stalled?: true;
  /** (Stage 5.0k, D267; after pi-pocket (MIT) a3783634) the model it runs on now and its thinking level ("off" left out),
   * other: not its parent's; absent when unknown. Display-masked. */
  model?: BoardModel;
  /** (Stage 5.2b, D273) a working one's run so far: turns, tools, more, since (its start; the elapsed time counts from it). */
  progress?: Omit<RunProgress, "now">;
  /** (Stage 5.2l, D276) a workflow node's child: its run, node and attempt (its Stop cancels the node). */
  workflow?: { run: string; node: string; attempt: number };
};
export type BoardModel = { provider: string; modelId: string; thinking?: string; other?: true };
export type BoardSession = {
  id: string; title: string; archived: boolean; projectId: string; agents: BoardAgent[];
  older: { done: number; stopped: number; failed: number };
};
export type Board = { sessions: BoardSession[]; finishedCap: number; now: number };

const clip = (s: unknown, n: number): string => maskAll(String(s ?? "")).replace(/\s+/g, " ").trim().slice(0, n);
const own = (o: Record<string, any>, k: string) => (Object.hasOwn(o, k) ? o[k] : undefined);


const finished = (a: BoardAgent) => a.state === "done" || a.state === "stopped" || (a.state === "failed" && a.dismissed === true);
const lastAt = (a: BoardAgent) => Math.max(a.answeredAt ?? 0, a.askedAt ?? 0);

/**
 * The board for the parents named (session ids). `busy(id)`: whether a session works now (agent.activity). Reads each
 * parent's meta and SubagentsDoc, each child's meta, and the pi.live doc (with a page of entries) of at most BOARD_NOW
 * working children. (Stage 5.3h) The cuts (BOARD_FINISHED, the archived rule, BOARD_SESSIONS) come from the records,
 * their metas and the activity alone, so a child's waiting messages and model (its inbox, and its agent document when
 * its meta does not say its level) are read only for the children shown: a parent with many finished children (a
 * workflow's attempts) read all of them for each answer, every 3 s while the board shows.
 */
export async function subagentsBoard(agent: Pick<Agent, "harness" | "projectOf"> & Partial<Pick<Agent, "pinnedRef" | "clampThinking">>, parents: Iterable<string>, busy: (id: string) => boolean, now: () => number = Date.now, stalledMs: number = STALLED_MINUTES * 60_000): Promise<Board> {
  const snap = (doc: any, id: unknown): Promise<any> => agent.harness.snapshot(doc, Number(id) as any, context).catch(() => undefined);
  /**
   * (Stage 5.0k, D267) The model a session runs on now: the server's --model pin (every session runs on it, at its level
   * clamped), else its meta's ownModel (every subagent's since its spawn, Stage 3.2h), else its agent document; undefined
   * when none says.
   */
  const modelOf = async (id: string, meta: any): Promise<{ provider: string; modelId: string; thinking: string } | undefined> => {
    const own = meta?.ownModel;
    let ref: { provider: string; modelId: string } | undefined, thinking = typeof own?.thinkingLevel === "string" ? own.thinkingLevel : "";
    if (own && typeof own.provider === "string" && typeof own.modelId === "string") ref = { provider: own.provider, modelId: own.modelId };
    if (!ref || !thinking) {
      const conv: any = await agent.harness.conversation(Number(id) as any, context).catch(() => undefined);
      const doc: any = conv ? await conv.agent(context).catch(() => undefined) : undefined;
      if (!ref && typeof doc?.model?.provider === "string" && typeof doc?.model?.modelId === "string") ref = { provider: doc.model.provider, modelId: doc.model.modelId };
      if (!thinking && typeof doc?.thinkingLevel === "string") thinking = doc.thinkingLevel;
    }
    const pin = agent.pinnedRef?.();
    if (pin) return { provider: pin.provider, modelId: pin.modelId, thinking: thinking && agent.clampThinking ? agent.clampThinking(pin, thinking) : thinking };
    return ref ? { ...ref, thinking } : undefined;
  };
  const boardModel = (m: { provider: string; modelId: string; thinking: string } | undefined, parent: { provider: string; modelId: string } | undefined): BoardModel | undefined => {
    if (!m) return undefined;
    const other = !!parent && (parent.provider !== m.provider || parent.modelId !== m.modelId);
    return { provider: clip(m.provider, 100), modelId: clip(m.modelId, 200), ...(m.thinking && m.thinking !== "off" ? { thinking: clip(m.thinking, 20) } : {}), ...(other ? { other: true as const } : {}) };
  };
  /** A child as the board shows it; `queued` and `model` once it is known to be shown (the fields in their order). */
  const agentOf = (name: string, id: string, state: BoardState, r: ChildRecord, queued = 0, model?: BoardModel): BoardAgent => ({
    name: clip(name, 60), id, state,
    ...(typeof r.asked === "string" && r.asked ? { asked: clip(r.asked, TEXT) } : {}),
    ...(r.askedAt ? { askedAt: r.askedAt } : {}), ...(r.answeredAt ? { answeredAt: r.answeredAt } : {}),
    ...(state === "failed" && r.error ? { error: clip(r.error, TEXT) } : {}),
    ...(state === "failed" && r.dismissed !== undefined && r.dismissed === r.answeredAt ? { dismissed: true as const } : {}),
    ...(queued ? { queued } : {}), ...(model ? { model } : {}),
    ...(r.workflow && /^wf\d{1,9}$/.test(r.workflow.run) ? { workflow: { run: r.workflow.run, node: clip(r.workflow.node, 30), attempt: Number(r.workflow.attempt) || 1 } } : {}),
  });
  /** What the rest of a shown child is read from: its record and meta (by the agent), its parent's meta (by the session). */
  const shownFrom = new Map<BoardAgent, { name: string; r: ChildRecord; meta: any }>();
  const parentMeta = new Map<BoardSession, any>();
  const sessions: BoardSession[] = [];
  for (const pid of new Set(parents)) {
    if (!ID.test(pid)) continue;
    const pm = await snap(SessionMeta, pid);
    if (!pm?.createdAt || pm.deletedAt || pm.parent || pm.pip) continue;
    const doc = await snap(SubagentsDoc, pid);
    const recs = Object.entries((doc?.agents ?? {}) as Record<string, ChildRecord>).sort((a, b) => (a[1].spawnedAt ?? 0) - (b[1].spawnedAt ?? 0));
    const agents: BoardAgent[] = [];
    for (const [name, r] of recs) {
      if (r.deletedAt || !ID.test(String(r.sessionId))) continue;
      const cm = await snap(SessionMeta, r.sessionId);
      if (!cm?.createdAt || cm.deletedAt) continue;
      const id = String(Number(r.sessionId));
      const st = childStatus(r, { deleted: false, busy: busy(id) });
      const state: BoardState = st === "working" || st === "failed" || st === "stopped" ? st : childQueued(r, busy(id)) ? "queued" : "done";
      const a = agentOf(name, id, state, r);
      shownFrom.set(a, { name, r, meta: cm });
      agents.push(a);
    }
    if (!agents.length) continue;
    if (pm.archivedAt && !agents.some((a) => a.state === "working")) continue; // archived: only while one works there
    // the newest finished ones stay; the others are counted
    const done = agents.filter(finished).sort((a, b) => lastAt(b) - lastAt(a));
    const cut = new Set(done.slice(BOARD_FINISHED));
    const older = { done: 0, stopped: 0, failed: 0 };
    for (const a of cut) older[a.state as keyof typeof older]++;
    const s: BoardSession = { id: String(Number(pid)), title: maskAll(String(pm.title || "")) || "(untitled)", archived: !!pm.archivedAt, projectId: agent.projectOf(pm), agents: agents.filter((a) => !cut.has(a)), older };
    parentMeta.set(s, pm);
    sessions.push(s);
  }
  // the sessions that need you or work first, then the most recent
  const urgent = (s: BoardSession) => s.agents.some((a) => a.state === "working" || (a.state === "failed" && !a.dismissed));
  const recent = (s: BoardSession) => Math.max(0, ...s.agents.map(lastAt));
  sessions.sort((a, b) => Number(urgent(b)) - Number(urgent(a)) || recent(b) - recent(a));
  sessions.length = Math.min(sessions.length, BOARD_SESSIONS);
  // the shown children's waiting messages and models (the parent's model once per session)
  for (const s of sessions) {
    const parentModel = await modelOf(s.id, parentMeta.get(s));
    for (let i = 0; i < s.agents.length; i++) {
      const a = s.agents[i]!, from = shownFrom.get(a)!;
      const queued = (((await snap(InboxDoc, a.id))?.items ?? []) as any[]).filter((it) => it?.mode !== "write").length;
      s.agents[i] = agentOf(from.name, a.id, a.state, from.r, queued, boardModel(await modelOf(a.id, from.meta), parentModel));
    }
  }
  // what the working ones do now: the most recently asked first, at most BOARD_NOW
  const working = sessions.flatMap((s) => s.agents).filter((a) => a.state === "working").sort((a, b) => (b.askedAt ?? 0) - (a.askedAt ?? 0)).slice(0, BOARD_NOW);
  const at = now();
  for (const a of working) {
    const live = await snap(LiveDoc, a.id);
    // one page of its newest entries: the arguments of the call it runs, and its last activity (Stage 4.9j)
    const conv: any = await agent.harness.conversation(Number(a.id) as any, context).catch(() => undefined);
    const items: any[] = conv ? ((await conv.entries({ order: "descending" }, ACTIVITY_ENTRIES, undefined, context).catch(() => undefined))?.items ?? []) : [];
    const n = await boardNow(live, async (callId) => callArgsIn(items, callId)).catch(() => undefined);
    if (n) a.now = n;
    // (Stage 5.2b) how far its run has come; the elapsed time counts from its start (not from askedAt: a steer moves that)
    const p = await runProgress(agent.harness, a.id, live).catch(() => undefined);
    if (p) { const { now: _now, ...rest } = p; a.progress = rest; }
    const last = lastProgressAt(items);
    if (last !== undefined) {
      a.lastAt = last;
      if (!(n && "limited" in n) && at - last >= stalledMs) a.stalled = true;
    }
  }
  return { sessions, finishedCap: BOARD_FINISHED, now: at };
}

/**
 * Mark a failure dismissed (dealt with) in its parent's record: refused when the child failed again since (`at` is not
 * its answeredAt any more), when it did not fail, or when there is no such child.
 */
export async function dismissFailure(agent: Pick<Agent, "harness">, parent: string, name: string, at: number): Promise<"ok" | "newer" | "not_failed" | "missing"> {
  const pm: any = await agent.harness.snapshot(SessionMeta, Number(parent) as any, context).catch(() => undefined);
  if (!pm?.createdAt || pm.deletedAt) return "missing";
  const conv: any = await agent.harness.conversation(Number(parent) as any, context).catch(() => undefined);
  if (!conv) return "missing";
  return conv.commit(async (tx: any) => {
    const doc = await tx.doc(SubagentsDoc, conv.id);
    const r = own(doc.agents, name) as ChildRecord | undefined;
    if (!r || r.deletedAt) return "missing";
    if (r.status !== "failed") return "not_failed";
    if (r.answeredAt !== at) return "newer";
    r.dismissed = at;
    return "ok";
  }, context);
}

export type SubagentBoardDeps = { route: RouteFn; json: Json; log: Log; agent: Agent; stall?: StallSettings };

export function registerSubagentBoardRoutes({ route, json, log, agent, stall }: SubagentBoardDeps): void {
  const parents = new Set<string>();
  let scannedAt = 0;
  let scanning: Promise<void> | undefined;
  /** Sessions looked at since the last scan (a new busy one is read once): bounded, cleared by each scan. */
  const looked = new Set<string>();
  const parentOf = (m: any): string | undefined => (m?.parent && linkKind(m.parent) === "subagent" && ID.test(String(m.parent.sessionId)) && m.createdAt && !m.deletedAt ? String(Number(m.parent.sessionId)) : undefined);
  const scan = async () => {
    const found = new Set<string>();
    let cursor: any, seen = 0;
    while (seen < BOARD_SCAN) {
      const c0 = cursor;
      const page: any = await agent.harness.commit((tx: any) => tx.scanConversations({ order: "descending" }, 200, c0), context);
      for (const c of page.items as any[]) {
        if (++seen > BOARD_SCAN) break;
        if (c.owner) continue;
        const p = parentOf(await agent.harness.snapshot(SessionMeta, c.id, context).catch(() => undefined));
        if (p) found.add(p);
      }
      if (!page.next) break;
      cursor = page.next;
    }
    parents.clear();
    for (const p of found) parents.add(p);
    looked.clear();
    scannedAt = Date.now();
  };
  const ensure = async () => {
    if (scannedAt && Date.now() - scannedAt < SCAN_TTL_MS) return;
    scanning ??= scan().finally(() => { scanning = undefined; });
    await scanning;
  };
  // a session that starts working after the scan: a new child names its parent (looked at once)
  agent.activity.onChange((e) => {
    if (!scannedAt) return;
    for (const id of e.busy) {
      if (looked.has(id) || parents.has(id)) continue;
      if (looked.size > 5000) looked.clear();
      looked.add(id);
      void agent.harness.snapshot(SessionMeta, Number(id) as any, context).then((m: any) => { const p = parentOf(m); if (p) parents.add(p); }).catch(() => {});
    }
  });

  route("/api/subagents/board", {}, async ({ req }) => {
    if (req.method !== "GET") return json(405, { error: "method not allowed" });
    await ensure();
    return json(200, await subagentsBoard(agent, parents, (id) => agent.activity.field(id).busy === true, Date.now, stall?.ms()));
  });

  route("/api/subagents/dismiss", {}, async ({ req, smallJson }) => {
    if (req.method !== "POST") return json(405, { error: "method not allowed" });
    const { body, error } = await smallJson(4 * 1024);
    if (error) return error;
    const parent = typeof body?.parent === "string" ? body.parent : "", name = typeof body?.name === "string" ? body.name : "", at = body?.at;
    if (!ID.test(parent) || !LINK_NAME.test(name) || !Number.isSafeInteger(at) || at <= 0) return json(400, { error: "parent (a session id), name and at (the failure's answeredAt) are required", code: "bad_dismiss" });
    const r = await dismissFailure(agent, parent, name, at);
    if (r === "missing") return json(404, { error: "no such subagent", code: "no_such_subagent" });
    if (r === "not_failed") return json(409, { error: "the subagent did not fail", code: "subagent_not_failed" });
    if (r === "ok") log(`session ${Number(parent)}: subagent ${name}'s failure dismissed`);
    return json(200, r === "ok" ? { dismissed: true } : { dismissed: false, newer: true });
  });

  // (Stage 4.9i, D254, src/stall.ts) when a subagent at work counts as stalled: data/stall.json
  if (stall) route("/api/subagents/settings", {}, async ({ req, smallJson }) => {
    if (req.method === "GET") return json(200, { stalledMinutes: stall.minutes() });
    if (req.method !== "POST") return json(405, { error: "method not allowed" });
    const { body, error } = await smallJson(4 * 1024);
    if (error) return error;
    const n = body?.stalledMinutes;
    if (!validStalledMinutes(n)) return json(400, { error: `stalledMinutes is a whole number from 1 to ${MAX_STALLED_MINUTES}`, code: "bad_stall_setting", params: { max: MAX_STALLED_MINUTES } });
    stall.set(n);
    log(`subagents: stalled after ${n} min`);
    return json(200, { stalledMinutes: n });
  });
}
