/**
 * A person's Work map feedback: its document and what reads and writes it inside a commit (Stage 12.2d, D623; split out
 * of src/feedback.ts in Stage 12.2e so that src/workflows.ts, which src/feedback.ts's imports load, can write it too —
 * a workflow node run again on a person's feedback ends its item when its attempt ends). Imports nothing of piayn's
 * but src/mask.ts.
 *
 * FeedbackDoc (the parent's, durable): each feedback, its receiver, its state (sent → answered | failed | stopped |
 * withdrawn; held while a person's Stop holds it), when it was taken and after which tool call, and the receiver's
 * answer (exec-masked, FEEDBACK_ANSWER characters). The newest FEEDBACK_KEEP; at most FEEDBACK_OPEN waiting for an
 * answer. One feedback per request id (a retry is the same one).
 */
import { defineDoc, type JsonObject } from "@earendil-works/pi-durable";
import { maskClip } from "./mask.ts";

export const FEEDBACK_ENTRY_KIND = "piayn.feedback";
/** A feedback's text (characters, after trimming), its answer as kept, the feedbacks a session keeps, the ones waiting. */
export const FEEDBACK_TEXT = 4000;
export const FEEDBACK_ANSWER = 600;
export const FEEDBACK_KEEP = 200;
export const FEEDBACK_OPEN = 20;

export type FeedbackWhen = "pause" | "after";
/**
 * Who gets it: this session's agent, a subagent / team member of it (by name, and its session), or (Stage 12.2e) a node
 * of one of its workflow runs (the run's id, the node's, the session its current attempt works in).
 */
export type FeedbackTarget = { me: true } | { subagent: string; sessionId: string } | { team: string; sessionId: string } | { workflow: string; node: string; sessionId: string };
export type FeedbackState = "sent" | "held" | "answered" | "failed" | "stopped" | "withdrawn";
export type FeedbackItem = {
  id: number; at: number;
  /** The map's key: todo:<node>, agent:<subagent|team>:<session> or wf:<run>:<node>. */
  key: string;
  /** The to-do node it is about (its id and title then). */
  node?: { id: string; title: string };
  target: FeedbackTarget;
  /** (Stage 12.2e) Sent to this session's agent instead of the key's owner (a person's "send it to the main agent"). */
  toMain?: true;
  /** What the person wrote (exec-masked, FEEDBACK_TEXT). */
  text: string;
  when: FeedbackWhen; tellParent: boolean;
  /** The person asked to redo the node, and it was reopened (C1 reopenTodo; a workflow node: run again in its session). */
  redo: boolean; reopened?: true;
  /** The client's request id (one feedback per id). */
  requestId: string;
  state: FeedbackState;
  /** The follower task (none for a workflow node run again: its node task ends the item). */
  task?: number;
  takenAt?: number; takenAfter?: string;
  /**
   * (Stage 13.2d) A workflow node's, once sent: false when the node had ended by then; else the run's report says it was
   * sent, and (Stage 13.2u) this is the request id of the brief the node worked on. Before 13.2u: true, or not there.
   */
  noted?: string | boolean;
  answer?: { text: string; at: number; sessionId: string; entryId: number };
  /** Why it failed (one line). */
  why?: string;
  endedAt?: number;
};
export type FeedbackDocState = { items: FeedbackItem[]; next: number };
export const FeedbackDoc = defineDoc<FeedbackDocState>({
  kind: "piayn.feedbacks",
  version: 1,
  scope: "conversation",
  history: "latest",
  checkpointWhen: () => false,
  fork: "initial", // a fork starts with none (its receivers are the parent's)
  initial: () => ({ items: [], next: 1 }),
});

/**
 * (Stage 12.3e) The receiver's mirror: in a session another one sent feedback to, where each of those stands — keyed
 * "<sender>:<id>", its state and times only (no text, answer or tool name: those stay the sender's, read by its GET
 * route). Written in the same commit as the sender's item (addFeedback, endFeedback, the follower's held / sent); the
 * receiver's state field `feedbackGot` (src/features/feedback.ts), so the log's card in an open receiver follows it.
 */
export type FeedbackGot = { state: FeedbackState; at: number; takenAt?: number; answeredAt?: number };
export type FeedbackGotState = { items: Record<string, FeedbackGot> };
export const FeedbackGotDoc = defineDoc<FeedbackGotState>({
  kind: "piayn.feedbacks-got",
  version: 1,
  scope: "conversation",
  history: "latest",
  checkpointWhen: () => false,
  fork: "initial", // a fork got none
  initial: () => ({ items: {} }),
});

export const feedbackOpen = (i: Pick<FeedbackItem, "state">): boolean => i.state === "sent" || i.state === "held";
export const targetKind = (t: FeedbackTarget): "me" | "subagent" | "team" | "workflow" => ("me" in t ? "me" : "subagent" in t ? "subagent" : "team" in t ? "team" : "workflow");
/** A child's name; a workflow target's node. */
export const targetName = (t: FeedbackTarget): string | undefined => ("me" in t ? undefined : "subagent" in t ? t.subagent : "team" in t ? t.team : t.node);

/**
 * What the receiver's model reads (the person's text as written; a fixed frame of about 110 characters): on its own
 * to-do node, the step and that a changed step goes into its plan; a child, the step it was given (none: its work); a
 * workflow node, its run and node; (`about`) this session's agent told of feedback on work someone else has.
 */
export function feedbackModelText(o: { mine: boolean; node?: { id: string; title: string }; workflow?: { run: string; node: string }; about?: string; text: string; reopened?: boolean }): string {
  const step = o.node ? `step ${o.node.id} "${o.node.title}"` : "";
  const again = o.reopened ? " The user reopened it: do it again." : "";
  if (o.about) return `[piayn] The user's feedback on ${o.about}, sent to you instead: ${o.text}\n[piayn] Act on it: update your plan (todo), pass it on, or amend or retry that work.`;
  if (o.mine) return `[piayn] The user's feedback on your to-do ${step || "plan"}: ${o.text}\n[piayn]${again} If it changes the step, update your plan (todo).`;
  const given = o.workflow ? `workflow ${o.workflow.run} node ${o.workflow.node}` : step;
  return `[piayn] The user's feedback on the work you were given${given ? ` (${given})` : ""}: ${o.text}${again ? `\n[piayn]${again}` : ""}`;
}

/** The state's numbers per key: waiting for an answer, answered, failed (only those not 0). */
export function feedbackCounts(doc: FeedbackDocState | undefined): Record<string, { open: number; answered: number; failed?: number }> {
  const out: Record<string, { open: number; answered: number; failed?: number }> = {};
  for (const i of doc?.items ?? []) {
    const c = (out[i.key] ??= { open: 0, answered: 0 });
    if (feedbackOpen(i)) c.open++;
    else if (i.state === "answered") c.answered++;
    else if (i.state === "failed") c.failed = (c.failed ?? 0) + 1;
  }
  return out;
}

// ---- who listens (src/features/feedback.ts: the state push) ----
const listeners: ((sessionId: string) => void)[] = [];
/** (Stage 12.3e) The receivers whose mirror a sender's commit wrote, told with the sender by its noteFeedbackChanged. */
const touched = new Map<string, Set<string>>();
/** `fn` hears of a session whose feedback changed: a sender (its FeedbackDoc), or a receiver (its mirror). */
export function onFeedbackChanged(fn: (sessionId: string) => void): void { listeners.push(fn); }
/** After a commit that changed sender `parentId`'s feedback: it and the receivers that commit's items mirrored into. */
export function noteFeedbackChanged(parentId: unknown): void {
  const pid = String(Number(parentId));
  const ids = [pid, ...(touched.get(pid) ?? [])];
  touched.delete(pid);
  for (const id of ids) for (const fn of listeners) { try { fn(id); } catch {} }
}

/**
 * Item `it` of sender `parentId` into its receiver's mirror (inside commit `tx`), when another session got it. A
 * receiver whose conversation is gone (purged) is skipped: its document is not acquired, which leaves the commit as it
 * was (pi-durable stores no document it did not acquire).
 */
export async function mirrorFeedback(tx: any, parentId: unknown, it: FeedbackItem): Promise<void> {
  const sid = "sessionId" in it.target ? it.target.sessionId : "";
  const pid = String(Number(parentId));
  if (!/^\d{1,12}$/.test(sid) || sid === pid) return;
  const doc = await (tx.doc(FeedbackGotDoc, Number(sid)) as Promise<FeedbackGotState>).catch(() => undefined);
  if (!doc) return;
  const key = `${pid}:${it.id}`;
  delete doc.items[key]; // (the newest last: the oldest go first)
  doc.items[key] = { state: it.state, at: it.at, ...(it.takenAt !== undefined ? { takenAt: it.takenAt } : {}), ...(it.answer ? { answeredAt: it.answer.at } : {}) };
  const keys = Object.keys(doc.items);
  for (const old of keys.slice(0, Math.max(0, keys.length - FEEDBACK_KEEP))) delete doc.items[old];
  const set = touched.get(pid) ?? new Set<string>();
  set.add(sid);
  touched.set(pid, set);
}

/** What a person's feedback asks (the route checked it and found its receiver). */
/** `mark`: the request id its message goes out with, marked a person's by the route (src/mcp/tools.ts personRequest, D332). */
export type FeedbackAsk = {
  key: string; node?: { id: string; title: string }; target: FeedbackTarget; text: string; when: FeedbackWhen; tellParent: boolean; redo: boolean; reopened: boolean; requestId: string; mark: string;
  /** (Stage 12.2e) Sent to this session's agent instead: what it is about ("workflow wf1 node lint", …; the model's text says it). */
  about?: string;
};
/** What a feedback's receiver gets: the text its model reads, its entry's data (its card). */
export type FeedbackSend = { sessionId: string; modelText: string; entry: Record<string, unknown> };

/**
 * Feedback `a` into session `convId`'s FeedbackDoc inside commit `tx` (the caller checked the session is there):
 * `task` makes what follows it (none: an item without one — a workflow node's task ends it); the parent's card when the
 * receiver is another session (`deferCard`: returned, for the caller to append after its own table reads). The one a
 * request id made before: `again`; {refuse} with FEEDBACK_OPEN waiting.
 */
export async function addFeedback(tx: any, convId: unknown, a: FeedbackAsk, task?: (id: number, send: FeedbackSend) => Promise<number>, deferCard = false): Promise<{ item: FeedbackItem; send: FeedbackSend; again?: true; card?: { kind: string; data: JsonObject } } | { refuse: "feedback_too_many" }> {
  const doc: FeedbackDocState = await tx.doc(FeedbackDoc, convId);
  const mine = "me" in a.target;
  const sessionId = mine ? String(convId) : (a.target as { sessionId: string }).sessionId;
  const text = maskClip(a.text, FEEDBACK_TEXT, { exec: true });
  const step = a.node ? { step: a.node.id, title: a.node.title } : {};
  const wf = "workflow" in a.target ? { run: a.target.workflow, node: a.target.node } : undefined;
  const sendOf = (id: number): FeedbackSend => ({
    sessionId,
    modelText: feedbackModelText({ mine, ...(a.node ? { node: a.node } : {}), ...(wf ? { workflow: wf } : {}), ...(a.about ? { about: a.about } : {}), text: a.text, reopened: a.reopened }),
    entry: { feedback: id, ...step, text, ...(mine ? {} : { fromId: String(convId) }), ...(a.reopened ? { reopened: true } : {}) },
  });
  const same = doc.items.find((i) => i.requestId === a.requestId);
  if (same) return { item: structuredClone(same), send: sendOf(same.id), again: true };
  if (doc.items.filter(feedbackOpen).length >= FEEDBACK_OPEN) return { refuse: "feedback_too_many" };
  const id = doc.next;
  doc.next = id + 1;
  const now = Date.now();
  const send = sendOf(id);
  const t = task ? await task(id, send) : undefined;
  const item: FeedbackItem = {
    id, at: now, key: a.key, ...(a.node ? { node: { ...a.node } } : {}), target: { ...a.target } as FeedbackTarget, ...(a.about ? { toMain: true as const } : {}), text, when: a.when, tellParent: a.tellParent, redo: a.redo,
    ...(a.reopened ? { reopened: true as const } : {}), requestId: a.requestId, state: "sent", ...(t !== undefined ? { task: t } : {}),
  };
  doc.items.push(item);
  await mirrorFeedback(tx, convId, item);
  // the newest FEEDBACK_KEEP (one waiting for its answer stays)
  while (doc.items.length > FEEDBACK_KEEP) {
    const old = doc.items.findIndex((i) => !feedbackOpen(i));
    if (old < 0) break;
    doc.items.splice(old, 1);
  }
  const card = mine ? undefined : { kind: FEEDBACK_ENTRY_KIND, data: { feedback: id, at: now, ...step, text, to: { kind: targetKind(a.target), name: targetName(a.target) ?? "", sessionId, ...(wf ? { run: wf.run } : {}) }, ...(a.reopened ? { reopened: true } : {}) } as JsonObject };
  if (card && !deferCard) await tx.appendEntry(convId, card);
  return { item: structuredClone(item), send, ...(card && deferCard ? { card } : {}) };
}

/** How a feedback ended: its state, the receiver's answer (as it said it; clipped and masked here), when it was taken. */
export type FeedbackOutcome = { state: Exclude<FeedbackState, "sent" | "held">; answer?: string; entryId?: number; takenAt?: number; takenAfter?: string; why?: string };
/** Feedback `id` of session `parentId` ended (inside commit `tx`; one already ended stays as it was). Whether it was there. */
export async function endFeedback(tx: any, parentId: unknown, id: number, sessionId: string, o: FeedbackOutcome): Promise<boolean> {
  const doc: FeedbackDocState = await tx.doc(FeedbackDoc, parentId);
  const it = doc.items.find((i) => i.id === id);
  if (!it || !feedbackOpen(it)) return false;
  it.state = o.state;
  it.endedAt = Date.now();
  if (o.takenAt !== undefined) it.takenAt = o.takenAt;
  if (o.takenAfter !== undefined) it.takenAfter = o.takenAfter;
  if (o.answer !== undefined) it.answer = { text: maskClip(o.answer, FEEDBACK_ANSWER, { exec: true }), at: Date.now(), sessionId, entryId: o.entryId ?? 0 };
  if (o.why !== undefined) it.why = o.why; else delete it.why;
  await mirrorFeedback(tx, parentId, it);
  return true;
}
