// Editing, pausing and resuming scheduled messages (Stage 5.0l, D268; after pi-pocket (MIT) 297bfa2a, 3ba2feaa,
// 38e83028, 2cca5517, 7546264c): src/schedules.ts (owned, handOff, scheduleCheck, scheduleEdit, timeOfData), src/when.ts
// (checkMoment, checkRepeat), agent.ts updateSchedule / pauseSchedule / cancelSchedule (one commit) and sendMessage's
// `scheduled.check`, src/features/schedules.ts PUT / POST /schedules/<id>. The point is atomicity: an edit hands the
// schedule to a new task in one commit, the old task never sends the old text (also while a "!" command holds its send,
// and after a crash between the commit and the abort), and a message sent just before an edit is never sent again.
// The stub model answers any text; the harness clock is moved ahead (AgentOptions.now). Run:
//   bun test tests/schedule-edit.test.ts
import { describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import * as A from "../src/agent.ts";
import { checkMoment, checkRepeat, MAX_AHEAD_MS, WhenError } from "../src/when.ts";
import { ScheduleDoc, scheduleEdit, ScheduleRefused, scheduleRequest } from "../src/schedules.ts";
import { pausedNote } from "../src/pip.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { startServer, type Srv } from "./helpers/server.ts";
import { taskGraphOnce, viewState } from "../src/durable-views.ts";

cleanEnv();

const ctx = A.context;
const tmp = tmpHome("piayn-schededit-");
const MIN = 60_000;

describe("when.ts checkMoment / checkRepeat and schedules.ts scheduleEdit (data the editor sends)", () => {
  const code = (f: () => unknown) => { try { f(); return "ok"; } catch (e) { return e instanceof WhenError || e instanceof ScheduleRefused ? e.code : String(e); } };
  test("a moment: in the future, at most a year ahead; a repeat by the words' rules", () => {
    const now = Date.UTC(2026, 9, 4, 15, 0);
    expect(checkMoment(now + 1000.4, now, "UTC")).toBe(now + 1000);
    expect([code(() => checkMoment(now, now, "UTC")), code(() => checkMoment("x", now, "UTC")), code(() => checkMoment(Number.NaN, now, "UTC")), code(() => checkMoment(now + MAX_AHEAD_MS + 1, now, "UTC"))])
      .toEqual(["when_passed", "bad_when", "bad_when", "when_too_far"]);
    try { checkMoment(now - MIN, now, "Asia/Seoul"); } catch (e: any) { expect(e.params).toEqual({ at: "23:59" }); }
    expect(checkRepeat({ minutes: 30, extra: 1 })).toEqual({ minutes: 30 });
    expect(checkRepeat({ minutes: 30, window: { from: "9:00", to: "17:00", days: [5, 1, 1] } })).toEqual({ minutes: 30, window: { from: "09:00", to: "17:00", days: [1, 5] } });
    expect(checkRepeat({ at: "8:05", days: [0, 1, 2, 3, 4, 5, 6] })).toEqual({ at: "08:05" });
    expect(checkRepeat({ at: "08:00", days: [1, 2, 3, 4, 5] })).toEqual({ at: "08:00", days: [1, 2, 3, 4, 5] });
    expect([code(() => checkRepeat({ minutes: 5 })), code(() => checkRepeat({ minutes: 1.5 })), code(() => checkRepeat({ minutes: 600_000 })), code(() => checkRepeat(null)),
      code(() => checkRepeat({ minutes: 30, window: { from: "9:00" } })), code(() => checkRepeat({ minutes: 30, window: { from: "9:00", to: "09:00" } })),
      code(() => checkRepeat({ minutes: 30, window: { from: "9:00", to: "17:00", days: [] } })), code(() => checkRepeat({ minutes: 1440, window: { from: "9:00", to: "17:00" } })),
      code(() => checkRepeat({ at: "8:00", window: { from: "9:00", to: "17:00" } })), code(() => checkRepeat({ at: "25:00" })), code(() => checkRepeat({ at: "8:00", days: [7] }))])
      .toEqual(["when_too_often", "bad_when", "when_too_far", "bad_when", "when_window_bad", "when_window_same", "when_window_days", "when_window_long", "when_window_clock", "bad_when", "bad_when"]);
  });

  test("scheduleEdit: text and/or a time (words or data), a zone, a revision; nothing to change or both forms refused", () => {
    expect(scheduleEdit({ text: " new " })).toEqual({ text: "new" });
    expect(scheduleEdit({ when: "in 2h", zone: "UTC", revision: 3 })).toEqual({ time: { when: "in 2h" }, zone: "UTC", revision: 3 });
    expect(scheduleEdit({ next: 5, every: { minutes: 60 } })).toEqual({ time: { next: 5, every: { minutes: 60 } } });
    expect([code(() => scheduleEdit({})), code(() => scheduleEdit(null)), code(() => scheduleEdit([])), code(() => scheduleEdit({ text: "" })), code(() => scheduleEdit({ text: 3 })),
      code(() => scheduleEdit({ when: "in 2h", next: 5 })), code(() => scheduleEdit({ text: "x", revision: -1 })), code(() => scheduleEdit({ text: "x", zone: "Mars/Base" })),
      code(() => scheduleEdit({ every: { minutes: 1 } })), code(() => scheduleEdit({ text: "x".repeat(4001) }))])
      .toEqual(["bad_schedule", "bad_schedule", "bad_schedule", "schedule_text_required", "bad_schedule", "bad_schedule", "bad_schedule", "bad_zone", "when_too_often", "text_too_long"]);
    // a new schedule's time as data too
    const now = Date.UTC(2026, 9, 4, 15, 0);
    expect(scheduleRequest({ text: "x", next: now + 5 * MIN, zone: "UTC" }, now)).toEqual({ next: now + 5 * MIN, zone: "UTC", text: "x" });
    expect(scheduleRequest({ text: "x", every: { at: "16:00" }, zone: "UTC" }, now)).toEqual({ next: Date.UTC(2026, 9, 4, 16, 0), every: { at: "16:00" }, zone: "UTC", text: "x" });
    expect(scheduleRequest({ text: "x", next: now + 3 * MIN, every: { minutes: 30 }, zone: "UTC" }, now).next).toBe(now + 3 * MIN);
    expect([code(() => scheduleRequest({ next: now + MIN }, now)), code(() => scheduleRequest({ text: "x", next: now - 1 }, now))]).toEqual(["bad_schedule", "when_passed"]);
    expect([pausedNote({ paused: 5 }), pausedNote({})]).toEqual([", paused", ""]);
  });
});

describe("edit, pause and cancel in the agent (harness clock moved ahead)", () => {
  type Opened = Awaited<ReturnType<typeof A.openAgent>>;
  let offset = 0;
  const logged: string[] = [];
  const open = (dir: string) => A.openAgent({
    stub: true, dbPath: join(dir, "a.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log: (l: string) => { logged.push(l); },
    now: () => Date.now() + offset, scheduleTickMs: 25,
  });
  const close = async (agent: Opened) => { await agent.harness.close(ctx).catch(() => {}); await agent.codemode.close().catch(() => {}); };
  async function state(c: any) { const v = await viewState(c, ctx); const s = A.summarize(v.value); v.dispose?.(); return s; }
  const sent = async (c: any) => (await state(c)).items.filter((i: any) => i.type === "user" && i.scheduled).map((i: any) => i.text);
  async function until<T>(f: () => Promise<T | undefined | false>, ms = 10000): Promise<T> {
    const end = Date.now() + ms;
    for (;;) {
      const v = await f();
      if (v) return v as T;
      if (Date.now() > end) throw new Error("timed out waiting");
      await Bun.sleep(20);
    }
  }
  const req = (when: string) => scheduleRequest({ when, zone: "UTC" }, Date.now() + offset);
  const item = async (agent: Opened, c: any, id = "1") => ((await agent.harness.snapshot(ScheduleDoc, c.id, ctx)) as any)?.items?.[id];
  const view = async (agent: Opened, c: any, id = "1") => (await A.sessionSchedules(agent, c)).schedules?.find((x) => x.id === id) as any;
  const terminal = (agent: Opened, taskId: number) => until(async () => (await agent.harness.getTask(taskId as any, ctx) as any)?.state?.status === "terminal");
  /** Done once the session is idle with `n` scheduled messages in and answered. */
  const settled = (c: any, n: number) => until(async () => { const x = await state(c); return !x.busy && x.items.filter((i: any) => i.type === "user" && i.scheduled && !i.queued).length === n && x.items.filter((i: any) => i.type === "assistant").length >= n; });
  async function withAgent(name: string, fn: (agent: Opened, c: any, dir: string) => Promise<void>) {
    const dir = join(tmp, name);
    mkdirSync(dir, { recursive: true });
    offset = 0;
    const agent = await open(dir);
    agent.harness.resume();
    try { await fn(agent, await A.createSession(agent, dir), dir); } finally { await close(agent); }
  }
  /** A send gate that holds the session's sends (as a running "!" command does) until released. */
  function hold(c: any) {
    let release!: () => void;
    const until = new Promise<void>((r) => { release = r; });
    let held = true;
    const off = A.registerSendGate((id) => held && id === String(c.id) ? new A.SendRefused("a command runs", "shell_running", 409, until) : undefined);
    return { release: () => { held = false; release(); off(); }, off };
  }

  test("text only: next, zone, runs, skipped stay, revision + 1; the old task ends and leaves it; at its time the new text goes once", async () => {
    await withAgent("text", async (agent, c) => {
      await A.addSchedule(agent, c, scheduleRequest({ when: "every 10m ping", zone: "Asia/Seoul" }, Date.now()));
      offset = 11 * MIN;
      await until(async () => (await view(agent, c))?.runs === 1);
      await settled(c, 1);
      const before = await item(agent, c);
      const v = await A.updateSchedule(agent, c, "1", { text: "pong" });
      expect([v.text, v.next, v.zone, v.runs, v.revision, v.every]).toEqual(["pong", before.next, "Asia/Seoul", 1, 1, { minutes: 10 }]);
      const after = await item(agent, c);
      expect(after.taskId).not.toBe(before.taskId);
      // the old task was aborted, and its abort left the schedule (it is the new task's now)
      await terminal(agent, before.taskId);
      expect((await item(agent, c))?.taskId).toBe(after.taskId);
      offset = 22 * MIN;
      await until(async () => (await view(agent, c))?.runs === 2);
      await settled(c, 2);
      expect(await sent(c)).toEqual(["ping", "pong"]);
      // a one-time one: its time and repeat change, the zone with them
      const once = await A.addSchedule(agent, c, req("in 30m later"));
      const w = await A.updateSchedule(agent, c, once.id, { time: { when: "every 2h" }, zone: "UTC", revision: 0 });
      expect([w.every, w.zone, w.revision, w.text]).toEqual([{ minutes: 120 }, "UTC", 1, "later"]);
      const d = await A.updateSchedule(agent, c, once.id, { time: { next: Date.now() + offset + 5 * MIN } });
      expect([d.every, d.revision]).toEqual([undefined, 2]);
    });
  }, 30000);

  test("the race: an edit while a \"!\" command holds the send never lets the old text out; the new one goes once", async () => {
    await withAgent("race", async (agent, c) => {
      const h = hold(c);
      try {
        await A.addSchedule(agent, c, req("in 10m old text"));
        offset = 11 * MIN;
        await Bun.sleep(300); // its task is in its send, held by the gate
        expect(await sent(c)).toEqual([]);
        await A.updateSchedule(agent, c, "1", { text: "new text" });
        h.release();
        await settled(c, 1);
        await Bun.sleep(200);
        expect(await sent(c)).toEqual(["new text"]);
        expect(await A.sessionSchedules(agent, c)).toEqual({});
      } finally { h.off(); }
    });
  }, 30000);

  test("the check in the commit that sends: the old task, not aborted (a crash between commit and abort), wakes and sends nothing", async () => {
    await withAgent("check", async (agent, c) => {
      const h = hold(c);
      try {
        await A.addSchedule(agent, c, req("in 10m old text"));
        offset = 11 * MIN;
        await Bun.sleep(300);
        const old = (await item(agent, c)).taskId;
        await A.updateSchedule(agent, c, "1", { text: "new text" }, { keepOld: true });
        h.release();
        await settled(c, 1);
        await terminal(agent, old);
        await Bun.sleep(200);
        expect(await sent(c)).toEqual(["new text"]);
        expect(logged.some((l) => /scheduled message 1 not sent: changed, paused or cancelled meanwhile/.test(l))).toBe(true);
      } finally { h.off(); }
    });
  }, 30000);

  test("a crash after the hand-off commit, before the abort, then a restart past its time: one message, the new text", async () => {
    const dir = join(tmp, "crash");
    mkdirSync(dir, { recursive: true });
    offset = 0;
    let agent = await open(dir);
    agent.harness.resume();
    const c0: any = await A.createSession(agent, dir);
    await A.addSchedule(agent, c0, req("in 10m old text"));
    await A.updateSchedule(agent, c0, "1", { text: "new text" }, { keepOld: true });
    await close(agent);
    offset = 11 * MIN;
    agent = await open(dir);
    agent.harness.resume();
    try {
      const c: any = await A.getSession(agent, String(c0.id));
      await settled(c, 1);
      await Bun.sleep(300);
      expect(await sent(c)).toEqual(["new text"]);
    } finally { await close(agent); }
  }, 30000);

  test("an edit right after a sending (its request in, the task not yet moved on): a repeat counts it and moves on, a one-time one is gone (409)", async () => {
    await withAgent("after-send", async (agent, c) => {
      await A.addSchedule(agent, c, req("every 10m ping"));
      await A.addSchedule(agent, c, req("in 20m once"));
      const rep = await item(agent, c, "1"), one = await item(agent, c, "2");
      // what each task's send phase does first, without its commit after: their messages are in
      await A.sendMessage(c, "ping", `schedule:${rep.taskId}-0`, undefined, "followUp", undefined, undefined, agent.chooseNext, undefined, { id: "1" });
      await A.sendMessage(c, "once", `schedule:${one.taskId}-0`, undefined, "followUp", undefined, undefined, agent.chooseNext, undefined, { id: "2" });
      await settled(c, 2);
      const e: any = await A.updateSchedule(agent, c, "2", { text: "once more" }).catch((x) => x);
      expect([e instanceof ScheduleRefused, e.code, e.status]).toEqual([true, "no_such_schedule", 409]);
      expect((await item(agent, c, "2")).taskId).toBe(one.taskId); // nothing written
      const v = await A.updateSchedule(agent, c, "1", { text: "pong" });
      expect(v.runs).toBe(1);
      expect(v.next).toBeGreaterThan(Date.now() + 9 * MIN);
      // a pause is the same hand-off
      await A.sendMessage(c, "pong", `schedule:${(await item(agent, c, "1")).taskId}-1`, undefined, "followUp", undefined, undefined, agent.chooseNext, undefined, { id: "1" });
      await settled(c, 3);
      expect((await A.pauseSchedule(agent, c, "1", true)).schedule.runs).toBe(2);
      // the sent one-time message's own task: its time comes, its request is in, it ends (no second message)
      offset = 21 * MIN;
      await until(async () => (await view(agent, c, "2")) === undefined);
      await Bun.sleep(200);
      expect(await sent(c)).toEqual(["ping", "once", "pong"]);
    });
  }, 30000);

  test("pause: nothing goes past its time, a restart keeps it paused, an edit keeps the pause; resume: a repeat's next run, a past one-time one at once", async () => {
    const dir = join(tmp, "pause");
    mkdirSync(dir, { recursive: true });
    offset = 0;
    let agent = await open(dir);
    agent.harness.resume();
    const c0: any = await A.createSession(agent, dir);
    await A.addSchedule(agent, c0, req("in 10m once"));
    await A.addSchedule(agent, c0, req("every 10m ping"));
    const p = await A.pauseSchedule(agent, c0, "1", true);
    expect([p.changed, typeof p.schedule.paused]).toEqual([true, "number"]);
    expect((await A.pauseSchedule(agent, c0, "1", true)).changed).toBe(false);
    await A.pauseSchedule(agent, c0, "2", true);
    const pausedAt = (await view(agent, c0, "2")).paused;
    expect((await A.updateSchedule(agent, c0, "2", { text: "pong" })).paused).toBe(pausedAt);
    offset = 25 * MIN;
    await Bun.sleep(300);
    expect(await sent(c0)).toEqual([]);
    await close(agent);
    agent = await open(dir);
    agent.harness.resume();
    try {
      const c: any = await A.getSession(agent, String(c0.id));
      await Bun.sleep(300);
      expect(await sent(c)).toEqual([]);
      expect([typeof (await view(agent, c, "1")).paused, typeof (await view(agent, c, "2")).paused]).toEqual(["number", "number"]);
      // the repeat: its next run still to come, nothing now
      const r = await A.pauseSchedule(agent, c, "2", false);
      expect([r.changed, r.schedule.paused, r.schedule.next > Date.now() + offset]).toEqual([true, undefined, true]);
      // the one-time one whose time passed: at once
      await A.pauseSchedule(agent, c, "1", false);
      await settled(c, 1);
      expect(await sent(c)).toEqual(["once"]);
      offset = 36 * MIN;
      await settled(c, 2);
      expect(await sent(c)).toEqual(["once", "pong"]);
    } finally { await close(agent); }
  }, 40000);

  test("a hand-off keeps the skip: a repeat whose last message waits still skips after an edit", async () => {
    await withAgent("skip", async (agent, c) => {
      await A.sendMessage(c, "STUB_BASH:sleep 30", undefined, undefined, "steer", undefined, undefined, agent.chooseNext);
      await until(async () => (await state(c)).busy);
      await A.addSchedule(agent, c, req("every 10m ping"));
      offset = 11 * MIN;
      await until(async () => (await view(agent, c))?.runs === 1);
      await A.updateSchedule(agent, c, "1", { text: "pong" });
      offset = 22 * MIN;
      const s = await until(async () => { const x = await view(agent, c); return x?.skipped === 1 ? x : undefined; });
      expect([s.runs, s.text, s.revision]).toEqual([1, "pong", 1]);
      await A.stopSession(c);
    });
  }, 30000);

  test("revision: an edit made from another one is refused (409 schedule_changed); own ids only; cancel and an edit at once", async () => {
    await withAgent("revision", async (agent, c) => {
      await A.addSchedule(agent, c, req("in 30m x"));
      await A.updateSchedule(agent, c, "1", { text: "y", revision: 0 });
      const e: any = await A.updateSchedule(agent, c, "1", { text: "z", revision: 0 }).catch((x) => x);
      expect([e.code, e.status, e.params]).toEqual(["schedule_changed", 409, { revision: 1 }]);
      for (const id of ["__proto__", "constructor", "toString", "9"]) {
        const r: any = await A.updateSchedule(agent, c, id, { text: "z" }).catch((x) => x);
        expect([id, r.code, r.status]).toEqual([id, "no_such_schedule", 404]);
        expect([id, (await A.pauseSchedule(agent, c, id, true).catch((x) => x)).code]).toEqual([id, "no_such_schedule"]);
        expect(await A.cancelSchedule(agent, c, id)).toBe(false);
      }
      // cancel and an edit at once: whichever comes first, nothing is left and no task stays
      for (let i = 0; i < 3; i++) {
        const s = await A.addSchedule(agent, c, req("in 10m race"));
        const first = (await item(agent, c, s.id)).taskId;
        await Promise.all([A.cancelSchedule(agent, c, s.id), A.updateSchedule(agent, c, s.id, { text: "edited" }).catch((x) => x)]);
        expect(await item(agent, c, s.id)).toBeUndefined();
        await terminal(agent, first);
      }
      // every schedule task of the session ends (the cancelled ones and the replaced ones)
      await A.cancelSchedule(agent, c, "1");
      await until(async () => !Object.values((await taskGraphOnce(agent.harness, ctx))?.tasks ?? {}).some((n: any) => n?.kind === "piayn.schedule" && String(n.conversationId) === String(c.id)));
      offset = 31 * MIN;
      await Bun.sleep(300);
      expect(await sent(c)).toEqual([]);
    });
  }, 30000);
});

describe("edit and pause over HTTP", () => {
  const home = join(tmp, "home");
  const P = join(tmp, "proj");
  mkdirSync(P, { recursive: true });
  let s: Srv, sid = "";
  const call = async (path: string, init: RequestInit = {}) => {
    const r = await fetch(`${s.base}${path}`, init);
    const t = await r.text();
    let j: any = {};
    try { j = JSON.parse(t); } catch {}
    return { status: r.status, j };
  };
  const send = (method: string, path: string, body: unknown) => call(path, { method, headers: { origin: s.base, "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) });

  test("PUT edits (409 on an old revision), POST {paused} pauses and resumes, a POST takes a time as data; ids only in the log", async () => {
    s = await startServer({ home, env: { PIAYN_SCHEDULE_TICK_MS: "50" } });
    try {
      const p = await send("POST", "/api/projects", { path: P });
      sid = String((await send("POST", "/api/sessions", { projectId: p.j.project?.id ?? p.j.id })).j.id);
      const at = Date.now() + 60 * MIN;
      let r = await send("POST", `/api/sessions/${sid}/schedules`, { text: "secret plan", next: at, zone: "UTC" });
      expect([r.status, r.j.schedule?.next, r.j.schedule?.every]).toEqual([201, at, undefined]);
      r = await send("PUT", `/api/sessions/${sid}/schedules/1`, { text: "other plan", revision: 0 });
      expect([r.status, r.j.schedule?.text, r.j.schedule?.revision, r.j.schedule?.next, r.j.schedules?.length]).toEqual([200, "other plan", 1, at, 1]);
      r = await send("PUT", `/api/sessions/${sid}/schedules/1`, { text: "third", revision: 0 });
      expect([r.status, r.j.code, r.j.params]).toEqual([409, "schedule_changed", { revision: 1 }]);
      r = await send("PUT", `/api/sessions/${sid}/schedules/1`, { every: { at: "09:00", days: [1, 2, 3, 4, 5] }, zone: "Asia/Seoul" });
      expect([r.status, r.j.schedule?.every, r.j.schedule?.zone]).toEqual([200, { at: "09:00", days: [1, 2, 3, 4, 5] }, "Asia/Seoul"]);
      for (const [method, path, body, status, code] of [["PUT", "1", {}, 400, "bad_schedule"], ["PUT", "1", { when: "in 5m extra words" }, 400, "bad_when"], ["PUT", "9", { text: "x" }, 404, "no_such_schedule"],
        ["POST", "1", { paused: "yes" }, 400, "bad_schedule"], ["POST", "9", { paused: true }, 404, "no_such_schedule"], ["PUT", "1", "null", 400, "bad_schedule"]] as const) {
        r = await send(method, `/api/sessions/${sid}/schedules/${path}`, body);
        expect([method, path, r.status, r.j.code]).toEqual([method, path, status, code]);
      }
      r = await send("POST", `/api/sessions/${sid}/schedules/1`, { paused: true });
      expect([r.status, r.j.changed, typeof r.j.schedule?.paused]).toEqual([200, true, "number"]);
      expect((await call(`/api/sessions/${sid}/state`)).j.schedules?.[0]?.paused).toBe(r.j.schedule.paused);
      expect((await call("/api/running")).j.schedules?.find((x: any) => x.sid === sid)?.paused).toBe(r.j.schedule.paused);
      r = await send("POST", `/api/sessions/${sid}/schedules/1`, { paused: true });
      expect([r.status, r.j.changed]).toEqual([200, false]);
      r = await send("POST", `/api/sessions/${sid}/schedules/1`, { paused: false });
      expect([r.status, r.j.changed, r.j.schedule?.paused]).toEqual([200, true, undefined]);
      expect((await call(`/api/sessions/${sid}/schedules/1`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "x" }) })).status).toBe(403); // no Origin
      const log = s.log();
      expect(log).toContain(`session ${sid} scheduled message 1 edited (weekdays at 09:00)`);
      expect(log).toContain(`session ${sid} scheduled message 1 paused`);
      expect(log).toContain(`session ${sid} scheduled message 1 resumed`);
      expect(log).not.toContain("plan");
    } finally { await s.stop(); }
  }, 60000);
});
