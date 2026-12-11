/**
 * Moving a queued message (Stage 3.8c, D146; adapted from pi-pocket (MIT) 0.20.0 src/server/commands.ts moveQueued and
 * src/server/resend.ts InterruptTask): a queued steer goes to the queue (followUp) or back, or the message is sent now
 * as an Interrupt. The composer's Interrupt (Stage 5.0a, D262; after pi-pocket (MIT) a60b9594, 5da1c7e1) is the same
 * handoff with a message that was never queued.
 *
 * - steer / followUp: the inbox item's mode changes in one commit (pi-durable places items by their mode at the next
 *   boundary). Only what the UI may withdraw moves (agent.ts withdrawQueued's rule: a steer or followUp item; a queued
 *   write never).
 * - interrupt: in ONE commit the message leaves the queue together with every other queued message but writes (a
 *   subagent's or PiP's report batch too, Stage 5.0a: left in the queue, the stop withdrew it and its courier dropped
 *   it as withdrawn), each settled unanswered/aborted (`takeQueued`; Stage 6.1k, D342: with the request id it goes out
 *   with again and the task that sends it, `movedSettlement`, so a reporter in another session follows it), and a
 *   background task is created carrying the
 *   message, the live run's task id at that moment and the others (content, mode, request id, entry). The task stops
 *   only that run (when it still runs: Stop's record for the "Stopped." note, the goal loop ended, as POST /abort;
 *   `deps.stop`), sends the message, then queues the others again in their order with their modes. Every one goes under
 *   a request id derived from its first one (`<first>~<n>`: its origin prefix stays, so the MCP unattended gate
 *   classifies it as before, src/mcp/tools.ts mcpOrigin, and a report batch's copy is still "subagent"), so a restart at
 *   any point sends each once (pi-durable keeps one submission per request id). A code mode change waiting then
 *   (Stage 5.1a; `deps.codeModeChange`) applies from the message, as for a send to an idle session (agent.ts
 *   sendMessage, D225): the message goes in with whenIdle "reject"; refused (the stop left the session idle), the
 *   mode is configured and it goes in again, starting its run with the new tools. Joined to work that came meanwhile,
 *   the change waits for a later send.
 * - the composer's Interrupt (`interrupter`, agent.ts sendMessage's how.interrupt): the commit that admits the person's
 *   message makes that task instead when the session works, with a receipt (InterruptsDoc: request id -> task) so a
 *   retry, a second POST at the same moment or one after a restart waits for the same task rather than stopping a newer
 *   run; the task's send removes the receipt in the commit that submits, and its last commit removes it too (a task
 *   that sent nothing leaves none: a retry makes a new handoff).
 */
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { ConversationIdle, defineDoc, defineTask, InboxDoc, LiveDoc } from "@earendil-works/pi-durable";
import { gatePending, gateOf } from "./mcp/tools.ts";
import { errLine } from "./mask.ts";
import { PIP_REPORT_KIND } from "./pip.ts";
import { REPORT_ENTRY_KIND } from "./subagents.ts";
import { terminal as finished, type Notify } from "./durable-wait.ts";
import { liveMeta } from "./session-base.ts";

/** A queued message queued again behind the moved one; `notify` (Stage 6.1m, D343): the task following it, keyed by its new request id. */
export type Requeue = { content: unknown; mode: "steer" | "followUp"; requestId: string; entry?: { kind: string; data: unknown }; notify?: Notify };
/** The interrupt task's input: the moved message, the run it stops (none: nothing ran), the others in their order;
 * `notify` (Stage 6.1m): the task following the moved message, keyed by its new request id. */
export type InterruptInput = { content: unknown; requestId: string; entry?: { kind: string; data: unknown }; run?: number; others: Requeue[]; notify?: Notify };
/** The composer's Interrupts not yet admitted as messages (Stage 5.0a, D262; pi-pocket (MIT) a60b9594 InterruptsDoc):
 * request id -> the task carrying it. A retry finds the same task, also after a restart. */
export const InterruptsDoc = defineDoc<{ pending: Record<string, number> }>({
  kind: "piayn.interrupts",
  version: 1,
  scope: "conversation",
  history: "latest",
  checkpointWhen: () => false,
  fork: "initial",
  initial: () => ({ pending: {} }),
});
export type MoveMode = "steer" | "followUp" | "interrupt";
/** What a move came to: moved; gone (already went to the agent, withdrawn, or a write); changing (the queue kept
 * changing while its request ids were read); not_movable (a report batch itself cannot be sent as an Interrupt). */
export type MoveResult = "moved" | "gone" | "changing" | "not_movable";

/** Report batches a courier sends (src/subagents.ts, src/pip.ts): not sent as an Interrupt themselves (they go with the others). */
const REPORT_KINDS = new Set([REPORT_ENTRY_KIND, PIP_REPORT_KIND]);
const isReports = (item: any) => typeof item?.entry?.kind === "string" && REPORT_KINDS.has(item.entry.kind);
const context = BACKGROUND_CONTEXT;
/** The request id an item goes out with again: its first one without earlier moves' suffixes, then `~<moved id>`
 * (a queued message's Interrupt: that message's submission id; the composer's: each item's own). */
export const movedRequestId = (first: string | undefined, moved: number, at: number): string =>
  first === undefined ? `queue-move:${moved}:${at}` : `${first.replace(/(~\d+)+$/, "")}~${moved}`;
const plain = (x: unknown) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));

export type QueueMoveDeps = {
  /** SessionMeta (agent.ts): a deleted session moves nothing; the MCP gate's pending ids follow the new request ids. */
  meta: any;
  harness: () => any;
  /** Stop the run `run` of session `cid` as POST /abort does (server.ts stopRun with `only`); nothing when it ended. */
  stop: (conv: any, cid: string, run: number) => Promise<unknown>;
  /** The code mode change a send to `conv` would apply now (agent.ts chooseNext's codeModeChange), if any (Stage 5.1a). */
  codeModeChange?: (conv: any) => Promise<Record<string, unknown> | undefined>;
  log: (line: string) => void;
  /** Thrown when the session is gone (agent.ts SessionGone). */
  gone: () => Error;
};

/** Request ids of `conv`'s queued inputs into `into` (a commit cannot read a submission by its id): read before the
 * commit that takes them (the Interrupts here, src/queue-hold.ts's hold). */
export async function queuedRequestIds(h: any, conv: any, into: Map<number, string | undefined>): Promise<void> {
  const items: any[] = (await h.snapshot(InboxDoc, conv.id, context))?.items ?? [];
  const notes = NOTIFIES.get(into) ?? new Map<number, Notify>();
  NOTIFIES.set(into, notes);
  for (const it of items) {
    if (it.mode === "write" || into.has(Number(it.id))) continue;
    const rec = await (await h.submission(it.id, context))?.status(context);
    into.set(Number(it.id), rec?.requestId);
    const n = notifyOf(rec?.notify);
    if (n) notes.set(Number(it.id), n);
  }
}
/** The notify of queued input `id` among those `requests` was read for, if a task follows it (queuedRequestIds). */
export const queuedNotify = (requests: Map<number, string | undefined>, id: number): Notify | undefined => NOTIFIES.get(requests)?.get(id);
/** What `takeQueued` took: the others to queue again (in order), their request ids old -> new, and their submission ids
 * (in the order of `others`). */
export type Taken = { others: Requeue[]; renamed: Map<string, string>; ids: number[] };
/**
 * (Stage 6.1k, D342) How a message an Interrupt takes out of the queue is settled: unanswered/aborted, as a Stop's, with
 * where it went in its detail: `moved`, the request id it goes out with again, and `by`, the interrupt task that sends it.
 * A reporter waiting for it in another session follows it there (src/durable-wait.ts settleSubmission): before, it
 * read "aborted" as stopped and the answer of the message that went again came back to nobody. Without `by` (a Stop's
 * hold, src/queue-hold.ts): {held: the request id it goes out with when a person sends it} (Stage 6.1m, D343: a
 * reporter following by notify sleeps on it; the older wait finds it in the held list).
 */
export const movedSettlement = (requestId: string, by?: number) =>
  ({ status: "unanswered", reason: "aborted", detail: by === undefined ? { held: requestId } : { moved: requestId, by } });
/**
 * (Stage 6.1m, D343) The notify of each queued input `queuedRequestIds` read (the task following it), by the map of
 * request ids it filled: takeQueued carries it to the message's next submission under its new request id.
 */
const NOTIFIES = new WeakMap<Map<number, string | undefined>, Map<number, Notify>>();
const notifyOf = (n: unknown): Notify | undefined => {
  const o = n as any;
  return o && Number.isSafeInteger(o.taskId) && typeof o.key === "string" ? { taskId: o.taskId, key: o.key } : undefined;
};
/** The composer's Interrupt in sendMessage's commit (Stage 5.0a, D262): see `interrupter` in createQueueMove. */
export type Interrupter = {
  /** Request ids of the queued inputs, read before the commit (a commit cannot read a submission by its id). */
  requestIds: (conv: any, into: Map<number, string | undefined>) => Promise<void>;
  /** In the commit, before its first write: the task an earlier POST of `requestId` made, if it has not sent yet. */
  receipt: (tx: any, conv: any, requestId: string) => Promise<number | undefined>;
  /** In the commit, after every read: the queue taken (`takeQueued`), the task made and its receipt written. "again":
   * an input came since the request ids were read (nothing written). */
  begin: (tx: any, conv: any, meta: any, message: { content: unknown; requestId: string; entry?: { kind: string; data: unknown } }, requests: Map<number, string | undefined>, run: number | undefined) => Promise<{ task: number; taken: Taken } | "again">;
  /** Outside the session lock (the task's stop takes it): waits for the task, then the message's submission id, if any.
   * `started`: this POST made the task (the log line). */
  wait: (conv: any, task: number, requestId: string, started: boolean) => Promise<string | undefined>;
};

/**
 * In a commit that has read everything it reads (the caller holds the session lock): every queued input but writes and
 * `except` leaves the queue, settled unanswered/aborted, so a stop's withdrawal cannot reach them; what to queue again
 * comes back in their order with their modes and entries (a report batch's copy keeps its kind and request id prefix:
 * still its courier's "subagent" / PiP's report, D146 supplement). Each goes under `movedRequestId(first, tag ?? its own
 * id)`; the MCP unattended gate's pending ids follow (`meta`, a draft of this commit). "again": an input queued since
 * `requests` was read (nothing written). `later`: they stay in `items`, unsettled, until `settleTaken` (an Interrupt's
 * commit settles them once its task is made, naming it).
 */
export function takeQueued(tx: any, items: any[], meta: any, requests: Map<number, string | undefined>, o: { except?: number; tag?: number; later?: true } = {}): Taken | "again" {
  const others: Requeue[] = [];
  const taken: number[] = [];
  const renamed = new Map<string, string>();
  for (const it of items) {
    const n = Number(it.id);
    if (n === o.except || it.mode === "write") continue;
    if (!requests.has(n)) return "again"; // queued since the request ids were read
    const first = requests.get(n);
    const rid = movedRequestId(first, o.tag ?? n, others.length);
    if (first !== undefined) renamed.set(first, rid);
    taken.push(n);
    const follower = queuedNotify(requests, n); // (Stage 6.1m) its follower goes with it, keyed by the new request id
    others.push({ content: plain(it.content), mode: it.mode, requestId: rid, ...(it.entry ? { entry: plain(it.entry) } : {}), ...(follower ? { notify: { taskId: follower.taskId, key: rid } } : {}) });
  }
  // writes: the MCP unattended gate keeps waiting for the same messages under their new request ids
  const gate = gateOf(meta);
  if (gate && gatePending(gate).some((p) => renamed.has(p))) meta.mcpGate = { ...gate, pending: gatePending(gate).map((p) => renamed.get(p) ?? p) };
  const out: Taken = { others, renamed, ids: taken };
  if (!o.later) settleTaken(tx, items, out);
  return out;
}
/** What `takeQueued` took leaves `items`, settled unanswered/aborted; `by`: the interrupt task that sends them again
 * (each record then says where it went: movedSettlement). */
export function settleTaken(tx: any, items: any[], taken: Taken, by?: number): void {
  const rid = new Map(taken.ids.map((id, i) => [id, taken.others[i]!.requestId]));
  for (let i = items.length - 1; i >= 0; i--) {
    const r = rid.get(Number(items[i].id));
    if (r !== undefined) { tx.settleSubmission(items[i].id, movedSettlement(r, by)); items.splice(i, 1); }
  }
}

export function createQueueMove(deps: QueueMoveDeps) {
  const InterruptTask = defineTask<InterruptInput, { phase: "send" }, null>({
    name: "piayn.queue-interrupt",
    version: 1,
    initial: () => ({ phase: "send" }),
    phases: {
      send: async (task: any, runtime: any, ctx: any) => {
        const { content, requestId, entry, run, others, notify } = task.input as InterruptInput;
        const id = runtime.conversationId;
        const cid = String(id);
        let sent = false, running = false, gone = false;
        // run again after a restart: after the send, the run it started is not `run` (and is never stopped); after the
        // stop, `run` is gone; a run that came after the move is not this task's to stop
        await runtime.commit(async (tx: any) => {
          gone = !(await liveMeta(tx, id)); // (deleted meanwhile: nothing goes to a session nobody can open)
          sent = (await tx.submissionByRequest(id, requestId)) !== undefined;
          running = run !== undefined && Number((await tx.doc(LiveDoc, id)).run?.taskId) === run;
          return undefined;
        }, ctx);
        const conv = gone ? undefined : await deps.harness()?.conversation(id, context).catch(() => undefined);
        const aborted = () => !!(runtime.signal?.aborted || ctx?.abortSignal?.aborted);
        const failed = (what: string, e: any) => {
          if (aborted()) throw e;
          deps.log(`session ${cid}: ${what} (${errLine(e)})`);
        };
        if (conv && !sent) {
          if (running) {
            try { await deps.stop(conv, cid, run!); } catch (e: any) { failed("the run was not stopped for an Interrupt", e); }
          }
          // the message and its receipt's end in one commit (Stage 5.0a): a retry then finds the submission; a pending
          // code mode change first refused by an idle session, configured, then sent again (Stage 5.1a)
          let cm: Record<string, unknown> | undefined;
          try { cm = await deps.codeModeChange?.(conv); } catch (e: any) { failed("the code mode for an Interrupt was not read", e); }
          for (;;) {
            let idle = false;
            try {
              await runtime.commit(async (tx: any) => {
                // (Stage 11.6a, RV2 #1) deleted while it stopped the run: a delete's abort passes a background task by
                if (!(await liveMeta(tx, id))) { gone = true; return undefined; }
                const receipts = await tx.doc(InterruptsDoc, id);
                try { await conv.admit(tx, { type: "input", content, requestId, whenBusy: "steer", ...(cm ? { whenIdle: "reject" } : {}), ...(entry ? { entry } : {}), ...(notify ? { notify } : {}) }); }
                catch (e) { if (cm && e instanceof ConversationIdle) { idle = true; return undefined; } throw e; }
                delete receipts.pending[requestId];
                return undefined;
              }, ctx);
            } catch (e: any) { failed("an Interrupt's message was not sent", e); }
            if (!idle) break;
            const change = cm!;
            cm = undefined;
            try { await conv.configure(change, context); } catch (e: any) { failed("the code mode was not changed for an Interrupt", e); }
          }
        }
        // in their order, behind it: a request id already admitted finds its submission (nothing is sent twice); each in a
        // commit that reads the session again (Stage 11.6u, D582: deleted since the message went, the others stay out)
        for (const o of others ?? []) {
          if (!conv || gone) break;
          try {
            await runtime.commit(async (tx: any) => {
              if (!(await liveMeta(tx, id))) { gone = true; return undefined; }
              await conv.admit(tx, { type: "input", content: o.content, requestId: o.requestId, whenBusy: o.mode, ...(o.entry ? { entry: o.entry } : {}), ...(o.notify ? { notify: o.notify } : {}) });
              return undefined;
            }, ctx);
          } catch (e: any) { failed("a queued message was not queued again after an Interrupt", e); }
        }
        // a message that was not sent leaves no receipt: a retry of its request makes a new handoff (pi-pocket 5da1c7e1)
        await runtime.commit(async (tx: any) => {
          const receipts = await tx.doc(InterruptsDoc, id);
          if (requestId in receipts.pending) delete receipts.pending[requestId];
          return finished;
        }, ctx);
      },
    },
    abort: (_task: any, runtime: any, ctx: any) => runtime.commit(async (tx: any) => {
      const receipts = await tx.doc(InterruptsDoc, runtime.conversationId);
      const rid = (_task as any)?.input?.requestId;
      if (typeof rid === "string" && rid in receipts.pending) delete receipts.pending[rid];
      return { status: "terminal", outcome: { status: "aborted" } };
    }, ctx),
  });

  const requestIds = (conv: any, into: Map<number, string | undefined>) => queuedRequestIds(deps.harness(), conv, into);

  /**
   * Move queued message `sid` of `conv` (the caller holds the session lock). steer / followUp: the item's mode; interrupt:
   * the message and the others leave the queue and the task is made, all in one commit (see the file comment).
   */
  async function move(conv: any, sid: number, mode: MoveMode): Promise<MoveResult> {
    const requests = new Map<number, string | undefined>();
    for (let attempt = 0; ; attempt++) {
      if (mode === "interrupt") await requestIds(conv, requests);
      const r: MoveResult | "again" = await conv.commit(async (tx: any) => {
        // every table read before the first write
        const meta = await tx.doc(deps.meta, conv.id);
        if (!meta.createdAt || meta.deletedAt) throw deps.gone();
        const items = (await tx.doc(InboxDoc, conv.id)).items;
        const item = items.find((it: any) => Number(it.id) === sid);
        if (!item || (item.mode !== "steer" && item.mode !== "followUp")) return "gone";
        if (mode !== "interrupt") { if (item.mode !== mode) item.mode = mode; return "moved"; }
        if (isReports(item)) return "not_movable";
        const live = await tx.doc(LiveDoc, conv.id);
        if (!requests.has(sid)) return "again";
        if (items.some((o: any) => o.mode !== "write" && !requests.has(Number(o.id)))) return "again";
        const first = requests.get(sid);
        const run = live.run?.taskId === undefined ? undefined : Number(live.run.taskId);
        // writes: the task, the others (and the gate's pending ids), then the message itself, each settled naming the
        // task and the request id it goes out with again (Stage 6.1k, D342)
        const taken = takeQueued(tx, items, meta, requests, { except: sid, tag: sid, later: true });
        if (taken === "again") return "again";
        const requestId = movedRequestId(first, sid, taken.others.length);
        const follower = queuedNotify(requests, sid);
        const input: InterruptInput = { content: plain(item.content), requestId, ...(item.entry ? { entry: plain(item.entry) } : {}), ...(run !== undefined ? { run } : {}), others: taken.others, ...(follower ? { notify: { taskId: follower.taskId, key: requestId } } : {}) };
        const task = Number(await tx.createTask(InterruptTask, input, { ownership: { kind: "conversation" }, background: true, conversationId: conv.id }));
        settleTaken(tx, items, taken, task);
        const gate = gateOf(meta);
        if (first !== undefined && gate && gatePending(gate).includes(first)) meta.mcpGate = { ...gate, pending: gatePending(gate).map((p) => (p === first ? requestId : p)) };
        const at = items.findIndex((it: any) => Number(it.id) === sid);
        tx.settleSubmission(items[at].id, movedSettlement(requestId, task));
        items.splice(at, 1);
        return "moved";
      }, context);
      if (r !== "again") return r;
      if (attempt >= 3) return "changing";
    }
  }

  const interrupter: Interrupter = {
    requestIds,
    receipt: async (tx, conv, requestId) => {
      const n = (await tx.doc(InterruptsDoc, conv.id)).pending[requestId];
      return typeof n === "number" ? n : undefined;
    },
    begin: async (tx, conv, meta, message, requests, run) => {
      const items = (await tx.doc(InboxDoc, conv.id)).items;
      const receipts = await tx.doc(InterruptsDoc, conv.id);
      if (items.some((o: any) => o.mode !== "write" && !requests.has(Number(o.id)))) return "again";
      const taken = takeQueued(tx, items, meta, requests, { later: true });
      if (taken === "again") return "again";
      const input: InterruptInput = { content: message.content, requestId: message.requestId, ...(message.entry ? { entry: message.entry } : {}), ...(run !== undefined ? { run } : {}), others: taken.others };
      const task = Number(await tx.createTask(InterruptTask, input, { ownership: { kind: "conversation" }, background: true, conversationId: conv.id }));
      settleTaken(tx, items, taken, task); // (Stage 6.1k: each names the task and its new request id)
      receipts.pending[message.requestId] = task;
      return { task, taken };
    },
    wait: async (conv, task, requestId, started) => {
      if (started) deps.log(`session ${conv.id} interrupted by a message`);
      const h = deps.harness();
      await h.waitForTask(task, context).catch(() => undefined);
      const sub = await conv.commit((tx: any) => tx.submissionByRequest(conv.id, requestId), context);
      return sub === undefined ? undefined : String(sub.id);
    },
  };

  return { task: InterruptTask, move, interrupter };
}
