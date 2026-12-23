// Scheduled messages (Stage 2.5k, src/when.ts + src/schedules.ts + agent.ts addSchedule / cancelSchedule + server.ts
// POST /api/sessions/:id/schedules, DELETE /schedules/<id>): reading times, the request check, and the durable task
// with the harness clock moved ahead (AgentOptions.now; PIAYN_CLOCK_OFFSET_MS over HTTP): a one-time message goes out
// at its time, a repeat goes out and moves on, a busy session gets it queued, cancel and delete end it, a restart keeps
// it (and one after its time sends it at once). Adapted from pi-pocket (MIT) test/schedules.test.ts. The stub model
// answers any text; no network. Run:
//   bun test tests/schedules.test.ts
import { beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import * as A from "../src/agent.ts";
import { describeRepeat, MAX_AHEAD_MS, nextClockTime, parseWhen, WhenError, zonedMoment } from "../src/when.ts";
import { MAX_SCHEDULE_TEXT, ScheduleDoc, ScheduleRefused, scheduleRequest, schedulesField, SCHEDULED_PREFIX } from "../src/schedules.ts";
import { registerSecret } from "../src/mask.ts";
import { transcriptMarkdown } from "../src/export.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { gate } from "./helpers/gate.ts";
import { sseState } from "./helpers/http.ts";
import { poll } from "./helpers/poll.ts";
import { startServer, waitLog, type Srv } from "./helpers/server.ts";
import { summarizedState } from "./helpers/agent-state.ts";
import { maskingOn } from "./helpers/masking.ts";
import { skippedNote } from "../src/pip.ts";

cleanEnv();

const ROOT = join(import.meta.dir, "..");
const ctx = A.context;
const tmp = tmpHome("piayn-sched-");
const SECRET = "sched-secret-value-0123456789abcdef";
registerSecret(SECRET, "test");
const MIN = 60_000;

const iso = (moment: number) => new Date(moment).toISOString();
/** Sunday, October 4, 2026, 10:00 in Chicago (15:00 UTC). */
const sunday = Date.UTC(2026, 9, 4, 15, 0);
const chicago = "America/Chicago";

describe("when.ts (pi-pocket's cases)", () => {
  test("times read the way people write them, in their time zone", () => {
    const when = (text: string) => {
      const p = parseWhen(text, sunday, chicago);
      return [iso(p.next), p.every === undefined ? "once" : describeRepeat(p.every), p.rest];
    };
    expect(when("in 30m check the build")).toEqual(["2026-10-04T15:30:00.000Z", "once", "check the build"]);
    expect(when("in 2 hours x")).toEqual(["2026-10-04T17:00:00.000Z", "once", "x"]);
    expect(when("7:00 x")).toEqual(["2026-10-05T12:00:00.000Z", "once", "x"]); // passed today: tomorrow
    expect(when("7pm x")).toEqual(["2026-10-05T00:00:00.000Z", "once", "x"]);
    expect(when("tomorrow 9am x y")).toEqual(["2026-10-05T14:00:00.000Z", "once", "x y"]);
    expect(when("fri 17:30 x")).toEqual(["2026-10-09T22:30:00.000Z", "once", "x"]);
    expect(when("every weekday 8:00 x")).toEqual(["2026-10-05T13:00:00.000Z", "weekdays at 08:00", "x"]);
    expect(when("every 2h x")).toEqual(["2026-10-04T17:00:00.000Z", "every 2 hours", "x"]);
    expect(when("every day 8:00 x")).toEqual(["2026-10-05T13:00:00.000Z", "every day at 08:00", "x"]);
    expect(when("every mon,thu 9:00 x")).toEqual(["2026-10-05T14:00:00.000Z", "mon, thu at 09:00", "x"]);
    expect(when("every weekend 10:30 x")[1]).toBe("weekends at 10:30");
  });

  test("refusals carry a code (and params) the web UI words", () => {
    const code = (text: string) => { try { parseWhen(text, sunday, chicago); return "ok"; } catch (e) { return e instanceof WhenError ? [e.code, e.params ?? null] : String(e); } };
    expect(code("every 5m x")).toEqual(["when_too_often", { min: 10 }]);
    expect(code("soon x")).toEqual(["bad_when", null]);
    expect(code("in x")).toEqual(["bad_when", null]);
    expect(code("today 9:00 x")).toEqual(["when_passed", { at: "09:00" }]);
    expect(code("every 2 days 8:00 x")).toEqual(["when_ambiguous", null]);
    expect(code(`in ${MAX_AHEAD_MS / MIN + 1}m x`)).toEqual(["when_too_far", null]);
    expect(code(`every ${MAX_AHEAD_MS / MIN + 1}m x`)).toEqual(["when_too_far", null]);
    expect(code("every 9999999999 days x")).toEqual(["when_too_far", null]);
    expect(code("every 10m x")).toBe("ok");
  });

  test("clock times hold across daylight saving changes", () => {
    expect(iso(zonedMoment(2026, 3, 8, 2, 30, chicago))).toBe("2026-03-08T08:30:00.000Z"); // skipped 2:30 is 3:30
    expect(iso(zonedMoment(2026, 11, 1, 1, 30, chicago))).toBe("2026-11-01T06:30:00.000Z"); // twice: the first
    const saturday = nextClockTime(Date.UTC(2026, 9, 31, 12), "08:00", undefined, chicago);
    expect([iso(saturday), iso(nextClockTime(saturday, "08:00", undefined, chicago))]).toEqual(["2026-10-31T13:00:00.000Z", "2026-11-01T14:00:00.000Z"]);
  });
});

describe("schedules.ts", () => {
  test("scheduleRequest: when + message, or when and text; zone checked; refusals coded", () => {
    expect(scheduleRequest({ when: "in 30m  check  it ", zone: chicago }, sunday)).toEqual({ next: sunday + 30 * MIN, zone: chicago, text: "check it" });
    expect(scheduleRequest({ when: "every 2h", text: " ping ", zone: "UTC" }, sunday)).toEqual({ next: sunday + 120 * MIN, every: { minutes: 120 }, zone: "UTC", text: "ping" });
    expect(scheduleRequest({ when: "in 5m x" }, sunday, "Asia/Seoul").zone).toBe("Asia/Seoul");
    const code = (body: any) => { try { scheduleRequest(body, sunday); return "ok"; } catch (e) { return e instanceof ScheduleRefused ? `${e.status} ${e.code}` : String(e); } };
    expect([code({}), code({ when: "  " }), code({ when: 5 }), code({ when: "in 5m", text: 3 }), code({ when: "in 5m x", zone: "Mars/Olympus" }), code({ when: "soon x" }),
      code({ when: "in 5m" }), code({ when: "in 5m extra", text: "x" }), code({ when: "in 5m", text: "x".repeat(MAX_SCHEDULE_TEXT + 1) }), code({ when: "every 1m x" })])
      .toEqual(["400 bad_schedule", "400 bad_schedule", "400 bad_schedule", "400 bad_schedule", "400 bad_zone", "400 bad_when", "400 schedule_text_required", "400 bad_when", "413 text_too_long", "400 when_too_often"]);
  });

  test("schedulesField: soonest first, display-masked, no task id", () => {
    maskingOn();
    const doc = { items: { 2: { id: "2", text: `b ${SECRET}`, next: 20, zone: "UTC", createdAt: 1, runs: 0, taskId: 9 }, 1: { id: "1", text: "a", next: 30, every: { minutes: 60 }, zone: "UTC", createdAt: 1, runs: 2, taskId: 8 } } };
    expect(schedulesField(doc)).toEqual({ schedules: [
      { id: "2", text: "b [REDACTED]", next: 20, zone: "UTC", createdAt: 1, runs: 0 },
      { id: "1", text: "a", next: 30, every: { minutes: 60 }, zone: "UTC", createdAt: 1, runs: 2 },
    ] });
    expect([schedulesField(undefined), schedulesField({ items: {} })]).toEqual([{}, {}]);
    // (Stage 4.9m) the turns a repeat skipped, and when the last one was; PiP's schedule lines say it
    expect(schedulesField({ items: { 1: { id: "1", text: "a", next: 1, every: { minutes: 10 }, zone: "UTC", createdAt: 1, runs: 1, taskId: 2, skipped: 2, skippedAt: 9 } } }).schedules![0])
      .toMatchObject({ skipped: 2, skippedAt: 9 });
    expect([skippedNote({ skipped: 2 }), skippedNote({}), skippedNote({ skipped: 0 })]).toEqual([", skipped 2 (its last message waited)", "", ""]);
  });
});

describe("the schedule task in the agent (harness clock moved ahead)", () => {
  type Opened = Awaited<ReturnType<typeof A.openAgent>>;
  const state = (c: any) => summarizedState(c);
  const scheduledUsers = (s: any) => s.items.filter((i: any) => i.type === "user" && i.scheduled);
  const req = (when: string, zone = "UTC") => scheduleRequest({ when, zone }, Date.now() + offset);
  let offset = 0;
  const logged: string[] = [];
  let onLog: ((l: string) => void) | undefined;
  const open = (dir: string, changed: string[] = []) => A.openAgent({
    stub: true, dbPath: join(dir, "a.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log: (l: string) => { logged.push(l); onLog?.(l); },
    now: () => Date.now() + offset, scheduleTickMs: 25, onSchedule: (id) => changed.push(id),
  });
  async function withAgent(name: string, fn: (agent: Opened, c: any, changed: string[]) => Promise<void>) {
    const dir = join(tmp, name);
    mkdirSync(dir, { recursive: true });
    offset = 0;
    const changed: string[] = [];
    const agent = await open(dir, changed);
    agent.harness.resume();
    try {
      const c: any = await A.createSession(agent, dir);
      await fn(agent, c, changed);
    } finally {
      await agent.harness.close(ctx).catch(() => {});
      await agent.codemode.close().catch(() => {});
    }
  }

  test("a one-time message goes out at its time, marked scheduled, and is gone from the list", async () => {
    maskingOn();
    await withAgent("once", async (agent, c, changed) => {
      const s = await A.addSchedule(agent, c, req(`in 30m check the build ${SECRET}`));
      expect(s).toMatchObject({ id: "1", text: "check the build [REDACTED]", runs: 0 });
      expect((await A.sessionSchedules(agent, c)).schedules?.map((x) => x.id)).toEqual(["1"]);
      // the secret is stored execution-masked, as a sent message is
      expect(JSON.stringify(await agent.harness.snapshot(ScheduleDoc, c.id, ctx))).not.toContain(SECRET);
      await Bun.sleep(150);
      expect(scheduledUsers(await state(c))).toEqual([]); // not yet
      offset = 31 * MIN;
      const st = await poll("the condition", async () => { const x = await state(c); return !x.busy && scheduledUsers(x).length && x.items.some((i: any) => i.type === "assistant") ? x : undefined; });
      const u = scheduledUsers(st);
      expect(u.map((i: any) => i.text)).toEqual(["check the build [REDACTED]"]);
      // the model got the prefix (the stub echoes its input)
      expect(st.items.find((i: any) => i.type === "assistant").text).toContain(`stub reply: ${SCHEDULED_PREFIX}check the build`);
      expect(await A.sessionSchedules(agent, c)).toEqual({});
      expect(changed.length).toBeGreaterThan(0);
      // the session is titled by the message, without the prefix; export says it was scheduled
      expect((await A.sessionRow(agent, c)).title.startsWith("check the build")).toBe(true);
      expect(transcriptMarkdown({ title: "t", exportedAt: new Date(0), items: st.items } as any)).toContain("**User** _(scheduled)_");
      // the next schedule gets the next id
      expect((await A.addSchedule(agent, c, req("in 5m again"))).id).toBe("2");
    });
  }, 30000);

  test("a repeat goes out, moves on to its next time, and stops when cancelled", async () => {
    await withAgent("repeat", async (agent, c) => {
      const s = await A.addSchedule(agent, c, req("every 10m ping"));
      expect(s.every).toEqual({ minutes: 10 });
      offset = 11 * MIN;
      const after = await poll("the condition", async () => { const l = (await A.sessionSchedules(agent, c)).schedules; return l?.[0]?.runs === 1 ? l[0] : undefined; });
      expect(after.next).toBeGreaterThan(Date.now() + 11 * MIN + 9 * MIN - 1000);
      await poll("the condition", async () => { const x = await state(c); return !x.busy && scheduledUsers(x).length === 1; });
      offset = 22 * MIN;
      await poll("the condition", async () => { const l = (await A.sessionSchedules(agent, c)).schedules; return l?.[0]?.runs === 2; });
      await poll("the condition", async () => { const x = await state(c); return !x.busy && scheduledUsers(x).length === 2; });
      const doc: any = await agent.harness.snapshot(ScheduleDoc, c.id, ctx);
      const taskId = doc.items["1"].taskId;
      expect(await A.cancelSchedule(agent, c, "1")).toBe(true);
      expect(await A.cancelSchedule(agent, c, "1")).toBe(false);
      expect(await A.sessionSchedules(agent, c)).toEqual({});
      await poll("the condition", async () => (await agent.harness.getTask(taskId, ctx) as any)?.state?.status === "terminal");
      offset = 60 * MIN;
      await Bun.sleep(200);
      expect(scheduledUsers(await state(c)).length).toBe(2);
    });
  }, 30000);

  // (Stage 11.6u, D582) the note of a message that could not go is written in a commit that reads the session again: one
  // deleted between the refusal and the note (marked: a delete's abort passes the background schedule task by) gets none
  test("a session deleted as its scheduled message is refused gets no note of it", async () => {
    await withAgent("deleted-note", async (agent, c) => {
      const g = gate(tmp, "deleted-note");
      await A.sendMessage(c, `STUB_BASH:${g.cmd}`, { whenBusy: "steer", choose: agent.chooseNext });
      await poll("the condition", async () => (await state(c)).busy);
      for (let i = 0; i < 10; i++) await A.sendMessage(c, `q${i}`, { whenBusy: "followUp", choose: agent.chooseNext });
      await A.addSchedule(agent, c, req("in 10m too many"));
      let marked: Promise<unknown> | undefined;
      onLog = (l) => {
        if (!/scheduled message 1 not sent \(queue_full\)/.test(l)) return;
        onLog = undefined;
        marked = c.commit(async (tx: any) => { (await tx.doc(A.SessionMeta, c.id)).deletedAt = Date.now(); }, ctx);
      };
      try {
        offset = 11 * MIN;
        await poll("the schedule ends", async () => marked && !(await agent.harness.snapshot(ScheduleDoc, c.id, ctx))?.items?.["1"]);
        await marked;
        expect((await state(c)).items.filter((i: any) => i.type === "note").map((i: any) => i.code)).toEqual([]);
      } finally { onLog = undefined; g.open(); }
    });
  }, 30000);

  test("a busy session gets it queued as a follow-up; it goes out after the run", async () => {
    await withAgent("busy", async (agent, c) => {
      await A.sendMessage(c, "STUB_BASH:sleep 2", { whenBusy: "steer", choose: agent.chooseNext });
      await poll("the condition", async () => (await state(c)).busy);
      await A.addSchedule(agent, c, req("in 10m later on"));
      offset = 11 * MIN;
      const q = await poll("the condition", async () => { const x = await state(c); return x.items.find((i: any) => i.queued && i.scheduled); });
      expect([q.text, q.mode]).toEqual(["later on", "followUp"]);
      await c.waitForIdle(ctx);
      const st = await poll("the condition", async () => { const x = await state(c); return !x.busy && !x.items.some((i: any) => i.queued) && scheduledUsers(x).length ? x : undefined; });
      const kinds = st.items.map((i: any) => i.type === "user" ? (i.scheduled ? "scheduled" : "user") : i.type);
      expect(kinds.indexOf("scheduled")).toBeGreaterThan(kinds.indexOf("user"));
    });
  }, 30000);

  // (Stage 4.9m, D257; after pi-pocket (MIT) #307 a58fde47, 9983ea0f) a repeat whose last message still waits in the
  // queue skips its turn: skipped counts up, the transcript's skip lines fold into one, and once the queue is free it
  // sends again. Before, every turn queued one more.
  const queuedScheduled = (s: any) => s.items.filter((i: any) => i.queued && i.scheduled);
  const skipNotes = (s: any) => s.items.filter((i: any) => i.type === "note" && i.code === "schedule_skipped");
  const sched1 = async (agent: Opened, c: any) => (await A.sessionSchedules(agent, c)).schedules?.find((x) => x.id === "1") as any;
  test("a repeat skips while its last message waits; the skip lines fold; a free queue sends again", async () => {
    maskingOn();
    await withAgent("skip", async (agent, c, changed) => {
      await A.sendMessage(c, "STUB_BASH:sleep 30", { whenBusy: "steer", choose: agent.chooseNext });
      // its answer (the bash call's card) is in before the skips, so nothing comes between their lines (under load it
      // could land between them and part the fold)
      await poll("the condition", async () => { const x = await state(c); return x.busy && x.items.some((i: any) => i.type === "tool" && i.entryId !== undefined); });
      await A.addSchedule(agent, c, req(`every 10m ping ${SECRET} and a long tail that goes past sixty characters of text`));
      await A.addSchedule(agent, c, req("in 15m once only"));
      offset = 11 * MIN;
      await poll("the condition", async () => (await sched1(agent, c))?.runs === 1);
      await poll("the condition", async () => queuedScheduled(await state(c)).length === 1);
      offset = 22 * MIN;
      const s1 = await poll("the condition", async () => { const s = await sched1(agent, c); return s?.skipped === 1 ? s : undefined; });
      expect([s1.runs, typeof s1.skippedAt]).toEqual([1, "number"]);
      // the one-time message still goes (a skip is a repeat's only)
      await poll("the condition", async () => queuedScheduled(await state(c)).length === 2);
      offset = 33 * MIN;
      await poll("the condition", async () => (await sched1(agent, c))?.skipped === 2);
      const st = await poll("the condition", async () => { const x = await state(c); return skipNotes(x)[0]?.params?.count === 2 ? x : undefined; });
      expect(queuedScheduled(st).map((i: any) => i.text).filter((t: string) => t.startsWith("ping")).length).toBe(1);
      const notes = skipNotes(st);
      expect(notes.length).toBe(1);
      expect(notes[0].params.text.startsWith("ping [REDACTED] and a long tail")).toBe(true);
      expect(notes[0].params.text.length).toBeLessThanOrEqual(60);
      expect(JSON.stringify(st)).not.toContain(SECRET);
      expect(changed.length).toBeGreaterThan(0);
      // the log says it with ids only (4.9n: the line was lost before, the item a revoked draft)
      expect(logged.filter((l) => /scheduled message 1 skipped \(every 10 minutes\): its last one still waits in the queue \(\d skipped\)/.test(l)).length).toBe(2);
      expect(logged.join("\n")).not.toContain("ping");
      // (Stage 5.0d, D263) a person's Stop holds the queue: the held message still waits, so the next turn skips too
      expect(await agent.held.hold(c)).toBe(2);
      await A.stopSession(c);
      await c.waitForIdle(ctx);
      offset = 44 * MIN;
      await poll("the condition", async () => (await sched1(agent, c))?.skipped === 3);
      expect((await sched1(agent, c)).runs).toBe(1);
      // (Stage 5.1b) that skip says the Stop held it (its own line and log line), not that it is queued
      const heldNotes = await poll("the condition", async () => { const x = (await state(c)).items.filter((i: any) => i.code === "schedule_skipped_held"); return x.length ? x : undefined; });
      expect([heldNotes.map((n: any) => n.params.count), skipNotes(await state(c)).length]).toEqual([[1], 1]);
      expect(logged.filter((l) => /scheduled message 1 skipped \(every 10 minutes\): its last one is held by a Stop \(3 skipped\)/.test(l)).length).toBe(1);
      // the held ones dropped: the next turn sends; skipped stays as it was (D257: it adds up)
      for (const h of await agent.held.view(agent.harness, c.id)) await agent.held.drop(c, h.key);
      offset = 55 * MIN;
      const s2 = await poll("the condition", async () => { const s = await sched1(agent, c); return s?.runs === 2 ? s : undefined; });
      expect(s2.skipped).toBe(3);
      await poll("the condition", async () => { const x = await state(c); return !x.busy && scheduledUsers(x).some((i: any) => !i.queued && i.text.startsWith("ping")); });
    });
  }, 30000);

  test("a skip looks at the queue itself: the turn's own request already in (a crash rerun) sends; one moved by an Interrupt still waits", async () => {
    await withAgent("skip-rerun", async (agent, c) => {
      await A.sendMessage(c, "STUB_BASH:sleep 30", { whenBusy: "steer", choose: agent.chooseNext });
      await poll("the condition", async () => (await state(c)).busy);
      await A.addSchedule(agent, c, req("every 10m ping"));
      offset = 11 * MIN;
      await poll("the condition", async () => (await sched1(agent, c))?.runs === 1);
      // the second turn's message was admitted before a crash (its request id is in): the rerun sends it (the same id,
      // nothing new) and moves on, no skip
      const taskId = ((await agent.harness.snapshot(ScheduleDoc, c.id, ctx)) as any).items["1"].taskId;
      await A.withdrawQueued(c);
      await A.sendMessage(c, "ping", { requestId: `schedule:${taskId}-1`, whenBusy: "followUp", choose: agent.chooseNext, scheduled: { id: "1" } });
      offset = 22 * MIN;
      const s = await poll("the condition", async () => { const x = await sched1(agent, c); return x?.runs === 2 ? x : undefined; });
      expect(s.skipped ?? 0).toBe(0);
      expect(queuedScheduled(await state(c)).length).toBe(1);
      // an Interrupt moves the queued message (it goes in again under a `~<id>` request id): it still waits, so a skip
      const x = await A.sendMessage(c, "STUB_BASH:sleep 30", { requestId: "interrupter", whenBusy: "followUp", choose: agent.chooseNext });
      expect(await agent.moveQueued(c, Number(x.id), "interrupt")).toBe("moved");
      await poll("the condition", async () => { const st = await state(c); return st.busy && !st.items.some((i: any) => i.queued && !i.scheduled) && queuedScheduled(st).length === 1; });
      offset = 33 * MIN;
      await poll("the condition", async () => (await sched1(agent, c))?.skipped === 1);
      expect(queuedScheduled(await state(c)).length).toBe(1);
      expect((await sched1(agent, c)).runs).toBe(2);
      await A.stopSession(c);
    });
  }, 30000);

  test("delete ends a session's schedules; a fork starts with none", async () => {
    await withAgent("delete", async (agent, c) => {
      await A.addSchedule(agent, c, req("in 10m x"));
      const taskId = ((await agent.harness.snapshot(ScheduleDoc, c.id, ctx)) as any).items["1"].taskId;
      await A.sendMessage(c, "hello", { whenBusy: "steer", choose: agent.chooseNext });
      await c.waitForIdle(ctx);
      const fork: any = await A.forkSession(agent, c, (await state(c)).items.at(-1).entryId, { id: "", path: join(tmp, "delete") });
      expect(await A.sessionSchedules(agent, fork)).toEqual({});
      await A.deleteSession(c);
      expect(await A.sessionSchedules(agent, c)).toEqual({});
      await poll("the condition", async () => (await agent.harness.getTask(taskId, ctx) as any)?.state?.status === "terminal");
      const refused = await A.addSchedule(agent, c, req("in 10m x")).then(() => undefined, (e) => e);
      expect(refused).toBeInstanceOf(A.SessionGone);
    });
  }, 30000);

  test("a restart keeps it; one after its time goes out at once, exactly once", async () => {
    const dir = join(tmp, "restart");
    mkdirSync(dir, { recursive: true });
    offset = 0;
    let agent = await open(dir);
    agent.harness.resume();
    const c0: any = await A.createSession(agent, dir);
    const id = String(c0.id);
    await A.addSchedule(agent, c0, req("in 30m after the restart"));
    await A.addSchedule(agent, c0, req("in 3h not yet"));
    await agent.harness.close(ctx).catch(() => {});
    await agent.codemode.close().catch(() => {});
    offset = 31 * MIN;
    agent = await open(dir);
    agent.harness.resume();
    try {
      const c: any = await A.getSession(agent, id);
      const st = await poll("the condition", async () => { const x = await state(c); return !x.busy && scheduledUsers(x).length && x.items.some((i: any) => i.type === "assistant") ? x : undefined; });
      expect(scheduledUsers(st).map((i: any) => i.text)).toEqual(["after the restart"]);
      expect((await A.sessionSchedules(agent, c)).schedules?.map((x) => x.text)).toEqual(["not yet"]);
      await Bun.sleep(200);
      expect(scheduledUsers(await state(c)).length).toBe(1);
    } finally {
      await agent.harness.close(ctx).catch(() => {});
      await agent.codemode.close().catch(() => {});
    }
  }, 30000);
});

const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });
// (as tests/goals.test.ts) the stub server's environment; PIAYN_CLOCK_OFFSET_MS moves its clock ahead (a test overrides it)
const SERVER_ENV = { HOME: testHome, PIAYN_STUB_SECRET: SECRET, PIAYN_CLOCK_OFFSET_MS: "0", PIAYN_SCHEDULE_TICK_MS: "50" };

describe("schedules over HTTP", () => {
  const home = join(tmp, "home");
  const P = join(tmp, "proj");
  mkdirSync(P, { recursive: true });
  let s: Srv, sid = "", pid = "";
  const call = async (path: string, init: RequestInit = {}) => {
    const r = await fetch(`${s.base}${path}`, init);
    const t = await r.text();
    let j: any = {};
    try { j = JSON.parse(t); } catch {}
    return { status: r.status, j };
  };
  const hdr = () => ({ origin: s.base, "content-type": "application/json" });
  const post = (path: string, body: unknown) => call(path, { method: "POST", headers: hdr(), body: typeof body === "string" ? body : JSON.stringify(body) });
  const del = (path: string) => call(path, { method: "DELETE", headers: hdr() });
  const get = (path: string) => call(path);

  beforeAll(async () => { // a project and a session
    s = await startServer({ home, env: SERVER_ENV });
    const p = await post("/api/projects", { path: P });
    expect(p.status).toBe(201);
    pid = p.j.project?.id ?? p.j.id;
    const r = await post("/api/sessions", { projectId: pid });
    expect(r.status).toBe(201);
    sid = String(r.j.id);
  }, 40000);

  test("set, list (/state and the open stream), cancel; bad bodies refused; nothing logged but ids", async () => {
    await maskingOn(s);
    const sse = await sseState(s.base, sid), seen = sse.states;
    expect("schedules" in seen[seen.length - 1]).toBe(false);
    let r = await post(`/api/sessions/${sid}/schedules`, { when: `in 30m first one ${SECRET}`, zone: "Asia/Seoul" });
    expect([r.status, r.j.ok, r.j.schedule?.id, r.j.schedule?.text, r.j.schedule?.zone, r.j.schedules?.length]).toEqual([201, true, "1", "first one [REDACTED]", "Asia/Seoul", 1]);
    r = await post(`/api/sessions/${sid}/schedules`, { when: "every 2h", text: "second" });
    expect([r.status, r.j.schedule?.every, r.j.schedules?.map((x: any) => x.id)]).toEqual([201, { minutes: 120 }, ["1", "2"]]);
    expect((await get(`/api/sessions/${sid}/state`)).j.schedules?.map((x: any) => x.text)).toEqual(["first one [REDACTED]", "second"]);
    await sse.until((st) => (st.schedules ?? []).length >= 2, 5000);
    expect(seen[seen.length - 1].schedules.map((x: any) => x.id)).toEqual(["1", "2"]);
    for (const [body, status, code] of [[{}, 400, "bad_schedule"], [[], 400, "bad_schedule"], ["null", 400, "bad_schedule"], [{ when: "soon x" }, 400, "bad_when"], [{ when: "every 1m x" }, 400, "when_too_often"],
      [{ when: "in 5m" }, 400, "schedule_text_required"], [{ when: "in 5m x", zone: "Nowhere/Land" }, 400, "bad_zone"], [{ when: "in 5m", text: "x".repeat(4001) }, 413, "text_too_long"]] as const) {
      r = await post(`/api/sessions/${sid}/schedules`, body);
      expect([JSON.stringify(body).slice(0, 40), r.status, r.j.code]).toEqual([JSON.stringify(body).slice(0, 40), status, code]);
    }
    expect((await call(`/api/sessions/${sid}/schedules`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ when: "in 5m x" }) })).status).toBe(403); // no Origin
    r = await del(`/api/sessions/${sid}/schedules/2`);
    expect([r.status, r.j.ok, r.j.schedules?.map((x: any) => x.id)]).toEqual([200, true, ["1"]]);
    expect((await del(`/api/sessions/${sid}/schedules/2`)).j.code).toBe("no_such_schedule");
    expect((await del(`/api/sessions/${sid}/schedules/99`)).status).toBe(404);
    expect((await get(`/api/sessions/${sid}/schedules`)).status).toBe(405); // (no GET: /state has them)
    await sse.until((st) => (st.schedules ?? []).length === 1, 5000);
    expect(seen[seen.length - 1].schedules.map((x: any) => x.id)).toEqual(["1"]);
    sse.close();
    await waitLog(s, `session ${sid} scheduled message 1 set (once)`);
    await waitLog(s, `session ${sid} scheduled message 2 set (every 2 hours)`);
    await waitLog(s, `session ${sid} scheduled message 2 cancelled`);
    expect(s.log()).not.toContain("first one");
    expect(s.log()).not.toContain(SECRET);
  }, 40000);

  test("a server restart later: the one that came due goes out at once, as the session's message", async () => {
    maskingOn();
    await s.stop();
    s = await startServer({ home: maskingOn(home), env: { ...SERVER_ENV, PIAYN_CLOCK_OFFSET_MS: String(31 * MIN) } });
    let st: any = {};
    for (let i = 0; i < 300; i++) {
      st = (await get(`/api/sessions/${sid}/state`)).j;
      if (!st.busy && (st.items ?? []).some((x: any) => x.type === "assistant")) break;
      await Bun.sleep(50);
    }
    const u = st.items.filter((i: any) => i.type === "user");
    expect(u.map((i: any) => [i.text, i.scheduled])).toEqual([["first one [REDACTED]", true]]);
    expect("schedules" in st).toBe(false);
    expect(JSON.stringify(st)).not.toContain(SECRET);
    await waitLog(s, `session ${sid} scheduled message 1 sent (once)`);
    // a deleted session: 404
    expect((await post(`/api/sessions/${sid}/delete`, {})).status).toBe(200);
    expect((await post(`/api/sessions/${sid}/schedules`, { when: "in 5m x" })).status).toBe(404);
    await s.stop();
  }, 60000);
});
