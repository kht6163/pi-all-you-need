/**
 * Waiting for a message sent into another session (Stage 5.3d, review S1; D98's "extract once a third user comes"): the
 * subagents' reporter (src/subagents.ts outcomeOf), the team reporter (src/teams.ts) and PiP's follow (src/pip.ts) each
 * had a copy of this wait, and only the subagents' followed a message a person's Stop held (Stage 5.0d, D263): the team's
 * and PiP's reported "stopped" and ended, so the answer never came back once the person sent it, and the team's text
 * told the lead to send the work again. A leaf: pi-durable's LiveDoc, the held list (src/held.ts) and masking only.
 * Stage 5.5a (review S1): also the small helpers of the durable tasks that wait so (subagents, PiP, teams, workflows each
 * had its copy): `terminal`, `BACKGROUND`, `pause`, `signalOf`, and `waitWhile` (the courier's wait for its batch to
 * leave the queue and `whileHeld`, one shape).
 *
 * Stage 6.1m (D343): a reporter made from then on waits without an invocation. The message goes out with pi-durable
 * 1.6's `SubmissionDraft.notify` (`notifyFor`: this task, keyed by the message's request id), the reporter sleeps on
 * that key (`sleepFor`: `SubmissionSettled`, and `MessageGone` for a held message dropped, edited or deleted with its
 * session) and reads what woke it (`wokeFor`). Where a message goes on under a new request id, its notify goes with
 * it under that id: an Interrupt's move (src/queue-move.ts: the settle says {moved, by}; the reporter waits for that
 * task, `waitForMove`, then sleeps on the new id) and a Stop's hold (src/queue-hold.ts: the settle says {held}; the
 * person's Send admits it with the notify, a drop or an edit signals MessageGone). A queued message left in a session
 * gone idle (a failed run keeps its queue), which the wait itself used to take back, is taken back by
 * `withdrawStranded` (after the send, at each run's end and at start-up: src/features/stranded.ts). The waits above
 * stay for the reporters made before (their phases go on as they were: D266).
 */
import { defineSignal, InboxDoc, LiveDoc, SubmissionSettled } from "@earendil-works/pi-durable";
import { lit, obj, union } from "@earendil-works/pi-schema";
import { onDocValue } from "./durable-views.ts";
import { HeldDoc, type HeldItem } from "./held.ts";
import { maskExec } from "./mask.ts";

/**
 * (Stage 6.1m) What the waits of this module hold open now, in this process: doc watches (a reporter's watch of the
 * session it waits on and of its held list) and submission waits; the team reporter's polls for the message its call
 * sends (src/teams.ts findSent). For the test counters (src/features/debug.ts).
 */
const open = { watches: 0, submissionWaits: 0, polls: 0 };
export const waitStats = () => ({ ...open });
/** Counts a poll loop of the team reporter while `f` runs (src/teams.ts findSent). */
export async function polling<T>(f: () => Promise<T>): Promise<T> {
  open.polls++;
  try { return await f(); } finally { open.polls--; }
}

/** A durable task's checkpoint that ends it, completed with no result. */
export const terminal = { status: "terminal", outcome: { status: "completed", result: null } } as const;
/** The options of a background task of conversation `conversationId` (it stops with that conversation). */
export const BACKGROUND = (conversationId: any) => ({ ownership: { kind: "conversation" as const }, background: true, conversationId });
/** Wait `ms` or until `signal` ends the wait (then throw its reason). */
export function pause(ms: number, signal: AbortSignal | undefined): Promise<void> {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const stop = () => { clearTimeout(timer); reject(signal!.reason); };
    const timer = setTimeout(() => { signal?.removeEventListener("abort", stop); resolve(); }, ms);
    signal?.addEventListener("abort", stop, { once: true });
  });
}
/** A task phase's abort signal: its runtime's and its context's, either one (undefined: neither has one). */
export const signalOf = (runtime: any, context: any): AbortSignal | undefined => {
  const s = [runtime?.signal, context?.abortSignal].filter((x): x is AbortSignal => x instanceof AbortSignal);
  return s.length ? AbortSignal.any(s) : undefined;
};
/**
 * Waits while `holds` is true of doc `Doc` of conversation `id` (at once when it is not, or the doc cannot be watched).
 * `ended`: the error when the watch ends first.
 */
export async function waitWhile(runtime: any, Doc: any, id: any, holds: (v: any) => boolean, context: any, ended: string): Promise<void> {
  const watch = await runtime.watchDoc(Doc, id, context);
  if (!watch || !holds(watch.value)) { await watch?.stop(); return; }
  try {
    await new Promise<void>((resolve, reject) => {
      watch.start(onDocValue((v: any) => { if (!holds(v)) resolve(); }));
      void watch.closed.then(() => reject(new Error(ended)), reject);
    });
  } finally { await watch.stop(); }
}

/** A model message's text: its text parts joined (pi-durable content). */
export const textOf = (content: any): string => typeof content === "string" ? content : (content ?? []).filter((p: any) => p?.type === "text").map((p: any) => p.text).join("");

/**
 * How a submission ended: pi-durable's settled value; `withdrawn`: it was left queued in a session gone idle and taken
 * back here; `held`: a person's Stop took it out of the queue to hold it, its item in the session's held list (follow it
 * with followHeld). `id` (Stage 6.1k): the submission that settled, when an Interrupt moved the first one (see
 * settleSubmission).
 */
export type Settled = { settled: any; withdrawn: boolean; held?: HeldItem; id?: number };

/** The most Interrupts one message is followed through (each moves it once); past it, it reads as stopped. */
export const MAX_MOVES = 1000;
/**
 * (Stage 6.1k, D342) Where a message a person's Interrupt took out of the queue went (src/queue-move.ts
 * movedSettlement: settled unanswered/aborted, its detail the request id it goes out with again and the interrupt task
 * that sends it), or undefined (not moved so: a Stop, a Stop's hold, a record from before 6.1k).
 */
export function movedOf(settled: any): { requestId: string; by: number } | undefined {
  const d = settled?.status === "unanswered" && settled.reason === "aborted" ? settled.detail : undefined;
  return d && typeof d === "object" && typeof d.moved === "string" && Number.isSafeInteger(d.by) ? { requestId: d.moved, by: d.by } : undefined;
}

/**
 * Waits until submission `subId` of session `sessionId` is settled. pi-durable leaves a failed run's inbox alone: a
 * message still queued once the session is idle would wait for a boundary that never comes, so it is withdrawn
 * (pi-pocket's reporter does the same). undefined: there is no such submission.
 *
 * (Stage 6.1k, D342) A person's Interrupt there takes the queued message out and queues it again under a new request
 * id: the wait goes on with the submission it went out as once its interrupt task has sent it (a message moved again
 * is followed again), so the reporter tells that one's answer. One its task never sent (the session deleted
 * meanwhile): settled as it was, aborted (stopped).
 */
export async function settleSubmission(harness: any, runtime: any, sessionId: string | number, subId: number, context: any): Promise<Settled | undefined> {
  let id = subId, last: Settled | undefined;
  for (let moves = 0; ; moves++) {
    const s = await settleOnce(harness, runtime, sessionId, id, context);
    if (!s) return last; // (none: the first one never arrived; a later one cannot be read, as it was)
    last = id === subId ? s : { ...s, id };
    const moved = !s.held && !s.withdrawn && moves < MAX_MOVES ? movedOf(s.settled) : undefined;
    const next = moved ? await movedTo(harness, runtime, sessionId, moved, context) : undefined;
    if (next === undefined) return last;
    id = next;
  }
}
/** The submission a moved message went out as, once its interrupt task ended (undefined: it was not sent). */
async function movedTo(harness: any, runtime: any, sessionId: string | number, moved: { requestId: string; by: number }, context: any): Promise<number | undefined> {
  const closing = () => !!(runtime?.signal?.aborted || context?.abortSignal?.aborted);
  try { await harness.waitForTask(moved.by, context); } catch (e) { if (closing()) throw e; } // (gone: looked for below)
  const c: any = await harness.conversation(Number(sessionId), context).catch(() => undefined);
  if (!c) return undefined;
  let sent: any;
  try { sent = await c.commit((tx: any) => tx.submissionByRequest(c.id, moved.requestId), context); } catch (e) { if (closing()) throw e; }
  return sent === undefined ? undefined : Number(sent.id);
}
async function settleOnce(harness: any, runtime: any, sessionId: string | number, subId: number, context: any): Promise<Settled | undefined> {
  const sub = await harness.submission(subId, context);
  if (!sub) return undefined;
  const watch: any = await runtime.watchDoc(LiveDoc, Number(sessionId) as any, context);
  let withdrawn = false, withdrawing: Promise<unknown> = Promise.resolve();
  let settled: any;
  if (watch) open.watches++;
  open.submissionWaits++;
  try {
    if (watch) {
      const strand = async (live: any) => {
        if (live !== null && live?.run === undefined) {
          const abort = sub.abort(context);
          withdrawing = abort;
          if ((await abort) === "aborted") withdrawn = true;
        }
      };
      await strand(watch.value);
      watch.start(onDocValue(strand));
    }
    settled = await sub.wait(context);
  } finally {
    if (watch) open.watches--;
    open.submissionWaits--;
    await watch?.stop();
    await withdrawing.catch(() => {});
  }
  if (idleWithdrawn(settled)) withdrawn = true; // (Stage 6.1m: withdrawStranded took it back)
  if (settled.status === "unanswered" && !withdrawn && settled.reason === "aborted") {
    // (Stage 5.0d) a person's Stop took it out of the queue to hold it, not to drop it
    const held = ((await runtime.snapshot(HeldDoc, Number(sessionId), context).catch(() => undefined)) as any)?.items?.find((it: HeldItem) => it.key === String(subId));
    if (held) return { settled, withdrawn, held: JSON.parse(JSON.stringify(held)) };
  }
  return { settled, withdrawn };
}

/** Waits until session `sid`'s held list no longer has `key` (sent, edited or dropped); at once when it is not there. */
export async function whileHeld(runtime: any, sid: number, key: string, context: any): Promise<void> {
  open.watches++;
  try { await waitWhile(runtime, HeldDoc, sid, (v: any) => (v?.items ?? []).some((it: HeldItem) => it.key === key), context, "the held list's watch ended"); }
  finally { open.watches--; }
}

/**
 * What a held message became once it left session `sessionId`'s held list: the submission it was sent as (found by its
 * request id), "withdrawn" (dropped or edited: none under that id), or "gone" (the session was deleted: its held list
 * went with it). `meta`: the session meta doc.
 */
export async function followHeld(harness: any, runtime: any, meta: any, sessionId: string, held: { key: string; request: string }, context: any): Promise<number | "withdrawn" | "gone"> {
  await whileHeld(runtime, Number(sessionId), String(held.key), context);
  const m: any = await runtime.snapshot(meta, Number(sessionId), context).catch(() => undefined);
  if (!m?.createdAt || m.deletedAt) return "gone";
  const c: any = await harness.conversation(Number(sessionId), context).catch(() => undefined);
  const sent: any = c ? await c.commit((tx: any) => tx.submissionByRequest(c.id, String(held.request)), context).catch(() => undefined) : undefined;
  return sent === undefined ? "withdrawn" : Number(sent.id);
}

// ---- (Stage 6.1m, D343) following a message by pi-durable 1.6's notify: no invocation while it waits ----

/** Where a settling submission wakes its sender's task (pi-durable SubmissionDraft.notify). */
export type Notify = { taskId: number; key: string };
/**
 * A followed message that ended without a submission to settle: a held one the person dropped or took back to edit
 * ("withdrawn", src/queue-hold.ts), or one whose session was deleted while it was held ("gone", agent.ts
 * deleteSessionLocked). Sent under the key its follower sleeps on (the held message's request id).
 */
export const MessageGone = defineSignal({ name: "piayn.message-gone", version: 1, schema: obj({ why: union([lit("withdrawn"), lit("gone")]) }) });
/**
 * (Stage 6.1o) A held message a person sent: told to its follower right after the commit that admits it (an admission
 * must be its commit's first table write), under the key it sleeps on. Only a follower that shows the message at work
 * again listens (a workflow node held by a Stop: its node runs again); the others wake at its settle.
 */
export const HeldSent = defineSignal({ name: "piayn.held-sent", version: 1, schema: obj({}) });
/** The notify a message this task sends carries: keyed by the message's request id (unique in the session it goes to). */
export const notifyFor = (runtime: any, requestId: string): Notify => ({ taskId: Number(runtime.taskId), key: requestId });
/** A task's sleep until the message under request id `key` settles or is gone (no `until`: nothing expires, D284 aside). */
export const sleepFor = <C>(checkpoint: C, key: string) => ({ status: "sleeping" as const, checkpoint, signals: [SubmissionSettled.key(key), MessageGone.key(key)] });
/** A task's wait (no invocation) for interrupt task `by`, which sends a moved message again; then `checkpoint`. */
export const waitForMove = <C>(checkpoint: C, by: number) => ({ status: "waiting" as const, checkpoint, on: [by], policy: "allSettled" as const });
/** The settlement withdrawStranded gives a message left queued in an idle session. */
export const IDLE_SETTLEMENT = { status: "unanswered", reason: "aborted", detail: { withdrawn: "idle" } } as const;
const idleWithdrawn = (settled: any) => settled?.status === "unanswered" && settled.reason === "aborted" && settled.detail?.withdrawn === "idle";
/**
 * What a settled record means to the one following it: report it (`settled`: as settleSubmission's, `withdrawn` when
 * withdrawStranded took it back), go on with it under a new request id (`held` by a person's Stop: tell, then sleep on
 * it; `moved` by an Interrupt: waitForMove, then sleep on it).
 */
export type Followed =
  | { kind: "settled"; s: Settled }
  | { kind: "held"; requestId: string; id: number }
  | { kind: "moved"; requestId: string; by: number }
  | { kind: "gone"; why: "withdrawn" | "gone" };
export function followedOf(record: any): Followed {
  const moved = movedOf(record);
  if (moved) return { kind: "moved", ...moved };
  const d = record?.status === "unanswered" && record.reason === "aborted" ? record.detail : undefined;
  if (d && typeof d === "object" && typeof d.held === "string") return { kind: "held", requestId: d.held, id: Number(record.id) };
  return { kind: "settled", s: { settled: record, withdrawn: idleWithdrawn(record), id: Number(record.id) } };
}
/** What woke a sleepFor(…, `key`): undefined when nothing came for it yet. */
export async function wokeFor(runtime: any, key: string, context: any): Promise<Followed | undefined> {
  const gone = await runtime.readSignal(MessageGone, key, context);
  if (gone?.kind === "value") return { kind: "gone", why: gone.value.why };
  const st = await runtime.readSignal(SubmissionSettled, key, context);
  return st?.kind === "value" ? followedOf(st.value) : undefined;
}
/** The submission of session `sessionId` under request id `requestId`, if any (a moved message's, once its task ended).
 * Throws what reading it throws (a session that is not there has none). */
export async function submissionOf(harness: any, sessionId: string | number, requestId: string, context: any): Promise<number | undefined> {
  const c: any = await harness.conversation(Number(sessionId), context);
  const sub: any = c ? await c.commit((tx: any) => tx.submissionByRequest(c.id, requestId), context) : undefined;
  return sub === undefined ? undefined : Number(sub.id);
}
/**
 * (Stage 6.1n) The task parks (waitForMove, no invocation) until task `by` ends (an Interrupt's task that sends a moved
 * message again; the tool call that sends the message, teams and PiP), then resumes at `checkpoint`: true. A wait the
 * scheduler refuses (that task's record gone, say): it waits for the task here instead and the caller goes on: false.
 */
export async function parkUntilEnded<C>(runtime: any, harness: any, checkpoint: C, by: number, context: any): Promise<boolean> {
  const closing = () => !!(runtime?.signal?.aborted || context?.abortSignal?.aborted);
  try { await runtime.commit(() => waitForMove(checkpoint, by), context); return true; }
  catch (e) { if (closing()) throw e; }
  try { await harness.waitForTask(by, context); } catch (e) { if (closing()) throw e; }
  return false;
}
/** Whether task `taskId` still lives (a follower that ended, or was aborted, follows nothing any more). */
const followerLives = async (harness: any, taskId: number, context: any): Promise<boolean> => {
  const st = (await harness.getTask(taskId, context).catch(() => undefined))?.state?.status;
  return st === "pending" || st === "running" || st === "waiting" || st === "sleeping";
};
/**
 * Takes back the queued messages of session `conversationId` that a sender follows by notify while nothing runs there
 * (pi-durable keeps a failed run's queue, and a message sent to a session idle with such a queue queues behind it):
 * each settled IDLE_SETTLEMENT, so its follower hears the session went idle without taking it, as its own wait used to
 * tell. `only`: that submission alone. Queued messages nobody follows (a person's, or one whose follower ended) stay.
 * How many.
 */
export async function withdrawStranded(harness: any, conversationId: number, context: any, only?: number): Promise<number> {
  const live: any = await harness.snapshot(LiveDoc, conversationId, context).catch(() => undefined);
  if (!live || live.run !== undefined) return 0;
  const items: any[] = ((await harness.snapshot(InboxDoc, conversationId, context).catch(() => undefined)) as any)?.items ?? [];
  const ids: number[] = [];
  for (const it of items) {
    if (it.mode === "write" || (only !== undefined && Number(it.id) !== only)) continue;
    const rec: any = await (await harness.submission(it.id, context))?.status(context);
    // (one whose follower ended, its sender gone: it stays, as a queued message nobody follows)
    if (rec?.status === "queued" && rec.notify && (await followerLives(harness, Number(rec.notify.taskId), context))) ids.push(Number(it.id));
  }
  if (!ids.length) return 0;
  const conv: any = await harness.conversation(conversationId, context).catch(() => undefined);
  if (!conv) return 0;
  return conv.commit(async (tx: any) => {
    if ((await tx.doc(LiveDoc, conv.id)).run !== undefined) return 0; // (a run started meanwhile: it takes them)
    const queue = (await tx.doc(InboxDoc, conv.id)).items;
    let n = 0;
    for (let i = queue.length - 1; i >= 0; i--) {
      if (!ids.includes(Number(queue[i].id))) continue;
      tx.settleSubmission(queue[i].id, IDLE_SETTLEMENT);
      queue.splice(i, 1);
      n++;
    }
    return n;
  }, context);
}

/** The answer a settled submission got: its entry's text, exec-masked (what a report carries). */
export async function answerText(harness: any, sessionId: string | number, settled: any, context: any): Promise<string> {
  const conv = await harness.conversation(Number(sessionId), context);
  const page = await conv.entries({ minEntryId: settled.answer, maxEntryId: settled.answer }, 1, undefined, context);
  return maskExec(textOf(page.items?.[0]?.model?.[0]?.content));
}
