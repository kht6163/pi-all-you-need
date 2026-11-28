// Makes tests/fixtures/old-home-tick.tar.gz (Stage 6.1f): a small PIAYN_HOME written by piayn 0e0a383 (wave 6.0,
// pi-durable 1.6.1), whose schedule and PR watch tasks still sleep the old way: until their time or a 60 s tick at most
// (src/schedules.ts SCHEDULE_TICK_MS, src/pr-watch.ts PR_WATCH_TIMING.tick, before D341). tests/old-home-tick.test.ts
// opens it with the code after that change and sees each one go on. Like scripts/old-home-fixture.ts (Stage 5.8a): the
// stub model and the fake gh only (tests/fixtures/fake-gh), no key, no network. Run it on the code the home is to be
// from (it was made at 0e0a383); not again after the change it tests.
//
//   bun scripts/old-home-tick-fixture.ts [out.tar.gz]     (default tests/fixtures/old-home-tick.tar.gz)
//
// What the home holds (fixture.json in the archive names each session and the times):
// - repeat: a repeat every 10 minutes ("tick from the old home"), its first run due REPEAT_IN_MS after it was set
//   (scheduleAt); its task sleeps (until a minute later at most);
// - paused: a one-time message due ONCE_IN_MS after it was set, paused (its time passes while paused), and a repeat every
//   10 minutes, paused too; their tasks sleep, looking again every minute;
// - watch: the session watches PR #7 of github.com/o/n (the fake gh's default: open, one passing check), with the switch
//   "pr-watch" on (data/extensions.json); its first look done, its task sleeps until its next look (3 minutes, a minute
//   at most per sleep).
// The server is stopped (SIGTERM) while all of them sleep. Kept: data/piayn.sqlite (WAL checkpointed, VACUUMed),
// data/projects.json (the test points the project at its own folder), data/extensions.json. Left out: logs, the lock,
// sandbox homes, run/, the workspace's git repository (a watch needs its remote only to start) and auth.json.
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { Database } from "bun:sqlite";
import { client, newSession, pollState } from "../tests/helpers/http.ts";
import { cleanEnv, ROOT } from "../tests/helpers/env.ts";
import { hostGitFor } from "../tests/helpers/git.ts";
import { seedTestProject, startServer, TEST_PROJECT } from "../tests/helpers/server.ts";

/** The repeat's first run, after it is set. */
export const REPEAT_IN_MS = 10 * 60_000;
/** The paused one-time message's time, after it is set (passed by the repeat's time). */
export const ONCE_IN_MS = 5 * 60_000;

cleanEnv();
const out = process.argv[2] ?? join(ROOT, "tests/fixtures/old-home-tick.tar.gz");
const tmp = mkdtempSync(join(tmpdir(), "piayn-old-home-tick-"));
const home = join(tmp, "home"), cfg = join(tmp, "gh-config"), fakeHome = join(tmp, "fake-home");
for (const d of [join(cfg, "fake"), fakeHome]) mkdirSync(d, { recursive: true });
const ENV = { HOME: fakeHome, PIAYN_STUB_TPS: "4000", PIAYN_STALL_LOOK_MS: "3600000", PIAYN_GH: join(ROOT, "tests/fixtures/fake-gh"), GH_CONFIG_DIR: cfg, GH_TOKEN: undefined, GITHUB_TOKEN: undefined };
const durable = JSON.parse(readFileSync(join(ROOT, "node_modules/@earendil-works/pi-durable/package.json"), "utf8")).version;
const commit = Bun.spawnSync(["git", "-C", ROOT, "rev-parse", "--short", "HEAD"]).stdout.toString().trim();

// the project: a git repository on branch feat-x with an origin on github.com (the fake gh's PR #7 is that branch's)
seedTestProject(home);
const ws = join(home, "workspace");
const hostGit = hostGitFor(fakeHome);
writeFileSync(join(ws, "a.txt"), "x\n");
hostGit(ws, ["init", "-q"]);
hostGit(ws, ["add", "-A"]);
hostGit(ws, ["commit", "-qm", "init"]);
hostGit(ws, ["switch", "-q", "-c", "feat-x"]);
hostGit(ws, ["remote", "add", "origin", "https://github.com/o/n.git"]);

const srv = await startServer({ home, seedProject: true, env: ENV });
const c = client(srv.base);
const until = <T>(id: string, pick: (st: any) => T, ms = 30_000) => pollState(c, id, pick, { ms });
const ids: Record<string, string> = {};
const created = (r: { status: number; j: any }, what: string) => { if (r.status !== 201) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.j)}`); return r.j; };
try {
  // a repeat (its task sleeps until its first run, looking again every minute)
  ids.repeat = await newSession(c);
  const rep = created(await c.post(`/api/sessions/${ids.repeat}/schedules`, { when: `every ${REPEAT_IN_MS / 60_000}m tick from the old home` }), "repeat");
  const scheduleAt = Number(rep.schedule.next);

  // a one-time message and a repeat, both paused (handed to new tasks that look again every minute and send nothing)
  ids.paused = await newSession(c);
  const once = created(await c.post(`/api/sessions/${ids.paused}/schedules`, { when: `in ${ONCE_IN_MS / 60_000}m paused once from the old home` }), "once");
  const onceAt = Number(once.schedule.next);
  created(await c.post(`/api/sessions/${ids.paused}/schedules`, { when: `every ${REPEAT_IN_MS / 60_000}m paused repeat from the old home` }), "paused repeat");
  for (const id of ["1", "2"]) {
    const p = await c.post(`/api/sessions/${ids.paused}/schedules/${id}`, { paused: true });
    if (p.status !== 200 || p.j.changed !== true) throw new Error(`pause ${id}: ${p.status} ${JSON.stringify(p.j)}`);
  }

  // a PR watch (the switch on; its first look at once, then it sleeps until the next)
  const sw = await c.post("/api/extensions", { id: "pr-watch", on: true });
  if (sw.status !== 200) throw new Error(`switch: ${sw.status}`);
  ids.watch = await newSession(c);
  const w = created(await c.post(`/api/sessions/${ids.watch}/watch`, {}), "watch");
  const looked = await until(ids.watch, (st) => st.prWatches?.[0]?.checks === "passed" && st.prWatches[0]);
  const watchNext = Number(looked.next);

  // every session idle; then stop while they sleep
  for (const k of ["repeat", "paused", "watch"]) await until(ids[k]!, (st) => !st.busy);
  const fixture = { piDurable: durable, commit, madeAt: Date.now(), project: TEST_PROJECT, sessions: ids, scheduleAt, onceAt, watch: { id: Number(w.id), number: 7, next: watchNext } };
  await srv.stop();

  // the archive's files, from the stopped home
  const keep = join(tmp, "keep");
  mkdirSync(join(keep, "data"), { recursive: true });
  const db = new Database(join(home, "data", "piayn.sqlite"));
  db.run("PRAGMA wal_checkpoint(TRUNCATE)");
  db.run("VACUUM");
  db.close();
  copyFileSync(join(home, "data", "piayn.sqlite"), join(keep, "data", "piayn.sqlite"));
  for (const f of ["projects.json", "extensions.json"]) {
    if (!existsSync(join(home, "data", f))) throw new Error(`no data/${f}`);
    copyFileSync(join(home, "data", f), join(keep, "data", f));
  }
  mkdirSync(join(keep, "workspace"), { recursive: true });
  writeFileSync(join(keep, "fixture.json"), `${JSON.stringify(fixture, null, 1)}\n`);
  mkdirSync(dirname(out), { recursive: true });
  const tar = Bun.spawnSync(["tar", "-czf", out, "--owner=0", "--group=0", "--numeric-owner", "--mtime=2026-11-28", "-C", keep, "."]);
  if (tar.exitCode !== 0) throw new Error(`tar: ${tar.stderr.toString()}`);
  const files: string[] = [];
  const walk = (d: string) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else files.push(`${relative(keep, p)} ${statSync(p).size}`); } };
  walk(keep);
  console.log(`${out}: ${statSync(out).size} bytes (pi-durable ${durable}, ${commit})\n${files.join("\n")}`);
} finally {
  await srv.stop().catch(() => {});
  rmSync(tmp, { recursive: true, force: true });
}
