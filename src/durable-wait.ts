/**
 * Waiting for a message sent into another session (Stage 5.3d, review S1; D98's "extract once a third user comes"): the
 * subagents' reporter (src/subagents.ts outcomeOf), the team reporter (src/teams.ts) and PiP's follow (src/pip.ts) each
 * had a copy of this wait, and only the subagents' followed a message a person's Stop held (Stage 5.0d, D263): the team's
 * and PiP's reported "stopped" and ended, so the answer never came back once the person sent it, and the team's text
 * told the lead to send the work again. A leaf: pi-durable's LiveDoc, the held list (src/held.ts) and masking only.
 */
import { LiveDoc } from "@earendil-works/pi-durable";
import { onDocValue } from "./durable-views.ts";
import { HeldDoc, type HeldItem } from "./held.ts";
import { maskExec } from "./mask.ts";

/** A model message's text: its text parts joined (pi-durable content). */
export const textOf = (content: any): string => typeof content === "string" ? content : (content ?? []).filter((p: any) => p?.type === "text").map((p: any) => p.text).join("");

/**
 * How a submission ended: pi-durable's settled value; `withdrawn`: it was left queued in a session gone idle and taken
 * back here; `held`: a person's Stop took it out of the queue to hold it, its item in the session's held list (follow it
 * with followHeld).
 */
export type Settled = { settled: any; withdrawn: boolean; held?: HeldItem };

/**
 * Waits until submission `subId` of session `sessionId` is settled. pi-durable leaves a failed run's inbox alone: a
 * message still queued once the session is idle would wait for a boundary that never comes, so it is withdrawn
 * (pi-pocket's reporter does the same). undefined: there is no such submission.
 */
export async function settleSubmission(harness: any, runtime: any, sessionId: string | number, subId: number, context: any): Promise<Settled | undefined> {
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
export async function whileHeld(runtime: any, sid: number, key: string, context: any): Promise<void> {
  const has = (v: any) => (v?.items ?? []).some((it: HeldItem) => it.key === key);
  const watch = await runtime.watchDoc(HeldDoc, sid, context);
  if (!watch || !has(watch.value)) { await watch?.stop(); return; }
  try {
    await new Promise<void>((resolve, reject) => {
      watch.start(onDocValue((v: any) => { if (!has(v)) resolve(); }));
      void watch.closed.then(() => reject(new Error("the held list's watch ended")), reject);
    });
  } finally { await watch.stop(); }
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
