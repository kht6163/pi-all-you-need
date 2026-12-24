/**
 * Waiting for a message sent into another session (Stage 5.3d, review S1; D98's "extract once a third user comes"): the
 * subagents' reporter (src/subagents.ts), the team reporter (src/teams.ts) and PiP's follow (src/pip.ts) each
 * had a copy of this wait, and only the subagents' followed a message a person's Stop held (Stage 5.0d, D263): the team's
 * and PiP's reported "stopped" and ended, so the answer never came back once the person sent it, and the team's text
 * told the lead to send the work again. A leaf: pi-durable's LiveDoc, the held list (src/held.ts) and masking only.
 * Stage 5.5a (review S1): also the small helpers of the durable tasks that wait so (subagents, PiP, teams, workflows each
 * had its copy): `terminal`, `BACKGROUND`, `pause`, `signalOf`, and `waitWhile` (the courier's wait for its batch to
 * leave the queue; its held-list wait went with the old reporter phases, Stage 10.4f).
 *
 * Stage 6.1m (D343): a reporter made from then on waits without an invocation. The message goes out with pi-durable
 * 1.6's `SubmissionDraft.notify` (`notifyFor`: this task, keyed by the message's request id), the reporter sleeps on
 * that key (`sleepFor`: `SubmissionSettled`, and `MessageGone` for a held message dropped, edited or deleted with its
 * session) and reads what woke it (`wokeFor`). Where a message goes on under a new request id, its notify goes with
 * it under that id: an Interrupt's move (src/queue-move.ts: the settle says {moved, by}; the reporter waits for that
 * task, `waitForMove`, then sleeps on the new id) and a Stop's hold (src/queue-hold.ts: the settle says {held}; the
 * person's Send admits it with the notify, a drop or an edit signals MessageGone). A queued message left in a session
 * gone idle (a failed run keeps its queue), which the wait itself used to take back, is taken back by
 * `withdrawStranded` (after the send, at each run's end and at start-up: src/features/stranded.ts).
 *
 * Stage 10.4f (D494): the waits the reporters made before 6.1m–6.1q held (each its own invocation, a watch of the
 * session it waited on and of its held list, a submission wait, the team reporter's polls) are gone. Such a task keeps
 * its name, version and phase (a phase removed would fault it, a kind removed would leave it live for ever, D266); the
 * phase reads its message once (`settledOnce`) and reports it as before when it was settled, else that piayn was
 * updated while it waited (`UPDATED`). `oldPhases` counts them for the start's log.
 */
import { defineSignal, InboxDoc, LiveDoc, SubmissionSettled } from "@earendil-works/pi-durable";
import { lit, obj, union } from "@earendil-works/pi-schema";
import { onDocValue } from "./durable-views.ts";
import { HeldDoc } from "./held.ts";
import { maskExec } from "./mask.ts";

/**
 * (Stage 13.1j) Thrown in the commit that would admit a message whose sender no longer wants it (src/session-send.ts
 * SendOptions.still): the commit rolls back, nothing is admitted.
 */
export class SendStale extends Error {}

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
 * back (withdrawStranded); `id`: the submission that settled.
 */
export type Settled = { settled: any; withdrawn: boolean; id?: number };

/**
 * (Stage 6.1k, D342) Where a message a person's Interrupt took out of the queue went (src/queue-move.ts
 * movedSettlement: settled unanswered/aborted, its detail the request id it goes out with again and the interrupt task
 * that sends it), or undefined (not moved so: a Stop, a Stop's hold, a record from before 6.1k).
 */
export function movedOf(settled: any): { requestId: string; by: number } | undefined {
  const d = settled?.status === "unanswered" && settled.reason === "aborted" ? settled.detail : undefined;
  return d && typeof d === "object" && typeof d.moved === "string" && Number.isSafeInteger(d.by) ? { requestId: d.moved, by: d.by } : undefined;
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
/**
 * (Stage 10.4g, D495) A workflow scheduler's wake: what it admits by changed (src/workflows.ts wakeWorkflows; told under
 * the key it sleeps on, only to the scheduler its parent's WorkflowDoc names).
 */
export const WorkflowWake = defineSignal({ name: "piayn.workflow-wake", version: 1, schema: obj({}) });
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
// ---- (Stage 10.4f, D494) the phases of a reporter made before 6.1m–6.1q: one read, no wait ----

/** What an old phase reports of a message that was not settled when it read it (a failed report's why). */
export const UPDATED = "piayn was updated while it waited; read its session";
/**
 * How the message of session `sessionId` under request id `requestId` (or submission `id`) ended, read once: undefined
 * when it is not there or not settled yet, or a person's Stop holds it or an Interrupt moved it (it goes on under
 * another request id). Only that session's submission is read. Throws only while the harness closes (the phase runs
 * again after the restart).
 */
export async function settledOnce(harness: any, runtime: any, sessionId: string | number, ref: { requestId: string } | { id: number }, context: any): Promise<Settled | undefined> {
  try {
    const id = "id" in ref ? ref.id : await submissionOf(harness, sessionId, ref.requestId, context);
    const sub: any = id === undefined ? undefined : await harness.submission(id, context);
    const rec: any = sub ? await sub.status(context) : undefined;
    // (that session's only: a submission id PiP stored names it with its session)
    if (!rec || rec.status === "queued" || rec.status === "placed" || Number(rec.conversationId) !== Number(sessionId)) return undefined;
    const f = followedOf(rec);
    if (f.kind !== "settled") return undefined;
    // (a hold before 6.1o: settled aborted, its item in the session's held list)
    if (rec.status === "unanswered" && rec.reason === "aborted" && !f.s.withdrawn) {
      const held: any = await harness.snapshot(HeldDoc, Number(sessionId), context).catch(() => undefined);
      if ((held?.items ?? []).some((it: any) => it.key === String(id))) return undefined;
    }
    return f.s;
  } catch (e) {
    if (runtime?.signal?.aborted || context?.abortSignal?.aborted) throw e;
    return undefined;
  }
}
/** Whether a live task's stored state is a phase of a reporter made before 6.1m–6.1q (the ones settledOnce ends). */
const OLD_PHASES: Record<string, (phase: string, cp: any, input: any) => boolean> = {
  "piayn.subagent-reporter": (p) => p === "deliver" || p === "follow",
  "piayn.workflow-node": (p) => p === "deliver" || p === "follow",
  "piayn.pip-follow": (p, _cp, input) => p === "follow" || (p === "wait" && input?.submissionId !== undefined),
  // (a told report with `follow` goes on to "follow")
  "piayn.team-reporter": (p, cp) => p === "wait" || p === "follow" || ((p === "tell" || p === "held" || p === "send") && !!cp?.report?.follow),
};
/** The live tasks in such a phase (Harness.inspect's tasks): kind -> phase -> how many. */
export function oldPhases(tasks: readonly any[]): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {};
  for (const t of tasks) {
    const kind = String(t?.record?.kind), cp = t?.record?.state?.checkpoint, phase = String(cp?.phase);
    if (t?.record?.state?.status === "terminal" || !Object.hasOwn(OLD_PHASES, kind) || !OLD_PHASES[kind]!(phase, cp, t?.record?.input)) continue;
    const by = (out[kind] ??= {});
    by[phase] = (by[phase] ?? 0) + 1;
  }
  return out;
}
/** The start's log line of oldPhases (undefined: none). */
export const oldPhasesLine = (old: Record<string, Record<string, number>>): string | undefined => {
  const parts = Object.entries(old).map(([k, by]) => `${k} ${Object.entries(by).map(([p, n]) => `${p} ${n}`).join(", ")}`);
  return parts.length ? `old reporter phases at the start (each read once, D494): ${parts.join("; ")}` : undefined;
};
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
