/**
 * The courier: the reports that wait in a session's outbox, into that session, one batch at a time (Stage 3.3g, D98, the
 * subagents' parent; Stage 3.4l PiP, copied). One factory since Stage 5.5a (review S1): the two copies differed only in
 * their doc, request id prefix, log lines and what the send does; each still defines its own task under its own name
 * and version (`piayn.subagent-courier`, `piayn.pip-courier`, 1) with the same phases ("gather", "next", "send"), so a
 * task made before runs on as it was. A leaf: pi-durable, src/durable-wait.ts and masking only.
 */
import { defineTask, InboxDoc, LiveDoc } from "@earendil-works/pi-durable";
import { pause, signalOf, terminal, waitWhile } from "./durable-wait.ts";
import { errLine } from "./mask.ts";

/** A batch on its way: its request id and the reports it carries. */
export type CourierBatch<R> = { request: string; reports: R[] };
/** The outbox fields of the courier's doc (the doc has others of its own). */
export type CourierOutbox<R> = { outbox?: R[]; sending?: CourierBatch<R>; batches?: number; courier?: number };

export type CourierSpec<R> = {
  /** The durable task's name (a contract: tasks made before run under it; its version stays 1). */
  name: string;
  /** The doc (scope conversation) that holds the outbox. */
  doc: any;
  /** agent.ts SessionMeta (the doc token): a deleted session's outbox goes with it. */
  meta: any;
  /** A batch's request id: `<prefix>:<courier id>:<batch>` (the MCP gate's origin of the turn it starts). */
  requestPrefix: string;
  /** How long an idle session's courier waits for more reports before it sends. */
  gatherMs: number;
  /** How long a phase that met something unexpected waits before it starts over from "gather". */
  retryMs: number;
  log: (...a: unknown[]) => void;
  /** The log line (once per courier) when a phase fails; `why`: the error, masked and cut. */
  waitLine: (conversationId: any, why: string) => string;
  /** The log line when the session was gone and the batch was dropped. */
  droppedLine: (conversationId: any) => string;
  /** Sends `batch` into the session (under `batch.request`): the submission id, or undefined when the session is gone. */
  send: (conversationId: any, batch: CourierBatch<R>, signal: AbortSignal | undefined) => Promise<string | undefined>;
  /** Inside the send phase's commit, before it reads the batch's submission: the batch left the queue (it was sent). */
  delivered?: (state: CourierOutbox<R>, batch: CourierBatch<R>) => void;
  /** After the send phase's commit. */
  sent?: (conversationId: any) => void;
};

/**
 * (Stage 11.4v, AU1 #8: the subagents' putReports, PiP's report and PiP's hold each had a copy) The batch still waiting
 * in conversation `id`'s queue, taken back out inside commit `tx`: its submission settled unanswered `reason` and gone
 * from the queue, `state.sending` dropped. Its reports, or undefined when none was waiting there. It reads the batch's
 * submission (a table read), so the caller writes no table before it.
 */
export async function takeBack<R>(tx: any, id: any, state: CourierOutbox<R>, reason: "merged" | "held"): Promise<R[] | undefined> {
  const queued = state.sending ? await tx.submissionByRequest(id, state.sending.request) : undefined;
  if (queued?.status !== "queued" || !state.sending) return undefined;
  const items = (await tx.doc(InboxDoc, id)).items;
  const at = items.findIndex((it: any) => it.id === queued.id);
  if (at !== -1) items.splice(at, 1);
  tx.settleSubmission(queued.id, { status: "unanswered", reason });
  const taken = state.sending.reports;
  delete state.sending;
  return taken;
}

/** The courier task of `spec` (one per outbox owner; a background task of that conversation). */
export function createCourier<R>(spec: CourierSpec<R>) {
  type CourierState = { phase: "gather" } | { phase: "next" } | { phase: "send" };
  /** Settles the batch that was on its way (`record`: its submission): gone once the session took it or a person
   * withdrew it (reason "aborted": Stop, the queue's ×); otherwise (a reset, say) its reports wait again, first. */
  const settleBatch = (state: CourierOutbox<R>, record: any) => {
    const s = state.sending;
    if (!s || !record || record.status === "queued") return;
    if (record.status === "unanswered" && record.entry === undefined && record.reason !== "aborted") state.outbox = [...s.reports, ...(state.outbox ?? [])];
    delete state.sending;
  };
  /** Waits until submission `id` has left the session's queue (placed, withdrawn or aborted). */
  const leftQueue = (runtime: any, sessionId: any, id: number, context: any) =>
    waitWhile(runtime, InboxDoc, sessionId, (v: any) => (v?.items ?? []).some((it: any) => Number(it.id) === id), context, "the queue's watch ended");
  const told = new Set<string>();
  /** A phase that meets something unexpected says so once, waits, and starts over from "gather" (no report is lost). */
  const orRetry = async (courier: any, runtime: any, context: any, phase: () => Promise<void>) => {
    try { await phase(); } catch (e: any) {
      const signal = signalOf(runtime, context);
      if (signal?.aborted) throw e;
      if (!told.has(String(courier.id))) { told.add(String(courier.id)); spec.log(spec.waitLine(runtime.conversationId, errLine(e))); }
      await pause(spec.retryMs, signal);
      await runtime.commit(() => ({ status: "running", checkpoint: { phase: "gather" } }), context);
    }
  };
  return defineTask<null, CourierState, null>({
    name: spec.name,
    version: 1,
    initial: () => ({ phase: "gather" }),
    phases: {
      // an idle session would start a turn for the first report alone: reports often come a moment apart, so it waits
      // that moment; a busy session takes the batch at its next pause
      gather: async (_courier, runtime, context) => {
        const live: any = await runtime.snapshot(LiveDoc, runtime.conversationId, context);
        if (live?.run === undefined) await pause(spec.gatherMs, signalOf(runtime, context));
        await runtime.commit(() => ({ status: "running", checkpoint: { phase: "next" } }), context);
      },
      next: (courier, runtime, context) => orRetry(courier, runtime, context, async () => {
        await runtime.commit(async (tx: any) => {
          // reads first: a commit reads the tables only before it writes one
          const state: CourierOutbox<R> = await tx.doc(spec.doc, runtime.conversationId);
          const meta = await tx.doc(spec.meta, runtime.conversationId);
          const record = state.sending ? await tx.submissionByRequest(runtime.conversationId, state.sending.request) : undefined;
          // the session was deleted: what waits goes with it
          if (!meta.createdAt || meta.deletedAt) { delete state.sending; state.outbox = []; delete state.courier; return terminal; }
          if (record?.status === "queued") return { status: "running", checkpoint: { phase: "send" } };
          settleBatch(state, record);
          if (state.sending === undefined && (state.outbox ?? []).length === 0) { delete state.courier; return terminal; }
          if (state.sending === undefined) {
            const batch = (state.batches ?? 0) + 1;
            state.batches = batch;
            state.sending = { request: `${spec.requestPrefix}:${courier.id}:${batch}`, reports: state.outbox ?? [] };
            state.outbox = [];
          }
          return { status: "running", checkpoint: { phase: "send" } };
        }, context);
      }),
      send: (courier, runtime, context) => orRetry(courier, runtime, context, async () => {
        const id = runtime.conversationId;
        const sending = ((await runtime.snapshot(spec.doc, id, context)) as any)?.sending as CourierOutbox<R>["sending"];
        let delivered: CourierBatch<R> | undefined;
        if (sending) {
          // under its own request id: a batch sent before is not sent again (pi-durable keeps one submission per id)
          const sub = await spec.send(id, sending, signalOf(runtime, context));
          if (sub !== undefined) {
            await leftQueue(runtime, id, Number(sub), context);
            delivered = sending;
          } else spec.log(spec.droppedLine(id));
        }
        await runtime.commit(async (tx: any) => {
          const state: CourierOutbox<R> = await tx.doc(spec.doc, id);
          if (delivered) spec.delivered?.(state, delivered);
          const record = sending ? await tx.submissionByRequest(id, sending.request) : undefined;
          if (state.sending && state.sending.request === sending?.request) {
            if (record === undefined) delete state.sending; // (the session is gone: nothing was admitted)
            else settleBatch(state, record);
          }
          return { status: "running", checkpoint: { phase: "next" } };
        }, context);
        spec.sent?.(id);
      }),
    },
    // stopped with its conversation (a background abort): what waits, and the batch it took, stay for the next courier
    abort: (_courier, runtime, context) => runtime.commit(async (tx: any) => {
      delete (await tx.doc(spec.doc, runtime.conversationId)).courier;
      return { status: "terminal", outcome: { status: "aborted" } };
    }, context),
  });
}
