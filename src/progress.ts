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
 * Where it lives: ProgressDoc (the answer's list, `answer`; Stage 5.2e adds the progress tool's own, `tool`, which wins),
 * written by src/agent.ts in one commit with SessionMeta.progress (the list row's numbers), only when its key (a hash
 * of the states and names) changes. No import of src/agent.ts.
 *
 * The progress tool (Stage 5.2e, D275): with the switch "progress" on (Settings > Extensions, order 52, off by default)
 * the agent keeps its steps itself: progress({set?, done?, blocked?, open?}) sets the list (every step open) and marks
 * steps by number (1 = the first); `set: []` drops it, and the answers' checklists show again. The tool's list wins over
 * the answers'. A refused call (marks without a list, a number out of range, one number marked twice) changes nothing.
 * Replay safe (a set replaces the list, a mark is the same mark again). It changes nothing in the project: plan mode and
 * read-only sessions allow it (registerReadOnlyCheck below). Subagents and team members get it (their own session's
 * chip); code mode's scripts call it too (default callers). Its description is fixed (D158).
 */
import { createHash } from "node:crypto";
import { defineDoc, defineTool } from "@earendil-works/pi-durable";
import { registerExtension } from "./features/extensions.ts";
import { maskClip } from "./mask.ts";
import { registerReadOnlyCheck } from "./plan.ts";
import { Type } from "./schema.ts";
import { context, SessionMeta } from "./session-base.ts"; // a session's progress (Stage 9.0d, D440: moved from src/agent.ts)
import type { Agent } from "./agent.ts"; // a session's progress (Stage 9.0d, D440: moved from src/agent.ts)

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
 * A session's lists: the newest agent message's checklist (answer) and, Stage 5.2e, the progress tool's own (tool), and
 * when it was last written (at). A session without one (from before Stage 5.2d) shows what its newest entries hold.
 */
export const ProgressDoc = defineDoc<{ answer?: StepList; tool?: StepList; at?: number }>({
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

/** The list shown: the tool's when it has one, else the answer's. */
export const shownList = (doc: { answer?: StepList; tool?: StepList } | undefined): (StepList & { source: "answer" | "tool" }) | undefined =>
  doc?.tool ? { ...doc.tool, source: "tool" } : doc?.answer ? { ...doc.answer, source: "answer" } : undefined;

/** A list's row numbers, or undefined for none. */
/** (Stage 10.0e, D468) With the steps, also the step now (cut to NOW_SHOWN; the sidebar row's "what it does"). */
export function progressRow(list: (Pick<Checklist, "done" | "total" | "blocked"> & { steps?: readonly Step[] }) | undefined): ProgressRow | undefined {
  if (!list || !(list.total > 0)) return undefined;
  const now = list.steps ? nowStep(list.steps) : undefined;
  return { done: list.done, total: list.total, ...(list.blocked > 0 ? { blocked: list.blocked } : {}), ...(now && !now.blocked ? { now: stepText(now.text, NOW_SHOWN) } : {}) };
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

/** The `progress` field of a session's state (the hub contributor, src/features/progress.ts), or nothing. */
export type ProgressState = { done: number; total: number; blocked?: number; now?: string; nowBlocked?: true; source: "answer" | "tool"; steps: Step[] };
export function progressState(list: (StepList & { source: "answer" | "tool" }) | undefined): { progress?: ProgressState } {
  if (!list || !(list.total > 0)) return {};
  const steps = list.steps.slice(0, STEPS_KEPT).map((s) => ({ text: stepText(s.text, STEP_SHOWN), state: s.state }));
  const now = nowStep(list.steps);
  return { progress: { done: list.done, total: list.total, ...(list.blocked > 0 ? { blocked: list.blocked } : {}), ...(now ? { now: stepText(now.text, NOW_SHOWN), ...(now.blocked ? { nowBlocked: true as const } : {}) } : {}), source: list.source, steps } };
}

/** Running now's pill: the numbers and the step now (cut to NOW_SHOWN). */
export type RunningProgress = { done: number; total: number; blocked?: number; now?: string; nowBlocked?: true };
export function runningProgress(doc: { answer?: StepList; tool?: StepList } | undefined): RunningProgress | undefined {
  const p = progressState(shownList(doc)).progress;
  if (!p) return undefined;
  const { steps: _s, source: _src, ...rest } = p;
  return rest;
}

// ---- the progress tool (Stage 5.2e, D275)
export const PROGRESS_EXTENSION = "progress";
export const PROGRESS_TOOL = "progress";
registerExtension(PROGRESS_EXTENSION, { order: 52, default: false });
registerReadOnlyCheck((tool) => tool === PROGRESS_TOOL);
/** The most steps the tool sets, and their length. */
export const TOOL_STEPS = 30;
export const TOOL_STEP_CHARS = 200;
const DESCRIPTION = "Show the user your progress through a multi-step task: set lists the steps (all open, replacing the list; [] removes it); done, blocked and open mark steps by number, from 1.";
const Numbers = Type.Optional(Type.Array(Type.Integer({ minimum: 1 }), { maxItems: TOOL_STEPS }));

/** What a call does to the tool's list (`was`): the new list (null: removed), or why it is refused (nothing changes). */
export function applyProgressCall(was: Step[] | undefined, args: any): { steps: Step[] | null } | { refuse: string } {
  const a = args && typeof args === "object" ? args : {};
  let steps: Step[] | undefined = was?.map((x) => ({ ...x }));
  if (a.set !== undefined) {
    if (!Array.isArray(a.set) || a.set.length > TOOL_STEPS || a.set.some((x: unknown) => typeof x !== "string" || !x.trim())) return { refuse: `set must be a list of at most ${TOOL_STEPS} step names` };
    steps = a.set.map((x: string) => ({ text: stepText(x, TOOL_STEP_CHARS), state: "open" as const }));
  }
  const marks: [StepState, unknown][] = [["done", a.done], ["blocked", a.blocked], ["open", a.open]];
  const seen = new Set<number>();
  for (const [, list] of marks) {
    if (list === undefined) continue;
    if (!Array.isArray(list) || list.some((n) => !Number.isSafeInteger(n))) return { refuse: "done, blocked and open are lists of step numbers" };
    if (!steps?.length) return { refuse: "there is no list yet: call with set first" };
    for (const n of list as number[]) {
      if (n < 1 || n > steps.length) return { refuse: `step ${n} is not on the list (1 to ${steps.length})` };
      if (seen.has(n)) return { refuse: `step ${n} is marked twice` };
      seen.add(n);
    }
  }
  if (!steps) return { refuse: "there is no list yet: call with set first" };
  for (const [state, list] of marks) for (const n of (list as number[] | undefined) ?? []) steps[n - 1]!.state = state;
  return { steps: steps.length ? steps : null };
}

/** The tool's answer: the numbers and the next step. */
export function progressReply(list: Checklist | undefined): string {
  if (!list) return "Progress cleared: the user sees the checklists of your answers again.";
  const now = nowStep(list.steps);
  const i = now ? list.steps.findIndex((x) => x.state === (now.blocked ? "blocked" : "open")) + 1 : 0;
  return `Progress ${list.done}/${list.total}${list.blocked ? ` (${list.blocked} blocked)` : ""}${now ? `; ${now.blocked ? "blocked" : "next"}: ${i}. ${now.text}` : "; all done"}.`;
}

export type ProgressToolDeps = {
  /** The session's meta in the call's commit (SessionMeta), to leave out PiP and what is not a session. */
  meta: unknown;
  now?: () => number;
  /** The tool changed a session's list (the server syncs the row's numbers and pushes). */
  changed: (conversationId: string) => void;
};
export function createProgressTool(deps: ProgressToolDeps) {
  const text = (t: string, more: Record<string, unknown> = {}) => ({ output: [{ type: "text" as const, text: t }], ...more });
  return defineTool({
    name: PROGRESS_TOOL,
    description: DESCRIPTION,
    parameters: Type.Object({ set: Type.Optional(Type.Array(Type.String({ maxLength: TOOL_STEP_CHARS }), { maxItems: TOOL_STEPS })), done: Numbers, blocked: Numbers, open: Numbers }),
    replay: "safe",
    execute: async (args: any, api: any, context: any) => {
      const cid = Number(api.conversationId);
      const r: { refuse?: string; list?: Checklist | null; session?: boolean } = await api.commit(async (tx: any) => {
        const m = await tx.doc(deps.meta, cid);
        if (!m?.createdAt || m.deletedAt || m.pip) return { session: false };
        const d = await tx.doc(ProgressDoc, cid);
        const got = applyProgressCall(d.tool?.steps, args);
        if ("refuse" in got) return { refuse: got.refuse };
        if (!got.steps) { delete d.tool; d.at = (deps.now ?? Date.now)(); return { list: null }; }
        const list = checklistOf(got.steps);
        if (d.tool?.key !== list.key) { d.tool = { ...list, at: (deps.now ?? Date.now)() }; d.at = d.tool.at; }
        return { list: JSON.parse(JSON.stringify(list)) };
      }, context);
      if (r.session === false) return text("There is no session list to show progress in.", { isError: true });
      if (r.refuse) return text(`Progress not changed: ${r.refuse}.`, { isError: true });
      deps.changed(String(cid));
      const list = r.list ?? undefined;
      return text(progressReply(list), { details: { progress: list ? runningProgress({ tool: { ...list, at: 0 } }) ?? null : null } });
    },
  });
}

/** A progress call's card (the tool card's line, public/app.d/progress.js): its numbers and step now, or cleared. */
export type ProgressCall = RunningProgress | { cleared: true };
export function progressCall(details: any): ProgressCall | undefined {
  const p = details?.progress;
  if (p === null) return { cleared: true };
  const n = (x: unknown) => Number.isSafeInteger(x) && (x as number) >= 0;
  if (!p || !n(p.done) || !n(p.total) || !(p.total > 0) || p.done > p.total) return undefined;
  const now = typeof p.now === "string" && p.now ? stepText(p.now, NOW_SHOWN) : "";
  return { done: p.done, total: p.total, ...(n(p.blocked) && p.blocked > 0 ? { blocked: p.blocked } : {}), ...(now ? { now, ...(p.nowBlocked === true ? { nowBlocked: true as const } : {}) } : {}) };
}

/** (Stage 5.2d) The checklists found in sessions that never stored one, by session: its newest entry then, and the list. */
export const scanned = new Map<string, { newest: number; list?: StepList }>();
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
  const was = scanned.get(id);
  if (was && was.newest === newest) return was.list;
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
  scanned.set(id, { newest, ...(list ? { list } : {}) });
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
