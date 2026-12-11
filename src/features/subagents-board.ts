/**
 * The subagents board (Stage 3.8i, D152; after pi-pocket (MIT) "Subagents board", 638e8f5 / 242bbbf): every subagent
 * of every session in one answer, for public/app.d/subagents-board.js.
 *
 * GET /api/subagents/board -> {sessions: [{id, title, archived, projectId, agents: [...], older: {done, stopped, failed}}],
 *   finishedCap, now}. One entry per parent session (a session that started subagents: kind "subagent" links only, not
 *   a team's members), read from its SubagentsDoc (src/subagents.ts); a child is {name, id, state, asked?, askedAt?,
 *   answeredAt?, error?, dismissed?, needs?, now?, queued?, lastAt?, stalled?, model?}: state working | failed | stopped | done (a child that answered and went
 *   idle); deleted children are left out. `now` (a working child only): what it does this moment, from its pi.live doc
 *   — {tool, arg} for the call it runs (a nested codemode call before its script), {text} for the answer it writes (its
 *   last characters), {thinking: true} before either, {compacting: true}. Stage 4.9j (D254): `queued` its waiting
 *   messages; `lastAt` (a working child with `now` read) its transcript's last activity (shown only). Stage 5.6a (D291):
 *   `stalled` since when the stall watch calls a working child stalled (agent.activity's mark, src/features/stall-watch.ts:
 *   it knows a call's own timeout, an Ask, a provider's limit; the board judges nothing of its own), `needs` a failure
 *   that needs someone (src/subagents.ts childNeedsYou: nobody dismissed it, a workflow node's run is over or paused;
 *   the Priority view's failedAgents are the same). Stage 5.0k (D267): `model`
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
 *   holds after a restart, and a newer failure (another answeredAt) needs someone again by itself; the parent's row
 *   (the Priority view) follows at once (Stage 5.6a: src/features/subagents.ts noteSubagentsChanged). 404
 *   no_such_subagent (no such parent or child, or deleted), 409 subagent_not_failed, 400 bad_dismiss.
 *
 * Which sessions are parents: src/features/subagent-parents.ts (Stage 5.6a: shared with the Priority view). Live
 * updates: the browser refetches while the board shows, on the `sessions` event (which already names every working
 * session, children included) and on a timer; no stream of its own.
 */
import { InboxDoc, LiveDoc } from "@earendil-works/pi-durable";
import { context, SessionMeta, type Agent } from "../agent.ts";
import { LINK_NAME } from "../links.ts";
import { boardNow, callArgsIn, clip, runProgress, type BoardNow, type RunProgress } from "../live-now.ts";
import { maskAll } from "../mask.ts";
import { refuse, Refusal, refusalReply } from "../refusal.ts";
import { childNeedsYou, childQueued, childStatus, SubagentsDoc, type ChildRecord } from "../subagents.ts";
import { ACTIVITY_ENTRIES, lastProgressAt, MAX_STALLED_MINUTES, validStalledMinutes, type StallSettings } from "../stall.ts";
import { runActive, WorkflowDoc } from "../workflows.ts";
import type { Json, Log, RouteFn } from "./route.ts";
import { subagentParents } from "./subagent-parents.ts";
import { noteSubagentsChanged } from "./subagents.ts";
import { NUM_ID as ID } from "../ids.ts";

/** The finished children a session keeps on the board (pi-pocket BOARD_FINISHED): the newest; older ones are counted. */
export const BOARD_FINISHED = 24;
/** The most sessions in one answer. */
export const BOARD_SESSIONS = 100;
/** The most working children whose `now` one answer reads (each one or two reads). */
export const BOARD_NOW = 40;
/** The characters of asked / error / now kept (after masking). */
const TEXT = 200;

/** (Stage 5.2b, D273) queued: asked and not yet at work (src/subagents.ts childQueued). */
export type BoardState = "working" | "queued" | "failed" | "stopped" | "done";
// (Stage 4.9i: what a working session does now lives in src/live-now.ts, which src/subagents.ts reads too)
export { argLine, boardNow, type BoardNow } from "../live-now.ts";
export type BoardAgent = {
  name: string; id: string; state: BoardState; asked?: string; askedAt?: number; answeredAt?: number; error?: string;
  dismissed?: true;
  /** (Stage 5.6a, D291) its failure needs someone (src/subagents.ts childNeedsYou), as the Priority view counts it. */
  needs?: true;
  now?: BoardNow;
  /** (Stage 4.9j, D254) its queued messages (any state); a working one's last activity (its transcript's newest model
   * timestamp). Stage 5.6a (D291): stalled, since when the stall watch calls it so (agent.activity), else absent. */
  queued?: number; lastAt?: number; stalled?: number;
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

const own = (o: Record<string, any>, k: string) => (Object.hasOwn(o, k) ? o[k] : undefined);


const finished = (a: BoardAgent) => a.state === "done" || a.state === "stopped" || (a.state === "failed" && a.dismissed === true);
const lastAt = (a: BoardAgent) => Math.max(a.answeredAt ?? 0, a.askedAt ?? 0);

/**
 * The board for the parents named (session ids). `busy(id)`: whether a session works now (agent.activity); `stalledOf(id)`
 * since when the stall watch calls one at work stalled (agent.activity's mark), undefined when it does not. Reads each
 * parent's meta and SubagentsDoc (and its WorkflowDoc when a child is a node), each child's meta, and the pi.live doc (with a page of entries) of at most BOARD_NOW
 * working children. (Stage 5.3h) The cuts (BOARD_FINISHED, the archived rule, BOARD_SESSIONS) come from the records,
 * their metas and the activity alone, so a child's waiting messages and model (its inbox, and its agent document when
 * its meta does not say its level) are read only for the children shown: a parent with many finished children (a
 * workflow's attempts) read all of them for each answer, every 3 s while the board shows.
 */
export async function subagentsBoard(agent: Pick<Agent, "harness" | "projectOf"> & Partial<Pick<Agent, "pinnedRef" | "clampThinking">>, parents: Iterable<string>, busy: (id: string) => boolean, now: () => number = Date.now, stalledOf: (id: string) => number | undefined = () => undefined): Promise<Board> {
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
  /** A child as the board shows it; `queued` and `model` once it is known to be shown (the fields in their order).
   * `settled`: a node's run is over or paused (childNeedsYou). */
  const agentOf = (name: string, id: string, state: BoardState, r: ChildRecord, settled: boolean, queued = 0, model?: BoardModel): BoardAgent => ({
    name: clip(name, 60), id, state,
    ...(typeof r.asked === "string" && r.asked ? { asked: clip(r.asked, TEXT) } : {}),
    ...(r.askedAt ? { askedAt: r.askedAt } : {}), ...(r.answeredAt ? { answeredAt: r.answeredAt } : {}),
    ...(state === "failed" && r.error ? { error: clip(r.error, TEXT) } : {}),
    ...(state === "failed" && r.dismissed !== undefined && r.dismissed === r.answeredAt ? { dismissed: true as const } : {}),
    ...(state === "failed" && childNeedsYou(r, { busy: false, runSettled: settled }) ? { needs: true as const } : {}),
    ...(queued ? { queued } : {}), ...(model ? { model } : {}),
    ...(r.workflow && /^wf\d{1,9}$/.test(r.workflow.run) ? { workflow: { run: r.workflow.run, node: clip(r.workflow.node, 30), attempt: Number(r.workflow.attempt) || 1 } } : {}),
  });
  /** What the rest of a shown child is read from: its record and meta (by the agent), its parent's meta (by the session). */
  const shownFrom = new Map<BoardAgent, { name: string; r: ChildRecord; meta: any; settled: boolean }>();
  const parentMeta = new Map<BoardSession, any>();
  const sessions: BoardSession[] = [];
  for (const pid of new Set(parents)) {
    if (!ID.test(pid)) continue;
    const pm = await snap(SessionMeta, pid);
    if (!pm?.createdAt || pm.deletedAt || pm.parent || pm.pip) continue;
    const doc = await snap(SubagentsDoc, pid);
    const recs = Object.entries((doc?.agents ?? {}) as Record<string, ChildRecord>).sort((a, b) => (a[1].spawnedAt ?? 0) - (b[1].spawnedAt ?? 0));
    const agents: BoardAgent[] = [];
    // (Stage 5.6a) a workflow node's failure needs someone once its run is over or paused
    const runs: Record<string, any> | undefined = recs.some(([, r]) => r.workflow) ? ((await snap(WorkflowDoc, pid))?.runs ?? {}) : undefined;
    for (const [name, r] of recs) {
      if (r.deletedAt || !ID.test(String(r.sessionId))) continue;
      const cm = await snap(SessionMeta, r.sessionId);
      if (!cm?.createdAt || cm.deletedAt) continue;
      const id = String(Number(r.sessionId));
      const st = childStatus(r, { deleted: false, busy: busy(id) });
      const state: BoardState = st === "working" || st === "failed" || st === "stopped" ? st : childQueued(r, busy(id)) ? "queued" : "done";
      const settled = runSettled(runs, r);
      const a = agentOf(name, id, state, r, settled);
      shownFrom.set(a, { name, r, meta: cm, settled });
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
  const urgent = (s: BoardSession) => s.agents.some((a) => a.state === "working" || a.needs === true);
  const recent = (s: BoardSession) => Math.max(0, ...s.agents.map(lastAt));
  sessions.sort((a, b) => Number(urgent(b)) - Number(urgent(a)) || recent(b) - recent(a));
  sessions.length = Math.min(sessions.length, BOARD_SESSIONS);
  // the shown children's waiting messages and models (the parent's model once per session)
  for (const s of sessions) {
    const parentModel = await modelOf(s.id, parentMeta.get(s));
    for (let i = 0; i < s.agents.length; i++) {
      const a = s.agents[i]!, from = shownFrom.get(a)!;
      const queued = (((await snap(InboxDoc, a.id))?.items ?? []) as any[]).filter((it) => it?.mode !== "write").length;
      s.agents[i] = agentOf(from.name, a.id, a.state, from.r, from.settled, queued, boardModel(await modelOf(a.id, from.meta), parentModel));
      // (Stage 5.6a, D291) the stall watch's mark (memory: every working one, not only those whose `now` is read)
      const since = a.state === "working" ? stalledOf(a.id) : undefined;
      if (since !== undefined) s.agents[i]!.stalled = since;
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
    if (last !== undefined) a.lastAt = last;
  }
  return { sessions, finishedCap: BOARD_FINISHED, now: at };
}

/** Whether a workflow node's run is over or paused (`runs`: its parent's WorkflowDoc runs); true for a plain child and
 * for a node whose run is gone. */
function runSettled(runs: Record<string, any> | undefined, r: ChildRecord): boolean {
  if (!r.workflow) return true;
  const run = runs && Object.hasOwn(runs, r.workflow.run) ? runs[r.workflow.run] : undefined;
  return !run || !runActive(run) || run.status === "paused";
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
  const parents = subagentParents(agent);

  route("/api/subagents/board", {}, async ({ req }) => {
    if (req.method !== "GET") return json(405, { error: "method not allowed" });
    await parents.ensure();
    return json(200, await subagentsBoard(agent, parents.list(), (id) => agent.activity.field(id).busy === true, Date.now, (id) => agent.activity.field(id).stalled));
  });

  route("/api/subagents/dismiss", {}, async ({ req, smallJson }) => {
    if (req.method !== "POST") return json(405, { error: "method not allowed" });
    const { body, error } = await smallJson(4 * 1024);
    if (error) return error;
    const parent = typeof body?.parent === "string" ? body.parent : "", name = typeof body?.name === "string" ? body.name : "", at = body?.at;
    if (!ID.test(parent) || !LINK_NAME.test(name) || !Number.isSafeInteger(at) || at <= 0) return json(...refusalReply(refuse(Refusal, "bad_dismiss", "parent (a session id), name and at (the failure's answeredAt) are required", { status: 400 }), "none"));
    const r = await dismissFailure(agent, parent, name, at);
    if (r === "missing") return json(...refusalReply(refuse(Refusal, "no_such_subagent", "no such subagent", { status: 404 }), "none"));
    if (r === "not_failed") return json(...refusalReply(refuse(Refusal, "subagent_not_failed", "the subagent did not fail", { status: 409 }), "none"));
    if (r === "ok") { log(`session ${Number(parent)}: subagent ${name}'s failure dismissed`); noteSubagentsChanged(parent); }
    return json(200, r === "ok" ? { dismissed: true } : { dismissed: false, newer: true });
  });

  // (Stage 4.9i, D254, src/stall.ts) when a subagent at work counts as stalled: data/stall.json
  if (stall) route("/api/subagents/settings", {}, async ({ req, smallJson }) => {
    if (req.method === "GET") return json(200, { stalledMinutes: stall.minutes() });
    if (req.method !== "POST") return json(405, { error: "method not allowed" });
    const { body, error } = await smallJson(4 * 1024);
    if (error) return error;
    const n = body?.stalledMinutes;
    if (!validStalledMinutes(n)) return json(...refusalReply(refuse(Refusal, "bad_stall_setting", `stalledMinutes is a whole number from 1 to ${MAX_STALLED_MINUTES}`, { status: 400, params: { max: MAX_STALLED_MINUTES } }), "none"));
    stall.set(n);
    log(`subagents: stalled after ${n} min`);
    return json(200, { stalledMinutes: n });
  });
}
