/**
 * Moving a queued message (Stage 3.8c, D146; adapted from pi-pocket (MIT) 0.20.0 src/server/commands.ts moveQueued and
 * src/server/resend.ts InterruptTask): a queued steer goes to the queue (followUp) or back, or the message is sent now
 * as an Interrupt.
 *
 * - steer / followUp: the inbox item's mode changes in one commit (pi-durable places items by their mode at the next
 *   boundary). Only what the UI may withdraw moves (agent.ts withdrawQueued's rule: a steer or followUp item; a queued
 *   write never).
 * - interrupt: in ONE commit the message leaves the queue together with the other queued messages (not writes, not a
 *   subagent's or PiP's report batch: those stay, so the stop below treats them as Stop does), each settled
 *   unanswered/aborted, and a background task is created carrying the message, the live run's task id at that moment
 *   and the others (content, mode, request id, entry). The task stops only that run (when it still runs: Stop's record
 *   for the "Stopped." note, the goal loop ended, as POST /abort; `deps.stop`), sends the message, then queues the
 *   others again in their order with their modes. Every one goes under a request id derived from its first one
 *   (`<first>~<moved id>`: its origin prefix stays, so the MCP unattended gate classifies it as before, src/mcp/tools.ts
 *   mcpOrigin), so a restart at any point sends each once (pi-durable keeps one submission per request id).
 */
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { defineTask, InboxDoc, LiveDoc } from "@earendil-works/pi-durable";
import { gatePending, gateOf } from "./mcp/tools.ts";
import { maskAll } from "./mask.ts";
import { PIP_REPORT_KIND } from "./pip.ts";
import { REPORT_ENTRY_KIND } from "./subagents.ts";

/** A queued message queued again behind the moved one. */
export type Requeue = { content: unknown; mode: "steer" | "followUp"; requestId: string; entry?: { kind: string; data: unknown } };
/** The interrupt task's input: the moved message, the run it stops (none: nothing ran), the others in their order. */
export type InterruptInput = { content: unknown; requestId: string; entry?: { kind: string; data: unknown }; run?: number; others: Requeue[] };
export type MoveMode = "steer" | "followUp" | "interrupt";
/** What a move came to: moved; gone (already went to the agent, withdrawn, or a write); changing (the queue kept
 * changing while its request ids were read); not_movable (a report batch cannot be sent as an Interrupt). */
export type MoveResult = "moved" | "gone" | "changing" | "not_movable";

/** Report batches a courier sends (src/subagents.ts, src/pip.ts): they stay in the queue on an Interrupt. */
const REPORT_KINDS = new Set([REPORT_ENTRY_KIND, PIP_REPORT_KIND]);
const isReports = (item: any) => typeof item?.entry?.kind === "string" && REPORT_KINDS.has(item.entry.kind);
const finished = { status: "terminal", outcome: { status: "completed", result: null } } as const;
const context = BACKGROUND_CONTEXT;
/** The request id an item goes out with again: its first one without earlier moves' suffixes, then `~<moved id>`. */
export const movedRequestId = (first: string | undefined, moved: number, at: number): string =>
  first === undefined ? `queue-move:${moved}:${at}` : `${first.replace(/(~\d+)+$/, "")}~${moved}`;
const plain = (x: unknown) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));

export type QueueMoveDeps = {
  /** SessionMeta (agent.ts): a deleted session moves nothing; the MCP gate's pending ids follow the new request ids. */
  meta: any;
  harness: () => any;
  /** Stop the run `run` of session `cid` as POST /abort does (server.ts stopRun with `only`); nothing when it ended. */
  stop: (conv: any, cid: string, run: number) => Promise<unknown>;
  log: (line: string) => void;
  /** Thrown when the session is gone (agent.ts SessionGone). */
  gone: () => Error;
};

export function createQueueMove(deps: QueueMoveDeps) {
  const InterruptTask = defineTask<InterruptInput, { phase: "send" }, null>({
    name: "piayn.queue-interrupt",
    version: 1,
    initial: () => ({ phase: "send" }),
    phases: {
      send: async (task: any, runtime: any, ctx: any) => {
        const { content, requestId, entry, run, others } = task.input as InterruptInput;
        const id = runtime.conversationId;
        const cid = String(id);
        let sent = false, running = false, gone = false;
        // run again after a restart: after the send, the run it started is not `run` (and is never stopped); after the
        // stop, `run` is gone; a run that came after the move is not this task's to stop
        await runtime.commit(async (tx: any) => {
          const meta = await tx.doc(deps.meta, id);
          gone = !meta.createdAt || !!meta.deletedAt; // (deleted meanwhile: nothing goes to a session nobody can open)
          sent = (await tx.submissionByRequest(id, requestId)) !== undefined;
          running = run !== undefined && Number((await tx.doc(LiveDoc, id)).run?.taskId) === run;
          return undefined;
        }, ctx);
        const conv = gone ? undefined : await deps.harness()?.conversation(id, context).catch(() => undefined);
        const aborted = () => !!(runtime.signal?.aborted || ctx?.abortSignal?.aborted);
        const submit = async (what: string, sub: Record<string, unknown>) => {
          try { await conv?.submit(sub, context); } catch (e: any) {
            if (aborted()) throw e;
            deps.log(`session ${cid}: ${what} (${maskAll(String(e?.message ?? e)).slice(0, 200)})`);
          }
        };
        if (conv && !sent) {
          if (running) {
            try { await deps.stop(conv, cid, run!); } catch (e: any) {
              if (aborted()) throw e;
              deps.log(`session ${cid}: the run was not stopped for a queued message's Interrupt (${maskAll(String(e?.message ?? e)).slice(0, 200)})`);
            }
          }
          await submit("a queued message moved to Interrupt was not sent", { type: "input", content, requestId, whenBusy: "steer", ...(entry ? { entry } : {}) });
        }
        // in their order, behind it: a request id already admitted finds its submission (nothing is sent twice)
        for (const o of others ?? []) {
          if (!conv) break;
          await submit("a queued message was not queued again after an Interrupt", { type: "input", content: o.content, requestId: o.requestId, whenBusy: o.mode, ...(o.entry ? { entry: o.entry } : {}) });
        }
        await runtime.commit(() => finished, ctx);
      },
    },
    abort: (_task: any, runtime: any, ctx: any) => runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), ctx),
  });

  /** Request ids of the queued inputs (a commit cannot read a submission by its id): read before the commit. */
  const requestIds = async (conv: any, into: Map<number, string | undefined>) => {
    const h = deps.harness();
    const items: any[] = (await h.snapshot(InboxDoc, conv.id, context))?.items ?? [];
    for (const it of items) {
      if (it.mode === "write" || into.has(Number(it.id))) continue;
      const rec = await (await h.submission(it.id, context))?.status(context);
      into.set(Number(it.id), rec?.requestId);
    }
  };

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
        const others: Requeue[] = [];
        const taken: number[] = [];
        const renamed = new Map<string, string>();
        for (const o of items) {
          const oid = Number(o.id);
          if (oid === sid || o.mode === "write" || isReports(o)) continue;
          if (!requests.has(oid)) return "again"; // queued since the request ids were read
          const first = requests.get(oid);
          const rid = movedRequestId(first, sid, others.length);
          if (first !== undefined) renamed.set(first, rid);
          taken.push(oid);
          others.push({ content: plain(o.content), mode: o.mode, requestId: rid, ...(o.entry ? { entry: plain(o.entry) } : {}) });
        }
        if (!requests.has(sid)) return "again";
        const first = requests.get(sid);
        const requestId = movedRequestId(first, sid, others.length);
        if (first !== undefined) renamed.set(first, requestId);
        const run = live.run?.taskId === undefined ? undefined : Number(live.run.taskId);
        // writes: the MCP unattended gate keeps waiting for the same messages under their new request ids
        const gate = gateOf(meta);
        if (gate && gatePending(gate).some((p) => renamed.has(p))) meta.mcpGate = { ...gate, pending: gatePending(gate).map((p) => renamed.get(p) ?? p) };
        // out of the queue here, so the stop's withdrawal cannot reach them: the task puts the others back
        for (let i = items.length - 1; i >= 0; i--) {
          const n = Number(items[i].id);
          if (n === sid || taken.includes(n)) { tx.settleSubmission(items[i].id, { status: "unanswered", reason: "aborted" }); items.splice(i, 1); }
        }
        const input: InterruptInput = { content: plain(item.content), requestId, ...(item.entry ? { entry: plain(item.entry) } : {}), ...(run !== undefined ? { run } : {}), others };
        await tx.createTask(InterruptTask, input, { ownership: { kind: "conversation" }, background: true, conversationId: conv.id });
        return "moved";
      }, context);
      if (r !== "again") return r;
      if (attempt >= 3) return "changing";
    }
  }

  return { task: InterruptTask, move };
}
