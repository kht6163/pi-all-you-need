// An old home's sleeping schedules and PR watch (Stage 6.1f, D341): tests/fixtures/old-home-tick.tar.gz is a PIAYN_HOME
// that piayn 0e0a383 (pi-durable 1.6.1) wrote while its schedule and PR watch tasks slept the old way, until their time
// or a 60 s tick at most (scripts/old-home-tick-fixture.ts made it; fixture.json in it names the sessions and the times).
// This checkout opens it with the real waits (no PIAYN_SCHEDULE_TICK_MS, no PIAYN_PRWATCH_MS; the harness clock set LEAD
// before the repeat's time, PIAYN_CLOCK_OFFSET_MS): each old task wakes (its tick passed) and goes on in this code's
// way. The repeat goes out at its time; the paused ones send nothing though the one-time message's time passed, and
// resumed it goes out at once; the watch looks again and tells the agent of a check that failed meanwhile (the fake gh,
// tests/fixtures/fake-gh). Nothing is blocked (task_too_old, migration_failed). (Stage 6.1g, D341) Each schedule task of
// the old code, once woken, sleeps this code's way: the repeat until its next run (not a minute), the one still paused
// on a piayn.schedule-changed signal with no time (the home's database read while the server runs). (Stage 6.1h) The
// watch's old task, once it looked and told, sleeps until its next look.
//   bun test tests/old-home-tick.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Database } from "bun:sqlite";
import { cleanEnv, ROOT, tmpHome } from "./helpers/env.ts";
import { client, pollState, stateOf, type Client } from "./helpers/http.ts";
import { poll } from "./helpers/poll.ts";
import { startServer, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-old-home-tick-");
const home = join(tmp, "home"), cfg = join(tmp, "gh-config"), fakeHome = join(tmp, "fake-home");
/** How long before the repeat's time the server's clock starts (4 s until Stage 7.9c; a server that starts later than this sends it at once, still after its time). */
const LEAD = 2_500;
/** How late a sleeping task may wake (a stalled sleep never ends). */
const LATE = 8_000;
const MIN = 60_000;
for (const d of [join(cfg, "fake"), fakeHome]) mkdirSync(d, { recursive: true });

/** The schedule and PR watch task records in the home's database (kind piayn.schedule / piayn.pr-watch), by id. */
// (Stage 10.6g) opened read-write (only read; never created): the archive's database is in WAL mode with no -shm file,
// and macOS's SQLite cannot open that read-only (SQLITE_CANTOPEN) before the server has opened it
function sleepTasks(dbPath: string): Map<number, any> {
  const db = new Database(dbPath, { readwrite: true, create: false });
  try {
    const out = new Map<number, any>();
    for (const r of db.query("SELECT record FROM tasks").all() as any[]) {
      const t = JSON.parse(r.record);
      if (t.kind === "piayn.schedule" || t.kind === "piayn.pr-watch") out.set(Number(t.id), t);
    }
    return out;
  } finally { db.close(); }
}

let s: Srv, c: Client, fx: any, dueWall = 0, oldTasks = new Map<number, any>();
/** Session `cid`'s live task of `kind` that sleeps now, from the running server's database (the first, by id). */
const sleeping = (kind: string, cid: string) => poll(`a sleeping ${kind} task of session ${cid}`, () => [...sleepTasks(join(home, "data", "piayn.sqlite")).values()].find((t) => t.kind === kind && String(t.conversationId) === cid && t.state.status === "sleeping"), { ms: LATE });
const ids = () => fx.sessions as Record<string, string>;
const texts = (st: any, type: string) => (st.items ?? []).filter((i: any) => i.type === type).map((i: any) => String(i.text));
const ghCalls = (): string[][] => (existsSync(join(cfg, "gh.log"))
  ? [...readFileSync(join(cfg, "gh.log"), "latin1").matchAll(/([^\x1e]*)\x1e[^\x1f]*\x1f/g)].map((m) => m[1]!.split("\0").slice(5, -1))
  : []);
beforeAll(async () => {
  mkdirSync(home, { recursive: true });
  const tar = Bun.spawnSync(["tar", "-xzf", join(ROOT, "tests/fixtures/old-home-tick.tar.gz"), "-C", home]);
  expect(tar.exitCode).toBe(0);
  fx = JSON.parse(readFileSync(join(home, "fixture.json"), "utf8"));
  oldTasks = sleepTasks(join(home, "data", "piayn.sqlite"));
  // the project is this home's workspace (the archive's was a temporary folder of the machine that made it)
  const pf = join(home, "data", "projects.json");
  const projects = JSON.parse(readFileSync(pf, "utf8"));
  projects.projects[0].path = realpathSync(join(home, "workspace"));
  writeFileSync(pf, JSON.stringify(projects), { mode: 0o600 });
  // what GitHub says now: PR #7's check failed on a new commit (its log's end is what the agent gets)
  writeFileSync(join(cfg, "fake", "pr-7"), JSON.stringify({
    number: 7, url: "https://github.com/o/n/pull/7", title: "Fix the parser", author: { login: "piayn-owner" }, state: "OPEN", headRefName: "feat-x",
    headRefOid: "fff1234def5678abc1234def5678abc1234def56", baseRefName: "main", isCrossRepository: false, headRepository: { name: "n" }, headRepositoryOwner: { login: "o" },
    mergeable: "MERGEABLE", statusCheckRollup: [{ __typename: "CheckRun", name: "test", status: "COMPLETED", conclusion: "FAILURE", detailsUrl: "https://github.com/o/n/actions/runs/9/job/55" }], comments: [], reviews: [],
  }));
  writeFileSync(join(cfg, "fake", "log-55"), "job\tstep\t2026-11-28T10:00:00Z FAIL parser.test.ts after the restart\n");
  const wall = Date.now();
  dueWall = wall + LEAD;
  s = await startServer({ home, env: {
    HOME: fakeHome, PIAYN_CLOCK_OFFSET_MS: String(fx.scheduleAt - LEAD - wall), PIAYN_STALL_LOOK_MS: "3600000",
    PIAYN_GH: join(ROOT, "tests", "fixtures", "fake-gh"), GH_CONFIG_DIR: cfg, GH_TOKEN: undefined, GITHUB_TOKEN: undefined,
  } });
  c = client(s.base);
}, 40_000);
afterAll(async () => { await s?.stop(); });

describe("a home whose schedules and PR watch slept with the 60 s tick (piayn 0e0a383)", () => {
  test("the fixture: made at 0e0a383 on pi-durable 1.6.1; its schedule and watch tasks asleep until a minute after it was made at most", () => {
    expect([fx.commit, fx.piDurable]).toEqual(["0e0a383", "1.6.1"]);
    expect(Object.keys(fx.sessions).sort()).toEqual(["paused", "repeat", "watch"]);
    expect([fx.onceAt < fx.scheduleAt - LEAD, fx.watch.next < fx.scheduleAt - LEAD]).toEqual([true, true]);
    const asleep = [...oldTasks.values()].filter((t) => t.state.status === "sleeping");
    // the repeat's, the two paused ones' (the pause handed each to a new task), the watch's
    expect(asleep.map((t) => [t.kind, String(t.conversationId)]).sort()).toEqual([["piayn.pr-watch", ids().watch], ["piayn.schedule", ids().paused], ["piayn.schedule", ids().paused], ["piayn.schedule", ids().repeat]]);
    for (const t of asleep) expect([t.id, t.version, t.state.checkpoint, t.state.until <= fx.madeAt + MIN, t.state.signals]).toEqual([t.id, 1, { phase: "wait" }, true, undefined]);
  });

  test("the repeat goes out at its time and is answered; its next run is ten minutes after that", async () => {
    const st = await pollState(c, ids().repeat!, (x) => !x.busy && texts(x, "user").includes("tick from the old home") && texts(x, "assistant").length === 1 && x, { ms: LEAD + LATE, every: 20 });
    const sent = Date.now();
    expect(sent).toBeGreaterThanOrEqual(dueWall);
    expect(sent - dueWall).toBeLessThan(LATE);
    expect(st.items.find((i: any) => i.type === "user")?.scheduled).toBe(true);
    const v = (await stateOf(c, ids().repeat!)).schedules?.[0];
    expect([v?.runs, v?.next >= fx.scheduleAt + 10 * MIN, v?.next < fx.scheduleAt + 10 * MIN + LATE]).toEqual([1, true, true]);
    // (Stage 6.1g) the old task (the same one: it was never handed off) sleeps until that run, on no signal
    const t = await sleeping("piayn.schedule", ids().repeat!);
    expect([oldTasks.has(t.id), t.state.until, t.state.signals]).toEqual([true, v.next, undefined]);
  }, 30_000);

  test("the paused ones sent nothing (the one-time message's time passed); resumed, it goes out at once; the other stays paused", async () => {
    const before = await stateOf(c, ids().paused!);
    expect([texts(before, "user"), (before.schedules ?? []).map((x: any) => [x.id, typeof x.paused])]).toEqual([[], [["1", "number"], ["2", "number"]]]);
    const r = await c.post(`/api/sessions/${ids().paused}/schedules/1`, { paused: false });
    expect([r.status, r.j.changed]).toEqual([200, true]);
    const st = await pollState(c, ids().paused!, (x) => !x.busy && texts(x, "assistant").length === 1 && x, { ms: LATE });
    expect(texts(st, "user")).toEqual(["paused once from the old home"]);
    expect((st.schedules ?? []).map((x: any) => [x.id, typeof x.paused])).toEqual([["2", "number"]]);
    // (Stage 6.1g) the one still paused: its old task, woken by its old tick, sleeps on its signal only
    const t = await sleeping("piayn.schedule", ids().paused!);
    expect([oldTasks.has(t.id), t.state.until, t.state.signals?.map((x: any) => x.signal)]).toEqual([true, undefined, ["piayn.schedule-changed"]]);
  }, 30_000);

  test("the watch looks again after the restart and tells the agent of the check that failed meanwhile, once", async () => {
    const st = await pollState(c, ids().watch!, (x) => !x.busy && x.items.some((i: any) => i.type === "pr-event") && texts(x, "assistant").length === 1 && x, { ms: LATE });
    const ev = st.items.find((i: any) => i.type === "pr-event");
    expect([ev.number, ev.failed, ev.sha]).toEqual([7, ["test"], "fff1234"]);
    expect(ev.text).toContain("FAIL parser.test.ts after the restart");
    expect(st.prWatches?.[0]).toMatchObject({ id: fx.watch.id, number: 7, status: "watching", sent: 1, checks: "failed" });
    expect(ghCalls().some((a) => a[0] === "pr" && a[1] === "view" && a[2] === "7")).toBe(true);
    // (Stage 6.1h) the old task (the same one) sleeps until its next look, on no signal
    const t = await sleeping("piayn.pr-watch", ids().watch!);
    const w = (await stateOf(c, ids().watch!)).prWatches?.[0];
    expect([t.id, t.state.until, t.state.signals]).toEqual([fx.watch.id, w?.next, undefined]);
    // nothing this code could not take
    expect(s.log()).not.toMatch(/task_too_old|migration_failed|definition_missing/);
  }, 30_000);
});
