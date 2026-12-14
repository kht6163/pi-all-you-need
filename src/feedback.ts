/**
 * A person's feedback on the Work map (Stage 12.2d, D623; design .wt/notes/12.2/map-design.md §4): what a person writes
 * on a node of a session's map goes to whoever does that work — this session's agent (its own to-do node), a subagent
 * or a team member (a node handed to it, or its card) — as a person's message (its route marks it: src/mcp/tools.ts
 * personRequest, D332):
 * at the receiver's next pause (when "pause": a steer) or after its current work (when "after": a followUp); an idle
 * one starts a new run in the same session at once. (Workflow nodes: the next track, D2 — refused until then.)
 *
 * FeedbackDoc (the parent's, durable): each feedback, its receiver, its state (sent → answered | failed | stopped |
 * withdrawn; held while a person's Stop holds it), when it was taken and after which tool call (read when it settles:
 * pi-durable tells no "placed"), and the receiver's answer (exec-masked, FEEDBACK_ANSWER characters). The newest
 * FEEDBACK_KEEP; at most FEEDBACK_OPEN waiting for an answer. One feedback per request id (a retry is the same one).
 *
 * The follower (a durable task of the parent, as the subagent reporter since Stage 6.1n, D343): it sends the message
 * with a notify keyed by its request id and sleeps until that settles (a Stop's hold, an Interrupt's move, a withdraw:
 * followed as the reporter follows them), so a restart goes on where it was. When the feedback asked it (tellParent,
 * the default) the answer of a subagent goes to the parent as its reports do (src/subagents.ts putReports: the same
 * courier, D343 widened), a team member's to its lead as a team answer (request id team:answer:<member>:f<id>; not
 * counted toward the relay limit: a person wrote it).
 *
 * Entry kind FEEDBACK_ENTRY_KIND: the message in the receiver (its model reads the text feedbackModelText makes; its
 * card shows what the person wrote), and a display-only card in the parent when the receiver is another session
 * (src/transcript.ts item "feedback"). Model bytes only when there is feedback: no section, no tool.
 */
import { defineDoc, defineExtension, defineTask } from "@earendil-works/pi-durable";
import { BACKGROUND, notifyFor, parkUntilEnded, signalOf, sleepFor, submissionOf, terminal, textOf, withdrawStranded, wokeFor, type Notify, type Settled } from "./durable-wait.ts";
import { unfence } from "./fence.ts";
import { errLine, maskClip, maskExec } from "./mask.ts";
import { modelFailure, REPORT_PREFIX, REPORT_TAG, whyUnanswered, type PendingReport } from "./subagents.ts";
import { LEAD, MESSAGE_ENTRY_KIND, teamAnswerText } from "./teams.ts";

export const FEEDBACK_ENTRY_KIND = "piayn.feedback";
/** A feedback's text (characters, after trimming), its answer as kept, the feedbacks a session keeps, the ones waiting. */
export const FEEDBACK_TEXT = 4000;
export const FEEDBACK_ANSWER = 600;
export const FEEDBACK_KEEP = 200;
export const FEEDBACK_OPEN = 20;
/** What the parent's report quotes of the person's text. */
const QUOTE = 600;

export type FeedbackWhen = "pause" | "after";
/** Who gets it: this session's agent, or a subagent / team member of it (by name, and its session). */
export type FeedbackTarget = { me: true } | { subagent: string; sessionId: string } | { team: string; sessionId: string };
export type FeedbackState = "sent" | "held" | "answered" | "failed" | "stopped" | "withdrawn";
export type FeedbackItem = {
  id: number; at: number;
  /** The map's key: todo:<node> or agent:<subagent|team>:<session>. */
  key: string;
  /** The to-do node it is about (its id and title then). */
  node?: { id: string; title: string };
  target: FeedbackTarget;
  /** What the person wrote (exec-masked, FEEDBACK_TEXT). */
  text: string;
  when: FeedbackWhen; tellParent: boolean;
  /** The person asked to redo the node, and it was reopened (C1 reopenTodo). */
  redo: boolean; reopened?: true;
  /** The client's request id (one feedback per id). */
  requestId: string;
  state: FeedbackState;
  /** The follower task. */
  task?: number;
  takenAt?: number; takenAfter?: string;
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

export const feedbackOpen = (i: Pick<FeedbackItem, "state">): boolean => i.state === "sent" || i.state === "held";
export const targetKind = (t: FeedbackTarget): "me" | "subagent" | "team" => ("me" in t ? "me" : "subagent" in t ? "subagent" : "team");
export const targetName = (t: FeedbackTarget): string | undefined => ("me" in t ? undefined : "subagent" in t ? t.subagent : t.team);

/**
 * What the receiver's model reads (the person's text as written; a fixed frame of about 110 characters): on its own
 * to-do node, the step and that a changed step goes into its plan; a child, the step it was given (none: its work).
 */
export function feedbackModelText(o: { mine: boolean; node?: { id: string; title: string }; text: string; reopened?: boolean }): string {
  const step = o.node ? `step ${o.node.id} "${o.node.title}"` : "";
  const again = o.reopened ? " The user reopened it: do it again." : "";
  if (o.mine) return `[piayn] The user's feedback on your to-do ${step || "plan"}: ${o.text}\n[piayn]${again} If it changes the step, update your plan (todo).`;
  return `[piayn] The user's feedback on the work you were given${step ? ` (${step})` : ""}: ${o.text}${again ? `\n[piayn]${again}` : ""}`;
}
const about = (i: FeedbackItem): string => (i.node ? `step ${i.node.id}` : "its work");
const quote = (s: string): string => maskClip(s, QUOTE, { exec: true, tidy: (t) => t.replace(/\s+/g, " ").trim() });
/** A subagent's answer to a person's feedback, as its parent's report (the report's head and fence, D278). */
export function feedbackReportText(i: FeedbackItem, name: string, o: { answer?: string; why?: string }): string {
  if (o.answer === undefined) return `${REPORT_PREFIX}${name} did not answer the user's feedback on ${about(i)}: ${o.why ?? "unknown"}]`;
  return `${REPORT_PREFIX}${name} answered the user's feedback on ${about(i)}, no reply needed; update your plan or notes if it changes them] The user wrote: "${quote(i.text)}"\n<${REPORT_TAG}>\n${unfence(o.answer, REPORT_TAG)}\n</${REPORT_TAG}>`;
}
/** A team member's answer to a person's feedback, as its lead is told (src/teams.ts teamAnswerText after a line). */
export function feedbackTeamText(i: FeedbackItem, name: string, sessionId: string, o: { answer?: string; why?: string }): string {
  const head = `The user sent team member "${name}" feedback on ${about(i)}: "${quote(i.text)}". Update your plan or notes if its answer changes them.\n`;
  return head + teamAnswerText({ name, sessionId, note: o.answer === undefined ? "failed" : "answer", body: o.answer ?? o.why ?? "unknown" });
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
const listeners: ((parentId: string) => void)[] = [];
export function onFeedbackChanged(fn: (parentId: string) => void): void { listeners.push(fn); }
export function noteFeedbackChanged(parentId: unknown): void { for (const fn of listeners) { try { fn(String(Number(parentId))); } catch {} } }

export type FeedbackDeps = {
  /** agent.ts SessionMeta. */
  meta: any;
  harness: () => any;
  log: (...a: unknown[]) => void;
  /** agent.ts sendInto: a message into a session (send gates waited for, the model a typed message gets); its submission id, undefined when the session is gone. */
  send: (id: string, text: string, requestId: string, signal: AbortSignal | undefined, entry: { kind: string; data: Record<string, unknown> }, how: { whenBusy: "steer" | "followUp"; notify?: Notify }) => Promise<string | undefined>;
  /** src/subagents.ts putReports: reports into a parent's outbox, carried by its courier (inside the parent's commit). */
  putReports?: (tx: any, parentId: any, reports: PendingReport[]) => Promise<void>;
};

/** What a person's feedback asks (the route checked it and found its receiver). */
/** `mark`: the request id its message goes out with, marked a person's by the route (src/mcp/tools.ts personRequest, D332). */
export type FeedbackAsk = { key: string; node?: { id: string; title: string }; target: FeedbackTarget; text: string; when: FeedbackWhen; tellParent: boolean; redo: boolean; reopened: boolean; requestId: string; mark: string };
type Outcome = { state: Exclude<FeedbackState, "sent" | "held">; answer?: string; entryId?: number; takenAt?: number; takenAfter?: string; why?: string };
type FollowerInput = { feedback: number; sessionId: string; requestId: string; text: string; whenBusy: "steer" | "followUp"; entry: Record<string, unknown> };
type FollowerState = { phase: "send" } | { phase: "settle"; key: string } | { phase: "moved"; key: string };

export function createFeedback(deps: FeedbackDeps) {
  const settleOn = (key: string) => sleepFor<FollowerState>({ phase: "settle", key }, key);
  /** When the message was taken (its entry's time) and after which tool call (the entry before it, a tool result). */
  const taken = async (sessionId: string, entryId: number, context: any): Promise<{ takenAt?: number; takenAfter?: string }> => {
    try {
      const conv = await deps.harness().conversation(Number(sessionId), context);
      const page = await conv.entries({ minEntryId: Math.max(0, entryId - 1), maxEntryId: entryId }, 2, undefined, context);
      const items: any[] = page?.items ?? [];
      const own = items.find((e) => Number(e.id) === entryId), before = items.find((e) => Number(e.id) === entryId - 1);
      const at = Number(own?.model?.[0]?.timestamp);
      const tool = before?.kind === "pi.tool-result" ? before.model?.[0]?.toolName : undefined;
      return { ...(at > 0 ? { takenAt: at } : {}), ...(typeof tool === "string" && /^[\w.:-]{1,80}$/.test(tool) ? { takenAfter: tool } : {}) };
    } catch { return {}; }
  };
  const outcomeOf = async (sessionId: string, s: Settled, context: any): Promise<Outcome> => {
    const { settled, withdrawn } = s;
    if (settled.status === "done") {
      const conv = await deps.harness().conversation(Number(sessionId), context);
      const page = await conv.entries({ minEntryId: settled.answer, maxEntryId: settled.answer }, 1, undefined, context);
      const answer = maskExec(textOf(page.items?.[0]?.model?.[0]?.content));
      return { state: "answered", answer, entryId: Number(settled.answer), ...(await taken(sessionId, Number(settled.entry), context)) };
    }
    if (withdrawn) return { state: "failed", why: "it went idle without taking it" };
    if (settled.reason === "aborted") return { state: "stopped" };
    return { state: "failed", why: whyUnanswered(settled.reason, settled.detail) + (modelFailure(settled.reason, settled.detail) ? " (its model or provider failed)" : "") };
  };
  const errorOutcome = (e: any, signal: AbortSignal | undefined): Outcome => {
    if (signal?.aborted) throw e;
    const code = typeof e?.code === "string" ? e.code : "";
    return { state: "failed", why: code === "queue_full" ? "its queue of messages is full" : code === "shell_running" ? "a command runs in its session" : whyUnanswered("error", String(e?.message ?? e)) };
  };
  /** The outcome into the parent's FeedbackDoc; asked so, the answer to the parent (a subagent's report, a member's team answer). */
  const finish = async (runtime: any, context: any, input: FollowerInput, o: Outcome) => {
    const parentId = runtime.conversationId;
    const signal = signalOf(runtime, context);
    const item: FeedbackItem | undefined = ((await runtime.snapshot(FeedbackDoc, parentId, context).catch(() => undefined)) as FeedbackDocState | undefined)?.items.find((i) => i.id === input.feedback);
    const tell = !!item?.tellParent && (o.state === "answered" || o.state === "failed");
    const told = { ...(o.answer !== undefined ? { answer: o.answer } : {}), ...(o.why !== undefined ? { why: o.why } : {}) };
    // a member's answer to its lead first (a rerun of this phase sends it again under the same request id: once)
    if (tell && item && "team" in item.target) {
      try {
        await deps.send(String(parentId), feedbackTeamText(item, item.target.team, item.target.sessionId, told), `team:answer:${item.target.sessionId}:f${item.id}`, signal, { kind: MESSAGE_ENTRY_KIND, data: { from: item.target.team, fromId: item.target.sessionId, to: LEAD, note: o.state === "answered" ? "answer" : "failed", feedback: item.id } }, { whenBusy: "steer" });
      } catch (e: any) {
        if (signal?.aborted) throw e;
        deps.log(`session ${parentId}: the answer to feedback ${input.feedback} not told: ${errLine(e)}`);
      }
    }
    await runtime.commit(async (tx: any) => {
      const meta = await tx.doc(deps.meta, parentId);
      if (!meta.createdAt || meta.deletedAt) return terminal;
      if (tell && item && "subagent" in item.target && deps.putReports) {
        await deps.putReports(tx, parentId, [{ name: item.target.subagent, sessionId: item.target.sessionId, status: o.state === "answered" ? "answered" : "failed", text: feedbackReportText(item, item.target.subagent, told) }]);
      }
      const doc: FeedbackDocState = await tx.doc(FeedbackDoc, parentId);
      const it = doc.items.find((i) => i.id === input.feedback);
      if (it) {
        it.state = o.state;
        it.endedAt = Date.now();
        if (o.takenAt !== undefined) it.takenAt = o.takenAt;
        if (o.takenAfter !== undefined) it.takenAfter = o.takenAfter;
        if (o.answer !== undefined) it.answer = { text: maskClip(o.answer, FEEDBACK_ANSWER, { exec: true }), at: Date.now(), sessionId: input.sessionId, entryId: o.entryId ?? 0 };
        if (o.why !== undefined) it.why = o.why; else delete it.why;
      }
      return terminal;
    }, context);
    noteFeedbackChanged(parentId);
  };
  /** The item's state while it follows the message (a Stop held it: "held"; sent again: "sent"). */
  const mark = (runtime: any, context: any, id: number, state: "sent" | "held", next: any) => runtime.commit(async (tx: any) => {
    const it = (await tx.doc(FeedbackDoc, runtime.conversationId) as FeedbackDocState).items.find((i) => i.id === id);
    if (it && it.state !== state && feedbackOpen(it)) it.state = state;
    return next;
  }, context).then(() => noteFeedbackChanged(runtime.conversationId));
  /** What came for the message under `key` (src/durable-wait.ts wokeFor, as the subagent reporter reads it); nothing yet: a sleep. */
  const settleNow = async (runtime: any, context: any, input: FollowerInput, key: string): Promise<void> => {
    let o: Outcome;
    try {
      const w = await wokeFor(runtime, key, context);
      if (!w) { await runtime.commit(() => settleOn(key), context); return; }
      if (w.kind === "moved") {
        if (await parkUntilEnded<FollowerState>(runtime, deps.harness(), { phase: "moved", key: w.requestId }, w.by, context)) return;
        return await afterMove(runtime, context, input, w.requestId);
      }
      if (w.kind === "held") return await mark(runtime, context, input.feedback, "held", settleOn(w.requestId));
      o = w.kind === "gone" ? (w.why === "gone" ? { state: "failed", why: "its session was deleted" } : { state: "withdrawn" }) : await outcomeOf(input.sessionId, w.s, context);
    } catch (e: any) { o = errorOutcome(e, signalOf(runtime, context)); }
    await finish(runtime, context, input, o);
  };
  const afterMove = async (runtime: any, context: any, input: FollowerInput, key: string) => {
    let sub: number | undefined;
    try { sub = await submissionOf(deps.harness(), input.sessionId, key, context); }
    catch (e: any) { return finish(runtime, context, input, errorOutcome(e, signalOf(runtime, context))); }
    if (sub === undefined) return finish(runtime, context, input, { state: "stopped" });
    await settleNow(runtime, context, input, key);
  };
  const Follower = defineTask<FollowerInput, FollowerState, null>({
    name: "piayn.feedback-follower",
    version: 1,
    initial: () => ({ phase: "send" }),
    phases: {
      // the message with this follower's notify (a rerun after a restart: the same request id, sent once)
      send: async (task, runtime, context) => {
        const input = task.input;
        const signal = signalOf(runtime, context);
        let sub: string | undefined;
        try {
          sub = await deps.send(input.sessionId, input.text, input.requestId, signal, { kind: FEEDBACK_ENTRY_KIND, data: input.entry }, { whenBusy: input.whenBusy, notify: notifyFor(runtime, input.requestId) });
        } catch (e: any) { return finish(runtime, context, input, errorOutcome(e, signal)); }
        if (sub === undefined) return finish(runtime, context, input, { state: "failed", why: "its session was deleted" });
        // (queued behind what a failed run left in an idle session: taken back now, as the subagent reporter does)
        await withdrawStranded(deps.harness(), Number(input.sessionId), context, Number(sub)).catch((e) => { if (signal?.aborted) throw e; });
        await settleNow(runtime, context, input, input.requestId);
      },
      settle: async (task, runtime, context) => settleNow(runtime, context, task.input, (task.state.checkpoint as { key: string }).key),
      moved: async (task, runtime, context) => afterMove(runtime, context, task.input, (task.state.checkpoint as { key: string }).key),
    },
    abort: (_t, runtime, context) => runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context),
  });
  const taskExtension = defineExtension({ name: "piayn-feedback-tasks", tasks: [Follower as any] });

  /**
   * The feedback into session `conv`'s FeedbackDoc with its follower, in one commit (its message goes out from the
   * follower); the parent's card when the receiver is another session. The one a request id made before: `again`.
   * {refuse: "feedback_too_many"} with FEEDBACK_OPEN waiting; {gone} for a deleted session.
   */
  const start = async (conv: any, context: any, a: FeedbackAsk): Promise<{ item: FeedbackItem; again?: true } | { refuse: "feedback_too_many" } | { gone: true }> => {
    const r = await conv.commit(async (tx: any) => {
      const meta = await tx.doc(deps.meta, conv.id);
      if (!meta.createdAt || meta.deletedAt) return { gone: true as const };
      const doc: FeedbackDocState = await tx.doc(FeedbackDoc, conv.id);
      const same = doc.items.find((i) => i.requestId === a.requestId);
      if (same) return { item: structuredClone(same), again: true as const };
      if (doc.items.filter(feedbackOpen).length >= FEEDBACK_OPEN) return { refuse: "feedback_too_many" as const };
      const id = doc.next;
      doc.next = id + 1;
      const now = Date.now();
      const mine = "me" in a.target;
      const sessionId = mine ? String(conv.id) : (a.target as { sessionId: string }).sessionId;
      const text = maskClip(a.text, FEEDBACK_TEXT, { exec: true });
      const step = a.node ? { step: a.node.id, title: a.node.title } : {};
      const input: FollowerInput = {
        feedback: id, sessionId, requestId: a.mark, text: feedbackModelText({ mine, ...(a.node ? { node: a.node } : {}), text: a.text, reopened: a.reopened }),
        whenBusy: a.when === "after" ? "followUp" : "steer",
        entry: { feedback: id, ...step, text, ...(mine ? {} : { fromId: String(conv.id) }), ...(a.reopened ? { reopened: true } : {}) },
      };
      const task = Number(await tx.createTask(Follower, input, BACKGROUND(conv.id)));
      const item: FeedbackItem = { id, at: now, key: a.key, ...(a.node ? { node: { ...a.node } } : {}), target: { ...a.target } as FeedbackTarget, text, when: a.when, tellParent: a.tellParent, redo: a.redo, ...(a.reopened ? { reopened: true as const } : {}), requestId: a.requestId, state: "sent", task };
      doc.items.push(item);
      // the newest FEEDBACK_KEEP (one waiting for its answer stays)
      while (doc.items.length > FEEDBACK_KEEP) {
        const old = doc.items.findIndex((i) => !feedbackOpen(i));
        if (old < 0) break;
        doc.items.splice(old, 1);
      }
      if (!mine) await tx.appendEntry(conv.id, { kind: FEEDBACK_ENTRY_KIND, data: { feedback: id, at: now, ...step, text, to: { kind: targetKind(a.target), name: targetName(a.target), sessionId }, ...(a.reopened ? { reopened: true } : {}) } });
      return { item: structuredClone(item) };
    }, context);
    if ("item" in r && !r.again) {
      deps.log(`session ${conv.id}: feedback ${r.item.id} on ${r.item.key} to ${targetKind(r.item.target)}${"me" in r.item.target ? "" : ` session ${(r.item.target as { sessionId: string }).sessionId}`} (${r.item.when}${r.item.reopened ? ", reopened" : ""}${r.item.tellParent ? "" : ", not told to the parent"})`);
      noteFeedbackChanged(conv.id);
    }
    return r;
  };
  return { taskExtension, Follower, start };
}
