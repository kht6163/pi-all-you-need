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
 * of the states and names) changes. A leaf: no piayn imports beyond mask.ts.
 */
import { createHash } from "node:crypto";
import { defineDoc } from "@earendil-works/pi-durable";
import { maskAll } from "./mask.ts";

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
export type ProgressRow = { done: number; total: number; blocked?: number };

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
  const one = maskAll(String(s ?? "")).replace(/\s+/g, " ").trim();
  if (one.length <= n) return one;
  const cut = one.slice(0, n - 1);
  return `${/[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut}…`;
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
export function progressRow(list: Pick<Checklist, "done" | "total" | "blocked"> | undefined): ProgressRow | undefined {
  if (!list || !(list.total > 0)) return undefined;
  return { done: list.done, total: list.total, ...(list.blocked > 0 ? { blocked: list.blocked } : {}) };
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
