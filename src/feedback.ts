/**
 * A person's feedback on the Work map (Stage 12.2d, D623; design .wt/notes/12.2/map-design.md §4): what a person writes
 * on a node of a session's map goes to whoever does that work — this session's agent (its own to-do node), a subagent
 * or a team member (a node handed to it, or its card) — as a person's message (its route marks it: src/mcp/tools.ts
 * personRequest, D332):
 * at the receiver's next pause (when "pause": a steer) or after its current work (when "after": a followUp); an idle
 * one starts a new run in the same session at once. (Stage 12.2e: a workflow's node at work gets it the same way —
 * src/workflows.ts send; an ended one runs again as a new attempt, its node task ending the item: no follower.)
 *
 * FeedbackDoc (the parent's, durable; src/feedback-doc.ts since Stage 12.2e): each feedback, its receiver, its state (sent → answered | failed | stopped |
 * withdrawn; held while a person's Stop holds it), when it was taken and after which tool call (read when it settles:
 * pi-durable tells no "placed"), and the receiver's answer (exec-masked, FEEDBACK_ANSWER characters). The newest
 * FEEDBACK_KEEP; at most FEEDBACK_OPEN waiting for an answer. One feedback per request id (a retry is the same one).
 *
 * The follower (a durable task of the parent, as the subagent reporter since Stage 6.1n, D343): it sends the message
 * with a notify keyed by its request id and sleeps until that settles (a Stop's hold, an Interrupt's move, a withdraw:
 * followed as the reporter follows them), so a restart goes on where it was. When the feedback asked it (tellParent,
 * the default) the answer of a subagent goes to the parent as its reports do (src/subagents.ts putReports: the same
 * courier, D343 widened), a team member's to its lead as a team answer (request id team:answer:<member>:f<id>; not
 * counted toward the relay limit: a person wrote it). A workflow node's (Stage 13.2d): the run's report says it was sent
 * while the node worked, and has the node's answer to it when that is the answer the node's brief got; any other
 * answer (a later run's: the node had ended, or it waited in a queue or a person's hold until then) and a failure go to
 * the parent as a subagent's do (Stage 13.2u).
 *
 * Entry kind FEEDBACK_ENTRY_KIND: the message in the receiver (its model reads the text feedbackModelText makes; its
 * card shows what the person wrote), and a display-only card in the parent when the receiver is another session
 * (src/transcript.ts item "feedback"). Model bytes only when there is feedback: no section, no tool.
 */
import { defineExtension, defineTask } from "@earendil-works/pi-durable";
import { BACKGROUND, notifyFor, parkUntilEnded, SendStale, signalOf, sleepFor, submissionOf, terminal, textOf, withdrawStranded, wokeFor, type Notify, type Settled } from "./durable-wait.ts";
import { addFeedback, endFeedback, FEEDBACK_ENTRY_KIND, FeedbackDoc, feedbackOpen, mirrorFeedback, noteFeedbackChanged, targetKind, type FeedbackAsk, type FeedbackDocState, type FeedbackItem, type FeedbackOutcome } from "./feedback-doc.ts";
import { unfence } from "./fence.ts";
import { errLine, maskClip, maskExec } from "./mask.ts";
import { modelFailure, REPORT_PREFIX, REPORT_TAG, whyUnanswered, type PendingReport } from "./subagents.ts";
import { LEAD, MESSAGE_ENTRY_KIND, teamAnswerText } from "./teams.ts";
import { briefAnswered, nodeChildName, nodeLeft, noteNodeFeedback } from "./workflows.ts";

// (Stage 12.2e) the document, its types and helpers: src/feedback-doc.ts (named here as before)
export { FEEDBACK_ANSWER, FEEDBACK_ENTRY_KIND, FEEDBACK_KEEP, FEEDBACK_OPEN, FEEDBACK_TEXT, FeedbackDoc, FeedbackGotDoc, feedbackCounts, feedbackModelText, feedbackOpen, noteFeedbackChanged, onFeedbackChanged, targetKind, targetName } from "./feedback-doc.ts";
export type { FeedbackAsk, FeedbackDocState, FeedbackGot, FeedbackGotState, FeedbackItem, FeedbackState, FeedbackTarget, FeedbackWhen } from "./feedback-doc.ts";
/** What the parent's report quotes of the person's text. */
const QUOTE = 600;

const about = (i: FeedbackItem): string => (i.target && "workflow" in i.target ? `node ${i.target.node} of workflow ${i.target.workflow}` : i.node ? `step ${i.node.id}` : "its work");
const quote = (s: string): string => maskClip(s, QUOTE, { exec: true, tidy: (t) => t.replace(/\s+/g, " ").trim() });
/** A subagent's answer to a person's feedback, as its parent's report (the report's head and fence, D278). */
export function feedbackReportText(i: FeedbackItem, name: string, o: { answer?: string; why?: string }): string {
  if (o.answer === undefined) return `${REPORT_PREFIX}${name} did not answer the user's feedback on ${about(i)}: ${o.why ?? "unknown"}]`;
  const file = i.target && "workflow" in i.target ? " (its result file may not have this)" : "";
  return `${REPORT_PREFIX}${name} answered the user's feedback on ${about(i)}${file}, no reply needed; update your plan or notes if it changes them] The user wrote: "${quote(i.text)}"\n<${REPORT_TAG}>\n${unfence(o.answer, REPORT_TAG)}\n</${REPORT_TAG}>`;
}
/** A team member's answer to a person's feedback, as its lead is told (src/teams.ts teamAnswerText after a line). */
export function feedbackTeamText(i: FeedbackItem, name: string, sessionId: string, o: { answer?: string; why?: string }): string {
  const head = `The user sent team member "${name}" feedback on ${about(i)}: "${quote(i.text)}". Update your plan or notes if its answer changes them.\n`;
  return head + teamAnswerText({ name, sessionId, note: o.answer === undefined ? "failed" : "answer", body: o.answer ?? o.why ?? "unknown" });
}

export type FeedbackDeps = {
  /** agent.ts SessionMeta. */
  meta: any;
  harness: () => any;
  log: (...a: unknown[]) => void;
  /** agent.ts sendInto: a message into a session (send gates waited for, the model a typed message gets); its submission id, undefined when the session is gone. */
  send: (id: string, text: string, requestId: string, signal: AbortSignal | undefined, entry: { kind: string; data: Record<string, unknown> }, how: { whenBusy: "steer" | "followUp"; notify?: Notify; still?: (tx: any) => Promise<boolean> }) => Promise<string | undefined>;
  /** src/subagents.ts putReports: reports into a parent's outbox, carried by its courier (inside the parent's commit). */
  putReports?: (tx: any, parentId: any, reports: PendingReport[]) => Promise<void>;
};

type Outcome = FeedbackOutcome;
type FollowerInput = { feedback: number; sessionId: string; requestId: string; text: string; whenBusy: "steer" | "followUp"; entry: Record<string, unknown> };
type FollowerState = { phase: "send" } | { phase: "settle"; key: string } | { phase: "moved"; key: string };

export function createFeedback(deps: FeedbackDeps) {
  const settleOn = (key: string) => sleepFor<FollowerState>({ phase: "settle", key }, key);
  /** When the message was taken (its entry's time) and after which tool call (the entry before it, a tool result). */
  const taken = async (sessionId: string, entryId: number, context: any): Promise<{ takenAt?: number; takenAfter?: string }> => {
    try {
      const conv = await deps.harness().conversation(Number(sessionId), context);
      const page = await conv.entries({ maxEntryId: entryId, order: "descending" }, 2, undefined, context);
      const items: any[] = page?.items ?? [];
      const own = items.find((e) => Number(e.id) === entryId), before = items.find((e) => Number(e.id) < entryId);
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
    // (Stage 13.2u) a node's answered with its brief: in the run's report already
    const inReport = !!item && "workflow" in item.target && item.noted !== false && o.entryId !== undefined
      && await briefAnswered(deps.harness(), parentId, { run: item.target.workflow, node: item.target.node, sessionId: input.sessionId }, item.noted, o.entryId, context).catch((e) => { if (signal?.aborted) throw e; return false; });
    const tell = !!item?.tellParent && !inReport && (o.state === "answered" || o.state === "failed");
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
      if (tell && item && ("subagent" in item.target || "workflow" in item.target) && deps.putReports) {
        const name = "subagent" in item.target ? item.target.subagent : nodeChildName(item.target.workflow, item.target.node);
        await deps.putReports(tx, parentId, [{ name, sessionId: item.target.sessionId, status: o.state === "answered" ? "answered" : "failed", text: feedbackReportText(item, name, told) }]);
      }
      await endFeedback(tx, parentId, input.feedback, input.sessionId, o);
      return terminal;
    }, context);
    noteFeedbackChanged(parentId);
  };
  /** The item's state while it follows the message (a Stop held it: "held"; sent again: "sent"). */
  const mark = (runtime: any, context: any, id: number, state: "sent" | "held", next: any) => runtime.commit(async (tx: any) => {
    const it = (await tx.doc(FeedbackDoc, runtime.conversationId) as FeedbackDocState).items.find((i) => i.id === id);
    if (it && it.state !== state && feedbackOpen(it)) {
      it.state = state;
      await mirrorFeedback(tx, runtime.conversationId, it);
    }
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
        // (Stage 13.1o) a workflow node's, cancelled or started again while a send gate held it: it does not go
        let left: string | undefined;
        const still = async (tx: any) => {
          const t = (await tx.doc(FeedbackDoc, runtime.conversationId) as FeedbackDocState).items.find((i) => i.id === input.feedback)?.target;
          left = t && "workflow" in t ? await nodeLeft(tx, runtime.conversationId, { run: t.workflow, node: t.node, sessionId: input.sessionId }) : undefined;
          return !left;
        };
        try {
          sub = await deps.send(input.sessionId, input.text, input.requestId, signal, { kind: FEEDBACK_ENTRY_KIND, data: input.entry }, { whenBusy: input.whenBusy, notify: notifyFor(runtime, input.requestId), still });
        } catch (e: any) { if (e instanceof SendStale) return finish(runtime, context, input, { state: "stopped", why: left }); return finish(runtime, context, input, errorOutcome(e, signal)); }
        if (sub === undefined) return finish(runtime, context, input, { state: "failed", why: "its session was deleted" });
        // (queued behind what a failed run left in an idle session: taken back now, as the subagent reporter does)
        await withdrawStranded(deps.harness(), Number(input.sessionId), context, Number(sub)).catch((e) => { if (signal?.aborted) throw e; });
        // (Stage 13.1p) it went: the run's report says so of a node at work, in the commit that ends this phase (once, a rerun of it too)
        await runtime.commit(async (tx: any) => {
          const it = (await tx.doc(FeedbackDoc, runtime.conversationId) as FeedbackDocState).items.find((i) => i.id === input.feedback);
          if (it?.tellParent && "workflow" in it.target) {
            it.noted = await noteNodeFeedback(tx, runtime.conversationId, { run: it.target.workflow, node: it.target.node, sessionId: input.sessionId });
          }
          return settleOn(input.requestId);
        }, context);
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
      const got = await addFeedback(tx, conv.id, a, async (id, send) => {
        const input: FollowerInput = { feedback: id, sessionId: send.sessionId, requestId: a.mark, text: send.modelText, whenBusy: a.when === "after" ? "followUp" : "steer", entry: send.entry };
        return Number(await tx.createTask(Follower, input, BACKGROUND(conv.id)));
      });
      return "refuse" in got ? got : { item: got.item, ...(got.again ? { again: true as const } : {}) };
    }, context);
    if ("item" in r && !r.again) {
      deps.log(`session ${conv.id}: feedback ${r.item.id} on ${r.item.key} to ${targetKind(r.item.target)}${"me" in r.item.target ? "" : ` session ${(r.item.target as { sessionId: string }).sessionId}`} (${r.item.when}${r.item.reopened ? ", reopened" : ""}${r.item.tellParent ? "" : ", not told to the parent"})`);
      noteFeedbackChanged(conv.id);
    }
    return r;
  };
  return { taskExtension, Follower, start };
}
