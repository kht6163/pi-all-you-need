/**
 * The Running now board (Stage 4.5a, D208; after pi-pocket (MIT) 0.28.0-beta.2–3 src/server/running.ts runningBoard,
 * 0ad80528 and its follow-ups, a smaller part): the sessions at work and the scheduled messages of every session in
 * one answer, for public/app.d/running.js.
 *
 * GET /api/running -> {sessions: [...], schedules: [...], now, more?: {sessions?, schedules?}}. Read-only, nothing
 * logged; a JSON GET behind the same preflight, Origin and auth checks as every route (no CORS, so another site's page
 * cannot read it).
 * - sessions: the sessions at work (busy: a run of its own; linked: only its subagents or team members work, Stage
 *   4.3b's linkedBusy) and the idle ones that have scheduled messages. {id, title, archived?, folder?, busy?, linked?,
 *   limited?, asking?, stalled?, stalledAgents?, prompt?: {text, at?}}: busy / limited / asking (and, Stage 5.0j, the
 *   stall watch's stalled: since when; stalledAgents: a parent's stalled subagents) from agent.activity (the list rows' fields), the
 *   folder as the session menu's Copy folder path shows it (`folderOf`, src/server.ts shownFolder), prompt: the message
 *   the run works on (a busy session only): its newest message from a person, a schedule, PiP or the server (a
 *   goal-check message left out), display-masked whole, then cut to RUNNING_TEXT characters, and its time. Those at
 *   work first (the most recently changed first), then the idle ones by their soonest schedule; at most
 *   RUNNING_SESSIONS (the rest counted in more.sessions). Sessions the list leaves out stay out: deleted, PiP's own,
 *   a subagent (its parent shows linked) unless it has schedules of its own.
 * - schedules: every scheduled message of those sessions, soonest first, at most RUNNING_SCHEDULES (the rest counted
 *   in more.schedules): {sid, id, text, next, every?, zone, runs, skipped?, paused?} (skipped: Stage 4.9m; paused: Stage 5.0l), the text display-masked (sessionSchedules) and cut to
 *   RUNNING_TEXT. The browser lays a repeat's next times on its 24-hour timeline itself (lib.d/running.js runningTimes).
 *
 * Stage 5.2b (D273): `agents` {working?, queued?, done?, failed?, stopped?} a session's subagents and team members by
 * state (from its SubagentsDoc and TeamDoc and the activity; deleted ones left out, zero counts too), for the rows shown;
 * `progress` a busy session's own run so far (src/live-now.ts runProgress: turns, tools, more?, since?, now?).
 * Stage 5.2l (D276): `workflows` [{run, name?, wave, waves, done, total, running, failed, status}] its runs not over (at most 3).
 *
 * Which sessions have schedules: each schedule is a live `piayn.schedule` task of its session (src/schedules.ts), so
 * one read of pi-durable's task graph names them; only those sessions' schedule docs are read (RUNNING_SCAN at most,
 * the newest sessions first). The last message of a
 * busy session is kept while its newest entry stays the same (the board asks every few seconds while it shows), and the
 * entries up to the newest one seen last time count as read, so a long run keeps its message (PROMPT_SCAN bounds a read).
 */
import { LiveDoc } from "@earendil-works/pi-durable";
import { context, SessionMeta, sessionSchedules, type Agent } from "../agent.ts";
import { taskGraphOnce } from "../durable-views.ts";
import { hiddenLink } from "../links.ts";
import { runProgress, type RunProgress } from "../live-now.ts";
import { maskAll } from "../mask.ts";
import { ProgressDoc, runningProgress, type RunningProgress } from "../progress.ts"; // plan progress (Stage 5.2d, D274)
import { VIA_PREFIX } from "../pip.ts";
import { SCHEDULED_PREFIX } from "../schedules.ts";
import { childQueued, childStatus, SubagentsDoc, type ChildRecord } from "../subagents.ts";
import { TeamDoc, type TeamMember } from "../teams.ts";
import { runLines, WorkflowDoc, type RunLine } from "../workflows.ts";
import { ATTACH_ENTRY_KIND } from "../upload.ts";
import type { Repeat, RepeatWindow } from "../when.ts";
import type { Json, RouteFn } from "./route.ts";
import { NUM_ID as ID } from "../ids.ts";

/** The most sessions in one answer. */
export const RUNNING_SESSIONS = 50;
/** The most scheduled messages in one answer (soonest first). */
export const RUNNING_SCHEDULES = 200;
/** The characters of a message (a schedule's, the one a run works on) kept, after masking. */
export const RUNNING_TEXT = 200;
/** How many sessions with schedules one answer reads at most (the newest first): each is a meta and a schedule doc. */
export const RUNNING_SCAN = 500;
/** How many of a busy session's newest entries a read looks through for its last message. */
export const PROMPT_SCAN = 200;
/** How many sessions' last messages are kept between reads. */
const PROMPT_KEEP = 200;
const PAGE = 50;

export type RunningPrompt = { text: string; at?: number };
export type RunningSession = {
  id: string; title: string; archived?: true; folder?: string;
  busy?: true; linked?: true; limited?: true; asking?: true; prompt?: RunningPrompt;
  /** (Stage 5.0j, D265) since when it made no progress (the stall watch), and its stalled subagents' names. */
  stalled?: number; stalledAgents?: string[];
  /** (Stage 5.2b, D273) its subagents and team members by state (zero counts left out); a busy one's own run so far. */
  agents?: RunningAgents; progress?: RunProgress;
  /** (Stage 5.2d, D274) its plan progress (src/progress.ts): the checklist's numbers and the step now, masked and cut. */
  checklist?: RunningProgress;
  /** (Stage 5.2l, D276) its workflows not over (at most 3): wave, done of all, at work, failed (src/workflows.ts runLines). */
  workflows?: RunLine[];
};
export type RunningAgents = { working?: number; queued?: number; done?: number; failed?: number; stopped?: number };
export type RunningSchedule = { sid: string; id: string; text: string; next: number; every?: Repeat; zone: string; runs: number; skipped?: number; paused?: number };
export type RunningBoard = { sessions: RunningSession[]; schedules: RunningSchedule[]; now: number; more?: { sessions?: number; schedules?: number } };

/** Masked whole, then one line, cut to `n` characters (… at the cut). */
export function clipText(s: unknown, n = RUNNING_TEXT): string {
  const one = maskAll(String(s ?? "")).replace(/\s+/g, " ").trim();
  if (one.length <= n) return one;
  const cut = one.slice(0, n - 1);
  // (a cut through a surrogate pair would leave half a character: it goes)
  return `${/[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut}…`;
}

/** The sessions a task graph (harness.taskGraph's value) shows with schedules: the conversations of live `piayn.schedule` tasks. */
export function scheduledSessions(graph: any): Set<string> {
  const out = new Set<string>();
  for (const n of Object.values(graph?.tasks ?? {}) as any[]) if (n?.kind === "piayn.schedule" && n.conversationId !== undefined) out.add(String(n.conversationId));
  return out;
}

/** The text of a stored user message's content (a string, or its first text part). */
const contentText = (c: any): string => (typeof c === "string" ? c : Array.isArray(c) ? String(c.find((p: any) => p?.type === "text")?.text ?? "") : "");

/**
 * The message a session's run works on, from its newest entries (newest first): the newest user message (pi.user, or
 * one with attachments), without a schedule's or PiP's prefix; a goal check's message (content parts, not typed text)
 * is passed over. undefined when none is among them.
 */
export function promptOf(entries: readonly any[]): RunningPrompt | undefined {
  for (const e of entries) {
    if (e?.kind !== "pi.user" && e?.kind !== ATTACH_ENTRY_KIND) continue;
    const m = e.model?.[0];
    if (e.kind === "pi.user" && typeof m?.content !== "string") continue; // a goal check's message (agent.ts isGoalContinue)
    let text = contentText(m?.content);
    if (text.startsWith(SCHEDULED_PREFIX)) text = text.slice(SCHEDULED_PREFIX.length);
    if (text.startsWith(VIA_PREFIX)) text = text.slice(VIA_PREFIX.length);
    const at = m?.timestamp;
    return { text: clipText(text), ...(typeof at === "number" && Number.isFinite(at) && at > 0 ? { at } : {}) };
  }
  return undefined;
}

/**
 * (Stage 5.2b) A session's subagents (SubagentsDoc records) and team members (TeamDoc) by state: working (`busy`),
 * queued (childQueued), failed, stopped, else done; deleted ones left out. undefined when it has none.
 */
export function linkedCounts(sub: any, team: any, busy: (id: string) => boolean): RunningAgents | undefined {
  const out: Record<string, number> = {};
  const add = (k: string) => { out[k] = (out[k] ?? 0) + 1; };
  for (const r of Object.values((sub?.agents ?? {}) as Record<string, ChildRecord>)) {
    if (!r || r.deletedAt) continue;
    const b = busy(String(r.sessionId));
    const st = childStatus(r, { deleted: false, busy: b });
    add(st === "working" || st === "failed" || st === "stopped" ? st : childQueued(r, b) ? "queued" : "done");
  }
  for (const r of Object.values((team?.members ?? {}) as Record<string, TeamMember>)) if (r && !r.deletedAt) add(busy(String(r.sessionId)) ? "working" : "done");
  return Object.keys(out).length ? out : undefined;
}

/** A schedule's repeat as the browser may read it: {minutes} or {at: "HH:MM", days?}; else nothing. */
function repeatField(e: any): { every?: Repeat } {
  // (Stage 4.9n, D258) a repeat's window, when it reads as when.ts writes it (else the repeat without it)
  if (e && typeof e === "object" && Number.isSafeInteger(e.minutes) && e.minutes > 0) return { every: { minutes: e.minutes, ...windowField(e.window) } };
  if (e && typeof e === "object" && typeof e.at === "string" && /^\d{2}:\d{2}$/.test(e.at)) {
    const days = Array.isArray(e.days) ? e.days.filter((d: unknown) => Number.isInteger(d) && (d as number) >= 0 && (d as number) <= 6) : undefined;
    return { every: { at: e.at, ...(days && days.length ? { days } : {}) } };
  }
  return {};
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
function windowField(w: any): { window?: RepeatWindow } {
  if (!w || typeof w !== "object" || typeof w.from !== "string" || typeof w.to !== "string" || !HHMM.test(w.from) || !HHMM.test(w.to) || w.from === w.to) return {};
  const days = Array.isArray(w.days) ? w.days.filter((d: unknown) => Number.isInteger(d) && (d as number) >= 0 && (d as number) <= 6) : undefined;
  return { window: { from: w.from, to: w.to, ...(days && days.length ? { days } : {}) } };
}

export type RunningDeps = {
  agent: Pick<Agent, "harness">;
  /** The sessions' row fields now (agent.activity.field). */
  field: (id: string) => { busy?: true; limited?: true; asking?: true; linkedBusy?: true; stalled?: number; stalledAgents?: string[] };
  /** The sessions at work now: those with a run, and those whose linked sessions work (agent.activity.snapshot). */
  atWork: () => string[];
  /** The sessions with schedules now (scheduledSessions over the task graph). */
  scheduled: () => Promise<Set<string>>;
  /** A session's folder as the browser sees it (src/server.ts shownFolder), or undefined. */
  folderOf: (conv: any) => Promise<string | undefined>;
  now?: () => number;
  /** Smaller caps (tests): RUNNING_SESSIONS, RUNNING_SCHEDULES. */
  caps?: { sessions?: number; schedules?: number };
};

/** The board's reader: board() answers GET /api/running; the last messages are kept between calls. */
export function runningReader(d: RunningDeps): { board: () => Promise<RunningBoard> } {
  const now = d.now ?? Date.now;
  const snap = (doc: any, id: unknown): Promise<any> => d.agent.harness.snapshot(doc, Number(id) as any, context).catch(() => undefined);
  /** Per session: its newest entry id when last read, and the message found then. */
  const kept = new Map<string, { newest: number; prompt?: RunningPrompt }>();

  const lastPrompt = async (conv: any, id: string): Promise<RunningPrompt | undefined> => {
    let page: any = await conv.entries({}, PAGE, undefined, context).catch(() => undefined);
    const newest = Number(page?.items?.[0]?.id ?? 0);
    const was = kept.get(id);
    if (was && was.newest === newest) return was.prompt;
    let found: RunningPrompt | undefined, seen = 0;
    while (page) {
      const items: any[] = page.items ?? [];
      // the entries up to the newest one seen last time held no newer message: that one still is it
      const cut = was?.prompt ? items.findIndex((e) => Number(e?.id) <= was.newest) : -1;
      found = promptOf(cut < 0 ? items : items.slice(0, cut));
      if (!found && cut >= 0) found = was!.prompt;
      seen += items.length;
      if (found || cut >= 0 || !page.next || seen >= PROMPT_SCAN) break;
      page = await conv.entries({}, PAGE, page.next, context).catch(() => undefined);
    }
    kept.delete(id);
    kept.set(id, { newest, ...(found ? { prompt: found } : {}) });
    while (kept.size > PROMPT_KEEP) kept.delete(kept.keys().next().value!);
    return found;
  };

  const board = async (): Promise<RunningBoard> => {
    const work = new Set(d.atWork().filter((id) => ID.test(id)).map((id) => String(Number(id))));
    const sched = new Set([...await d.scheduled()].filter((id) => ID.test(id)).map((id) => String(Number(id))).sort((a, b) => Number(b) - Number(a)).slice(0, RUNNING_SCAN));
    type Cand = { id: string; meta: any; busy: boolean; linked: boolean; limited: boolean; asking: boolean; stalled?: number; stalledAgents?: string[]; schedules: RunningSchedule[] };
    const cands: Cand[] = [];
    for (const id of new Set([...work, ...sched])) {
      const meta = await snap(SessionMeta, id);
      if (!meta?.createdAt || meta.deletedAt || meta.pip) continue;
      // a subagent's work shows on its parent's row (linked); one with schedules of its own is listed for them
      if (hiddenLink(meta.parent) && !sched.has(id)) continue;
      const f = d.field(id);
      const busy = f.busy === true, linked = !busy && (f.linkedBusy === true || work.has(id));
      let schedules: RunningSchedule[] = [];
      if (sched.has(id)) {
        const conv = await d.agent.harness.conversation(Number(id) as any, context).catch(() => undefined);
        const list = conv ? (await sessionSchedules(d.agent, conv).catch(() => ({}) as any)).schedules ?? [] : [];
        schedules = list.map((s: any) => ({ sid: id, id: String(s.id), text: clipText(s.text), next: Number(s.next) || 0, ...repeatField(s.every), zone: String(s.zone ?? ""), runs: Number(s.runs) || 0, ...(Number(s.skipped) > 0 ? { skipped: Number(s.skipped) } : {}), ...(Number(s.paused) > 0 ? { paused: Number(s.paused) } : {}) }));
      }
      if (!busy && !linked && !schedules.length) continue;
      cands.push({ id, meta, busy, linked, limited: f.limited === true, asking: f.asking === true, ...(busy && typeof f.stalled === "number" ? { stalled: f.stalled } : {}), ...(f.stalledAgents?.length ? { stalledAgents: f.stalledAgents.map((n) => maskAll(String(n)).slice(0, 60)) } : {}), schedules });
    }
    const soonest = (c: Cand) => Math.min(Infinity, ...c.schedules.map((s) => s.next));
    const atWork = (c: Cand) => c.busy || c.linked;
    cands.sort((a, b) => Number(atWork(b)) - Number(atWork(a)) || Number(b.busy) - Number(a.busy)
      || (atWork(a) ? (b.meta.updatedAt ?? 0) - (a.meta.updatedAt ?? 0) : soonest(a) - soonest(b)) || Number(a.id) - Number(b.id));
    const shown = cands.slice(0, d.caps?.sessions ?? RUNNING_SESSIONS);
    const sessions: RunningSession[] = [];
    for (const c of shown) {
      const conv = await d.agent.harness.conversation(Number(c.id) as any, context).catch(() => undefined);
      const folder = conv ? await d.folderOf(conv).catch(() => undefined) : undefined;
      const prompt = conv && c.busy ? await lastPrompt(conv, c.id).catch(() => undefined) : undefined;
      // (Stage 5.2b) its subagents and members by state; a busy one's run so far
      const agents = linkedCounts(await snap(SubagentsDoc, c.id), await snap(TeamDoc, c.id), (cid) => d.field(cid).busy === true);
      const progress = c.busy ? await runProgress(d.agent.harness, c.id, await snap(LiveDoc, c.id), context).catch(() => undefined) : undefined;
      const checklist = runningProgress(await snap(ProgressDoc, c.id)); // (Stage 5.2d) its plan progress
      const workflows = runLines(await snap(WorkflowDoc, c.id)); // (Stage 5.2l) its workflows under way
      sessions.push({
        id: c.id, title: maskAll(String(c.meta.title || "")) || "(untitled)",
        ...(c.meta.archivedAt ? { archived: true as const } : {}), ...(folder ? { folder: maskAll(folder) } : {}),
        ...(c.busy ? { busy: true as const } : {}), ...(c.linked ? { linked: true as const } : {}),
        ...(c.limited ? { limited: true as const } : {}), ...(c.asking ? { asking: true as const } : {}),
        ...(c.stalled !== undefined ? { stalled: c.stalled } : {}), ...(c.stalledAgents ? { stalledAgents: c.stalledAgents } : {}),
        ...(prompt ? { prompt } : {}), ...(agents ? { agents } : {}), ...(progress ? { progress } : {}), ...(checklist ? { checklist } : {}),
        ...(workflows.length ? { workflows } : {}),
      });
    }
    // sessions no longer at work keep no message
    for (const id of [...kept.keys()]) if (!work.has(id)) kept.delete(id);
    const all = shown.flatMap((c) => c.schedules).sort((a, b) => a.next - b.next || Number(a.sid) - Number(b.sid) || Number(a.id) - Number(b.id));
    const schedules = all.slice(0, d.caps?.schedules ?? RUNNING_SCHEDULES);
    const more = { ...(cands.length > shown.length ? { sessions: cands.length - shown.length } : {}), ...(all.length > schedules.length ? { schedules: all.length - schedules.length } : {}) };
    return { sessions, schedules, now: now(), ...(Object.keys(more).length ? { more } : {}) };
  };
  return { board };
}

export type RunningRouteDeps = { route: RouteFn; json: Json; agent: Agent; folderOf: (conv: any) => Promise<string | undefined> };

export function registerRunningRoutes({ route, json, agent, folderOf }: RunningRouteDeps): void {
  const reader = runningReader({
    agent, folderOf,
    field: (id) => agent.activity.field(id),
    atWork: () => { const s = agent.activity.snapshot(); return [...s.busy, ...(s.linkedBusy ?? [])]; },
    scheduled: async () => {
      return scheduledSessions(await taskGraphOnce(agent.harness, context));
    },
  });
  route("/api/running", {}, async ({ req }) => {
    if (req.method !== "GET") return json(405, { error: "method not allowed" });
    return json(200, await reader.board());
  });
}
