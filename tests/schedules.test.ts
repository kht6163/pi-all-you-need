// Scheduled messages (Stage 2.5k, src/when.ts + src/schedules.ts + agent.ts addSchedule / cancelSchedule + server.ts
// POST /api/sessions/:id/schedules, DELETE /schedules/<id>): reading times, the request check, and the durable task
// with the harness clock moved ahead (AgentOptions.now; PIAYN_CLOCK_OFFSET_MS over HTTP): a one-time message goes out
// at its time, a repeat goes out and moves on, a busy session gets it queued, cancel and delete end it, a restart keeps
// it (and one after its time sends it at once). Adapted from pi-pocket (MIT) test/schedules.test.ts. The stub model
// answers any text; no network. Run:
//   bun test tests/schedules.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as A from "../src/agent.ts";
import { describeRepeat, MAX_AHEAD_MS, nextClockTime, parseWhen, WhenError, zonedMoment } from "../src/when.ts";
import { MAX_SCHEDULE_TEXT, ScheduleDoc, ScheduleRefused, scheduleRequest, schedulesField, SCHEDULED_PREFIX } from "../src/schedules.ts";
import { registerSecret } from "../src/mask.ts";
import { transcriptMarkdown } from "../src/export.ts";

for (const k of Object.keys(process.env)) if (k.startsWith("PIAYN_") && k !== "PIAYN_BWRAP") delete process.env[k];

const ROOT = join(import.meta.dir, "..");
const BUN = process.execPath;
const ctx = A.context;
const tmp = realpathSync(mkdtempSync(join(tmpdir(), "piayn-sched-")));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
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
    const doc = { items: { 2: { id: "2", text: `b ${SECRET}`, next: 20, zone: "UTC", createdAt: 1, runs: 0, taskId: 9 }, 1: { id: "1", text: "a", next: 30, every: { minutes: 60 }, zone: "UTC", createdAt: 1, runs: 2, taskId: 8 } } };
    expect(schedulesField(doc)).toEqual({ schedules: [
      { id: "2", text: "b [REDACTED]", next: 20, zone: "UTC", createdAt: 1, runs: 0 },
      { id: "1", text: "a", next: 30, every: { minutes: 60 }, zone: "UTC", createdAt: 1, runs: 2 },
    ] });
    expect([schedulesField(undefined), schedulesField({ items: {} })]).toEqual([{}, {}]);
  });
});

describe("the schedule task in the agent (harness clock moved ahead)", () => {
  type Opened = Awaited<ReturnType<typeof A.openAgent>>;
  async function state(c: any) { const v = await c.viewState(ctx); const s = A.summarize(v.value); v.dispose?.(); return s; }
  const scheduledUsers = (s: any) => s.items.filter((i: any) => i.type === "user" && i.scheduled);
  async function until<T>(f: () => Promise<T | undefined | false>, ms = 10000): Promise<T> {
    const end = Date.now() + ms;
    for (;;) {
      const v = await f();
      if (v) return v as T;
      if (Date.now() > end) throw new Error("timed out waiting");
      await Bun.sleep(20);
    }
  }
  const req = (when: string, zone = "UTC") => scheduleRequest({ when, zone }, Date.now() + offset);
  let offset = 0;
  const open = (dir: string, changed: string[] = []) => A.openAgent({
    stub: true, dbPath: join(dir, "a.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log: () => {},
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
    await withAgent("once", async (agent, c, changed) => {
      const s = await A.addSchedule(agent, c, req(`in 30m check the build ${SECRET}`));
      expect(s).toMatchObject({ id: "1", text: "check the build [REDACTED]", runs: 0 });
      expect((await A.sessionSchedules(agent, c)).schedules?.map((x) => x.id)).toEqual(["1"]);
      // the secret is stored execution-masked, as a sent message is
      expect(JSON.stringify(await agent.harness.snapshot(ScheduleDoc, c.id, ctx))).not.toContain(SECRET);
      await Bun.sleep(150);
      expect(scheduledUsers(await state(c))).toEqual([]); // not yet
      offset = 31 * MIN;
      const st = await until(async () => { const x = await state(c); return !x.busy && scheduledUsers(x).length && x.items.some((i: any) => i.type === "assistant") ? x : undefined; });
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
      const after = await until(async () => { const l = (await A.sessionSchedules(agent, c)).schedules; return l?.[0]?.runs === 1 ? l[0] : undefined; });
      expect(after.next).toBeGreaterThan(Date.now() + 11 * MIN + 9 * MIN - 1000);
      await until(async () => { const x = await state(c); return !x.busy && scheduledUsers(x).length === 1; });
      offset = 22 * MIN;
      await until(async () => { const l = (await A.sessionSchedules(agent, c)).schedules; return l?.[0]?.runs === 2; });
      await until(async () => { const x = await state(c); return !x.busy && scheduledUsers(x).length === 2; });
      const doc: any = await agent.harness.snapshot(ScheduleDoc, c.id, ctx);
      const taskId = doc.items["1"].taskId;
      expect(await A.cancelSchedule(agent, c, "1")).toBe(true);
      expect(await A.cancelSchedule(agent, c, "1")).toBe(false);
      expect(await A.sessionSchedules(agent, c)).toEqual({});
      await until(async () => (await agent.harness.getTask(taskId, ctx) as any)?.state?.status === "terminal");
      offset = 60 * MIN;
      await Bun.sleep(200);
      expect(scheduledUsers(await state(c)).length).toBe(2);
    });
  }, 30000);

  test("a busy session gets it queued as a follow-up; it goes out after the run", async () => {
    await withAgent("busy", async (agent, c) => {
      await A.sendMessage(c, "STUB_BASH:sleep 2", undefined, undefined, "steer", undefined, undefined, agent.chooseNext);
      await until(async () => (await state(c)).busy);
      await A.addSchedule(agent, c, req("in 10m later on"));
      offset = 11 * MIN;
      const q = await until(async () => { const x = await state(c); return x.items.find((i: any) => i.queued && i.scheduled); });
      expect([q.text, q.mode]).toEqual(["later on", "followUp"]);
      await c.waitForIdle(ctx);
      const st = await until(async () => { const x = await state(c); return !x.busy && !x.items.some((i: any) => i.queued) && scheduledUsers(x).length ? x : undefined; });
      const kinds = st.items.map((i: any) => i.type === "user" ? (i.scheduled ? "scheduled" : "user") : i.type);
      expect(kinds.indexOf("scheduled")).toBeGreaterThan(kinds.indexOf("user"));
    });
  }, 30000);

  test("delete ends a session's schedules; a fork starts with none", async () => {
    await withAgent("delete", async (agent, c) => {
      await A.addSchedule(agent, c, req("in 10m x"));
      const taskId = ((await agent.harness.snapshot(ScheduleDoc, c.id, ctx)) as any).items["1"].taskId;
      await A.sendMessage(c, "hello", undefined, undefined, "steer", undefined, undefined, agent.chooseNext);
      await c.waitForIdle(ctx);
      const fork: any = await A.forkSession(agent, c, (await state(c)).items.at(-1).entryId, { id: "", path: join(tmp, "delete") });
      expect(await A.sessionSchedules(agent, fork)).toEqual({});
      await A.deleteSession(c);
      expect(await A.sessionSchedules(agent, c)).toEqual({});
      await until(async () => (await agent.harness.getTask(taskId, ctx) as any)?.state?.status === "terminal");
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
      const st = await until(async () => { const x = await state(c); return !x.busy && scheduledUsers(x).length && x.items.some((i: any) => i.type === "assistant") ? x : undefined; });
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

const freePort = () => { const l = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } }); const p = l.port; l.stop(true); return p; };
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });
type Srv = { base: string; stop: () => Promise<void>; log: () => string };
// (as tests/goals.test.ts) a stub server; `offsetMs`: its clock that far ahead (PIAYN_CLOCK_OFFSET_MS)
async function startServer(home: string, offsetMs = 0): Promise<Srv> {
  const port = freePort();
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...process.env, HOME: testHome, PIAYN_STUB: "1", PIAYN_STUB_SECRET: SECRET, PIAYN_CLOCK_OFFSET_MS: String(offsetMs), PIAYN_SCHEDULE_TICK_MS: "50" })) if (v !== undefined) e[k] = v;
  const p = Bun.spawn([BUN, join(ROOT, "bin/piayn.ts"), "serve", "--home", home, "--host", "127.0.0.1", "--port", String(port)], { env: e, stdout: "pipe", stderr: "pipe" });
  let out = "";
  const dec = new TextDecoder();
  const reader = (p.stdout as ReadableStream<Uint8Array>).getReader();
  const end = Date.now() + 30000;
  let pending: Promise<any> | undefined;
  while (Date.now() < end && !out.includes("piayn listening")) {
    const got = await Promise.race([(pending ??= reader.read()), Bun.sleep(500).then(() => null)]) as any;
    if (got === null) continue;
    pending = undefined;
    const { value, done } = got;
    if (done) break;
    if (value) out += dec.decode(value);
  }
  (async () => { try { for (;;) { const { value, done } = await (pending ?? reader.read()); pending = undefined; if (done) break; out += dec.decode(value); } } catch {} })();
  if (!out.includes("piayn listening")) { p.kill("SIGKILL"); await p.exited; throw new Error(`server did not start: ${out.slice(-600)}`); }
  return { base: `http://127.0.0.1:${port}`, log: () => out, stop: async () => { p.kill("SIGTERM"); await p.exited; } };
}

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

  test("start, a project and a session", async () => {
    s = await startServer(home);
    const p = await post("/api/projects", { path: P });
    expect(p.status).toBe(201);
    pid = p.j.project?.id ?? p.j.id;
    const r = await post("/api/sessions", { projectId: pid });
    expect(r.status).toBe(201);
    sid = String(r.j.id);
  }, 40000);

  test("set, list (/state and the open stream), cancel; bad bodies refused; nothing logged but ids", async () => {
    const seen: any[] = [];
    const ac = new AbortController();
    const reading = (async () => {
      try {
        const r = await fetch(`${s.base}/api/sessions/${sid}/events`, { signal: ac.signal });
        const reader = (r.body as ReadableStream<Uint8Array>).getReader();
        const dec = new TextDecoder();
        let buf = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) return;
          buf += dec.decode(value, { stream: true });
          const parts = buf.split("\n\n");
          buf = parts.pop() ?? "";
          for (const p of parts) { if (/^event: /m.test(p)) continue; const m = /^data: (.*)$/m.exec(p); if (m) seen.push(JSON.parse(m[1])); }
        }
      } catch {}
    })();
    for (let i = 0; i < 100 && !seen.length; i++) await Bun.sleep(50);
    expect("schedules" in seen[seen.length - 1]).toBe(false);
    let r = await post(`/api/sessions/${sid}/schedules`, { when: `in 30m first one ${SECRET}`, zone: "Asia/Seoul" });
    expect([r.status, r.j.ok, r.j.schedule?.id, r.j.schedule?.text, r.j.schedule?.zone, r.j.schedules?.length]).toEqual([201, true, "1", "first one [REDACTED]", "Asia/Seoul", 1]);
    r = await post(`/api/sessions/${sid}/schedules`, { when: "every 2h", text: "second" });
    expect([r.status, r.j.schedule?.every, r.j.schedules?.map((x: any) => x.id)]).toEqual([201, { minutes: 120 }, ["1", "2"]]);
    expect((await get(`/api/sessions/${sid}/state`)).j.schedules?.map((x: any) => x.text)).toEqual(["first one [REDACTED]", "second"]);
    for (let i = 0; i < 100 && (seen[seen.length - 1].schedules ?? []).length < 2; i++) await Bun.sleep(50);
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
    for (let i = 0; i < 100 && (seen[seen.length - 1].schedules ?? []).length !== 1; i++) await Bun.sleep(50);
    expect(seen[seen.length - 1].schedules.map((x: any) => x.id)).toEqual(["1"]);
    ac.abort();
    await reading;
    expect(s.log()).toContain(`session ${sid} scheduled message 1 set (once)`);
    expect(s.log()).toContain(`session ${sid} scheduled message 2 set (every 2 hours)`);
    expect(s.log()).toContain(`session ${sid} scheduled message 2 cancelled`);
    expect(s.log()).not.toContain("first one");
    expect(s.log()).not.toContain(SECRET);
  }, 40000);

  test("a server restart later: the one that came due goes out at once, as the session's message", async () => {
    await s.stop();
    s = await startServer(home, 31 * MIN);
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
    expect(s.log()).toContain(`session ${sid} scheduled message 1 sent (once)`);
    // a deleted session: 404
    expect((await post(`/api/sessions/${sid}/delete`, {})).status).toBe(200);
    expect((await post(`/api/sessions/${sid}/schedules`, { when: "in 5m x" })).status).toBe(404);
    await s.stop();
  }, 60000);
});
