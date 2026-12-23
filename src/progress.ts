/**
 * Plan progress (Stage 5.2d, D274): how far an agent got along the steps it wrote down. The server counts the
 * checklist of the newest agent message that holds one (`- [ ]` open, `- [x]` done, `- [~]` blocked; also `*`, `+`,
 * `1.` and `1)` items), so the session's head shows `☑ 4/10 · now: …`, Running now a pill and the list row `3/7`.
 * No tool and nothing in the prompt: the plan mode section asks for a checklist (src/plan.ts PLANNING), the approval
 * asks to mark finished steps when reporting (PLAN_APPROVED).
 *
 * Idea from oh-my-openagent (packages/boulder-state plan-checklist: top-level items only, `~` blocked and still in the
 * total, "next" = the first open one, a fence's lines skipped; its continuation that tells the model its status is not
 * taken: no prompt). No code is taken over (its license is not MIT).
 *
 * What counts (parseChecklist): the text parts of one message (thinking left out), its first PARSE_CHARS characters and
 * PARSE_LINES lines; lines inside a fenced code block (``` or ~~~, closed by the same mark at least as long) and quoted
 * lines (`>`) are skipped; of the items left, only those at the message's shallowest checkbox depth (a numbered list's
 * own checkboxes count when no shallower ones are there); two or more make a checklist. Step names are masked
 * (maskAll), then cut (never the other way: half a secret would survive the cut). A message without a checklist keeps
 * the one shown; a list with every step done goes at the person's next message (src/agent.ts).
 *
 * Where it lives: ProgressDoc (the answer's list, `answer`; Stage 11.9r, D598: the todo tool's plan, `todo`, which wins),
 * written by src/agent.ts in one commit with SessionMeta.progress (the list row's numbers), only when its key (a hash
 * of the states and names) changes. No import of src/agent.ts.
 *
 * The todo plan (Stage 11.9r, D598, src/todo.ts; src/shared/todo.ts its graph): nodes with dependencies and owners.
 * Shown as a list too (shownList: its nodes in column order, dropped ones left out of the numbers, doing as open), with
 * `nodes` in the session state; the node now is todoNow's (mine doing, mine ready, then one handed off " · name"). The
 * progress tool it replaced (Stage 5.2e, D275) left `tool` lists: read as nodes t1..tn without dependencies (the next
 * todo call drops it); its cards in old transcripts still draw (progressCall).
 */
import { createHash } from "node:crypto";
import { defineDoc } from "@earendil-works/pi-durable";
import { maskClip, maskingOn } from "./mask.ts";
import { todoByName, todoCount, todoCounted, todoJobs, todoNow, todoOrder, TODO_JOB_NAME, TODO_JOBS, TODO_TITLE, TODO_NOTE, type TodoBy, type TodoJob, type TodoJobView, type TodoNode, type TodoPlan, type TodoState } from "./shared/todo.ts";
import { context, SessionMeta } from "./session-base.ts"; // a session's progress (Stage 9.0d, D440: moved from src/agent.ts)
import type { Agent } from "./agent.ts"; // a session's progress (Stage 9.0d, D440: moved from src/agent.ts)
import type { TodoNudge } from "./work-gate.ts";

/** How much of a message is read: its first characters and lines. */
export const PARSE_CHARS = 64 * 1024;
export const PARSE_LINES = 2000;
/** The most items counted in one message. */
export const PARSE_ITEMS = 999;
/** The most step names kept (the rest only counted), and their length (after masking). */
export const STEPS_KEPT = 50;
export const STEP_CHARS = 200;
/** A step's name in the session state and Running now (shorter than the stored one). */
export const STEP_SHOWN = 120;
export const NOW_SHOWN = 80;
/** How many of a session's newest entries are read for a session that never stored a list (read only, not written). */
export const PROGRESS_SCAN = 200;

export type StepState = "open" | "done" | "blocked";
export type Step = { text: string; state: StepState };
/** A counted checklist: the steps kept (at most STEPS_KEPT), the counts of all of them, and its key. */
export type Checklist = { steps: Step[]; total: number; done: number; blocked: number; key: string };
/** A stored list: a checklist, when it was seen (`at`) and the entry it came from when known. */
export type StepList = Checklist & { at: number; entry?: number };
/** The list row's numbers (SessionMeta.progress, the list rows, the `sessions` event). */
export type ProgressRow = { done: number; total: number; blocked?: number; now?: string };

/**
 * A session's lists: the newest agent message's checklist (answer), the todo plan (todo, Stage 11.9r; `tool`: the old
 * progress tool's list, Stage 5.2e–11.9r), and when it was last written (at). A session without one (from before
 * Stage 5.2d) shows what its newest entries hold.
 */
export type ProgressLists = { answer?: StepList; tool?: StepList; todo?: TodoPlan; at?: number; /** (Stage 11.9x, D606) the wakings of this request (src/work-gate.ts). */ nudge?: TodoNudge };
export const ProgressDoc = defineDoc<ProgressLists>({
  kind: "piayn.progress",
  version: 1,
  scope: "conversation",
  history: "latest",
  checkpointWhen: () => false,
  fork: "initial",
  initial: () => ({}),
});

const ITEM = /^([ \t]*)(?:[-*+]|\d{1,3}[.)])[ \t]+\[([ xX~])\][ \t]+(\S.*)$/;
const FENCE_OPEN = /^[ \t]*(`{3,}|~{3,})(.*)$/;

/** The width of a line's leading blanks (a tab counts 4). */
const depthOf = (lead: string): number => { let n = 0; for (const c of lead) n += c === "\t" ? 4 : 1; return n; };

/** Masked whole, one line, cut to `n` characters (never through a surrogate pair). */
export function stepText(s: string, n = STEP_CHARS): string {
  return maskClip(String(s ?? ""), n, { tidy: (t) => t.replace(/\s+/g, " ").trim(), more: "…" }); // (never through a marker or a pair)
}

/** The key of a list: its counts and its steps (state and name), hashed. */
export function checklistKey(steps: readonly Step[], total: number, done: number, blocked: number): string {
  return createHash("sha256").update(JSON.stringify([total, done, blocked, steps.map((s) => [s.state, s.text])])).digest("hex").slice(0, 32);
}

/** A list made of steps (each one masked and cut; the counts over all of them). */
export function checklistOf(steps: readonly Step[]): Checklist {
  const all = steps.map((s) => ({ text: stepText(s.text), state: s.state }));
  const done = all.filter((s) => s.state === "done").length, blocked = all.filter((s) => s.state === "blocked").length;
  const kept = all.slice(0, STEPS_KEPT);
  return { steps: kept, total: all.length, done, blocked, key: checklistKey(kept, all.length, done, blocked) };
}

/** The checklist of a message's text (see the head of this file), or undefined when it holds fewer than two items. */
export function parseChecklist(text: unknown): Checklist | undefined {
  if (typeof text !== "string" || !text.includes("[")) return undefined;
  const lines = text.slice(0, PARSE_CHARS).split("\n", PARSE_LINES);
  const items: { depth: number; state: StepState; text: string }[] = [];
  let fence: { mark: string; len: number } | undefined;
  for (const raw of lines) {
    const line = raw.replace(/\r$/, "");
    if (fence) {
      const close = new RegExp(`^[ \\t]*${fence.mark === "`" ? "`" : "~"}{${fence.len},}[ \\t]*$`);
      if (close.test(line)) fence = undefined;
      continue;
    }
    const f = FENCE_OPEN.exec(line);
    // (a backtick fence's info string holds no backtick: "```js" opens one, "```a`b" is inline code)
    if (f && !(f[1]![0] === "`" && f[2]!.includes("`"))) { fence = { mark: f[1]![0]!, len: f[1]!.length }; continue; }
    if (/^[ \t]*>/.test(line)) continue;
    const m = ITEM.exec(line);
    if (!m) continue;
    const mark = m[2]!;
    items.push({ depth: depthOf(m[1]!), state: mark === " " ? "open" : mark === "~" ? "blocked" : "done", text: m[3]! });
    if (items.length >= PARSE_ITEMS) break;
  }
  if (items.length < 2) return undefined;
  const top = Math.min(...items.map((i) => i.depth));
  const steps = items.filter((i) => i.depth === top);
  if (steps.length < 2) return undefined;
  return checklistOf(steps);
}

/** The text parts of a message's content (a string, or its text parts joined). */
export const messageText = (content: unknown): string => typeof content === "string" ? content
  : Array.isArray(content) ? content.filter((p: any) => p?.type === "text" && typeof p.text === "string").map((p: any) => p.text).join("\n") : "";

/** (Stage 11.9r) The old progress tool's list as todo nodes t1..tn (no dependencies). */
export const toolNodes = (list: StepList): TodoNode[] => list.steps.map((s, i) => ({ id: `t${i + 1}`, title: s.text, state: s.state }));
/** A todo plan as a list: its nodes in column order, dropped ones out of the counts and steps, doing as open. */
export function todoStepList(plan: TodoPlan): StepList & { nodes: TodoNode[]; jobs?: TodoJob[] } {
  // (Stage 12.3k, D628) the numbers: the open jobs' nodes when it has named ones (0/0 once every job ended: no row)
  const c = todoCount(todoCounted(plan.nodes, plan.jobs));
  const steps = todoOrder(plan.nodes).filter((n) => n.state !== "dropped").map((n) => ({ text: n.title, state: (n.state === "doing" ? "open" : n.state) as StepState }));
  return { steps: steps.slice(0, STEPS_KEPT), total: c.total, done: c.done, blocked: c.blocked, key: plan.key, at: plan.at, nodes: plan.nodes, ...(plan.jobs?.length ? { jobs: plan.jobs } : {}) };
}
/** The shown list's source: an answer's checklist or the todo plan ("tool": a state from before Stage 11.9r). */
export type ListSource = "answer" | "tool" | "todo";
export type ShownList = StepList & { source: ListSource; nodes?: TodoNode[]; /** (Stage 12.3a, D625) */ jobs?: TodoJob[] };
/** The list shown: the todo plan when there is one (the old tool's list read as one), else the answer's. */
export const shownList = (doc: ProgressLists | undefined): ShownList | undefined =>
  doc?.todo?.nodes?.length ? { ...todoStepList(doc.todo), source: "todo" }
    : doc?.tool ? { ...todoStepList({ nodes: toolNodes(doc.tool), key: doc.tool.key, at: doc.tool.at }), source: "todo" }
    : doc?.answer ? { ...doc.answer, source: "answer" } : undefined;

/** A todo plan's node now as a line: its title, and for one handed off " · name" (D468's "what it does"). */
export function todoNowText(nodes: readonly TodoNode[]): string | undefined {
  const n = todoNow(nodes);
  return n ? n.live === "delegated" && n.by ? `${n.title} · ${n.by}` : n.title : undefined;
}

/** A list's row numbers, or undefined for none. */
/** (Stage 10.0e, D468) With the steps, also the step now (cut to NOW_SHOWN; the sidebar row's "what it does"). */
export function progressRow(list: (Pick<Checklist, "done" | "total" | "blocked"> & { steps?: readonly Step[]; nodes?: readonly TodoNode[] }) | undefined): ProgressRow | undefined {
  if (!list || !(list.total > 0)) return undefined;
  const now = list.nodes ? todoNowText(list.nodes) : list.steps ? (((s) => s && !s.blocked ? s.text : undefined)(nowStep(list.steps))) : undefined;
  return { done: list.done, total: list.total, ...(list.blocked > 0 ? { blocked: list.blocked } : {}), ...(now ? { now: stepText(now, NOW_SHOWN) } : {}) };
}

/** The step "now": the first open one, else (only blocked ones left) the first blocked one. */
export function nowStep(steps: readonly Step[]): { text: string; blocked?: true } | undefined {
  const open = steps.find((s) => s.state === "open");
  if (open) return { text: open.text };
  const b = steps.find((s) => s.state === "blocked");
  return b ? { text: b.text, blocked: true } : undefined;
}

/** Every step done: what a person's next message clears. */
export const allDone = (list: Pick<Checklist, "done" | "total"> | undefined): boolean => !!list && list.total > 0 && list.done === list.total;
/**
 * (Stage 11.9r) A todo plan whose every node is done or dropped (one at least): what a person's next message clears.
 * (Stage 12.3k, D628: D292 in part) Not one with named jobs: it stays, its ended jobs folded on the screen, until the
 * node and job limits archive and drop the oldest ended (src/todo.ts applyTodoCall).
 */
export const todoAllDone = (plan: Pick<TodoPlan, "nodes" | "jobs"> | undefined): boolean => !!plan?.nodes?.length && !plan.jobs?.length && plan.nodes.every((n) => n.state === "done" || n.state === "dropped");

/**
 * (Stage 11.9r) A todo node as the session state carries it: title cut to STEP_SHOWN, note to TODO_NOTE_SHOWN.
 * (Stage 12.2b, D622) For the Work map's card (how long it took, reopened): when it was first doing (startedAt), done
 * (doneAt), and how many times a person's redo reopened it among its kept history (reopened); the history, former notes
 * and decisions themselves are the detail route's (GET …/work/<key>), not in the state pushed every few seconds.
 */
export type TodoNodeView = { id: string; title: string; state: TodoState; after?: string[]; by?: TodoBy; note?: string; since?: number; startedAt?: number; doneAt?: number; reopened?: number; /** (Stage 12.3a, D625) its job's id */ job?: string };
export const TODO_NOTE_SHOWN = 120;
export const todoNodeView = (n: TodoNode): TodoNodeView => {
  const reopened = n.history?.filter((s) => s.by === "feedback").length ?? 0;
  return {
    id: n.id, title: stepText(n.title, Math.min(STEP_SHOWN, TODO_TITLE)), state: n.state,
    ...(n.after?.length ? { after: [...n.after] } : {}), ...(n.by ? { by: { ...n.by } as TodoBy } : {}),
    ...(n.note ? { note: stepText(n.note, Math.min(TODO_NOTE_SHOWN, TODO_NOTE)) } : {}), ...(n.since !== undefined ? { since: n.since } : {}),
    ...(n.startedAt !== undefined ? { startedAt: n.startedAt } : {}), ...(n.state === "done" && n.doneAt !== undefined ? { doneAt: n.doneAt } : {}), ...(reopened ? { reopened } : {}),
    ...(n.job ? { job: n.job } : {}),
  };
};

/** The `progress` field of a session's state (the hub contributor, src/features/progress.ts), or nothing. */
/**
 * (Stage 12.3a, D625) With named jobs, `jobs`: each job's view (src/shared/todo.ts todoJobs — the web computes the same
 * from the nodes and these): its name, numbers, state, when made and last moved, the entry that opened it, its end and
 * whether the node limit archived it. A plan without named jobs has none (the screen as before).
 */
export type ProgressState = { done: number; total: number; blocked?: number; now?: string; nowBlocked?: true; source: ListSource; steps: Step[]; nodes?: TodoNodeView[]; jobs?: TodoJobView[] };
export function progressState(list: ShownList | undefined): { progress?: ProgressState } {
  // (Stage 12.3k, D628) a plan whose every named job ended is kept: its nodes and jobs still go (the Work map), with
  // 0/0 for numbers (the web's progressOf reads none: no row, no overview row — as a cleared one)
  if (!list || !(list.total > 0 || (list.nodes?.length && list.jobs?.length))) return {};
  const steps = list.steps.slice(0, STEPS_KEPT).map((s) => ({ text: stepText(s.text, STEP_SHOWN), state: s.state }));
  const mine = list.nodes ? todoNowText(list.nodes) : undefined;
  // (a plan: its node now, else only blocked ones left — or waiting behind them — the first blocked one)
  const blockedStep = (): { text: string; blocked: true } | undefined => { const b = list.steps.find((s) => s.state === "blocked"); return b ? { text: b.text, blocked: true } : undefined; };
  const now: { text: string; blocked?: true } | undefined = list.nodes ? (mine !== undefined ? { text: mine } : blockedStep()) : nowStep(list.steps);
  return { progress: { done: list.done, total: list.total, ...(list.blocked > 0 ? { blocked: list.blocked } : {}), ...(now ? { now: stepText(now.text, NOW_SHOWN), ...(now.blocked ? { nowBlocked: true as const } : {}) } : {}), source: list.source, steps, ...(list.nodes ? { nodes: list.nodes.slice(0, STEPS_KEPT).map(todoNodeView) } : {}), ...jobsOf(list) } };
}

/** (Stage 12.3a, D625) The session state's jobs: names cut to STEP_SHOWN (they are TODO_JOB_NAME already). */
function jobsOf(list: ShownList): { jobs?: TodoJobView[] } {
  const jobs = list.nodes && list.jobs?.length ? todoJobs({ nodes: list.nodes, jobs: list.jobs }) : [];
  return jobs.length ? { jobs: jobs.map((j) => ({ ...j, name: stepText(j.name, STEP_SHOWN) })) } : {};
}

/** Running now's pill: the numbers and the step now (cut to NOW_SHOWN). */
export type RunningProgress = { done: number; total: number; blocked?: number; now?: string; nowBlocked?: true };
export function runningProgress(doc: ProgressLists | undefined): RunningProgress | undefined {
  const p = progressState(shownList(doc)).progress;
  if (!p || !(p.total > 0)) return undefined;
  const { steps: _s, source: _src, nodes: _n, jobs: _j, ...rest } = p;
  return rest;
}

// ---- the progress tool's cards (Stage 5.2e, D275; the tool is gone since Stage 11.9r, replaced by todo: src/todo.ts)
/** The old tool's name: its cards in old transcripts still draw (src/transcript.ts). */
export const PROGRESS_TOOL = "progress";

/**
 * A progress call's card (the tool card's line, public/app.d/progress.js): its numbers and step now, or cleared.
 * (Stage 12.3a, D625) A todo call's card also names the jobs that call changed (src/todo.ts todoCardJobs): the
 * conversation's job chips come from these (a turn's message gets the job its todo calls touched).
 */
export type ProgressCallJob = { id: string; name: string; done: number; total: number; new?: true; archived?: true };
export type ProgressCall = (RunningProgress & { jobs?: ProgressCallJob[] }) | { cleared: true };
export function progressCall(details: any): ProgressCall | undefined {
  const p = details?.progress;
  if (p === null) return { cleared: true };
  const n = (x: unknown) => Number.isSafeInteger(x) && (x as number) >= 0;
  if (!p || !n(p.done) || !n(p.total) || !(p.total > 0) || p.done > p.total) return undefined;
  const now = typeof p.now === "string" && p.now ? stepText(p.now, NOW_SHOWN) : "";
  const jobs = Array.isArray(details?.jobs) ? details.jobs.slice(0, TODO_JOBS).flatMap((j: any): ProgressCallJob[] =>
    j && typeof j.id === "string" && /^j\d{1,6}$/.test(j.id) && typeof j.name === "string" && j.name && n(j.done) && n(j.total) && j.done <= j.total
      ? [{ id: j.id, name: stepText(j.name, TODO_JOB_NAME), done: j.done, total: j.total, ...(j.new === true ? { new: true as const } : {}), ...(j.archived === true ? { archived: true as const } : {}) }] : []) : [];
  return { done: p.done, total: p.total, ...(n(p.blocked) && p.blocked > 0 ? { blocked: p.blocked } : {}), ...(now ? { now, ...(p.nowBlocked === true ? { nowBlocked: true as const } : {}) } : {}), ...(jobs.length ? { jobs } : {}) };
}

/** (Stage 5.2d) The checklists found in sessions that never stored one, by session: its newest entry and the masking switch then (Stage 13.0i: its steps are masked), and the list. */
export const scanned = new Map<string, { newest: number; masked: boolean; list?: StepList }>();
const SCANNED_KEEP = 200;
/**
 * The checklist of the newest agent message among a session's PROGRESS_SCAN newest entries, for a session whose
 * ProgressDoc was never written (one from before Stage 5.2d): read only, never stored; kept while its newest entry is
 * the same.
 */
export async function scannedProgress(conv: any): Promise<StepList | undefined> {
  const id = String(conv.id);
  let page: any = await conv.entries({}, 50, undefined, context).catch(() => undefined);
  const newest = Number(page?.items?.[0]?.id ?? 0);
  const was = scanned.get(id), masked = maskingOn();
  if (was && was.newest === newest && was.masked === masked) return was.list;
  let list: StepList | undefined, seen = 0;
  outer: while (page) {
    for (const e of page.items ?? []) {
      if (++seen > PROGRESS_SCAN) break outer;
      if (e?.kind !== "pi.assistant") continue;
      const found = parseChecklist(messageText(e.model?.[0]?.content));
      if (found) { list = { ...found, at: Number(e.model?.[0]?.timestamp) || 0, entry: Number(e.id) }; break outer; }
    }
    if (!page.next) break;
    page = await conv.entries({}, 50, page.next, context).catch(() => undefined);
  }
  scanned.delete(id);
  scanned.set(id, { newest, masked, ...(list ? { list } : {}) });
  while (scanned.size > SCANNED_KEEP) scanned.delete(scanned.keys().next().value!);
  return list;
}
/** (Stage 5.2d, D274) The session state's `progress` (src/features/progress.ts): the tool's list or the answer's. */
export async function sessionProgress(agent: Pick<Agent, "harness">, conv: any): Promise<{ progress?: ProgressState }> {
  const meta: any = await agent.harness.snapshot(SessionMeta, conv.id, context).catch(() => undefined);
  if (!meta?.createdAt || meta.deletedAt || meta.pip) return {};
  const doc: any = await agent.harness.snapshot(ProgressDoc, conv.id, context).catch(() => undefined);
  if (doc) return progressState(shownList(doc));
  if (meta.forkedFrom) return {}; // (a fork's own answers count from its first one: not its source's)
  const list = await scannedProgress(conv).catch(() => undefined);
  return list ? progressState({ ...list, source: "answer" }) : {};
}
