// An old home (Stage 5.8a, D312): tests/fixtures/old-home.tar.gz is a PIAYN_HOME that pi-durable 1.5.2 wrote
// (scripts/old-home-fixture.ts makes it again; fixture.json in it names the sessions and the times). This checkout opens
// it: every session reads as it was (a finished conversation, two messages a Stop held, a subagent's answer and report,
// a completed workflow), the two tasks that slept when its server stopped wake on time (a run waiting out a provider
// limit, then a scheduled message: the harness clock is set LEAD before the schedule's time, PIAYN_CLOCK_OFFSET_MS), and
// the old sessions take new work. (Stage 10.6af) The reading is done by a server whose clock is READ_LEAD before the
// schedule, so nothing wakes while it reads: with LEAD the limit ended 2 s of real time after the clock was set, before
// the server was up, and a slow start (a macOS runner's) read a run that had already woken. The wake test stops that
// server and starts this checkout again (the sleeps kept across a restart) with a lead that covers its start too. (the held messages sent, a new message answered). Upgrading pi-durable must keep this
// green: a newer pi-durable writes its own task versions into the home (pi.tool 4 and pi.generation 3 from 1.6), so the
// home cannot go back, but it must open.
//   bun test tests/old-home.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanEnv, ROOT, tmpHome } from "./helpers/env.ts";
import { client, pollState, send, stateOf, type Client } from "./helpers/http.ts";
import { startServer, TEST_PROJECT, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-old-home-");
const home = join(tmp, "home");
/** How long before the scheduled message's time the server's clock starts. */
const LEAD = 4_000;
/** How long before the schedule's time the reading server's clock starts: far longer than any start, so nothing wakes while it reads. */
const READ_LEAD = 60_000;
/** How late a sleeping task may wake (the schedule looks every 50 ms here, the limit every 300 ms: well within it; a stalled sleep never ends). */
const LATE = 8_000;
const fakeHome = join(tmp, "fake-home");
mkdirSync(fakeHome, { recursive: true });

let s: Srv, c: Client, fx: any, dueWall = 0, lead = LEAD, readStartMs = 0, readLog = "";
const ids = () => fx.sessions as Record<string, string>;
/** Starts the server with the harness clock `ahead` ms before the schedule's time at the returned wall time (taken before the start). */
const startAhead = async (ahead: number) => {
  const wall = Date.now();
  s = await startServer({ home, env: {
    HOME: fakeHome, PIAYN_CLOCK_OFFSET_MS: String(fx.scheduleAt - ahead - wall), PIAYN_SCHEDULE_TICK_MS: "50",
    PIAYN_LIMIT_TUNING: JSON.stringify({ resetJitterMs: [0, 0], minWaitMs: 200, sliceMs: 300, followMs: [50, 100], refuseMs: 300 }),
    PIAYN_SUBAGENT_GATHER_MS: "60", PIAYN_STALL_LOOK_MS: "3600000",
  } });
  c = client(s.base);
  return wall;
};
beforeAll(async () => {
  mkdirSync(home, { recursive: true });
  const tar = Bun.spawnSync(["tar", "-xzf", join(ROOT, "tests/fixtures/old-home.tar.gz"), "-C", home]);
  expect(tar.exitCode).toBe(0);
  fx = JSON.parse(readFileSync(join(home, "fixture.json"), "utf8"));
  // the project is this home's workspace (the archive's was a temporary folder of the machine that made it)
  const pf = join(home, "data", "projects.json");
  const projects = JSON.parse(readFileSync(pf, "utf8"));
  projects.projects[0].path = realpathSync(join(home, "workspace"));
  writeFileSync(pf, JSON.stringify(projects), { mode: 0o600 });
  const wall = await startAhead(READ_LEAD);
  readStartMs = Date.now() - wall;
}, 40_000);
afterAll(async () => { await s?.stop(); });

const texts = (st: any, type: string) => (st.items ?? []).filter((i: any) => i.type === type).map((i: any) => String(i.text));
const reports = (st: any) => texts(st, "subagent-report");

describe("a home pi-durable 1.5.2 wrote", () => {
  test("the fixture is the one its script makes: pi-durable 1.5.2, every session named", () => {
    expect(fx.piDurable).toBe("1.5.2");
    expect(Object.keys(fx.sessions).sort()).toEqual(["child", "done", "held", "limit", "schedule", "subagent", "workflow"]);
    expect(fx.limitUntil).toBeLessThan(fx.scheduleAt - 1000);
    expect(fx.limitUntil).toBeGreaterThan(fx.scheduleAt - LEAD + 1000);
  });

  test("every session reads as it was: the list, a finished conversation, the held messages, a subagent and its report, a completed workflow, the sleeping two", async () => {
    const list = (await c.get(`/api/sessions?projectId=${TEST_PROJECT}`)).j;
    const rows: any[] = Array.isArray(list) ? list : list.sessions ?? [];
    const listed = rows.map((r) => String(r.id));
    for (const k of ["done", "held", "subagent", "workflow", "schedule", "limit"]) expect([k, listed.includes(ids()[k]!)]).toEqual([k, true]);
    const done = await stateOf(c, ids().done!);
    expect([texts(done, "user"), texts(done, "assistant")]).toEqual([["hello from the old home"], ["stub reply: hello from the old home"]]);
    const held = await stateOf(c, ids().held!);
    // (Stage 6.0g, D332) held before the person's mark: their ids have none, so they are not a person's (fail closed)
    expect([held.busy, (held.held ?? []).map((h: any) => `${h.text}:${h.mode}:${h.from}:${h.editable}`)]).toEqual([false, ["held first:steer:unknown:false", "held second:followUp:unknown:false"]]);
    const parent = await stateOf(c, ids().subagent!);
    expect((parent.subagents ?? []).map((x: any) => [x.name, String(x.id)])).toEqual([["helper", ids().child]]);
    expect(reports(parent).length).toBe(1);
    expect(reports(parent)[0]).toStartWith("[subagent helper answered, no reply needed]");
    const child = await stateOf(c, ids().child!);
    expect(texts(child, "assistant").length).toBe(1);
    const wf = await stateOf(c, ids().workflow!);
    const run = (wf.workflows ?? []).find((r: any) => r.id === "wf1");
    expect([run?.status, (run?.nodes ?? []).map((n: any) => [n.id, n.state])]).toEqual(["completed", [["a", "completed"], ["b", "completed"]]]);
    expect(reports(wf).some((t: string) => t.includes("[workflow "))).toBe(true);
    expect(readFileSync(join(home, "workspace/.piayn/workflows/wf1/a.md"), "utf8")).toContain("first step");
    const sch = await stateOf(c, ids().schedule!);
    expect([(sch.schedules ?? []).map((x: any) => x.next), texts(sch, "user")]).toEqual([[fx.scheduleAt], []]);
    const lim = await stateOf(c, ids().limit!);
    expect([lim.busy, Math.round(lim.limit?.until - fx.limitUntil) <= 100, lim.limit?.until >= fx.limitUntil]).toEqual([true, true, true]);
  }, 20_000);

  test("the two that slept wake on time: the limited run answers once the limit ends, the scheduled message goes out at its time and is answered", async () => {
    // the reading server stops; this one's clock starts `lead` before the schedule: LEAD, or more when the first start was
    // slow, so the limit (2 s before the schedule) still ends after this start is up
    readLog = s.log();
    await s.stop();
    lead = Math.max(LEAD, fx.scheduleAt - fx.limitUntil + 2 * readStartMs);
    dueWall = (await startAhead(lead)) + lead;
    const at = async (id: string, pick: (st: any) => unknown) => { await pollState(c, id, pick, { ms: lead + LATE, every: 20 }); return Date.now(); };
    const limitWall = dueWall - (fx.scheduleAt - fx.limitUntil);
    const answered = await at(ids().limit!, (st) => !st.busy && texts(st, "assistant").includes("stub reply: limit cleared"));
    expect(answered).toBeGreaterThanOrEqual(limitWall);
    expect(answered - limitWall).toBeLessThan(LATE);
    const sent = await at(ids().schedule!, (st) => !st.busy && texts(st, "user").includes("scheduled from the old home") && texts(st, "assistant").length === 1);
    expect(sent).toBeGreaterThanOrEqual(dueWall);
    expect(sent - dueWall).toBeLessThan(LATE);
    const sch = await stateOf(c, ids().schedule!);
    expect([sch.items.find((i: any) => i.type === "user")?.scheduled, "schedules" in sch]).toEqual([true, false]);
  }, 60_000);

  test("the old sessions take new work: the held messages sent (each once), a new message answered", async () => {
    expect((await c.post(`/api/sessions/${ids().held}/held`, { action: "send" })).j).toEqual({ sent: 2 });
    const held = await pollState(c, ids().held!, (st) => !st.busy && texts(st, "assistant").includes("stub reply: held second") && st, { ms: 15_000 });
    expect(texts(held, "user").slice(-2)).toEqual(["held first", "held second"]);
    await send(c, ids().done!, "and once more");
    const done = await pollState(c, ids().done!, (st) => !st.busy && texts(st, "assistant").length === 2 && st, { ms: 15_000 });
    expect(texts(done, "assistant")).toEqual(["stub reply: hello from the old home", "stub reply: and once more"]);
    // nothing the newer pi-durable could not take: no task blocked, none failed to migrate
    expect(readLog + s.log()).not.toMatch(/task_too_old|migration_failed|definition_missing/);
  }, 30_000);
});
