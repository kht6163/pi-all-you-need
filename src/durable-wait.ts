/**
 * Waiting for a message sent into another session (Stage 5.3d, review S1; D98's "extract once a third user comes"): the
 * subagents' reporter (src/subagents.ts outcomeOf), the team reporter (src/teams.ts) and PiP's follow (src/pip.ts) each
 * had a copy of this wait, and only the subagents' followed a message a person's Stop held (Stage 5.0d, D263): the team's
 * and PiP's reported "stopped" and ended, so the answer never came back once the person sent it, and the team's text
 * told the lead to send the work again. A leaf: pi-durable's LiveDoc, the held list (src/held.ts) and masking only.
 * Stage 5.5a (review S1): also the small helpers of the durable tasks that wait so (subagents, PiP, teams, workflows each
 * had its copy): `terminal`, `BACKGROUND`, `pause`, `signalOf`, and `waitWhile` (the courier's wait for its batch to
 * leave the queue and `whileHeld`, one shape).
 */
import { LiveDoc } from "@earendil-works/pi-durable";
import { onDocValue } from "./durable-views.ts";
import { HeldDoc, type HeldItem } from "./held.ts";
import { maskExec } from "./mask.ts";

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
    await watch?.stop();
    await withdrawing.catch(() => {});
  }
  if (settled.status === "unanswered" && !withdrawn && settled.reason === "aborted") {
    // (Stage 5.0d) a person's Stop took it out of the queue to hold it, not to drop it
    const held = ((await runtime.snapshot(HeldDoc, Number(sessionId), context).catch(() => undefined)) as any)?.items?.find((it: HeldItem) => it.key === String(subId));
    if (held) return { settled, withdrawn, held: JSON.parse(JSON.stringify(held)) };
  }
  return { settled, withdrawn };
}

/** Waits until session `sid`'s held list no longer has `key` (sent, edited or dropped); at once when it is not there. */
export function whileHeld(runtime: any, sid: number, key: string, context: any): Promise<void> {
  return waitWhile(runtime, HeldDoc, sid, (v: any) => (v?.items ?? []).some((it: HeldItem) => it.key === key), context, "the held list's watch ended");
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

/** The answer a settled submission got: its entry's text, exec-masked (what a report carries). */
export async function answerText(harness: any, sessionId: string | number, settled: any, context: any): Promise<string> {
  const conv = await harness.conversation(Number(sessionId), context);
  const page = await conv.entries({ minEntryId: settled.answer, maxEntryId: settled.answer }, 1, undefined, context);
  return maskExec(textOf(page.items?.[0]?.model?.[0]?.content));
}
