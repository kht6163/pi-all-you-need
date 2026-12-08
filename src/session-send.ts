// A session's sends: send gates, the queue, sendMessage, continue (Stage 9.0c, D440: moved out of src/agent.ts, which exports the names again)
import { ConversationBusy, ConversationIdle, InboxDoc, LiveDoc } from "@earendil-works/pi-durable";
import { ARCHIFY_ID } from "./archify.ts";
import { DESIGN_EXTENSION } from "./design/limits.ts";
import type { EffectiveCodeMode } from "./codemode.ts";
import { maskAll, maskClip, maskExec } from "./mask.ts";
import type { ModelRef } from "./provider.ts";
import type { Expanded } from "./prompts.ts";
import { gateOf, gatePending, mcpOrigin, noteMcpOrigin, openMcpGate } from "./mcp/tools.ts";
import { scheduledContent, ScheduleLate, ScheduleStale } from "./schedules.ts";
import { isPipRelay } from "./pip.ts";
import type { Interrupter } from "./queue-move.ts";
import { ATTACH_ENTRY_KIND, type AttachmentRef, type ImageContent, imageLimitsOf, type ModelImageInput } from "./upload.ts";
import { Refusal } from "./refusal.ts";
import { timeGapEntry } from "./time-gap.ts";
import { checkSendable, context, type OwnModel, readModelChoice, sessionBusy, SessionGone, SessionMeta, TITLE_MAX, withSessionLock } from "./session-base.ts";
import { CONTINUABLE, userItem } from "./transcript.ts";
import type { Agent, ThinkingLevel } from "./agent.ts";

/**
 * Whether the session has work going on: an answer running (sessionBusy) or messages waiting in its queue (steer /
 * followUp; a queued write is pi-durable's own and is not counted). Project delete refuses such a project
 * (project_busy). Fail closed: a session that cannot be read counts as working.
 */
export async function sessionWorking(conv: any): Promise<boolean> {
  try {
    return await conv.commit(async (tx: any) => (await tx.doc(LiveDoc, conv.id)).run !== undefined
      || (await tx.doc(InboxDoc, conv.id)).items.some((i: any) => i.mode !== "write"), context);
  } catch { return true; }
}
/**
 * Does the session's model take images, and within which limits (pi-durable's read tool, tools/read.js, does the
 * same, but defaults to vision for an unknown model; here an unknown model gets no image parts).
 */
export async function imageInput(agent: Pick<Agent, "models">, conv: any, next?: ModelRef): Promise<ModelImageInput> {
  // the model the message will go to (the server's default is applied on send), else the session's stored one
  const ref = next ?? (await conv.agent(context))?.model;
  let m: any;
  try { m = ref && (agent.models as any).getModel(ref.provider, ref.modelId); } catch { m = undefined; }
  return imageLimitsOf(m);
}
/**
 * A send refused by a send gate (registerSendGate): {error, code} with `status` over HTTP. `until` settles when the
 * reason is gone (a scheduled message waits for it instead of failing: sendScheduled).
 */
export class SendRefused extends Refusal {
  constructor(message: string, code: string, status = 409, readonly until?: Promise<unknown>) { super(code, status, message); }
}
/**
 * Sends with `send` (a sendMessage) and, while a send gate refuses it saying when it is over (SendRefused with `until`:
 * a "!" command, PiP's switch off), waits for that and tries again (Stage 5.5d, review S6: the scheduled message's, the
 * linked sessions' and PiP's copies). The wait ends early when `signal` aborts (that refusal is thrown) or after
 * `waitMs` (then the next refusal is thrown). Any other error, a refusal without `until`, or `wait: false`: thrown at
 * once, after `giveUp` (not called for a refusal thrown after a wait).
 */
export async function sendWaiting<T>(send: () => Promise<T>, o: { signal?: AbortSignal; waitMs?: number; wait?: boolean; giveUp?: (e: unknown) => Promise<void> | void } = {}): Promise<T> {
  const signal = o.signal;
  const end = o.waitMs !== undefined ? Date.now() + o.waitMs : Infinity;
  for (;;) {
    try { return await send(); }
    catch (e) {
      if (o.wait === false || !(e instanceof SendRefused) || !e.until || signal?.aborted || Date.now() >= end) {
        await o.giveUp?.(e);
        throw e;
      }
      await new Promise<void>((resolve) => {
        const timer = end === Infinity ? undefined : setTimeout(() => done(), Math.max(0, end - Date.now()));
        const done = () => { if (timer) clearTimeout(timer); signal?.removeEventListener("abort", done); resolve(); };
        signal?.addEventListener("abort", done, { once: true });
        e.until!.then(done, done);
      });
      if (signal?.aborted) throw e;
    }
  }
}
/**
 * Send gates (Stage 3.1c): work other than an answer that keeps a session's folder busy (a "!" command,
 * src/features/shell.ts). sendMessage asks every gate under the session lock, before anything is stored, so a gate's
 * owner that takes the same lock to start its work (withSessionLock) never overlaps a run a send starts. Every path
 * that starts a run goes through sendMessage (POST /messages, plan approval, scheduled messages); a goal's next message
 * continues a run that is still live (onYield), so it never starts one. Module-level, keyed by the conversation id,
 * like the session locks. Returns the unregister function.
 * `occupies: false` (Stage 3.4i): a gate that only refuses runs (Spend's token limits, src/features/spend.ts) and keeps
 * no work of its own in the folder: sendMessage asks it, sendRefusal / sessionOccupied do not (an over-limit session
 * can still switch its branch, remove its worktree, be in a deleted project).
 */
const sendGates = new Map<(conversationId: string) => SendRefused | undefined, { occupies: boolean }>();
export function registerSendGate(gate: (conversationId: string) => SendRefused | undefined, opts: { occupies?: boolean } = {}): () => void {
  sendGates.set(gate, { occupies: opts.occupies !== false });
  return () => { sendGates.delete(gate); };
}
function checkSendGates(conversationId: string): void {
  for (const gate of sendGates.keys()) { const r = gate(conversationId); if (r) throw r; }
}
/**
 * What a send gate says of the session now (Stage 3.2i): its refusal while work of its own keeps the folder busy (a "!"
 * command), else undefined. For a check that must not change the folder under that work (a branch switch,
 * src/features/branches.ts), made under the session lock as sendMessage's. Only the occupying gates (not `occupies: false`).
 */
export function sendRefusal(conversationId: string): SendRefused | undefined {
  for (const [gate, o] of sendGates) { if (!o.occupies) continue; const r = gate(conversationId); if (r) return r; }
  return undefined;
}
/**
 * Does the session work in its folder (Stage 3.3a)? An answer running or messages waiting (sessionWorking), or a send
 * gate's own work (a "!" command, src/features/shell.ts: it holds the session lock only while it starts, so a lock
 * alone does not keep a checkout, a revert or a worktree removal from changing the files under it). For checks that
 * must not change or remove the session's folder: branch switch, Remove worktree, Changes revert, project delete.
 * sessionWorking stays the answer-only test (plan approval leaves a running command to sendMessage's gate:
 * shell_running). Fail closed like sessionWorking.
 */
export async function sessionOccupied(conv: any): Promise<boolean> {
  return !!sendRefusal(String(conv.id)) || await sessionWorking(conv);
}
/**
 * Person-message hooks (Stage 3.3g): run when a person sends a typed message (POST /api/sessions/:id/messages awaits
 * notePersonMessage once the message passed its checks, right before sendMessage, so what a hook changes is in place
 * before the run it starts), not for messages the server sends on its own (scheduled, webhook, a plan's approval,
 * subagents' reports, team messages) nor a resend. Agent Teams sets its relay count back to 0 (a person is in the loop
 * again); MCP's unattended gate notes the session (Stage 3.7g: sendMessage opens the gate once the message is admitted).
 * A hook's failure is ignored. Returns the unregister function.
 */
const personHooks = new Set<(conversationId: string) => Promise<void> | void>();
/** Sessions where a person's message was noted and its sendMessage has not run yet (the unattended gate, Stage 3.7g). */
export const mcpPersonNoted = new Set<string>();
export function onPersonMessage(hook: (conversationId: string) => Promise<void> | void): () => void {
  personHooks.add(hook);
  return () => { personHooks.delete(hook); };
}
export async function notePersonMessage(conversationId: string): Promise<void> {
  await Promise.allSettled([...personHooks].map((hook) => Promise.resolve().then(() => hook(String(conversationId)))));
}
/**
 * What a message sent while the session works does (pi-durable's inbox, inbox.js / generation.js boundaries):
 * - "steer": placed at the next boundary, i.e. right after the current tool round, inside the running answer (or at
 *   its end if no tool runs any more). The old (and default) behavior.
 * - "followUp": placed only once the answer has ended; each one then starts its own run, one per turn, in send order.
 * An idle session places the message at once either way (a run starts in the same commit).
 */
export type WhenBusy = "steer" | "followUp";
/**
 * Queued (not yet placed) inputs per session. The SSE stream sends every queued text on every change (summarize), so
 * the queue is bounded: 10 x the 4000-character preview, not an unbounded pile of 200 KB messages.
 */
export const MAX_QUEUED = 10;
/**
 * (Stage 10.6m, SR6 S3) `asking`: the session's run waits for the person's answer on an Ask card (src/ask.ts: a parked
 * call, no deadline, D526 — also in a turn no person started), so what queued behind it waits for that answer; the
 * refusal says so (its message and params), so a webhook's log line, a member's report and a schedule's note name it.
 */
export class QueueFull extends Error {
  readonly code = "queue_full";
  readonly params: { max: number; asking?: true };
  constructor(message: string, asking = false) {
    super(asking ? `${message} (an ask card waits for the person's answer)` : message);
    this.params = { max: MAX_QUEUED, ...(asking ? { asking: true as const } : {}) };
  }
}
/** A pi.live doc's Ask call parked on its answer (src/ask.ts ASK_TOOL; not imported: that module is the tool's). */
const askWaits = (live: any): boolean => Array.isArray(live?.tools) && live.tools.some((s: any) => s?.name === "ask" && s.status === "sleeping");
/** The composer's Interrupt (Stage 5.0a, D262): the queue kept changing while its request ids were read (409). */
export class QueueChanging extends Error {
  readonly code = "queue_changing";
}
/** The composer's Interrupt (Stage 5.0a, D262): its task ended without sending the message (409; a retry makes a new one). */
export class InterruptNotSent extends Error {
  readonly code = "interrupt_not_sent";
}
/** What the upload layer adds to a message (Uploads.forMessage): references, image parts, the note for the model. */
export type MessageAttachments = { refs: AttachmentRef[]; images: ImageContent[]; note: string };
/**
 * What a send applies: the model and level, the code mode, and the configure change of the extension selection when the
 * mode differs or the project's MCP extension is to be selected (Stage 3.7f; the field keeps its old name).
 */
export type NextChoice = { model?: ModelRef; thinkingLevel?: string; codeMode?: EffectiveCodeMode; codeModeChange?: Record<string, unknown> };
/**
 * What a send applies to the session (Agent.chooseNext): its current model/level, whether it has its own model, and its
 * meta (the project whose default it follows).
 */
export type ChooseNext = (cur: any, modelSet: boolean, own?: OwnModel, meta?: any) => NextChoice;
/**
 * Sends a message. `thinkingLevel` / `model` are the default's; with `choose` (the server passes Agent.chooseNext) the
 * model and level are picked under the lock from the session's own state instead (a session with its own model keeps
 * it). Without either, the session's model and level stay as they are.
 */
/**
 * `command`: the text came from a typed prompt template or skill command (prompts.ts expandCommand, Stage 2.5e): the
 * session is titled by what was typed, and the entry (piayn.user) keeps it, so the transcript shows the command with
 * its expansion folded (userItem's `command`).
 * `scheduled`: a scheduled message going out (Stage 2.5k, schedules.ts): the model gets the text after SCHEDULED_PREFIX,
 * the entry (piayn.user) marks it, so the transcript shows the text alone with a "scheduled" mark (userItem). Its
 * `check` (Stage 4.9n; Stage 5.0l, D268: schedules.ts scheduleCheck) runs in the commit that would admit it (not for a
 * retry of an admitted request id): "late" throws ScheduleLate, "stale" (edited, paused, cancelled) ScheduleStale, and
 * nothing is written.
 * `input`: the input's entry kind and data instead (Stage 3.2h: subagents' reports to their parent, subagents.ts).
 * `how.interrupt` (Stage 3.8b, D145: POST /messages whenBusy "interrupt", a person's message only; Stage 5.0a, D262:
 * the queue stays): once every refusal of this send has passed (send gates, a deleted session), and when the session
 * works (a run, or queued messages) and `requestId` is not admitted yet (a retry must not stop the run its first
 * submission started), the commit that would admit the message instead takes the queue out and makes the interrupt task
 * with a receipt (src/queue-move.ts interrupter; the meta writes below in that commit too): the task stops only the run
 * seen now, sends the message, then queues the others again in their order with their modes. No queue cap (the others
 * leave the queue). A receipt already there (a retry, a second POST at the same moment, one after a restart) waits for
 * that task. The wait is outside the session lock (the task's stop takes it); the message's submission id then, or
 * InterruptNotSent (409 interrupt_not_sent) when the task sent nothing. A code mode change waiting for this send
 * applies from this message (Stage 5.1a: the task configures it after the stop, as for a send to an idle session).
 */
export function sendMessage(conv: any, text: string, o: SendOptions): ReturnType<typeof sendWith>;
/** The positional form (before Stage 5.5d; callers move to the options one by one). */
export function sendMessage(conv: any, text: string, requestId?: string, thinkingLevel?: ThinkingLevel, whenBusy?: WhenBusy, attachments?: MessageAttachments, model?: ModelRef, choose?: ChooseNext, command?: Expanded, scheduled?: SendOptions["scheduled"], input?: SendOptions["entry"], how?: { interrupt?: Interrupter; context?: string }): ReturnType<typeof sendWith>;
export function sendMessage(conv: any, text: string, ...a: any[]): ReturnType<typeof sendWith> {
  if (a[0] !== null && typeof a[0] === "object") return sendWith(conv, text, a[0]);
  const [requestId, thinkingLevel, whenBusy, attachments, model, choose, command, scheduled, entry, how] = a;
  return sendWith(conv, text, { requestId, thinkingLevel, whenBusy, attachments, model, choose, command, scheduled, entry, interrupt: how?.interrupt, context: how?.context });
}
/**
 * sendMessage's options (Stage 5.5d, review S6: in place of eleven positional arguments, most of them undefined at
 * most calls). `entry` is the input's entry (the doc above calls it `input`); `interrupt` and `context` are `how`'s.
 */
export type SendOptions = {
  requestId?: string; thinkingLevel?: ThinkingLevel; whenBusy?: WhenBusy; attachments?: MessageAttachments; model?: ModelRef; choose?: ChooseNext;
  command?: Expanded; scheduled?: { id: string; check?: (tx: any) => Promise<"ok" | "late" | "stale"> }; entry?: { kind: string; data: Record<string, unknown> };
  interrupt?: Interrupter; context?: string;
  /**
   * (Stage 6.0t, D337; src/time-gap.ts) The time-gap note may follow this message: the harness clock now (Agent.timeGap,
   * undefined while the "time-gap" switch is off). Only a person's message (D332's mark), not an Interrupt, that goes in
   * at once (no run, nothing queued; not PiP's) gets it, in the commit that admits it.
   */
  timeGap?: { now: number };
  /**
   * (Stage 6.1m, D343; pi-durable 1.6 SubmissionDraft.notify) The task following this message (a reporter in another
   * session, src/durable-wait.ts notifyFor): woken under `key` in the commit that settles it. A retry of an admitted
   * request id keeps the first one's.
   */
  notify?: { taskId: number; key: string };
};
async function sendWith(conv: any, text: string, o: SendOptions) {
  let requestId = o.requestId;
  const { thinkingLevel, whenBusy = "steer", attachments, model, choose, command, scheduled, entry: input } = o;
  const how = { interrupt: o.interrupt, context: o.context };
  // a person's message noted by onPersonMessage (the unattended gate, Stage 3.7g): taken now, so one refused below
  // (InputRejected, SendRefused, QueueFull) opens nothing; only a send marked a person's takes the note (Stage 6.0g,
  // D332: src/mcp/tools.ts personRequest, which the routes a person uses write)
  // (an Interrupt keeps a receipt by its request id: one without gets its own, not a person's: POST /messages marks every send)
  if (how.interrupt && requestId === undefined) requestId = `interrupt:${crypto.randomUUID()}`;
  const personNoted = mcpOrigin(requestId, input) === "person" && mcpPersonNoted.delete(String(conv?.id));
  const refs = attachments?.refs ?? [];
  checkSendable(text);
  // (Stage 6.0t, D337) the time-gap note this message may get (read before the commit: the session's newest entries)
  const gapAsked = !!o.timeGap && !how.interrupt && mcpOrigin(requestId, input) === "person";
  // Under the session lock: a delete of this session runs entirely before or after this send (see withSessionLock).
  const out = await withSessionLock(String(conv.id), async (): Promise<{ id: string } | { task: number; started: boolean }> => {
    checkSendGates(String(conv.id)); // (SendRefused: a "!" command runs in the session, Stage 3.1c)
    // The server's thinking level and default model (saved default / --model) apply to every session that follows the
    // default, also ones created under an earlier setting: from this message on (a message steered into a running
    // answer: from the next request). A session with its own model (meta.modelSet, read here under the lock) keeps it.
    const cur = await conv.agent(context);
    const { modelSet, own, meta: read } = await readModelChoice(conv, cur);
    // (Stage 4.1j, D198) this send's /skill:archify loads the archify tool for its own turn (meta.archify is written below)
    const meta = command?.kind === "skill" && command.name === ARCHIFY_ID ? { ...read, archify: true as const } : read;
    const want: NextChoice = choose ? choose(cur, modelSet, own, meta) : modelSet ? {} : { model, thinkingLevel };
    const change: { thinkingLevel?: ThinkingLevel; model?: ModelRef } = {};
    if (want.thinkingLevel && cur.thinkingLevel !== want.thinkingLevel) change.thinkingLevel = want.thinkingLevel as ThinkingLevel;
    if (want.model && (cur.model?.provider !== want.model.provider || cur.model?.modelId !== want.model.modelId)) change.model = { provider: want.model.provider, modelId: want.model.modelId };
    // Code mode (tools and the system prompt) changes only between answers: a running one keeps its tools (a script it
    // runs, also one resumed after a restart, needs the codemode tool until it settles). A send while busy leaves it
    // for a later send. Only when the mode differs: every change restarts the provider's prompt cache.
    // (Stage 4.7m, D225) Busy or idle is decided by the admission itself, not by a check before it that a run's end could
    // overtake: with a mode change pending, the message first goes in with whenIdle "reject" (pi-durable 1.5: it steers
    // or queues into the running work, or is refused with ConversationIdle and writes nothing); refused, the session is
    // idle, so the mode is configured and the message goes in again, now starting its run with the new tools.
    const cmWanted = want.codeModeChange;
    if (change.thinkingLevel || change.model) await conv.configure(change, context);
    // User input is masked (execution level) before it is stored and before the model sees it. With attachments the
    // content is parts: the text (if any), the note listing the paths, then the image parts. Image base64 is NOT masked:
    // it must stay byte-exact, and forMessage refused images holding a known secret. The entry records only the
    // references (summarize shows them; the note and the image parts never reach the UI state).
    // (Stage 5.0u, D271) how.context: a part for the model after the typed text (PiP's message about a quoted passage:
    // where it comes from, src/pip.ts aboutContext); the entry's userText shows the first part only (userItem)
    const about = how.context ? [{ type: "text", text: maskExec(how.context) }] : [];
    const content = refs.length
      ? [...(text.trim() ? [{ type: "text", text: maskExec(text) }] : []), ...about, { type: "text", text: maskExec(attachments!.note) }, ...attachments!.images]
      : scheduled ? scheduledContent(text) : about.length ? [{ type: "text", text: maskExec(text) }, ...about] : maskExec(text);
    const cmd = command ? { command: { kind: command.kind, name: command.name, typed: maskExec(command.typed) } } : {};
    const sched = scheduled ? { scheduled: { id: String(scheduled.id) } } : {};
    // `input`: an entry of a feature's own kind (Stage 3.2h: a subagent report), its text the content
    const entry = input ? { entry: { kind: input.kind, data: input.data } } : refs.length || command || scheduled || about.length ? { entry: { kind: ATTACH_ENTRY_KIND, data: { userText: text.trim() ? 1 : 0, attachments: refs, ...cmd, ...sched } } } : {};
    const draft = { type: "input", content, requestId, whenBusy, ...entry, ...(o.notify ? { notify: o.notify } : {}) };
    // One commit admits the message together with piayn's own meta writes (Stage 4.7m, D225: pi-durable's
    // Conversation.admit(tx, draft), 1.5's submit(tx, draft)), so a crash or a refusal leaves neither: no title,
    // unattended gate or tool flag without the message they were written for, and the queue cap is checked in the commit
    // that queues.
    const interrupter = how.interrupt, requests = new Map<number, string | undefined>();
    let idleOnly = !!cmWanted;
    const gapNote = gapAsked ? await timeGapEntry(conv, o.timeGap!.now, context).catch(() => undefined) : undefined;
    for (let attempt = 0; ; attempt++) {
      if (interrupter && requestId !== undefined) await interrupter.requestIds(conv, requests);
      const r: { again: true } | { full: true } | { idle: true } | { id: unknown } | { task: number; started: boolean } = await conv.commit(async (tx: any) => {
        // Deleted meanwhile: refused before anything else (a throw rolls the whole commit back).
        const m = await tx.doc(SessionMeta, conv.id);
        if (!m.createdAt || m.deletedAt) throw new SessionGone("no such session");
        // Queue cap, read before the admission (table reads come before the commit's first table write, which the
        // admission is). A full queue returns before touching the meta, so title and updatedAt stay as they were. A
        // requestId that was already admitted is an idempotent retry (the admission returns that same submission and
        // writes nothing), so it is never refused. The cap bounds the display size of the state, not a security bound.
        // Queued writes (compaction summary, reset) are not the user's messages and do not count.
        const known = requestId !== undefined && await tx.submissionByRequest(conv.id, requestId);
        const inbox = (await tx.doc(InboxDoc, conv.id)).items;
        const queued = inbox.filter((i: any) => i.mode !== "write").length;
        // (Stage 6.0t, D337) the note only with a message placed at once: no run and nothing in the inbox now (a retry: none)
        const gapNow = gapNote && !known && !m.pip && inbox.length === 0 && (await tx.doc(LiveDoc, conv.id)).run === undefined ? gapNote : undefined;
        // (Stage 4.9n, D258; after pi-pocket (MIT) f23f6240) a windowed repeat whose window shut meanwhile: rolled back
        // (a retry of an admitted request id still goes through: it writes nothing)
        // (Stage 5.0l, D268) and one no longer its task's, or paused, the same way: an edit between the task's read and
        // this commit never lets the old text out
        if (!known && scheduled?.check) {
          const v = await scheduled.check(tx);
          if (v === "late") throw new ScheduleLate("its window is shut");
          if (v === "stale") throw new ScheduleStale("the schedule changed");
        }
        // an Interrupt (how.interrupt, Stage 5.0a): an earlier POST's task that has not sent yet is waited for; a working
        // session gets a new one below (the queue leaves with it, so no cap)
        const receipt = interrupter && !known && requestId !== undefined ? await interrupter.receipt(tx, conv, requestId) : undefined;
        if (receipt !== undefined) return { task: receipt, started: false };
        const run = interrupter && !known && requestId !== undefined ? (await tx.doc(LiveDoc, conv.id)).run?.taskId : undefined;
        const interrupting = interrupter && !known && requestId !== undefined && (queued > 0 || run !== undefined);
        if (!interrupting && !known && queued >= MAX_QUEUED) return { full: true, asking: askWaits(await tx.doc(LiveDoc, conv.id)) };
        // a person's message opens the unattended gate (Stage 3.7g), but not ahead of a message that set it and is still
        // queued (its own turn has not started): those stay pending
        let stillQueued: string[] | undefined;
        if (personNoted && gateOf(m)) {
          stillQueued = [];
          for (const rid of gatePending(gateOf(m))) {
            if (rid === "" ? queued > 0 : (await tx.submissionByRequest(conv.id, rid))?.status === "queued") stillQueued.push(rid);
          }
        }
        let id: unknown, task: number | undefined;
        if (interrupting) {
          const made = await interrupter!.begin(tx, conv, m, { content, requestId: requestId!, ...(draft.entry ? { entry: draft.entry } : {}) }, requests, run === undefined ? undefined : Number(run));
          if (made === "again") return { again: true };
          task = made.task;
          // the gate's pending messages left the queue with the others and come back behind this one, renamed
          if (stillQueued) stillQueued = stillQueued.flatMap((rid) => (rid === "" ? (made.taken.others.length ? [""] : []) : made.taken.renamed.has(rid) ? [made.taken.renamed.get(rid)!] : []));
        } else {
          try { id = await conv.admit(tx, idleOnly ? { ...draft, whenIdle: "reject" } : draft); }
          catch (e) { if (idleOnly && e instanceof ConversationIdle) return { idle: true }; throw e; }
          // (Stage 6.0t) placed by this admission (its run's input): the note right after it, for the model, in this commit
          if (gapNow && ((await tx.doc(LiveDoc, conv.id)).run?.inputs ?? []).includes(id)) await tx.appendEntry(conv.id, gapNow);
        }
        // a title the user set (rename) is never replaced by the first message
        // (an attachment-only message is titled by its file names)
        const titleSrc = command ? command.typed : text.trim() ? text : refs.map((r) => r.display).join(", ");
        if (!m.title && !m.titleSet) m.title = maskClip(titleSrc, TITLE_MAX, { tidy: (t) => t.replace(/\s+/g, " ").trim() });
        if (m.archivedAt) delete m.archivedAt; // a new message brings an archived session back to the list
        m.updatedAt = Date.now();
        // the unattended gate (Stage 3.7g, D141): a message a person did not send sets it in the commit that queues it,
        // so its turn never runs ahead of the gate; one the cap above refused sets nothing
        if (stillQueued) openMcpGate(m, stillQueued);
        else noteMcpOrigin(m, requestId, input);
        // a message PiP relayed (Stage 3.7v): the pip_relay section from this turn on (who sent it; the gate is as above).
        // Not in a linked session (meta.parent): its parent's raw messages could carry the prefix, and a fork, which
        // drops the link but copies the flag, would read them as the owner's
        if (!m.parent && isPipRelay(text, scheduled, input)) m.pipRelayed = true;
        // the user's /skill:archify (Stage 3.9h, D170): the archify tool runs in this session from this turn on
        if (command?.kind === "skill" && command.name === ARCHIFY_ID) m.archify = true;
        // the user's /skill:design (Stage 4.0e, D189): the design tool runs in this session from this turn on (never PiP's)
        if (command?.kind === "skill" && command.name === DESIGN_EXTENSION && !m.pip) m.design = true;
        return task !== undefined ? { task, started: true } : { id };
      }, context);
      if ("full" in r) throw new QueueFull(`queue full: at most ${MAX_QUEUED} queued messages; wait or withdraw some`, r.asking);
      if ("again" in r) { if (attempt >= 3) throw new QueueChanging("the queue keeps changing; try again"); continue; }
      if ("idle" in r) { idleOnly = false; await conv.configure(cmWanted, context); continue; }
      if ("task" in r) return r;
      return { id: String(r.id) };
    }
  });
  if ("id" in out) return out;
  const sent = await how.interrupt!.wait(conv, out.task, requestId!, out.started);
  if (sent === undefined) throw new InterruptNotSent("the Interrupt message could not be sent; try again");
  return { id: sent };
}
/** Continue refused (POST /continue): {error, code} with `status` over HTTP. */
export class ContinueRefused extends Refusal {
  constructor(message: string, code: string, status = 409) { super(code, status, message); }
}
/**
 * Continue (Stage 4.7l, D224; pi-durable 1.5 `submit({type: "continue"})`): a run that ended without an answer
 * (pi.live.runFailure, a CONTINUABLE reason) runs again on the context as it is, without a message of the person's.
 * Under the session lock, after the send gates (a "!" command, Spend's limits) as sendMessage: the session must not be
 * deleted, must be idle (409 session_busy) and its last run must have failed (409 not_continuable). The model and the
 * level are chosen as for a message (agent.chooseNext: a session that follows the default takes the default now, so a
 * run that failed for a missing model goes on with the one set since). The session comes back from the archive and
 * moves up as a message brings it. `requestId`: a repeat finds the continue its first request made (pi-durable keeps
 * one submission per requestId) and is not refused for the run that one started.
 */
export async function continueSession(agent: Pick<Agent, "chooseNext">, conv: any, requestId?: string): Promise<{ id: string }> {
  return withSessionLock(String(conv.id), async () => {
    checkSendGates(String(conv.id));
    const cur = await conv.agent(context);
    const { modelSet, own, meta } = await readModelChoice(conv, cur); // SessionGone when deleted
    const known = await conv.commit(async (tx: any) => {
      const m = await tx.doc(SessionMeta, conv.id);
      if (!m.createdAt || m.deletedAt) throw new SessionGone("no such session");
      if (requestId !== undefined && await tx.submissionByRequest(conv.id, requestId)) return true;
      const live = await tx.doc(LiveDoc, conv.id);
      if (live.run !== undefined) throw new ContinueRefused("the session is working", "session_busy");
      if (!live.runFailure || !CONTINUABLE.has(live.runFailure.reason)) throw new ContinueRefused("there is no failed run to continue", "not_continuable");
      if (m.archivedAt) delete m.archivedAt;
      m.updatedAt = Date.now();
      return false;
    }, context);
    if (!known) {
      const want = agent.chooseNext(cur, modelSet, own, meta);
      const change: Record<string, unknown> = {};
      if (want.thinkingLevel && cur.thinkingLevel !== want.thinkingLevel) change.thinkingLevel = want.thinkingLevel;
      if (want.model && (cur.model?.provider !== want.model.provider || cur.model?.modelId !== want.model.modelId)) change.model = { provider: want.model.provider, modelId: want.model.modelId };
      const cm = want.codeModeChange && !(await sessionBusy(conv)) ? want.codeModeChange : undefined;
      if (change.thinkingLevel || change.model || cm) await conv.configure({ ...change, ...(cm ?? {}) }, context);
    }
    try {
      const sub = await conv.submit({ type: "continue", ...(requestId !== undefined ? { requestId } : {}) }, context);
      return { id: String(sub.id) };
    } catch (e) {
      if (e instanceof ConversationBusy) throw new ContinueRefused("the session is working", "session_busy");
      throw e;
    }
  });
}
/**
 * Withdraw queued (not yet placed) messages: the one with submission id `id`, or all. Returns how many were withdrawn;
 * 0 for an id that was already placed, already withdrawn or belongs to another session (the inbox doc is per
 * conversation, so scoping is implicit). One atomic commit, the same effect as pi-durable's unexported
 * withdrawQueuedInputs (inbox.js), optionally for one id: the submission is settled unanswered/aborted and its inbox
 * item removed. Harness.abortSubmission is not used on purpose: it checks only the status, never the type, so it would
 * also withdraw a queued write (a compaction summary or reset) that pi-durable must still place.
 */
export async function withdrawQueued(conv: any, id?: number): Promise<number> {
  return conv.commit(async (tx: any) => {
    const items = (await tx.doc(InboxDoc, conv.id)).items;
    let n = 0;
    for (let i = items.length - 1; i >= 0; i--) {
      const it = items[i];
      if (it.mode === "write" || (id !== undefined && it.id !== id)) continue;
      tx.settleSubmission(it.id, { status: "unanswered", reason: "aborted" });
      items.splice(i, 1);
      n++;
    }
    return n;
  }, context);
}
/** What editQueued gives back: the message's words and its attached files (this session's uploads). */
export type EditedQueued = { text: string; attachments: { name: string; display: string; size: number; mime: string; image: boolean }[] };
/**
 * Take a queued (not yet placed) message back to edit it (Stage 4.1g, D195; after pi-pocket (MIT) 0.27.0 #194 9a2ac92):
 * in ONE commit it leaves the queue as withdrawQueued does (settled unanswered/aborted, its inbox item removed) and its
 * words and attachments come back for the composer: what was typed (a template / skill: the typed "/name ...", not its
 * expansion; a scheduled or PiP message: without the prefix the model got). Nothing changes when it cannot come back:
 * "gone" (placed, withdrawn, another session's id, or a queued write), "not_editable" (not a person's message: a report
 * batch or another entry kind; an attachment from another session's uploads), "masked" (its words hold a part the
 * display masks: the box would get [REDACTED] in place of the real value, the same rule as resendText's text_masked).
 */
export async function editQueued(conv: any, id: number): Promise<EditedQueued | "gone" | "not_editable" | "masked"> {
  return conv.commit(async (tx: any) => {
    const items = (await tx.doc(InboxDoc, conv.id)).items;
    const i = items.findIndex((it: any) => Number(it.id) === id && it.mode !== "write");
    if (i < 0) return "gone";
    const it = items[i];
    const r = queuedEdit(it.entry?.model?.[0]?.content ?? it.content, it.entry, String(conv.id));
    if (typeof r === "string") return r;
    tx.settleSubmission(it.id, { status: "unanswered", reason: "aborted" });
    items.splice(i, 1);
    return r;
  }, context);
}
/**
 * Send what a person's Stop held (Stage 5.0d, D263; src/queue-hold.ts send): under the session lock and its send gates
 * (SendRefused: a "!" command, a spend limit), all in their order or the one `key`. The count; "gone"; "full".
 */
export async function sendHeld(agent: Agent, conv: any, key?: string): Promise<number | "gone" | "full"> {
  return withSessionLock(String(conv.id), async () => {
    checkSendGates(String(conv.id));
    return agent.held.send(conv, key);
  });
}
/**
 * Whether a queued (or held, Stage 5.0d) input can come back to the composer, and what comes (editQueued's rule): only a
 * plain or attachment message (no other entry kind), only this session's uploads, and not words the display masks.
 */
export function queuedEdit(content: unknown, entry: any, convId: string): EditedQueued | "not_editable" | "masked" {
  const kind = entry?.kind;
  if (kind !== undefined && kind !== ATTACH_ENTRY_KIND) return "not_editable";
  const item: any = userItem(content, entry);
  const text = String(item.command?.typed ?? item.text ?? "");
  const atts = (Array.isArray(item.attachments) ? item.attachments : []) as any[];
  if (atts.some((a) => !a.name || (a.owner !== undefined && a.owner !== convId))) return "not_editable";
  if (maskAll(text) !== text) return "masked";
  return { text, attachments: atts.map((a) => ({ name: a.name, display: a.display || a.name, size: a.size, mime: a.mime, image: a.image === true })) };
}
