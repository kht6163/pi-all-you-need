/**
 * Scheduled messages (Stage 2.5k): a message to the agent that goes out later, or on repeat (`/schedule in 30m check
 * the build`, `/schedule every weekday 8:00 summarize the open issues`; when.ts reads the time). Each schedule is a
 * durable pi-durable task (background, owned by its session) that sleeps until its time, sends its message as the
 * session's next message (queued as a follow-up while the session works), and for a repeat goes back to sleep. A server
 * restart while it sleeps continues the sleep; one after its time sends at once. Each sending has its own request id
 * (`schedule:<task>-<runs>`), so a restart in the middle of one never sends it twice.
 *
 * The schedules live in the session's ScheduleDoc (fork: "initial", so a fork starts with none). agent.ts installs the
 * task (createScheduleTask) and adds / cancels / lists them; server.ts has the routes. Adapted from pi-pocket (MIT)
 * src/server/schedules.ts and extensions/schedules.ts: the phases, the request ids, the limits and the guide are taken
 * over; collaboration (by, requestedBy), PiP, spend limits, the extension switch and the agent's own schedule tool are
 * left out. The wait phase looks at its schedule again every tickMs (a cancel or a delete ends it even without the
 * abort, and a clock that jumps, as after a suspend or in tests, is noticed).
 *
 * (Stage 4.9m, D257; after pi-pocket (MIT) 0.28.1 #307 a58fde47, 9983ea0f) A repeat whose last message still waits in
 * the session's queue skips its turn instead of queueing one more: skipped counts up (it is never reset), the turn's
 * time moves on, and the transcript gets a display-only line (SCHEDULE_ENTRY_KIND event "skipped"; agent.ts folds a
 * run of them into one). Whether one waits is read from the queue itself (pi.inbox, an item whose entry marks this
 * schedule), not from the last turn's request id as pi-pocket does: a queued message moved by an Interrupt
 * (queue-move.ts) goes in again under another request id and must still count.
 *
 * (Stage 4.9n, D258; after pi-pocket (MIT) 0.29.0 #324 64b30ca8, 5b1478d1, f23f6240) A repeat with a time window
 * (when.ts RepeatWindow) runs only inside it. One that comes due late past its window's end (the server was down, a "!"
 * command held the send) does not go: it moves on to its next run in a window, with a log line only (no chat note).
 * The commit that sends checks the window once more (sendMessage's `scheduled.due`; ScheduleLate rolls it back).
 */
import { defineDoc, defineTask, InboxDoc, type TaskRuntime } from "@earendil-works/pi-durable";
import { describeRepeat, knownZone, nextRepeat, outsideWindow, parseWhen, WhenError, type Repeat } from "./when.ts";
import { maskAll, maskExec } from "./mask.ts";

/** How a scheduled message starts, so the agent (and the transcript) know it was set up earlier. */
export const SCHEDULED_PREFIX = "[scheduled] ";
/** Schedules a session may have at once (pi-pocket's MAX_SCHEDULES). */
export const MAX_SCHEDULES = 50;
/** Longest scheduled message (pi-pocket's MAX_TEXT). */
export const MAX_SCHEDULE_TEXT = 4000;
/** How often a sleeping schedule looks at itself again (a cancel, a delete, a clock jump). */
export const SCHEDULE_TICK_MS = 60_000;
/**
 * The transcript entry of a scheduled message that could not be sent (event "failed"), or of a repeat's skipped turn
 * (event "skipped", Stage 4.9m): agent.ts registers its entry view (a note; consecutive skips of one schedule: one).
 */
export const SCHEDULE_ENTRY_KIND = "piayn.schedule";
/** The schedules prompt section (pi-pocket's GUIDE): present once the session has had a schedule. */
export const SCHEDULE_GUIDE = `Messages that start with "${SCHEDULED_PREFIX.trim()}" were set up earlier by the user and arrive at their time. Nobody may be watching when one arrives: do the work, then end with a short summary that stands on its own.`;

/**
 * One schedule: its id in the session (a number as text: DELETE /schedules/<id>), the message (execution-masked, as a
 * sent message is stored), when it goes out next, its repeat, the time zone its clock times mean, when it was set up,
 * how many times it went out, and its task. skipped / skippedAt (Stage 4.9m): how many turns a repeat skipped because
 * its last message still waited, and when the last one was (absent: none).
 */
export type ScheduleItem = { id: string; text: string; next: number; every?: Repeat; zone: string; createdAt: number; runs: number; taskId: number; skipped?: number; skippedAt?: number };
/** The browser's view of it: the text display-masked, no task id. */
export type ScheduleView = { id: string; text: string; next: number; every?: Repeat; zone: string; createdAt: number; runs: number; skipped?: number; skippedAt?: number };
/** The characters of a schedule's text a skip line keeps (display-masked first). */
export const SKIP_TEXT = 60;

/** A session's schedules by id; nextId: the next one's id (above 1: the session has had schedules, so the guide is on). */
export const ScheduleDoc = defineDoc<{ items: Record<string, ScheduleItem>; nextId: number }>({
  kind: "piayn.schedules",
  version: 1,
  scope: "conversation",
  history: "latest",
  checkpointWhen: () => false,
  fork: "initial",
  initial: () => ({ items: {}, nextId: 1 }),
});

/** A schedule the server refuses (POST /schedules): {error, code, params?} with this status. */
export class ScheduleRefused extends Error {
  constructor(message: string, readonly code: string, readonly status: number, readonly params?: Record<string, unknown>) { super(message); }
}

/** What POST /schedules asks for, read and checked (scheduleRequest). */
export type ScheduleRequest = { next: number; every?: Repeat; zone: string; text: string };
/**
 * POST /schedules' body {when, text?, zone?}: `when` starts with the time (when.ts), followed by the message unless
 * `text` is given. `zone`: the browser's time zone (default: the server's). Refused: bad_schedule (not text), bad_zone,
 * a WhenError's code (400, its params), schedule_text_required (no message), text_too_long (413, params.max).
 */
export function scheduleRequest(body: any, now: number, serverZone = Intl.DateTimeFormat().resolvedOptions().timeZone): ScheduleRequest {
  if (typeof body?.when !== "string" || !body.when.trim() || body.when.length > MAX_SCHEDULE_TEXT + 200) throw new ScheduleRefused("say when, then the message: in 30m check the build", "bad_schedule", 400);
  if (body.text !== undefined && typeof body.text !== "string") throw new ScheduleRefused("text must be text", "bad_schedule", 400);
  if (body.zone !== undefined && (typeof body.zone !== "string" || body.zone.length > 100 || !knownZone(body.zone))) throw new ScheduleRefused("unknown time zone", "bad_zone", 400);
  const zone = body.zone ?? serverZone;
  let parsed: ReturnType<typeof parseWhen>;
  try { parsed = parseWhen(body.when, now, zone); } catch (e) {
    if (e instanceof WhenError) throw new ScheduleRefused(e.message, e.code, 400, e.params);
    throw e;
  }
  if (body.text !== undefined && parsed.rest !== "") throw new ScheduleRefused(`"${maskAll(parsed.rest).slice(0, 200)}" is not part of a time`, "bad_when", 400);
  const text = (body.text ?? parsed.rest).trim();
  if (text === "") throw new ScheduleRefused("say what the agent should get, after when", "schedule_text_required", 400);
  if (text.length > MAX_SCHEDULE_TEXT) throw new ScheduleRefused(`scheduled messages are limited to ${MAX_SCHEDULE_TEXT} characters`, "text_too_long", 413, { max: MAX_SCHEDULE_TEXT });
  return { next: parsed.next, ...(parsed.every ? { every: parsed.every } : {}), zone, text };
}

/** The browser's view of a session's schedules (soonest first), from the stored doc: {schedules} while there are some. */
export function schedulesField(doc: any): { schedules?: ScheduleView[] } {
  const items: ScheduleItem[] = Object.values(doc?.items ?? {});
  if (!items.length) return {};
  return { schedules: items.sort((a, b) => a.next - b.next || Number(a.id) - Number(b.id)).map((s) => ({ id: String(s.id), text: maskAll(String(s.text ?? "")), next: Number(s.next) || 0, ...(s.every ? { every: s.every } : {}), zone: String(s.zone ?? ""), createdAt: Number(s.createdAt) || 0, runs: Number(s.runs) || 0, ...skipField(s) })) };
}
/** A schedule's skips for the browser: {skipped, skippedAt} once it skipped a turn (Stage 4.9m). */
const skipField = (s: any): { skipped?: number; skippedAt?: number } => Number.isSafeInteger(s?.skipped) && s.skipped > 0 ? { skipped: s.skipped, ...(Number(s.skippedAt) > 0 ? { skippedAt: Number(s.skippedAt) } : {}) } : {};
/** Whether a queued (pi.inbox) item is a message of schedule `id` (its entry marks it: sendMessage's `scheduled`). */
export const waitsFor = (id: string) => (it: any) => it?.mode !== "write" && it?.entry?.data?.scheduled !== undefined && String(it.entry.data.scheduled.id) === id;

/** A schedule in words for the server's log: "every 2 hours" / "once" (never its text). */
export const scheduleKind = (s: Pick<ScheduleItem, "every">) => s.every ? describeRepeat(s.every) : "once";

/** The model's text of a scheduled message: the prefix, then the message (exec-masked again: it is stored that way already). */
export const scheduledContent = (text: string) => `${SCHEDULED_PREFIX}${maskExec(text)}`;

/** A failed sending's note (SCHEDULE_ENTRY_KIND, event "failed"): what the transcript says. */
export function scheduleNoteText(code: string): string {
  return `A scheduled message could not be sent (${code}).`;
}
/** A repeat's skip line (event "skipped", `count` of them in a row folded): what the transcript says. */
export function scheduleSkipText(text: string, count: number): string {
  return `The scheduled message "${text}" was skipped ${count === 1 ? "once" : `${count} times`}: its last one still waits in the queue.`;
}

/**
 * What a sending did: "sent" (admitted, or found admitted with the same request id), "gone" (the session was deleted:
 * the schedule ends), "late" (Stage 4.9n: its window shut before the commit that sends; it moves on to the next run,
 * runs as it was), {failed: code} (refused: the schedule moves on, a note says so).
 */
export type SendOutcome = "sent" | "gone" | "late" | { failed: string };
/**
 * (Stage 4.9n, D258; after pi-pocket (MIT) f23f6240) Thrown in the commit that would send a windowed repeat's message
 * once its window is shut (sendMessage's `scheduled.due`): the commit rolls back, nothing is admitted.
 */
export class ScheduleLate extends Error {}
export type ScheduleTaskDeps = {
  /** Send the schedule's message into its session (agent.ts: sendMessage as a follow-up). */
  send: (conversationId: string, item: ScheduleItem, requestId: string, signal?: AbortSignal) => Promise<SendOutcome>;
  /** A schedule changed (sent, moved on, ended): the server pushes the session's new state. */
  onChange?: (conversationId: string) => void;
  /** A repeat skipped its turn (Stage 4.9m): the server logs it (never the text). */
  onSkip?: (conversationId: string, item: ScheduleItem) => void;
  /** A windowed repeat came due late past its window's end and waits for the next run (Stage 4.9n): the server logs it. */
  onLate?: (conversationId: string, item: ScheduleItem) => void;
  /** How often a sleeping schedule looks again (default SCHEDULE_TICK_MS). */
  tickMs?: number;
};

type Input = { scheduleId: string };
type State = { phase: "wait" } | { phase: "send" };
type Runtime = TaskRuntime<Input, State, null, object>;
const finished = { status: "terminal", outcome: { status: "completed", result: null } } as const;

/** The schedule as stored now; undefined once it was cancelled (or its session deleted). */
async function stored(runtime: Runtime, id: string, context: any): Promise<ScheduleItem | undefined> {
  return ((await runtime.snapshot(ScheduleDoc, runtime.conversationId, context)) as any)?.items?.[id];
}

/** The durable task behind every schedule (pi-pocket's pocket.schedule): wait until its time, send, repeat or end. */
export function createScheduleTask(deps: ScheduleTaskDeps) {
  const tick = deps.tickMs ?? SCHEDULE_TICK_MS;
  const changed = (runtime: Runtime) => { try { deps.onChange?.(String(runtime.conversationId)); } catch {} };
  return defineTask<Input, State, null>({
    name: "piayn.schedule",
    version: 1,
    initial: () => ({ phase: "wait" }),
    phases: {
      // ends asleep (pi-durable 1.4's durable sleep: no invocation held, kept across a restart) until its time or a tick
      wait: async (task, runtime, context) => {
        const item = await stored(runtime, task.input.scheduleId, context);
        if (item === undefined) return runtime.commit(() => finished, context);
        if (runtime.now() >= item.next) return runtime.commit(() => ({ status: "running", checkpoint: { phase: "send" } }), context);
        return runtime.sleepUntil(Math.min(item.next, runtime.now() + tick), { phase: "wait" }, context);
      },
      send: async (task, runtime, context) => {
        const id = task.input.scheduleId;
        const item = await stored(runtime, id, context);
        if (item === undefined) return runtime.commit(() => finished, context);
        const requestId = `schedule:${item.taskId}-${item.runs}`;
        // A repeat decides in one commit whether this turn goes (in this order): (1) its own request is in already (a
        // rerun after a crash between the send and the commit below): it counts as sent, so it goes on to that commit
        // (were the late check first, the next window's send would reuse this request id and be swallowed as a retry);
        // (2) (Stage 4.9n, D258) due in its window but late past its end (the server was down, a "!" command held it):
        // no send, the next run in a window, a log line only; (3) (Stage 4.9m, D257) its last message still waits in the
        // queue (any request id: also one an Interrupt moved): this turn is skipped
        if (item.every !== undefined) {
          let skip: ScheduleItem | undefined, late: ScheduleItem | undefined, ended = false;
          await runtime.commit(async (tx) => {
            const doc = await tx.doc(ScheduleDoc, runtime.conversationId);
            const own = await tx.submissionByRequest(runtime.conversationId, requestId);
            const inbox = await tx.doc(InboxDoc, runtime.conversationId);
            const cur = doc.items[id];
            if (cur === undefined) { ended = true; return finished; }
            if (own !== undefined || cur.every === undefined) return undefined;
            const now = runtime.now();
            if (outsideWindow(cur.every as Repeat, now, cur.zone)) {
              cur.next = nextRepeat(cur.every as Repeat, now, cur.zone);
              late = JSON.parse(JSON.stringify(cur)) as ScheduleItem;
              return { status: "running", checkpoint: { phase: "wait" } };
            }
            if (!(cur.runs > 0) || !inbox.items.some(waitsFor(id))) return undefined;
            cur.skipped = (Number(cur.skipped) || 0) + 1;
            cur.skippedAt = now;
            cur.next = nextRepeat(cur.every as Repeat, now, cur.zone);
            await tx.appendEntry(runtime.conversationId, { kind: SCHEDULE_ENTRY_KIND, data: { event: "skipped", id, text: maskAll(String(cur.text ?? "")).slice(0, SKIP_TEXT), at: now } });
            skip = JSON.parse(JSON.stringify(cur)) as ScheduleItem;
            return { status: "running", checkpoint: { phase: "wait" } };
          }, context);
          if (ended) return;
          if (skip !== undefined || late !== undefined) {
            try { if (skip) deps.onSkip?.(String(runtime.conversationId), skip); else deps.onLate?.(String(runtime.conversationId), late!); } catch {}
            changed(runtime);
            return;
          }
        }
        let outcome: SendOutcome;
        try { outcome = await deps.send(String(runtime.conversationId), item, requestId, (context as any)?.abortSignal); } catch (e) {
          // the harness closes (or the task is aborted): left as it is, the phase runs again after the restart (same request id)
          if ((context as any)?.abortSignal?.aborted) throw e;
          runtime.report(e);
          outcome = { failed: "send_failed" };
        }
        await runtime.commit(async (tx) => {
          const doc = await tx.doc(ScheduleDoc, runtime.conversationId);
          const cur = doc.items[id];
          if (cur === undefined) return finished;
          if (outcome === "gone" || cur.every === undefined) { delete doc.items[id]; return finished; }
          // (Stage 4.9n) "late": the commit that sends found it past its window's end (rolled back): the next window, same runs
          if (outcome !== "late") cur.runs += 1;
          cur.next = nextRepeat(cur.every as Repeat, runtime.now(), cur.zone);
          return { status: "running", checkpoint: { phase: "wait" } };
        }, context);
        changed(runtime);
      },
    },
    abort: async (task, runtime, context) => {
      await runtime.commit(async (tx) => {
        delete (await tx.doc(ScheduleDoc, runtime.conversationId)).items[task.input.scheduleId];
        return { status: "terminal", outcome: { status: "aborted" } };
      }, context);
      changed(runtime);
    },
  });
}
export type ScheduleTask = ReturnType<typeof createScheduleTask>;
