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
 * left out. (Stage 6.1g, D341) The wait phase sleeps until the schedule's time, tickMs at most (SCHEDULE_TICK_MS, 15
 * minutes: before, a minute), and a paused one until a ScheduleChanged signal only (below).
 *
 * (Stage 4.9m, D257; after pi-pocket (MIT) 0.28.1 #307 a58fde47, 9983ea0f) A repeat whose last message still waits in
 * the session's queue skips its turn instead of queueing one more: skipped counts up (it is never reset), the turn's
 * time moves on, and the transcript gets a display-only line (SCHEDULE_ENTRY_KIND event "skipped"; agent.ts folds a
 * run of them into one). Whether one waits is read from the queue itself (pi.inbox, an item whose entry marks this
 * schedule), not from the last turn's request id as pi-pocket does: a queued message moved by an Interrupt
 * (queue-move.ts) goes in again under another request id and must still count. (Stage 5.1b) One a person's
 * Stop held (Stage 5.0d, held.ts) counts too; the line and the log then say it is held, not queued (the
 * entry's `held: true`; agent.ts's note code schedule_skipped_held).
 *
 * (Stage 4.9n, D258; after pi-pocket (MIT) 0.29.0 #324 64b30ca8, 5b1478d1, f23f6240) A repeat with a time window
 * (when.ts RepeatWindow) runs only inside it. One that comes due late past its window's end (the server was down, a "!"
 * command held the send) does not go: it moves on to its next run in a window, with a log line only (no chat note).
 * The commit that sends checks the window once more (sendMessage's `scheduled.check`; ScheduleLate rolls it back).
 *
 * (Stage 5.0l, D268; after pi-pocket (MIT) 297bfa2a, 3ba2feaa, 38e83028, 2cca5517, 7546264c) A schedule is edited in
 * place (text, time, repeat, window: updateSchedule, its `revision` counts the edits) and paused or resumed
 * (pauseSchedule, `paused` = when). Both hand the schedule to a new task in the commit that changes it (handOff: the
 * item's taskId is the new task's), and the old task is aborted after that commit. Every phase and the abort act only
 * on a schedule that is their own (owned): the old one, aborted or not (a crash between the commit and the abort),
 * finds it someone else's and ends without sending or removing it. The commit that sends checks it once more
 * (scheduleCheck: still its own, not paused, its window open), so an edit between the read and the send never lets the
 * old text out. One sent just before an edit (its request admitted, the schedule not yet moved on): a repeat moves on
 * in the edit's commit (runs + 1, its next run), a one-time one is gone (409 no_such_schedule). A paused one's task
 * sends nothing. Cancel reads and removes in one commit, then aborts the task it had.
 *
 * (Stage 6.1g, D341; pi-durable 1.6 signals) How a task sleeps: until the schedule's time, but SCHEDULE_TICK_MS at most
 * (the safety net: a change that reaches no task is seen at the next look, later but never wrong; a clock that jumps is
 * noticed by src/durable-wake.ts's steps), on no signal: a sleep that ends at its time marks the signal keys it listed
 * expired in the task's memos, one more per sleep for as long as the task lives (a repeat lives for months). A paused
 * one sleeps on a ScheduleChanged key only (a fresh one each time: a key serves one wait), with no time: no look and
 * no commit while paused (before, one every minute). Every commit that takes a schedule from its task wakes it there
 * if it sleeps on that signal (wakeScheduleTasks: handOff for an edit, a pause and a resume, cancelSchedule, and
 * clearSchedules for a deleted session), and the old task is aborted after the commit as before (a deleted session's
 * by openAgent's delete hook, endScheduleTasks): a crash between the commit and the abort leaves no paused task asleep
 * for good, and one sleeping until its time ends there. The wait phase decides in one commit, so a change commits either
 * before it (the schedule is no longer its own: it ends) or after it (it finds the task asleep on its key). The task's
 * name, version, checkpoints and phases are as they were: a task of the old code sleeping until its tick wakes then and
 * goes on this way. pi-durable before 1.6 reads a sleep with no time as due: there the paused task only looks again.
 *
 * (Stage 6.0p, D335; after pi-pocket (MIT) 0.30.0 #342 0352a97d, R1-E1 a0f2e896, R1-E2 65e1a5b6) A repeat set to compact
 * first (`compactBefore`) summarizes everything before the message it sent last (`last`, its request id) before its next
 * sending, so each run starts on its last run and what was said since, not on all the runs before it. The cut is exact:
 * the session's own keepRecentTokens (and its model's, which beats it) is set to the estimate of that message and all
 * after it (agent.ts's `cut`) for the compaction (the new phase `compact`), then given back. A first sending, a busy
 * session (a run, a queued message, a compaction, a "!" command), another schedule of the session compacting (its
 * `compacting` mark: two cuts at once would take each other's for the session's own settings), or a failed compaction
 * sends without it; a throw while it waits, an abort, and a fork made meanwhile (fork.ts) keep the session's own
 * settings. The task's name, version and its other phases are as they were.
 */
import { randomUUID } from "node:crypto";
import { AgentDoc, configure, defineDoc, defineSignal, defineTask, InboxDoc, type CompactionSettings, type TaskRuntime } from "@earendil-works/pi-durable";
import { str } from "@earendil-works/pi-schema";
import { checkMoment, checkRepeat, describeRepeat, knownZone, nextRepeat, outsideWindow, parseWhen, WhenError, type Repeat } from "./when.ts";
import { errLine, maskAll, maskClip, maskExec } from "./mask.ts";
import { HeldDoc } from "./held.ts";
import { isJsonObject, Refusal, refuse } from "./refusal.ts";
import { terminal as finished } from "./durable-wait.ts";
import { checkSendable, context, SessionGone, SessionMeta, withSessionLock } from "./session-base.ts"; // a session's schedules (Stage 9.0d, D440: moved from src/agent.ts)
import type { Agent } from "./agent.ts"; // a session's schedules (Stage 9.0d, D440: moved from src/agent.ts)

/** How a scheduled message starts, so the agent (and the transcript) know it was set up earlier. */
export const SCHEDULED_PREFIX = "[scheduled] ";
/** Schedules a session may have at once (pi-pocket's MAX_SCHEDULES). */
export const MAX_SCHEDULES = 50;
/** Longest scheduled message (pi-pocket's MAX_TEXT). */
export const MAX_SCHEDULE_TEXT = 4000;
/**
 * The longest a schedule's task sleeps before it looks at its schedule again (Stage 6.1g, D341: 15 minutes, a minute
 * before): only the safety net, for a change no commit woke it for (a paused one sleeps with no time; header).
 */
export const SCHEDULE_TICK_MS = 15 * 60_000;
/**
 * (Stage 6.1g, D341) What wakes a paused schedule's task: a commit that took its schedule from it says what it did
 * ("handed-off", "cancelled", "deleted"). Its keys are fresh per sleep (the wait phase); the task reads the schedule again.
 */
export const ScheduleChanged = defineSignal({ name: "piayn.schedule-changed", version: 1, schema: str({ maxLength: 40 }) });
/** The durable task's name (TaskRecord.kind): a deleted session's live ones are found by it (endScheduleTasks). */
export const SCHEDULE_TASK = "piayn.schedule";
/**
 * The transcript entry of a scheduled message that could not be sent (event "failed"), or of a repeat's skipped turn
 * (event "skipped", Stage 4.9m): src/transcript.ts registers its entry view (a note; consecutive skips of one schedule: one).
 */
export const SCHEDULE_ENTRY_KIND = "piayn.schedule";
/** The schedules prompt section (pi-pocket's GUIDE): present once the session has had a schedule. */
export const SCHEDULE_GUIDE = `Messages that start with "${SCHEDULED_PREFIX.trim()}" were set up earlier by the user and arrive at their time. Nobody may be watching when one arrives: do the work, then end with a short summary that stands on its own.`;

/**
 * One schedule: its id in the session (a number as text: DELETE /schedules/<id>), the message (execution-masked, as a
 * sent message is stored), when it goes out next, its repeat, the time zone its clock times mean, when it was set up,
 * how many times it went out, and its task. skipped / skippedAt (Stage 4.9m): how many turns a repeat skipped because
 * its last message still waited, and when the last one was (absent: none). paused (Stage 5.0l): when a person paused
 * it (absent: it runs); revision: how many times it was edited (absent: never). (Stage 6.0p, D335) compactBefore: a
 * repeat compacts before each sending; last: the request id of its last sending (the cut's message); compacting: set while
 * it compacts, with the session's own settings that come back (`restore`, null for none; fork.ts reads it).
 */
export type ScheduleItem = { id: string; text: string; next: number; every?: Repeat; zone: string; createdAt: number; runs: number; taskId: number; skipped?: number; skippedAt?: number; paused?: number; revision?: number; compactBefore?: true; last?: string; compacting?: { restore: CompactionSettings | null } };
/** The browser's view of it: the text display-masked, no task id. */
export type ScheduleView = { id: string; text: string; next: number; every?: Repeat; zone: string; createdAt: number; runs: number; skipped?: number; skippedAt?: number; paused?: number; revision?: number; compactBefore?: true };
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
export class ScheduleRefused extends Refusal {
  static override mask = "none" as const;
}

/** What POST /schedules asks for, read and checked (scheduleRequest). compactBefore (Stage 6.0p): a repeat's only. */
export type ScheduleRequest = { next: number; every?: Repeat; zone: string; text: string; compactBefore?: boolean };
/** (Stage 6.0p) `compactBefore` as a body gives it: true, false or absent (anything else: 400 bad_schedule). */
function compactOf(body: any): { compactBefore?: boolean } {
  if (body?.compactBefore === undefined) return {};
  if (typeof body.compactBefore !== "boolean") throw refuse(ScheduleRefused, "bad_schedule", "compactBefore must be true or false", { status: 400 });
  return { compactBefore: body.compactBefore };
}
/** A WhenError as the refusal the routes answer with (400, its code and params). */
function whenRefused<T>(f: () => T): T {
  try { return f(); } catch (e) {
    if (e instanceof WhenError) throw refuse(ScheduleRefused, e.code, e.message, { status: 400, params: e.params });
    throw e;
  }
}
const zoneOf = (body: any): string | undefined => {
  if (body.zone !== undefined && (typeof body.zone !== "string" || body.zone.length > 100 || !knownZone(body.zone))) throw refuse(ScheduleRefused, "bad_zone", "unknown time zone", { status: 400 });
  return body.zone;
};
/** A schedule's message checked: text, not empty (schedule_text_required), at most MAX_SCHEDULE_TEXT (413 text_too_long). */
function textOf(given: unknown): string {
  if (typeof given !== "string") throw refuse(ScheduleRefused, "bad_schedule", "text must be text", { status: 400 });
  const text = given.trim();
  if (text === "") throw refuse(ScheduleRefused, "schedule_text_required", "say what the agent should get, after when", { status: 400 });
  if (text.length > MAX_SCHEDULE_TEXT) throw refuse(ScheduleRefused, "text_too_long", `scheduled messages are limited to ${MAX_SCHEDULE_TEXT} characters`, { status: 413, params: { max: MAX_SCHEDULE_TEXT } });
  return text;
}
/** A time given as data (Stage 5.0l): {next?, every?} with `every` checked (when.ts checkRepeat); `next` a number when given. */
export type ScheduleTimeData = { next?: number; every?: Repeat };
function timeData(body: any): ScheduleTimeData {
  if (body.next !== undefined && (typeof body.next !== "number" || !Number.isFinite(body.next))) throw refuse(ScheduleRefused, "bad_when", "next must be a moment (ms)", { status: 400 });
  const every = body.every === undefined ? undefined : whenRefused(() => checkRepeat(body.every));
  if (every === undefined && body.next === undefined) throw refuse(ScheduleRefused, "bad_when", "say when", { status: 400 });
  return { ...(body.next !== undefined ? { next: body.next } : {}), ...(every ? { every } : {}) };
}
/**
 * (Stage 5.0l; after pi-pocket (MIT) 297bfa2a #timeOf) When a time given as data goes out first: `next` for one that goes
 * out once (checkMoment), or for a repeat every so many minutes without a window when given; else the repeat's next
 * run after `now`. Refused as the words are (400 with when.ts's codes).
 */
export function timeOfData(at: ScheduleTimeData, now: number, zone: string): { next: number; every?: Repeat } {
  return whenRefused(() => {
    if (at.every === undefined) return { next: checkMoment(at.next, now, zone) };
    const next = at.next !== undefined && "minutes" in at.every && at.every.window === undefined ? checkMoment(at.next, now, zone) : nextRepeat(at.every, now, zone);
    return { next, every: at.every };
  });
}
/**
 * POST /schedules' body {when, text?, zone?}: `when` starts with the time (when.ts), followed by the message unless
 * `text` is given. `zone`: the browser's time zone (default: the server's). Or (Stage 5.0l) the time as data instead of
 * `when`: {text, next?, every?, zone?} (timeOfData). Refused: bad_schedule (not text), bad_zone, a WhenError's code (400,
 * its params), schedule_text_required (no message), text_too_long (413, params.max). (Stage 6.0p) compactBefore?: a
 * boolean (a one-time message's is not kept: it has no run before).
 */
export function scheduleRequest(body: any, now: number, serverZone = Intl.DateTimeFormat().resolvedOptions().timeZone): ScheduleRequest {
  const compact = compactOf(body);
  if (body && typeof body === "object" && body.when === undefined && (body.next !== undefined || body.every !== undefined)) {
    const zone = zoneOf(body) ?? serverZone;
    const text = textOf(body.text);
    return { ...timeOfData(timeData(body), now, zone), zone, text, ...compact };
  }
  if (typeof body?.when !== "string" || !body.when.trim() || body.when.length > MAX_SCHEDULE_TEXT + 200) throw refuse(ScheduleRefused, "bad_schedule", "say when, then the message: in 30m check the build", { status: 400 });
  if (body.text !== undefined && typeof body.text !== "string") throw refuse(ScheduleRefused, "bad_schedule", "text must be text", { status: 400 });
  const zone = zoneOf(body) ?? serverZone;
  const parsed = whenRefused(() => parseWhen(body.when, now, zone));
  if (body.text !== undefined && parsed.rest !== "") throw refuse(ScheduleRefused, "bad_when", `"${maskClip(parsed.rest, 200)}" is not part of a time`, { status: 400 });
  const text = textOf(body.text ?? parsed.rest);
  return { next: parsed.next, ...(parsed.every ? { every: parsed.every } : {}), zone, text, ...compact };
}

/**
 * (Stage 5.0l) What PUT /schedules/<id> asks for, read and checked (scheduleEdit): a new text, and/or a new time (in
 * words: `when` alone, `in 2h`, `every weekday 8:00`; or as data: next?, every?), the zone that time means (default:
 * the schedule's own), and the revision the edit was made from (another edit since: 409 schedule_changed).
 */
export type ScheduleEdit = { text?: string; time?: { when: string } | ScheduleTimeData; zone?: string; revision?: number; compactBefore?: boolean };
/** PUT /schedules/<id>'s body {text?, when? | next?, every?, zone?, revision?, compactBefore?}, checked (nothing to change: bad_schedule). */
export function scheduleEdit(body: any): ScheduleEdit {
  if (!isJsonObject(body)) throw refuse(ScheduleRefused, "bad_schedule", "a JSON object is required", { status: 400 });
  const compact = compactOf(body);
  const text = body.text === undefined ? undefined : textOf(body.text);
  if (body.revision !== undefined && !(Number.isSafeInteger(body.revision) && body.revision >= 0)) throw refuse(ScheduleRefused, "bad_schedule", "revision must be a whole number", { status: 400 });
  const zone = zoneOf(body);
  let time: ScheduleEdit["time"];
  if (body.when !== undefined) {
    if (typeof body.when !== "string" || !body.when.trim() || body.when.length > 200 || body.next !== undefined || body.every !== undefined) throw refuse(ScheduleRefused, "bad_schedule", "say when, as words (when) or as data (next, every), not both", { status: 400 });
    time = { when: body.when };
  } else if (body.next !== undefined || body.every !== undefined) time = timeData(body);
  if (text === undefined && time === undefined && compact.compactBefore === undefined) throw refuse(ScheduleRefused, "bad_schedule", "say what changes: text, or when", { status: 400 });
  return { ...(text !== undefined ? { text } : {}), ...(time ? { time } : {}), ...(zone !== undefined ? { zone } : {}), ...(body.revision !== undefined ? { revision: body.revision } : {}), ...compact };
}
/** An edit's new time in `zone` at `now`: the words (nothing may follow the time: bad_when) or the data (timeOfData). */
export function editTime(time: NonNullable<ScheduleEdit["time"]>, now: number, zone: string): { next: number; every?: Repeat } {
  if ("when" in time) {
    const parsed = whenRefused(() => parseWhen(time.when, now, zone));
    if (parsed.rest !== "") throw refuse(ScheduleRefused, "bad_when", `"${maskClip(parsed.rest, 200)}" is not part of a time`, { status: 400 });
    return { next: parsed.next, ...(parsed.every ? { every: parsed.every } : {}) };
  }
  return timeOfData(time, now, zone);
}
/** A schedule by the id someone gave: only one of its own, never an object's built-in (`__proto__`, `constructor`). */
export const ownItem = (items: Record<string, ScheduleItem>, id: string): ScheduleItem | undefined => Object.hasOwn(items, id) ? items[id] : undefined;
/** The refusal for an id the session has no schedule of (404), or one sent just now that goes out once (409). */
export const noSuchSchedule = (status = 404) => refuse(ScheduleRefused, "no_such_schedule", "no such scheduled message", { status: status });

/** A schedule's request id for its sending number `runs` by task `taskId`: one per sending, so a rerun sends once. */
export const sendingRequest = (taskId: number | string, runs: number) => `schedule:${taskId}-${runs}`;
/**
 * (Stage 5.0l, D268) Hand a schedule to a new task, in the commit that edits, pauses or resumes it: the item's taskId
 * becomes the new task's, and the old task's id is returned (the caller aborts it after the commit; until then, or for
 * ever after a crash, it finds the schedule no longer its own and ends without sending). Its current sending already in
 * (admitted, the old task not yet moved on): a repeat counts it and moves on to its next run now, a one-time one is gone
 * (409 no_such_schedule; nothing is written). `tx`: the conversation's commit; read before any write of it. (Stage
 * 6.1g, D341) The old task, paused and asleep, is woken in this commit (wakeScheduleTasks).
 */
export async function handOff(tx: any, conversationId: unknown, item: ScheduleItem, task: unknown, now: number): Promise<number> {
  const sent = await tx.submissionByRequest(conversationId, sendingRequest(item.taskId, item.runs));
  if (sent !== undefined) {
    if (item.every === undefined) throw noSuchSchedule(409);
    item.runs += 1;
    item.next = nextRepeat(item.every, now, item.zone);
  }
  const old = Number(item.taskId);
  await wakeScheduleTasks(tx, [old], "handed-off");
  item.taskId = Number(await tx.createTask(task, { scheduleId: item.id }, { ownership: { kind: "conversation" }, background: true, conversationId }));
  return old;
}
/** (Stage 6.1g, D341) A schedule task asleep on a ScheduleChanged key: [its id, the key]. */
export type ScheduleWake = readonly [number, string];
/**
 * (Stage 6.1g, D341) Of tasks `taskIds` whose schedules a commit takes from them, those asleep on ScheduleChanged (a
 * paused one): the tasks are read (a table read: before the commit's first table write). One sleeping until its time
 * lists no key and is left to the abort after the commit (or, after a crash, to its time).
 */
export async function readWakes(tx: any, taskIds: readonly unknown[]): Promise<ScheduleWake[]> {
  const records: any[] = await Promise.all(taskIds.map((id) => tx.task(Number(id))));
  const keys: ScheduleWake[] = [];
  for (const r of records) {
    if (r?.state?.status !== "sleeping" || r.abortRequested) continue;
    for (const s of Array.isArray(r.state.signals) ? r.state.signals : []) if (s?.signal === ScheduleChanged.name) keys.push([Number(r.id), String(s.key)]);
  }
  return keys;
}
/**
 * (Stage 6.1g, D341) Deliver ScheduleChanged `why` under `wakes` (readWakes): each wakes, reads its schedule again and
 * ends. Every delivery is started now, synchronously (pi-durable's tx.signal reads the task before it writes, and no
 * read may follow a table write): a commit with other signals starts them in the same turn (Promise.all of both).
 */
export const sendWakes = (tx: any, wakes: readonly ScheduleWake[], why: string): Promise<unknown> => Promise.all(wakes.map(([id, key]) => tx.signal(id, ScheduleChanged, key, why)));
/** (Stage 6.1g, D341) readWakes then sendWakes, in a commit that sends no other signal (handOff, cancelSchedule). */
export async function wakeScheduleTasks(tx: any, taskIds: readonly unknown[], why: string): Promise<void> {
  await sendWakes(tx, await readWakes(tx, taskIds), why);
}
/**
 * (Stage 6.1g, D341) A deleted session's schedules, in its delete's commit (agent.ts deleteSessionLocked): every one
 * removed; the paused ones' tasks read (readWakes), for the commit to wake (sendWakes, with its other signals): a crash
 * before the abort after it leaves none asleep for good. The rest end by endScheduleTasks after the commit, or at their
 * next look.
 */
export async function clearSchedules(tx: any, conversationId: unknown): Promise<ScheduleWake[]> {
  const sched: { items: Record<string, ScheduleItem> } = await tx.doc(ScheduleDoc, conversationId);
  const wakes = await readWakes(tx, Object.values(sched.items).map((s) => s.taskId));
  for (const k of Object.keys(sched.items)) delete sched.items[k];
  return wakes;
}
/**
 * (Stage 6.1g, D341) After session `conversationId` was deleted (openAgent's delete hook): abort its schedule tasks still
 * live (its delete's commit took every schedule from them), so one sleeping until its time ends now, not at its next
 * look. A task of the old code (none of the session's schedules points at it any more) is found by its name too.
 */
export async function endScheduleTasks(harness: any, conversationId: string, context: any): Promise<void> {
  const live = ((await harness.inspect(context))?.tasks ?? []).filter((t: any) => t?.record?.kind === SCHEDULE_TASK && String(t.record.conversationId) === conversationId && !t.record.abortRequested);
  await Promise.all(live.map((t: any) => harness.abortTask(t.record.id, context).catch(() => undefined)));
}
/**
 * (Stage 5.0l, D268) The check in the commit that sends a schedule's message (sendMessage's `scheduled.check`): "stale"
 * when it is gone, someone else's (handed off) or paused (nothing goes; ScheduleStale rolls the commit back), "late"
 * when a windowed repeat's window is shut (ScheduleLate, Stage 4.9n), else "ok". Reads through the commit's `tx`.
 */
export async function scheduleCheck(tx: any, conversationId: unknown, id: string, taskId: unknown, now: number): Promise<"ok" | "late" | "stale"> {
  const cur = ownItem((await tx.doc(ScheduleDoc, conversationId)).items, id);
  if (cur === undefined || String(cur.taskId) !== String(taskId) || cur.paused !== undefined) return "stale";
  return cur.every !== undefined && outsideWindow(cur.every as Repeat, now, cur.zone) ? "late" : "ok";
}

/** The browser's view of a session's schedules (soonest first), from the stored doc: {schedules} while there are some. */
export function schedulesField(doc: any): { schedules?: ScheduleView[] } {
  const items: ScheduleItem[] = Object.values(doc?.items ?? {});
  if (!items.length) return {};
  return { schedules: items.sort((a, b) => a.next - b.next || Number(a.id) - Number(b.id)).map((s) => ({ id: String(s.id), text: maskAll(String(s.text ?? "")), next: Number(s.next) || 0, ...(s.every ? { every: s.every } : {}), zone: String(s.zone ?? ""), createdAt: Number(s.createdAt) || 0, runs: Number(s.runs) || 0, ...skipField(s), ...editField(s), ...(s.every && s.compactBefore === true ? { compactBefore: true as const } : {}) })) };
}
/** A schedule's pause and edits for the browser (Stage 5.0l): {paused} while paused, {revision} once edited. */
const editField = (s: any): { paused?: number; revision?: number } => ({
  ...(Number(s?.paused) > 0 ? { paused: Number(s.paused) } : {}),
  ...(Number.isSafeInteger(s?.revision) && s.revision > 0 ? { revision: s.revision } : {}),
});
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
/** A repeat's skip line (event "skipped", `count` of them in a row folded): what the transcript says. `held` (Stage
 * 5.1b): its last one was held by a Stop, not queued. */
export function scheduleSkipText(text: string, count: number, held = false): string {
  return `The scheduled message "${text}" was skipped ${count === 1 ? "once" : `${count} times`}: ${held ? "its last one is held by a Stop" : "its last one still waits in the queue"}.`;
}

/**
 * What a sending did: "sent" (admitted, or found admitted with the same request id), "gone" (the session was deleted:
 * the schedule ends), "late" (Stage 4.9n: its window shut before the commit that sends; it moves on to the next run,
 * runs as it was), "stale" (Stage 5.0l: no longer this task's, or paused: nothing sent), {failed: code} (refused: the
 * schedule moves on, a note says so).
 */
export type SendOutcome = "sent" | "gone" | "late" | "stale" | { failed: string };
/**
 * (Stage 4.9n, D258; after pi-pocket (MIT) f23f6240) Thrown in the commit that would send a windowed repeat's message
 * once its window is shut (sendMessage's `scheduled.due`): the commit rolls back, nothing is admitted.
 */
export class ScheduleLate extends Error {}
/**
 * (Stage 5.0l, D268) Thrown in the commit that would send a schedule's message once it is no longer the sending task's
 * (edited, paused or cancelled meanwhile: scheduleCheck "stale"): the commit rolls back, nothing is admitted.
 */
export class ScheduleStale extends Error {}
export type ScheduleTaskDeps = {
  /**
   * Send the schedule's message into its session (agent.ts: sendMessage as a follow-up). `check`: run in the commit that
   * would admit it (sendMessage's `scheduled.check`, scheduleCheck for this task).
   */
  send: (conversationId: string, item: ScheduleItem, requestId: string, signal: AbortSignal | undefined, check: (tx: any) => Promise<"ok" | "late" | "stale">) => Promise<SendOutcome>;
  /** A schedule changed (sent, moved on, ended): the server pushes the session's new state. */
  onChange?: (conversationId: string) => void;
  /** A repeat skipped its turn (Stage 4.9m): the server logs it (never the text). */
  onSkip?: (conversationId: string, item: ScheduleItem, held: boolean) => void;
  /** A windowed repeat came due late past its window's end and waits for the next run (Stage 4.9n): the server logs it. */
  onLate?: (conversationId: string, item: ScheduleItem) => void;
  /**
   * The longest a schedule that is not paused sleeps before it looks again (default SCHEDULE_TICK_MS; tests shorten it,
   * so a harness clock they move ahead is seen at the next look).
   */
  tickMs?: number;
  /** (Stage 6.0p) The server's log (a compacting repeat's lines: ids and counts, never the text). */
  log?: (line: string) => void;
  /**
   * (Stage 6.0p, D335) Where a compacting repeat of session `conversationId` cuts before its sending, its last sending
   * being request `last` (agent.ts): "busy" (a run, a queued message, a compaction, a "!" command), "none" (that message
   * is not in the context, or nothing comes before it), or {keep: the estimated tokens of that message and all after it,
   * model: "provider/modelId" the compaction runs on (the one a send would choose, applied)}.
   */
  cut?: (conversationId: string, last: string) => Promise<{ keep: number; model: string } | "busy" | "none">;
  /** Starts the session's compaction (Conversation.compact, no focus); its task id. Throws when it cannot. */
  compact?: (conversationId: string) => Promise<number>;
  /** Waits until a compaction's summary (write submission `submissionId`) is placed. */
  placed?: (submissionId: unknown, context: any) => Promise<void>;
};

type Input = { scheduleId: string };
/**
 * (Stage 6.0p) `compact`: compacting before a sending, with the session's own compaction settings as they were before
 * (`restore`, null for none) and, once started, the compaction's task. `send` after it: `compacted`, so not again.
 */
type State = { phase: "wait" } | { phase: "send"; compacted?: true } | { phase: "compact"; restore: CompactionSettings | null; compaction?: number };
type Runtime = TaskRuntime<Input, State, null, object>;

/** Whether `runtime`'s task is the one that sends `item` now (Stage 5.0l: an edit or a pause hands it to a new task). */
const owned = (item: ScheduleItem | undefined, runtime: Runtime): item is ScheduleItem => item !== undefined && String(item.taskId) === String(runtime.taskId);
/** The schedule as stored now, while it is this task's; undefined once it was cancelled (or its session deleted) or handed off. */
async function stored(runtime: Runtime, id: string, context: any): Promise<ScheduleItem | undefined> {
  const items = ((await runtime.snapshot(ScheduleDoc, runtime.conversationId, context)) as any)?.items;
  const item = items ? ownItem(items, id) : undefined;
  return owned(item, runtime) ? item : undefined;
}

/** A deep copy of the session's compaction settings in a commit (AgentDoc.compaction; null for none). */
const settingsCopy = (s: unknown): CompactionSettings | null => (s === undefined || s === null ? null : JSON.parse(JSON.stringify(s)));
/** The cut: the session's own settings with keepRecentTokens `keep`, for `model` too (a model's value beats the general one). */
export function cutSettings(own: CompactionSettings | null, keep: number, model: string): CompactionSettings {
  const per: any = own?.modelOverrides ?? {};
  return { ...own, keepRecentTokens: keep, modelOverrides: { ...per, [model]: { ...(Object.hasOwn(per, model) ? per[model] : {}), keepRecentTokens: keep } } };
}

/** The durable task behind every schedule (pi-pocket's pocket.schedule): wait until its time, send, repeat or end. */
export function createScheduleTask(deps: ScheduleTaskDeps) {
  const tick = deps.tickMs ?? SCHEDULE_TICK_MS;
  const changed = (runtime: Runtime) => { try { deps.onChange?.(String(runtime.conversationId)); } catch {} };
  const log = (line: string) => { try { deps.log?.(line); } catch {} };
  /**
   * (Stage 6.0p, D335) Before a compacting repeat's sending (pi-pocket's #startCompaction): the cut set and the phase
   * moved on to compact in one commit, the session's own settings kept in the checkpoint and the mark. Whether it moved
   * on; not when the session is busy, nothing comes before its last message, another schedule of it compacts, or the
   * schedule is no longer this task's (the send that follows finds that).
   */
  const startCompaction = async (item: ScheduleItem, runtime: Runtime, context: any): Promise<boolean> => {
    const cid = String(runtime.conversationId), id = item.id;
    const last = item.last ?? sendingRequest(item.taskId, item.runs - 1);
    let cut: Awaited<ReturnType<NonNullable<ScheduleTaskDeps["cut"]>>>;
    try { cut = await deps.cut!(cid, last); } catch (e) {
      if (runtime.signal?.aborted) throw e;
      log(`session ${cid} scheduled message ${id} sends without compacting first: ${errLine(e)}`);
      return false;
    }
    if (cut === "busy") log(`session ${cid} scheduled message ${id} sends without compacting first: the session is busy`);
    if (typeof cut === "string") return false;
    let moved = false, other = false;
    await runtime.commit(async (tx) => {
      const items = (await tx.doc(ScheduleDoc, runtime.conversationId)).items;
      const cur = ownItem(items, id);
      if (!owned(cur, runtime) || cur.paused !== undefined) return undefined;
      // (R1-E1) another schedule of this session compacts now: its cut is in the settings, not the session's own
      if (Object.values(items).some((x) => x?.compacting !== undefined)) { other = true; return undefined; }
      const restore = settingsCopy((await tx.doc(AgentDoc, runtime.conversationId)).compaction);
      cur.compacting = { restore };
      await configure(tx, runtime.conversationId, { compaction: cutSettings(restore, cut.keep, cut.model) });
      moved = true;
      return { status: "running", checkpoint: { phase: "compact", restore } };
    }, context);
    if (other) log(`session ${cid} scheduled message ${id} sends without compacting first: another scheduled message of the session compacts`);
    if (moved) log(`session ${cid} scheduled message ${id} compacts first (${cut.keep} tokens kept)`);
    return moved;
  };
  return defineTask<Input, State, null>({
    name: SCHEDULE_TASK,
    version: 1,
    initial: () => ({ phase: "wait" }),
    phases: {
      // ends asleep (pi-durable 1.4's durable sleep: no invocation held, kept across a restart) until its time or a tick;
      // (Stage 6.1g, D341) decided in one commit: a change commits before it (not its own: it ends) or after it (finds it
      // asleep on its key). Woken early (a signal, a look) it only decides again
      wait: async (task, runtime, context) => {
        await runtime.commit(async (tx) => {
          const cur = ownItem((await tx.doc(ScheduleDoc, runtime.conversationId)).items, task.input.scheduleId);
          if (!owned(cur, runtime)) return finished;
          // (Stage 5.0l) paused: nothing goes; a resume, an edit, a cancel or the session's delete takes it from this task
          // and wakes it (ScheduleChanged), so it sleeps with no time: no look, no commit while paused
          if (cur.paused !== undefined) return { status: "sleeping", checkpoint: { phase: "wait" }, signals: [ScheduleChanged.key(randomUUID())] };
          const now = runtime.now();
          if (now >= cur.next) return { status: "running", checkpoint: { phase: "send" } };
          // until its time, a tick at most (the safety net), on no signal (one per sleep would pile up in its memos)
          return { status: "sleeping", checkpoint: { phase: "wait" }, until: Math.min(cur.next, now + tick) };
        }, context);
      },
      send: async (task, runtime, context) => {
        const id = task.input.scheduleId;
        const item = await stored(runtime, id, context);
        if (item === undefined) return runtime.commit(() => finished, context);
        if (item.paused !== undefined) return runtime.commit(() => ({ status: "running", checkpoint: { phase: "wait" } }), context);
        const requestId = sendingRequest(item.taskId, item.runs);
        // (Stage 6.0p) compacted before this sending already (or its own request is in: a rerun after a crash)
        let compacted = (task.state.checkpoint as Extract<State, { phase: "send" }>).compacted === true;
        // A repeat decides in one commit whether this turn goes (in this order): (1) its own request is in already (a
        // rerun after a crash between the send and the commit below): it counts as sent, so it goes on to that commit
        // (were the late check first, the next window's send would reuse this request id and be swallowed as a retry);
        // (2) (Stage 4.9n, D258) due in its window but late past its end (the server was down, a "!" command held it):
        // no send, the next run in a window, a log line only; (3) (Stage 4.9m, D257) its last message still waits in the
        // queue (any request id: also one an Interrupt moved) or held by a Stop (Stage 5.0d): this turn is skipped
        if (item.every !== undefined) {
          let skip: ScheduleItem | undefined, late: ScheduleItem | undefined, ended = false, skipHeld = false;
          await runtime.commit(async (tx) => {
            const doc = await tx.doc(ScheduleDoc, runtime.conversationId);
            const own = await tx.submissionByRequest(runtime.conversationId, requestId);
            const inbox = await tx.doc(InboxDoc, runtime.conversationId);
            const held = await tx.doc(HeldDoc, runtime.conversationId); // (Stage 5.0d: a Stop held it: it still waits)
            const cur = ownItem(doc.items, id);
            if (!owned(cur, runtime)) { ended = true; return finished; }
            if (cur.paused !== undefined) { ended = true; return { status: "running", checkpoint: { phase: "wait" } }; }
            if (own !== undefined) compacted = true;
            if (own !== undefined || cur.every === undefined) return undefined;
            const now = runtime.now();
            if (outsideWindow(cur.every as Repeat, now, cur.zone)) {
              cur.next = nextRepeat(cur.every as Repeat, now, cur.zone);
              late = JSON.parse(JSON.stringify(cur)) as ScheduleItem;
              return { status: "running", checkpoint: { phase: "wait" } };
            }
            if (!(cur.runs > 0)) return undefined;
            // (Stage 5.1b) held only when the queue has none: the line says why (held by a Stop, or queued)
            const queued = inbox.items.some(waitsFor(id));
            if (!queued && !held.items.some(waitsFor(id))) return undefined;
            skipHeld = !queued;
            cur.skipped = (Number(cur.skipped) || 0) + 1;
            cur.skippedAt = now;
            cur.next = nextRepeat(cur.every as Repeat, now, cur.zone);
            await tx.appendEntry(runtime.conversationId, { kind: SCHEDULE_ENTRY_KIND, data: { event: "skipped", id, text: maskClip(String(cur.text ?? ""), SKIP_TEXT), ...(skipHeld ? { held: true } : {}), at: now } });
            skip = JSON.parse(JSON.stringify(cur)) as ScheduleItem;
            return { status: "running", checkpoint: { phase: "wait" } };
          }, context);
          if (ended) return;
          if (skip !== undefined || late !== undefined) {
            try { if (skip) deps.onSkip?.(String(runtime.conversationId), skip, skipHeld); else deps.onLate?.(String(runtime.conversationId), late!); } catch {}
            changed(runtime);
            return;
          }
          // (Stage 6.0p, D335) a repeat set to compact first, not its first sending: the cut, then the compact phase
          if (!compacted && item.compactBefore === true && item.runs > 0 && deps.cut && deps.compact && await startCompaction(item, runtime, context)) return;
        }
        let outcome: SendOutcome;
        const check = (tx: any) => scheduleCheck(tx, runtime.conversationId, id, runtime.taskId, runtime.now());
        try { outcome = await deps.send(String(runtime.conversationId), item, requestId, (context as any)?.abortSignal, check); } catch (e) {
          // the harness closes (or the task is aborted): left as it is, the phase runs again after the restart (same request id)
          if ((context as any)?.abortSignal?.aborted) throw e;
          runtime.report(e);
          outcome = { failed: "send_failed" };
        }
        await runtime.commit(async (tx) => {
          const doc = await tx.doc(ScheduleDoc, runtime.conversationId);
          const cur = ownItem(doc.items, id);
          // (Stage 5.0l) handed off meanwhile (an edit, a pause): the new task's now, this one ends and leaves it
          if (!owned(cur, runtime)) return finished;
          if (outcome === "gone") { delete doc.items[id]; return finished; }
          // "stale" while still its own: paused meanwhile; it waits (a resume hands it on)
          if (outcome === "stale") return { status: "running", checkpoint: { phase: "wait" } };
          if (cur.every === undefined) { delete doc.items[id]; return finished; }
          // (Stage 6.0p) the message a compacting repeat's next sending cuts at
          if (outcome === "sent") cur.last = requestId;
          // (Stage 4.9n) "late": the commit that sends found it past its window's end (rolled back): the next window, same runs
          if (outcome !== "late") cur.runs += 1;
          cur.next = nextRepeat(cur.every as Repeat, runtime.now(), cur.zone);
          return { status: "running", checkpoint: { phase: "wait" } };
        }, context);
        changed(runtime);
      },
      // (Stage 6.0p, D335; pi-pocket's #compact with R1-E2) compact, wait until the summary is placed, give the session its
      // own settings back, and send. A compaction that fails or finds nothing sends all the same; a wait that throws is
      // logged and does too (a stop or a restart ends the phase: the abort, or the phase again, gives them back). A
      // restart before the compaction's task is in the checkpoint starts another (it finds nothing once the first is placed).
      compact: async (task, runtime, context) => {
        const id = task.input.scheduleId, cid = String(runtime.conversationId);
        const state = task.state.checkpoint as Extract<State, { phase: "compact" }>;
        if (state.compaction === undefined) {
          let compaction: number | undefined;
          try { compaction = await deps.compact!(cid); } catch (e) {
            if (runtime.signal?.aborted) throw e;
            log(`session ${cid} scheduled message ${id} did not compact first: ${errLine(e)}`);
          }
          if (compaction !== undefined) return runtime.commit(() => ({ status: "running", checkpoint: { ...state, compaction } }), context);
        } else {
          try {
            const outcome: any = (await runtime.waitForTask(state.compaction as any, context))?.state?.outcome;
            const submissionId = outcome?.status === "completed" ? outcome.result?.submissionId : undefined;
            // the summary goes in once the session is idle: the message goes after it
            if (submissionId !== undefined) await deps.placed?.(submissionId, context);
            else if (outcome?.status !== "completed") log(`session ${cid} scheduled message ${id} did not compact first: its compaction ${String(outcome?.status ?? "ended")}`);
          } catch (e) {
            if (runtime.signal?.aborted) throw e;
            log(`session ${cid} scheduled message ${id} did not wait for its compaction: ${errLine(e)}`);
          }
        }
        await runtime.commit(async (tx) => {
          await configure(tx, runtime.conversationId, { compaction: state.restore });
          const cur = ownItem((await tx.doc(ScheduleDoc, runtime.conversationId)).items, id);
          if (cur) delete cur.compacting;
          return { status: "running", checkpoint: { phase: "send", compacted: true } };
        }, context);
      },
    },
    abort: async (task, runtime, context) => {
      await runtime.commit(async (tx) => {
        const doc = await tx.doc(ScheduleDoc, runtime.conversationId);
        // (Stage 6.0p) stopped while it compacted: the session gets its own settings back, and the mark goes
        const checkpoint = (task.state as { checkpoint?: State }).checkpoint;
        if (checkpoint?.phase === "compact") {
          await configure(tx, runtime.conversationId, { compaction: checkpoint.restore });
          const cur = ownItem(doc.items, task.input.scheduleId);
          if (cur) delete cur.compacting;
        }
        // (Stage 5.0l) handed off by an edit or a pause: the schedule is the new task's, and stays
        if (owned(ownItem(doc.items, task.input.scheduleId), runtime)) delete doc.items[task.input.scheduleId];
        return { status: "terminal", outcome: { status: "aborted" } };
      }, context);
      changed(runtime);
    },
  });
}
export type ScheduleTask = ReturnType<typeof createScheduleTask>;

/** The session's scheduled messages for the browser (/state, the SSE state): {schedules: [...]} (soonest first) or nothing. */
export async function sessionSchedules(agent: Pick<Agent, "harness">, conv: any): Promise<{ schedules?: ScheduleView[] }> {
  return schedulesField(await agent.harness.snapshot(ScheduleDoc, conv.id, context).catch(() => undefined));
}
/**
 * Set up a scheduled message (Stage 2.5k; `req` checked by schedules.ts scheduleRequest): its task is created in the
 * same commit. The text is stored execution-masked, as a sent message is. Refused: InputRejected (not fully scannable),
 * ScheduleRefused too_many_schedules (409, MAX_SCHEDULES), SessionGone. Under the session lock (a delete runs before or
 * after it).
 */
export async function addSchedule(agent: Pick<Agent, "scheduleTask" | "now">, conv: any, req: ScheduleRequest): Promise<ScheduleView> {
  checkSendable(req.text);
  return withSessionLock(String(conv.id), () => conv.commit(async (tx: any) => {
    const m = await tx.doc(SessionMeta, conv.id);
    if (!m.createdAt || m.deletedAt) throw new SessionGone("no such session");
    const doc = await tx.doc(ScheduleDoc, conv.id);
    if (Object.keys(doc.items).length >= MAX_SCHEDULES) throw refuse(ScheduleRefused, "too_many_schedules", `a session can have ${MAX_SCHEDULES} scheduled messages at most`, { status: 409, params: { max: MAX_SCHEDULES } });
    const id = String(Number(doc.nextId) || 1);
    const taskId = await tx.createTask(agent.scheduleTask, { scheduleId: id }, { ownership: { kind: "conversation" }, background: true, conversationId: conv.id });
    // (Stage 6.0p, D335) compactBefore: a repeat's only (a one-time message has no run before it)
    const item: ScheduleItem = { id, text: maskExec(req.text), next: req.next, ...(req.every ? { every: req.every } : {}), zone: req.zone, createdAt: agent.now(), runs: 0, taskId: Number(taskId), ...(req.every && req.compactBefore === true ? { compactBefore: true as const } : {}) };
    doc.nextId = Number(id) + 1;
    doc.items[id] = item;
    return schedulesField({ items: { [id]: item } }).schedules![0];
  }, context));
}
/**
 * Cancel a scheduled message: it is removed and its task aborted. false when the session has no such schedule.
 * (Stage 5.0l, D268; after pi-pocket (MIT) 3ba2feaa) Read and removed in one commit, so an edit that hands it to a new
 * task in between cannot leave that task behind: the task aborted is the one it had when it was removed (and any task,
 * finding it gone, sends nothing more). (Stage 6.1g, D341) A paused one's task is woken in that commit
 * (wakeScheduleTasks: it sleeps with no time). `keepOld`: tests only, a crash between the commit and the abort.
 */
export async function cancelSchedule(agent: Pick<Agent, "harness">, conv: any, id: string, opts: { keepOld?: boolean } = {}): Promise<boolean> {
  const taskId: number | undefined = await conv.commit(async (tx: any) => {
    const doc = await tx.doc(ScheduleDoc, conv.id);
    const item = ownItem(doc.items, id);
    if (item === undefined) return undefined;
    await wakeScheduleTasks(tx, [item.taskId], "cancelled");
    delete doc.items[id];
    return Number(item.taskId);
  }, context);
  if (taskId === undefined) return false;
  if (!opts.keepOld) await agent.harness.abortTask(taskId as any, context).catch(() => undefined);
  return true;
}
/** A schedule as the browser sees it, from a commit's item (a deep copy: the draft is gone after the commit). */
const scheduleView = (item: ScheduleItem): ScheduleView => schedulesField({ items: { [item.id]: JSON.parse(JSON.stringify(item)) } }).schedules![0];
/**
 * (Stage 5.0l, D268; after pi-pocket (MIT) 297bfa2a, 38e83028) Edit a scheduled message in place (`edit` checked by
 * schedules.ts scheduleEdit): its text (execution-masked, as stored), and/or its time (in `edit.zone`, default its own;
 * the zone changes only with the time). runs, skipped and a pause stay; revision counts the edit. One commit hands it to
 * a new task (schedules.ts handOff), the old task is aborted after it (`keepOld`: tests only, a crash between the two).
 * Refused: ScheduleRefused no_such_schedule (404; 409 for a one-time message sent just now), schedule_changed (409: the
 * edit was made from another revision), a time's 400, InputRejected, SessionGone. Under the session lock.
 */
export async function updateSchedule(agent: Pick<Agent, "scheduleTask" | "now" | "harness">, conv: any, id: string, edit: ScheduleEdit, opts: { keepOld?: boolean } = {}): Promise<ScheduleView> {
  if (edit.text !== undefined) checkSendable(edit.text);
  const r = await withSessionLock<{ old: number; view: ScheduleView }>(String(conv.id), () => conv.commit(async (tx: any) => {
    const m = await tx.doc(SessionMeta, conv.id);
    if (!m.createdAt || m.deletedAt) throw new SessionGone("no such session");
    const item = ownItem((await tx.doc(ScheduleDoc, conv.id)).items, id);
    if (item === undefined) throw noSuchSchedule();
    if (edit.revision !== undefined && edit.revision !== (Number(item.revision) || 0)) throw refuse(ScheduleRefused, "schedule_changed", "this scheduled message was changed meanwhile", { status: 409, params: { revision: Number(item.revision) || 0 } });
    const now = agent.now();
    const zone = edit.zone ?? item.zone;
    const time = edit.time ? editTime(edit.time, now, zone) : undefined;
    const old = await handOff(tx, conv.id, item, agent.scheduleTask, now);
    item.revision = (Number(item.revision) || 0) + 1;
    if (edit.text !== undefined) item.text = maskExec(edit.text);
    if (time) {
      item.next = time.next;
      if (time.every) item.every = time.every; else delete item.every;
      item.zone = zone;
    }
    // (Stage 6.0p, D335) compactBefore: kept for a repeat only
    if (edit.compactBefore !== undefined) { if (edit.compactBefore) item.compactBefore = true; else delete item.compactBefore; }
    if (item.every === undefined) delete item.compactBefore;
    return { old, view: scheduleView(item) };
  }, context));
  if (!opts.keepOld) await agent.harness.abortTask(r.old as any, context).catch(() => undefined);
  return r.view;
}
/**
 * (Stage 5.0l, D268; after pi-pocket (MIT) 2cca5517, 7546264c) Pause a scheduled message, or resume it. Paused, it sends
 * nothing and keeps its place (paused = when). Resumed, a repeat goes on from its next run still to come; a one-time
 * one whose time passed while paused goes out now. A change hands it to a new task (as an edit), so a sending under
 * way when it was paused is the last. `changed`: whether this call changed it (decided in the commit). Refused as
 * updateSchedule (no_such_schedule, SessionGone). Under the session lock. `keepOld`: tests only (as updateSchedule's).
 */
export async function pauseSchedule(agent: Pick<Agent, "scheduleTask" | "now" | "harness">, conv: any, id: string, paused: boolean, opts: { keepOld?: boolean } = {}): Promise<{ schedule: ScheduleView; changed: boolean }> {
  const r = await withSessionLock<{ old: number | undefined; view: ScheduleView }>(String(conv.id), () => conv.commit(async (tx: any) => {
    const m = await tx.doc(SessionMeta, conv.id);
    if (!m.createdAt || m.deletedAt) throw new SessionGone("no such session");
    const item = ownItem((await tx.doc(ScheduleDoc, conv.id)).items, id);
    if (item === undefined) throw noSuchSchedule();
    if ((item.paused !== undefined) === paused) return { old: undefined as number | undefined, view: scheduleView(item) };
    const now = agent.now();
    const old = await handOff(tx, conv.id, item, agent.scheduleTask, now);
    if (paused) item.paused = now;
    else {
      delete item.paused;
      if (item.every !== undefined && item.next <= now) item.next = nextRepeat(item.every, now, item.zone);
    }
    return { old, view: scheduleView(item) };
  }, context));
  if (r.old !== undefined && !opts.keepOld) await agent.harness.abortTask(r.old as any, context).catch(() => undefined);
  return { schedule: r.view, changed: r.old !== undefined };
}
