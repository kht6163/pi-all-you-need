/**
 * The subagents board (Stage 3.8i, D152; after pi-pocket (MIT) "Subagents board", 638e8f5 / 242bbbf): every subagent
 * of every session in one answer, for public/app.d/subagents-board.js.
 *
 * GET /api/subagents/board -> {sessions: [{id, title, archived, projectId, agents: [...], older: {done, stopped, failed}}],
 *   finishedCap, now}. One entry per parent session (a session that started subagents: kind "subagent" links only, not
 *   a team's members), read from its SubagentsDoc (src/subagents.ts); a child is {name, id, state, asked?, askedAt?,
 *   answeredAt?, error?, dismissed?, now?}: state working | failed | stopped | done (a child that answered and went
 *   idle); deleted children are left out. `now` (a working child only): what it does this moment, from its pi.live doc
 *   — {tool, arg} for the call it runs (a nested codemode call before its script), {text} for the answer it writes (its
 *   last characters), {thinking: true} before either, {compacting: true}. Every string is display-masked (maskAll)
 *   before it is cut. Bounded: a session keeps its BOARD_FINISHED newest finished children (done, stopped, a failure
 *   someone dismissed), the older ones only counted in `older`; a failure nobody dismissed always shows. An archived
 *   parent is listed only while one of its children works. At most BOARD_SESSIONS sessions (those with work or a
 *   failure first, then the most recent), and the `now` of at most BOARD_NOW children per answer.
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
import { LiveDoc } from "@earendil-works/pi-durable";
import { context, SessionMeta, type Agent } from "../agent.ts";
import { LINK_NAME, linkKind } from "../links.ts";
import { maskAll } from "../mask.ts";
import { childStatus, SubagentsDoc, type ChildRecord } from "../subagents.ts";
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
const NOW_TEXT = 120;
const ID = /^\d{1,15}$/;

export type BoardState = "working" | "failed" | "stopped" | "done";
export type BoardNow = { tool: string; arg?: string } | { text: string } | { thinking: true } | { compacting: true } | { limited: true };
export type BoardAgent = {
  name: string; id: string; state: BoardState; asked?: string; askedAt?: number; answeredAt?: number; error?: string;
  dismissed?: true; now?: BoardNow;
};
export type BoardSession = {
  id: string; title: string; archived: boolean; projectId: string; agents: BoardAgent[];
  older: { done: number; stopped: number; failed: number };
};
export type Board = { sessions: BoardSession[]; finishedCap: number; now: number };

const clip = (s: unknown, n: number): string => maskAll(String(s ?? "")).replace(/\s+/g, " ").trim().slice(0, n);
const own = (o: Record<string, any>, k: string) => (Object.hasOwn(o, k) ? o[k] : undefined);

/** The argument a call line shows: the command, path, pattern, ... it names, else its first string; "" when none. */
export function argLine(args: unknown): string {
  if (!args || typeof args !== "object" || Array.isArray(args)) return "";
  const a = args as Record<string, unknown>;
  for (const k of ["command", "path", "file_path", "pattern", "query", "url", "name", "action"]) if (typeof a[k] === "string" && a[k]) return clip(a[k], NOW_TEXT);
  for (const v of Object.values(a)) if (typeof v === "string" && v) return clip(v, NOW_TEXT);
  return "";
}

/**
 * What a working session does this moment, from its pi.live doc (pi-durable LiveState): a nested call that runs
 * (codemode's), the call of the round that runs (or waits first), the answer it streams (its last words, or the call it
 * is writing), a compaction, else thinking. `findArgs(callId)`: a model-issued call's arguments (in its assistant entry,
 * not in pi.live). undefined: nothing runs.
 */
export async function boardNow(live: any, findArgs: (callId: string) => Promise<unknown>): Promise<BoardNow | undefined> {
  if (!live || typeof live !== "object") return undefined;
  const nested: any[] = Array.isArray(live.nestedTools) ? live.nestedTools : [];
  const inner = [...nested].reverse().find((s) => s?.status === "running" && typeof s.name === "string");
  if (inner) return withArg(clip(inner.name, 60), argLine(inner.arguments));
  const tools: any[] = Array.isArray(live.tools) ? live.tools : [];
  const slot = tools.find((s) => s?.status === "running" && typeof s.name === "string") ?? tools.find((s) => s?.status === "pending" && typeof s.name === "string");
  if (slot) return withArg(clip(slot.name, 60), typeof slot.callId === "string" ? argLine(await findArgs(slot.callId).catch(() => undefined)) : "");
  if (Array.isArray(live.compactions) && live.compactions.length) return { compacting: true };
  if (live.run === undefined) return undefined;
  // its request waits for a provider's limit (Stage 3.9u: piayn's only deferred responses are the limit gate's waits)
  if (live.generation?.deferred) return { limited: true };
  const parts: any[] = Array.isArray(live.generation?.message?.content) ? live.generation.message.content : [];
  const last = parts[parts.length - 1];
  if (last?.type === "toolCall" && typeof last.name === "string") return withArg(clip(last.name, 60), argLine(last.arguments));
  if (last?.type === "text" && typeof last.text === "string") {
    // the end of what it writes: masked whole first (a cut must not split a secret), then its last characters
    const words = maskAll(last.text).replace(/\s+/g, " ").trim();
    if (words) return { text: words.length > NOW_TEXT ? `…${words.slice(-NOW_TEXT)}` : words };
  }
  return { thinking: true };
}
const withArg = (tool: string, arg: string): BoardNow => (arg ? { tool, arg } : { tool });

/** The arguments of call `callId` in the newest entries of `conv` (the round's assistant entry is among the last). */
async function callArgs(conv: any, callId: string): Promise<unknown> {
  const page = await conv.entries({ order: "descending" }, 16, undefined, context);
  for (const e of page?.items ?? []) {
    const m = e?.model?.[0];
    if (m?.role !== "assistant") continue;
    for (const p of m.content ?? []) if (p?.type === "toolCall" && p.id === callId) return p.arguments;
  }
  return undefined;
}

const finished = (a: BoardAgent) => a.state === "done" || a.state === "stopped" || (a.state === "failed" && a.dismissed === true);
const lastAt = (a: BoardAgent) => Math.max(a.answeredAt ?? 0, a.askedAt ?? 0);

/**
 * The board for the parents named (session ids). `busy(id)`: whether a session works now (agent.activity). Reads each
 * parent's meta and SubagentsDoc, each child's meta, and the pi.live doc (with a page of entries) of at most BOARD_NOW
 * working children.
 */
export async function subagentsBoard(agent: Pick<Agent, "harness" | "projectOf">, parents: Iterable<string>, busy: (id: string) => boolean, now: () => number = Date.now): Promise<Board> {
  const snap = (doc: any, id: unknown): Promise<any> => agent.harness.snapshot(doc, Number(id) as any, context).catch(() => undefined);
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
      const state: BoardState = st === "working" || st === "failed" || st === "stopped" ? st : "done";
      agents.push({
        name: clip(name, 60), id, state,
        ...(typeof r.asked === "string" && r.asked ? { asked: clip(r.asked, TEXT) } : {}),
        ...(r.askedAt ? { askedAt: r.askedAt } : {}), ...(r.answeredAt ? { answeredAt: r.answeredAt } : {}),
        ...(state === "failed" && r.error ? { error: clip(r.error, TEXT) } : {}),
        ...(state === "failed" && r.dismissed !== undefined && r.dismissed === r.answeredAt ? { dismissed: true as const } : {}),
      });
    }
    if (!agents.length) continue;
    if (pm.archivedAt && !agents.some((a) => a.state === "working")) continue; // archived: only while one works there
    // the newest finished ones stay; the others are counted
    const done = agents.filter(finished).sort((a, b) => lastAt(b) - lastAt(a));
    const cut = new Set(done.slice(BOARD_FINISHED));
    const older = { done: 0, stopped: 0, failed: 0 };
    for (const a of cut) older[a.state as keyof typeof older]++;
    sessions.push({ id: String(Number(pid)), title: maskAll(String(pm.title || "")) || "(untitled)", archived: !!pm.archivedAt, projectId: agent.projectOf(pm), agents: agents.filter((a) => !cut.has(a)), older });
  }
  // the sessions that need you or work first, then the most recent
  const urgent = (s: BoardSession) => s.agents.some((a) => a.state === "working" || (a.state === "failed" && !a.dismissed));
  const recent = (s: BoardSession) => Math.max(0, ...s.agents.map(lastAt));
  sessions.sort((a, b) => Number(urgent(b)) - Number(urgent(a)) || recent(b) - recent(a));
  sessions.length = Math.min(sessions.length, BOARD_SESSIONS);
  // what the working ones do now: the most recently asked first, at most BOARD_NOW
  const working = sessions.flatMap((s) => s.agents).filter((a) => a.state === "working").sort((a, b) => (b.askedAt ?? 0) - (a.askedAt ?? 0)).slice(0, BOARD_NOW);
  for (const a of working) {
    const live = await snap(LiveDoc, a.id);
    const n = await boardNow(live, async (callId) => {
      const conv = await agent.harness.conversation(Number(a.id) as any, context);
      return callArgs(conv, callId);
    }).catch(() => undefined);
    if (n) a.now = n;
  }
  return { sessions, finishedCap: BOARD_FINISHED, now: now() };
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

export type SubagentBoardDeps = { route: RouteFn; json: Json; log: Log; agent: Agent };

export function registerSubagentBoardRoutes({ route, json, log, agent }: SubagentBoardDeps): void {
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
    return json(200, await subagentsBoard(agent, parents, (id) => agent.activity.field(id).busy === true));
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
}
