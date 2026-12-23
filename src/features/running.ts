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
 *
 * Stage 10.8i (D536; design BL, the board's step log): `steps` a busy session's newest RUNNING_STEPS tool calls, oldest
 * first ({tool, arg?, at?, s, exit?, timeout?, pass?, failed?, skip?, lines?, add?, del?}: stepsOf), counted from the
 * same newest page of entries its message is read from (no read more, nothing stored, no hook: the model's bytes stay
 * the same) and kept with the message while the newest entry stays; `agentSteps` a linked row's (only its subagents or
 * team members work) working children, RUNNING_AGENT_STEPS at most, each its name and newest step. A step's target is
 * the call line the row's `now` shows (argLine: display-masked, then cut); its result is numbers and a state only — no
 * output text leaves the server (the output's end is only counted).
 */
import { LiveDoc } from "@earendil-works/pi-durable";
import { context, SessionMeta, sessionSchedules, type Agent } from "../agent.ts";
import { taskGraphOnce } from "../durable-views.ts";
import { hiddenLink } from "../links.ts";
import { argLine, clip, runProgress, type RunProgress } from "../live-now.ts";
import { maskAll, maskClip, maskingOn } from "../mask.ts";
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
/** (Stage 10.8i) How many of a busy session's newest steps a row has; how many working children a linked row names. */
export const RUNNING_STEPS = 3, RUNNING_AGENT_STEPS = 3;
/** A step's target, a tool's name: characters at most (after masking). */
const STEP_ARG = 80, STEP_TOOL = 40;
/** How much of a command's output's end the test counts are looked for in. */
const STEP_TAIL = 4096;
/** The largest count a step says. */
const STEP_MAX = 1_000_000;

/**
 * (Stage 10.8i, D536) One tool call of a run: its tool, its target (argLine's call line; a script's first line), when
 * (its result's time, else its answer's), its state (run: no result yet; ok; fail; stop: interrupted, abandoned,
 * stopped) and what its result counts: a command's exit code (not 0) or time-out, test counts (pass / failed / skip, when
 * a runner's summary ends its output), lines (a read's, a search's, a command's output without a summary), an edit's
 * added / removed lines, a write's lines (add).
 */
export type RunStep = {
  tool: string; arg?: string; at?: number; s: "run" | "ok" | "fail" | "stop";
  exit?: number; timeout?: true; pass?: number; failed?: number; skip?: number; lines?: number; add?: number; del?: number;
};
export type AgentStep = { name: string; step: RunStep };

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
  /** (Stage 10.8i, D536) a busy one's newest steps (oldest first); a linked one's working children's newest step. */
  steps?: RunStep[]; agentSteps?: AgentStep[];
};
export type RunningAgents = { working?: number; queued?: number; done?: number; failed?: number; stopped?: number };
export type RunningSchedule = { sid: string; id: string; text: string; next: number; every?: Repeat; zone: string; runs: number; skipped?: number; paused?: number };
export type RunningBoard = { sessions: RunningSession[]; schedules: RunningSchedule[]; now: number; more?: { sessions?: number; schedules?: number } };

/** Masked whole, then one line, cut to `n` characters (… at the cut). */
export function clipText(s: unknown, n = RUNNING_TEXT): string {
  return maskClip(String(s ?? ""), n, { tidy: (t) => t.replace(/\s+/g, " ").trim(), more: "…" }); // (never through a marker or a pair)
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

const textOf = (c: any): string => (typeof c === "string" ? c : Array.isArray(c) ? c.filter((p: any) => p?.type === "text").map((p: any) => String(p.text ?? "")).join("") : "");
const big = (n: number) => Math.min(STEP_MAX, n);
const lineCount = (s: string): number => { const t = s.replace(/\n+$/, ""); return t ? t.split("\n").length : 0; };
/** The last match of global `re` in `s`. */
function lastMatch(re: RegExp, s: string): RegExpExecArray | undefined {
  let m: RegExpExecArray | null, out: RegExpExecArray | undefined;
  re.lastIndex = 0;
  while ((m = re.exec(s))) { out = m; if (m[0] === "") re.lastIndex++; }
  return out;
}
/** "<n> passed, <n> failed" words in a summary line: the counts by word (errors count as failed). */
function wordCounts(line: string): { pass?: number; failed?: number; skip?: number } {
  const out: Record<string, number> = {};
  for (const m of line.matchAll(/(\d+) (passed|failed|skipped|errors?)\b/g)) {
    const k = m[2] === "passed" ? "pass" : m[2] === "skipped" ? "skip" : "failed";
    out[k] = big((out[k] ?? 0) + Number(m[1]));
  }
  return out;
}
/**
 * (Stage 10.8i) A test runner's counts from the end of a command's output (STEP_TAIL characters, colours left out), the
 * first runner that matches, its last summary: bun (" 12 pass" / " 2 fail" / " 1 skip" lines), jest / vitest (a
 * "Tests:" line), pytest (the "=== … in 1.2s ===" line), cargo ("test result: …. 7 passed; 1 failed"). undefined: none.
 */
export function testCounts(output: string): { pass?: number; failed?: number; skip?: number } | undefined {
  const s = output.slice(-STEP_TAIL).replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "").replace(/\r/g, "");
  const pick = (o: { pass?: number; failed?: number; skip?: number }) => (o.pass !== undefined || o.failed !== undefined ? Object.fromEntries(Object.entries(o).filter(([k, v]) => v !== undefined && (k !== "skip" || v > 0))) : undefined);
  const bun: Record<string, number> = {};
  for (const k of ["pass", "fail", "skip"] as const) { const m = lastMatch(new RegExp(`^[ \\t]*(\\d+) ${k}[ \\t]*$`, "gm"), s); if (m) bun[k === "fail" ? "failed" : k] = big(Number(m[1])); }
  const viaBun = pick(bun);
  if (viaBun) return viaBun;
  const jest = lastMatch(/^[ \t]*Tests:?[ \t]+(\d[^\n]*)$/gm, s);
  if (jest) { const v = pick(wordCounts(jest[1]!)); if (v) return v; }
  const py = lastMatch(/^=+ ([^\n]*?) in [\d.]+s(?: \([^)\n]*\))? =+[ \t]*$/gm, s);
  if (py) { const v = pick(wordCounts(py[1]!)); if (v) return v; }
  const cargo = lastMatch(/test result: \w+\. (\d+) passed; (\d+) failed(?:; (\d+) ignored)?/g, s);
  if (cargo) return pick({ pass: big(Number(cargo[1])), failed: big(Number(cargo[2])), skip: big(Number(cargo[3] ?? 0)) });
  return undefined;
}

/** A step's state from a stored result (as src/transcript.ts's pi.tool-result view reads it). */
function resultState(entry: any, m: any): RunStep["s"] {
  if (!m.isError) return "ok";
  const codes: unknown[] = Array.isArray(entry?.data?.diagnostics) ? entry.data.diagnostics.map((d: any) => d?.code) : [];
  if (codes.includes("interrupted") || codes.includes("abandoned") || codes.includes("aborted")) return "stop";
  if (entry?.data?.diagnostics === undefined && /was interrupted/i.test(textOf(m.content))) return "stop";
  return "fail";
}
/** A result's own output: its text without the diagnostics' block pi-durable puts after it. */
function outputOf(entry: any, m: any): string {
  const text = textOf(m.content);
  const diags = entry?.data?.diagnostics;
  if (!Array.isArray(diags) || !diags.length) return text;
  const i = text.lastIndexOf("<harness>\n");
  return i >= 0 && /<\/harness>\s*$/.test(text) ? text.slice(0, i) : text;
}
/** A call's target: a script's first line (codemode), else argLine's call line; masked, then cut to STEP_ARG. */
function stepArg(name: string, args: any): string {
  if (name === "codemode" && args && typeof args.code === "string") return clip(args.code.split("\n").find((l: string) => l.trim()) ?? "", STEP_ARG);
  return clip(argLine(args), STEP_ARG);
}
/** A call `p` (a toolCall part of an answer at `callAt`) and its result entry (if any) as a step. */
function stepOf(p: any, callAt: unknown, result: any): RunStep {
  const name = String(p.name ?? "");
  const arg = stepArg(name, p.arguments);
  const m = result?.model?.[0];
  const at = typeof m?.timestamp === "number" && m.timestamp > 0 ? m.timestamp : typeof callAt === "number" && callAt > 0 ? callAt : undefined;
  const step: RunStep = { tool: clip(name, STEP_TOOL), ...(arg ? { arg } : {}), ...(at !== undefined ? { at } : {}), s: m ? resultState(result, m) : "run" };
  if (!m) return step;
  const out = outputOf(result, m);
  if (name === "bash") {
    for (const d of Array.isArray(result?.data?.diagnostics) ? result.data.diagnostics : []) {
      const code = d?.code === "exit_code" ? /code (-?\d+)/.exec(String(d.message ?? "")) : null;
      if (code && Number(code[1]) !== 0) step.exit = Math.max(-STEP_MAX, big(Number(code[1])));
      if (/\btimed out\b/i.test(String(d?.message ?? ""))) step.timeout = true;
    }
    const tests = step.s === "stop" ? undefined : testCounts(out);
    if (tests) Object.assign(step, tests);
    else { const n = lineCount(out); if (n) step.lines = big(n); }
    return step;
  }
  if (step.s !== "ok") return step;
  if (name === "read" || name === "grep" || name === "find" || name === "ls") { const n = lineCount(out); if (n) step.lines = big(n); }
  else if (name === "edit" && typeof m.details?.diff === "string") {
    let add = 0, del = 0;
    for (const l of m.details.diff.split("\n")) { if (/^\+\s*\d/.test(l)) add++; else if (/^-\s*\d/.test(l)) del++; }
    if (add) step.add = big(add);
    if (del) step.del = big(del);
  } else if (name === "write" && typeof p.arguments?.content === "string") { const n = lineCount(p.arguments.content); if (n) step.add = big(n); }
  return step;
}

/**
 * (Stage 10.8i, D536) A run's newest `n` steps, oldest first, from a page of its newest entries (newest first, as
 * conversation.entries gives them): each tool call of an answer with its result (pi.tool-result, by toolCallId). A call
 * without its result runs when its answer is the newest with calls; an older one's (its result past the page) is left
 * out. No model call, nothing stored: the stored entries counted by rules (testCounts, the diff's lines, ...).
 */
export function stepsOf(entries: readonly any[], n = RUNNING_STEPS): RunStep[] {
  const results = new Map<string, any>();
  let newestRound: unknown;
  for (const e of entries) {
    const m = e?.model?.[0];
    if (e?.kind === "pi.tool-result" && typeof m?.toolCallId === "string") { if (!results.has(m.toolCallId)) results.set(m.toolCallId, e); }
    else if (newestRound === undefined && m?.role === "assistant" && Array.isArray(m.content) && m.content.some((p: any) => p?.type === "toolCall")) newestRound = e;
  }
  const out: RunStep[] = [];
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i], m = e?.model?.[0];
    if (m?.role !== "assistant" || !Array.isArray(m.content)) continue;
    for (const p of m.content) {
      if (p?.type !== "toolCall" || typeof p.name !== "string") continue;
      const r = typeof p.id === "string" ? results.get(p.id) : undefined;
      if (!r && e !== newestRound) continue;
      out.push(stepOf(p, m.timestamp, r));
    }
  }
  return out.slice(-n);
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
  /** Per session: its newest entry id when last read, and the message and steps found then. */
  type Kept = { newest: number; prompt?: RunningPrompt; steps?: RunStep[] };
  const kept = new Map<string, Kept>();
  /** (Stage 10.8i) Per working child: its newest entry id when last read, and its newest step then. */
  const kids = new Map<string, { newest: number; step?: RunStep }>();

  const lastPrompt = async (conv: any, id: string): Promise<Kept> => {
    let page: any = await conv.entries({}, PAGE, undefined, context).catch(() => undefined);
    const newest = Number(page?.items?.[0]?.id ?? 0);
    const was = kept.get(id);
    if (was && was.newest === newest) return was;
    const steps = stepsOf(page?.items ?? []); // (Stage 10.8i) the same page: no read more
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
    const now: Kept = { newest, ...(found ? { prompt: found } : {}), ...(steps.length ? { steps } : {}) };
    kept.delete(id);
    kept.set(id, now);
    while (kept.size > PROMPT_KEEP) kept.delete(kept.keys().next().value!);
    return now;
  };

  /** (Stage 10.8i) A working child's newest step: one page of its newest entries, counted again only when it changed. */
  const kidStep = async (cid: string): Promise<RunStep | undefined> => {
    const conv = await d.agent.harness.conversation(Number(cid) as any, context).catch(() => undefined);
    if (!conv) return undefined;
    const page: any = await conv.entries({}, PAGE, undefined, context).catch(() => undefined);
    const newest = Number(page?.items?.[0]?.id ?? 0);
    const was = kids.get(cid);
    if (was && was.newest === newest) return was.step;
    const step = stepsOf(page?.items ?? [], 1)[0];
    kids.delete(cid);
    kids.set(cid, { newest, ...(step ? { step } : {}) });
    while (kids.size > PROMPT_KEEP) kids.delete(kids.keys().next().value!);
    return step;
  };
  /** (Stage 10.8i, Q3 a) A linked row's working subagents and team members (RUNNING_AGENT_STEPS at most): name and newest step. */
  const agentSteps = async (sub: any, team: any): Promise<AgentStep[]> => {
    const working: [string, string][] = [];
    for (const [name, r] of Object.entries((sub?.agents ?? {}) as Record<string, ChildRecord>)) if (r && !r.deletedAt && ID.test(String(r.sessionId)) && d.field(String(r.sessionId)).busy === true) working.push([name, String(r.sessionId)]);
    for (const [name, r] of Object.entries((team?.members ?? {}) as Record<string, TeamMember>)) if (r && !r.deletedAt && ID.test(String(r.sessionId)) && d.field(String(r.sessionId)).busy === true) working.push([name, String(r.sessionId)]);
    const out: AgentStep[] = [];
    for (const [name, cid] of working.slice(0, RUNNING_AGENT_STEPS)) {
      const step = await kidStep(String(Number(cid))).catch(() => undefined);
      if (step) out.push({ name: clip(name, 60), step });
    }
    return out;
  };

  let masked = maskingOn();
  const board = async (): Promise<RunningBoard> => {
    // (Stage 13.0i) the kept messages and steps are masked: read again once the masking switch changed
    if (masked !== maskingOn()) { masked = maskingOn(); kept.clear(); kids.clear(); }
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
      cands.push({ id, meta, busy, linked, limited: f.limited === true, asking: f.asking === true, ...(busy && typeof f.stalled === "number" ? { stalled: f.stalled } : {}), ...(f.stalledAgents?.length ? { stalledAgents: f.stalledAgents.map((n) => maskClip(String(n), 60)) } : {}), schedules });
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
      const read = conv && c.busy ? await lastPrompt(conv, c.id).catch(() => undefined) : undefined;
      const prompt = read?.prompt, steps = read?.steps;
      // (Stage 5.2b) its subagents and members by state; a busy one's run so far
      const subDoc = await snap(SubagentsDoc, c.id), teamDoc = await snap(TeamDoc, c.id);
      const agents = linkedCounts(subDoc, teamDoc, (cid) => d.field(cid).busy === true);
      // (Stage 10.8i, Q3 a) only its subagents or members work: the working ones' newest steps
      const kidSteps = c.linked ? await agentSteps(subDoc, teamDoc).catch(() => []) : [];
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
        ...(workflows.length ? { workflows } : {}), ...(steps?.length ? { steps } : {}), ...(kidSteps.length ? { agentSteps: kidSteps } : {}),
      });
    }
    // sessions no longer at work keep no message (nor steps)
    for (const id of [...kept.keys()]) if (!work.has(id)) kept.delete(id);
    for (const id of [...kids.keys()]) if (!work.has(id)) kids.delete(id);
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
