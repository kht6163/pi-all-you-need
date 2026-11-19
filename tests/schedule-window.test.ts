// A repeat every so many minutes that runs only inside a time window (Stage 4.9n, D258): `every 30m between 9:00 and
// 17:00 on weekdays` (src/when.ts RepeatWindow, nextInWindow, outsideWindow), and the schedule task that keeps to it
// (src/schedules.ts: a run late past its window's end waits for the next window, logged only; agent.ts sendMessage's
// `scheduled.check`, checked again in the commit that sends). The when.ts cases are pi-pocket's (MIT)
// test/schedule-window.test.ts (64b30ca8, 5b1478d1), with piayn's refusal codes. Run:
//   bun test tests/schedule-window.test.ts
import { describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import * as A from "../src/agent.ts";
import { describeRepeat, nextRepeat, outsideWindow, parseWhen, WHEN_HELP, WhenError, type Repeat } from "../src/when.ts";
import { ScheduleDoc, ScheduleLate, scheduleRequest } from "../src/schedules.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { viewState } from "../src/durable-views.ts";

cleanEnv();

const ctx = A.context;
const tmp = tmpHome("piayn-schedwin-");
const MIN = 60_000;
const york = "America/New_York";
/** Friday, October 9, 2026, 16:00 in New York (20:00 UTC). */
const friday = Date.UTC(2026, 9, 9, 20, 0);
const clock = new Intl.DateTimeFormat("en-US", { timeZone: york, hourCycle: "h23", weekday: "short", hour: "2-digit", minute: "2-digit" });
/** The next `count` runs after `after`, on New York's wall clock: "Fri 16:30, Mon 09:00". */
function runs(every: Repeat, after: number, count: number): string {
  const times: string[] = [];
  for (let at = after; times.length < count; times.push(clock.format(at).replace(",", ""))) at = nextRepeat(every, at, york);
  return times.join(", ");
}
const code = (text: string) => { try { parseWhen(text, friday, york); return "ok"; } catch (e) { return e instanceof WhenError ? e.code : String(e); } };

describe("when.ts windows (pi-pocket's cases)", () => {
  test("a window reads as people write it; between with no time after it is the message; a bad one is refused with a code", () => {
    const parsed = parseWhen("every 30m between 9:00 and 5pm on weekdays check it", friday, york);
    const weekdays = { minutes: 30, window: { from: "09:00", to: "17:00", days: [1, 2, 3, 4, 5] } };
    expect([parsed.every, parsed.rest]).toEqual([weekdays, "check it"]);
    expect(parseWhen("every 2h between 22:00 and 2:00 x", friday, york).every).toEqual({ minutes: 120, window: { from: "22:00", to: "02:00" } });
    expect(parseWhen("every 30m between 9:00 and 17:00 on day x", friday, york).every).toEqual({ minutes: 30, window: { from: "09:00", to: "17:00" } });
    expect(parseWhen("every 30m between 9:00 and 17:00 on mon,wed x", friday, york).every).toEqual({ minutes: 30, window: { from: "09:00", to: "17:00", days: [1, 3] } });
    expect(parseWhen("every 30m between us", friday, york).rest).toBe("between us");
    expect(parseWhen("every day 8:00 between us", friday, york).rest).toBe("between us");
    expect(describeRepeat(weekdays)).toBe("every 30 minutes, 09:00 to 17:00 on weekdays");
    expect(describeRepeat({ minutes: 60, window: { from: "22:00", to: "02:00" } })).toBe("every hour, 22:00 to 02:00");
    expect(WHEN_HELP).toContain("every 30m between 9:00 and 17:00 on weekdays");
    expect([code("every 30m between 9:00 17:00 x"), code("every 30m between 9:00 and x"), code("every 30m between 9:00 and 9:00 x"),
      code("every 30m between 9:00 and 17:00 on someday x"), code("every day 8:00 between 9:00 and 17:00 x"), code("every weekday 8:00 between 9:00 and 17:00 x"),
      code("every 1d between 9:00 and 17:00 x"), code("every 2 days between 9am and 5pm x"), code("every 5m between 9:00 and 17:00 x")])
      .toEqual(["when_window_bad", "when_window_bad", "when_window_same", "when_window_days", "when_window_clock", "when_window_clock",
        "when_window_long", "when_window_long", "when_too_often"]);
  });

  test("a window runs from its start, every so often, before its end, across midnight and DST", () => {
    const weekdays = parseWhen("every 30m between 9:00 and 17:00 on weekdays x", friday, york);
    const fridays: Repeat = { minutes: 60, window: { from: "22:00", to: "02:00", days: [5] } };
    expect(weekdays.next).toBe(friday + 30 * MIN);
    expect(runs(weekdays.every!, friday, 3)).toBe("Fri 16:30, Mon 09:00, Mon 09:30");
    // longer than its window: once a day, at the start
    expect(runs({ minutes: 180, window: { from: "09:00", to: "10:00" } }, friday, 2)).toBe("Sat 09:00, Sun 09:00");
    expect(runs(fridays, friday, 5)).toBe("Fri 22:00, Fri 23:00, Sat 00:00, Sat 01:00, Fri 22:00");
    // Saturday 00:30 is inside Friday's window
    expect(runs(fridays, Date.UTC(2026, 9, 10, 4, 30), 1)).toBe("Sat 01:00");
    // November 1, 2026: at 2:00 the clocks go back to 1:00, so the night's window has a run more
    expect(runs({ minutes: 60, window: { from: "23:00", to: "03:00" } }, Date.UTC(2026, 9, 31, 20), 6)).toBe("Sat 23:00, Sun 00:00, Sun 01:00, Sun 01:00, Sun 02:00, Sun 23:00");
  });

  test("outsideWindow: shut before its start, at and after its end (the end is not in it), on a day it does not open", () => {
    const w: Repeat = { minutes: 30, window: { from: "09:00", to: "17:00", days: [1, 2, 3, 4, 5] } };
    const ny = (d: number, h: number, m = 0) => Date.UTC(2026, 9, d, h + 4, m); // October 2026: New York is UTC-4
    expect([outsideWindow(w, ny(9, 8, 59), york), outsideWindow(w, ny(9, 9), york), outsideWindow(w, ny(9, 16, 59), york), outsideWindow(w, ny(9, 17), york), outsideWindow(w, ny(10, 12), york)])
      .toEqual([true, false, false, true, true]);
    const night: Repeat = { minutes: 60, window: { from: "22:00", to: "02:00", days: [5] } };
    expect([outsideWindow(night, ny(9, 23), york), outsideWindow(night, ny(10, 1, 30), york), outsideWindow(night, ny(10, 2), york), outsideWindow(night, ny(10, 23), york)]).toEqual([false, false, true, true]);
    expect([outsideWindow({ minutes: 30 }, ny(10, 3), york), outsideWindow({ at: "08:00" }, ny(10, 3), york)]).toEqual([false, false]);
  });
});

describe("the schedule task keeps to its window (harness clock moved ahead)", () => {
  let offset = 0;
  const lines: string[] = [];
  const open = (dir: string) => A.openAgent({
    stub: true, dbPath: join(dir, "a.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log: (l: string) => { lines.push(l); },
    now: () => Date.now() + offset, scheduleTickMs: 25,
  });
  const close = async (agent: any) => { await agent.harness.close(ctx).catch(() => {}); await agent.codemode.close().catch(() => {}); };
  async function until<T>(f: () => Promise<T | undefined | false>, ms = 10000): Promise<T> {
    const end = Date.now() + ms;
    for (;;) {
      const v = await f();
      if (v) return v as T;
      if (Date.now() > end) throw new Error("timed out waiting");
      await Bun.sleep(20);
    }
  }
  const users = async (c: any) => { const v = await viewState(c, ctx); const s = A.summarize(v.value); v.dispose?.(); return s.items.filter((i: any) => i.type === "user"); };
  const hhmm = (at: number) => new Date(at).toISOString().slice(11, 16);
  /** A UTC window that opens `startIn` from now (a whole minute) and is `len` long: "every 10m between A and B <text>". */
  const windowed = (startIn: number, len: number, text: string) => {
    const from = Math.ceil((Date.now() + offset + startIn) / MIN) * MIN;
    return { from, req: scheduleRequest({ when: `every 10m between ${hhmm(from)} and ${hhmm(from + len)} ${text}`, zone: "UTC" }, Date.now() + offset) };
  };

  test("a window that passed while the server was down: no message, the next window, a log line only", async () => {
    const dir = join(tmp, "late");
    mkdirSync(dir, { recursive: true });
    offset = 0;
    let agent = await open(dir);
    agent.harness.resume();
    const c0: any = await A.createSession(agent, dir);
    const { from, req } = windowed(60 * MIN, 30 * MIN, "missed");
    const s = await A.addSchedule(agent, c0, req);
    expect([s.next, s.every]).toEqual([from, { minutes: 10, window: { from: hhmm(from), to: hhmm(from + 30 * MIN) } }]);
    await close(agent);
    offset = 120 * MIN; // past the window's end
    agent = await open(dir);
    agent.harness.resume();
    try {
      const c: any = await A.getSession(agent, String(c0.id));
      const after = await until(async () => { const l = (await A.sessionSchedules(agent, c)).schedules; return l?.[0] && l[0].next > Date.now() + offset ? l[0] : undefined; });
      expect([after.next, after.runs]).toEqual([from + 24 * 60 * MIN, 0]);
      await Bun.sleep(100);
      expect((await users(c)).length).toBe(0);
      expect(lines.some((l) => /scheduled message 1 not sent: late past its window/.test(l))).toBe(true);
      expect(lines.join("\n")).not.toContain("missed");
    } finally { await close(agent); }
  }, 30000);

  test("sendMessage's scheduled.check: \"late\" in the commit that sends rolls it back (ScheduleLate), nothing admitted", async () => {
    const dir = join(tmp, "due");
    mkdirSync(dir, { recursive: true });
    offset = 0;
    const agent = await open(dir);
    agent.harness.resume();
    try {
      const c: any = await A.createSession(agent, dir);
      const refused = await A.sendMessage(c, "late one", "schedule:1-0", undefined, "followUp", undefined, undefined, agent.chooseNext, undefined, { id: "1", check: async () => "late" }).then(() => undefined, (e) => e);
      expect(refused).toBeInstanceOf(ScheduleLate);
      expect(await c.commit((tx: any) => tx.submissionByRequest(c.id, "schedule:1-0"), ctx)).toBeUndefined();
      expect((await users(c)).length).toBe(0);
      expect((await A.sessionRow(agent, c)).title).not.toContain("late one");
      // "ok": it goes; a retry of an admitted request id is not refused even when no longer due
      await A.sendMessage(c, "on time", "schedule:1-1", undefined, "followUp", undefined, undefined, agent.chooseNext, undefined, { id: "1", check: async () => "ok" });
      await A.sendMessage(c, "on time", "schedule:1-1", undefined, "followUp", undefined, undefined, agent.chooseNext, undefined, { id: "1", check: async () => "late" });
      await c.waitForIdle(ctx);
      expect((await users(c)).map((i: any) => i.text)).toEqual(["on time"]);
    } finally { await close(agent); }
  }, 30000);

  test("its own request in already (a crash after the send) counts as sent before the late check, so the next window's request id is new", async () => {
    const dir = join(tmp, "own");
    mkdirSync(dir, { recursive: true });
    offset = 0;
    let agent = await open(dir);
    agent.harness.resume();
    const c0: any = await A.createSession(agent, dir);
    const { from, req } = windowed(30 * MIN, 30 * MIN, "own first");
    await A.addSchedule(agent, c0, req);
    const taskId = ((await agent.harness.snapshot(ScheduleDoc, c0.id, ctx)) as any).items["1"].taskId;
    // the first run's message went in, then the server stopped before the schedule moved on
    await A.sendMessage(c0, "own first", `schedule:${taskId}-0`, undefined, "followUp", undefined, undefined, agent.chooseNext, undefined, { id: "1" });
    await c0.waitForIdle(ctx);
    await close(agent);
    offset = from - Date.now() + 90 * MIN; // back after the window's end
    agent = await open(dir);
    agent.harness.resume();
    try {
      const c: any = await A.getSession(agent, String(c0.id));
      const s = await until(async () => { const l = (await A.sessionSchedules(agent, c)).schedules; return l?.[0]?.runs === 1 ? l[0] : undefined; });
      expect(s.next).toBe(from + 24 * 60 * MIN);
      expect((await users(c)).map((i: any) => i.text)).toEqual(["own first"]);
    } finally { await close(agent); }
  }, 30000);
});
