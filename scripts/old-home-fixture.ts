// Makes tests/fixtures/old-home.tar.gz (Stage 5.8a): a small PIAYN_HOME written by this checkout's pi-durable (1.5.2
// when it was made), so tests/old-home.test.ts can open it with a later pi-durable and see that everything still reads
// and that its sleeping tasks wake on time. The stub model only, no key, no gh, no network.
//
//   bun scripts/old-home-fixture.ts [out.tar.gz]     (default tests/fixtures/old-home.tar.gz)
//
// What the home holds (fixture.json in the archive names each session and the times):
// - done: a finished conversation (a message and its answer);
// - held: a run stopped by a person while two messages waited (Stop holds them: src/queue-hold.ts);
// - subagent: a parent whose child (helper) answered, its report in the parent;
// - workflow: a parent whose two-node workflow run (wf1) completed, its report in the parent, the nodes' answer files;
// - schedule: a one-time scheduled message, due SCHEDULE_IN_MS after it was set (its durable task sleeps);
// - limit: a run waiting out a provider limit (STUB_LIMIT) until LIMIT_BEFORE_MS before the schedule's time (a live
//   pi.generation task in its poll sleep when the server stopped; before: the limit is the stub model's, so the
//   scheduled message's run would wait for it too). No jitter on the limit's end (PIAYN_LIMIT_TUNING).
// The server is stopped (SIGTERM) while the last two sleep. Kept: data/piayn.sqlite (WAL checkpointed, VACUUMed),
// data/projects.json (the test points the project at its own folder), data/limits.json, the workspace's .piayn files.
// Left out: logs, the lock, sandbox homes, run/ and auth.json (the test server makes its own).
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { Database } from "bun:sqlite";
import { gate } from "../tests/helpers/gate.ts";
import { client, newSession, pollState, send, waitReply } from "../tests/helpers/http.ts";
import { cleanEnv, ROOT } from "../tests/helpers/env.ts";
import { startServer, TEST_PROJECT } from "../tests/helpers/server.ts";

/** The scheduled message's due time, after it is set. */
export const SCHEDULE_IN_MS = 10 * 60_000;
/** The limit's end, before the scheduled message's due time. */
export const LIMIT_BEFORE_MS = 2_000;

cleanEnv();
const out = process.argv[2] ?? join(ROOT, "tests/fixtures/old-home.tar.gz");
const tmp = mkdtempSync(join(tmpdir(), "piayn-old-home-"));
const home = join(tmp, "home");
// (as tests/subagents.test.ts and tests/workflows.test.ts: quick stub answers, a quick report, no stall look)
const ENV = { HOME: join(tmp, "fake-home"), PIAYN_STUB_TPS: "4000", PIAYN_SUBAGENT_GATHER_MS: "60", PIAYN_STALL_LOOK_MS: "3600000", PIAYN_LIMIT_TUNING: JSON.stringify({ resetJitterMs: [0, 0] }) };
mkdirSync(ENV.HOME, { recursive: true });
const durable = JSON.parse(readFileSync(join(ROOT, "node_modules/@earendil-works/pi-durable/package.json"), "utf8")).version;
const commit = Bun.spawnSync(["git", "-C", ROOT, "rev-parse", "--short", "HEAD"]).stdout.toString().trim();

const srv = await startServer({ home, seedProject: true, env: ENV });
const c = client(srv.base);
const until = <T>(id: string, pick: (st: any) => T, ms = 30_000) => pollState(c, id, pick, { ms });
const toolMsg = (args: unknown) => `STUB_TOOL:subagent ${JSON.stringify(args)}`;
const reports = (st: any) => (st.items ?? []).filter((x: any) => x.type === "subagent-report");
const ids: Record<string, string> = {};
try {
  // a finished conversation
  ids.done = await newSession(c);
  await send(c, ids.done, "hello from the old home");
  await waitReply(c, ids.done, "stub reply: hello from the old home");

  // a Stop while two messages waited: both held
  ids.held = await newSession(c);
  await send(c, ids.held, gate(tmp, "never").hold);
  await until(ids.held, (st) => st.busy && st.items.some((i: any) => i.type === "assistant" && i.live));
  await send(c, ids.held, "held first", { whenBusy: "steer", requestId: "old-held-1" });
  await send(c, ids.held, "held second", { whenBusy: "followUp", requestId: "old-held-2" });
  const stop = await c.post(`/api/sessions/${ids.held}/abort`, {});
  if (stop.j?.held !== 2) throw new Error(`Stop held ${JSON.stringify(stop.j)}`);
  await until(ids.held, (st) => !st.busy && (st.held ?? []).length === 2);

  // a subagent that answered
  ids.subagent = await newSession(c);
  await send(c, ids.subagent, toolMsg({ action: "spawn", name: "helper", message: "child work" }));
  const sub = await until(ids.subagent, (st) => !st.busy && reports(st).length === 1 && st);
  ids.child = String((sub.subagents ?? []).find((s: any) => s.name === "helper")?.id);

  // a completed workflow (the guide first: a start before it is refused once)
  ids.workflow = await newSession(c);
  await send(c, ids.workflow, toolMsg({ action: "workflow", workflow: { op: "guide" } }));
  await until(ids.workflow, (st) => !st.busy && st.items.some((i: any) => i.type === "tool" && i.status !== "running" && i.status !== "pending"));
  await send(c, ids.workflow, toolMsg({ action: "workflow", workflow: { op: "start", nodes: [{ id: "a", brief: "first step", toolset: "read-only" }, { id: "b", brief: "second step", dependsOn: ["a"], toolset: "read-only" }] } }));
  const wf = await until(ids.workflow, (st) => !st.busy && reports(st).length === 1 && (st.workflows ?? []).find((r: any) => r.id === "wf1" && r.status === "completed") && st);
  if (!(wf.workflows ?? []).length) throw new Error("no workflow run");

  // a scheduled message (its task sleeps until then)
  ids.schedule = await newSession(c);
  const sch = await c.post(`/api/sessions/${ids.schedule}/schedules`, { when: `in ${SCHEDULE_IN_MS / 60_000}m scheduled from the old home` });
  if (sch.status !== 201) throw new Error(`schedule: ${sch.status} ${JSON.stringify(sch.j)}`);
  const scheduleAt = Number(sch.j.schedule.next);

  // a run waiting out a limit (until shortly before the scheduled message's time)
  ids.limit = await newSession(c);
  const limitUntil = scheduleAt - LIMIT_BEFORE_MS;
  await send(c, ids.limit, `STUB_LIMIT:${JSON.stringify({ until: limitUntil })}`);
  await until(ids.limit, (st) => st.limit && st.busy);

  // every other session idle; then stop while the two sleep
  for (const k of ["done", "held", "subagent", "child", "workflow", "schedule"]) await until(ids[k]!, (st) => !st.busy);
  const fixture = { piDurable: durable, commit, madeAt: Date.now(), project: TEST_PROJECT, sessions: ids, scheduleAt, limitUntil };
  await srv.stop();

  // the archive's files, from the stopped home
  const keep = join(tmp, "keep");
  mkdirSync(join(keep, "data"), { recursive: true });
  const db = new Database(join(home, "data", "piayn.sqlite"));
  db.run("PRAGMA wal_checkpoint(TRUNCATE)");
  db.run("VACUUM");
  db.close();
  copyFileSync(join(home, "data", "piayn.sqlite"), join(keep, "data", "piayn.sqlite"));
  for (const f of ["projects.json", "limits.json"]) if (existsSync(join(home, "data", f))) copyFileSync(join(home, "data", f), join(keep, "data", f));
  const ws = join(home, "workspace");
  mkdirSync(join(keep, "workspace"), { recursive: true });
  if (existsSync(join(ws, ".piayn"))) cpSync(join(ws, ".piayn"), join(keep, "workspace", ".piayn"), { recursive: true });
  writeFileSync(join(keep, "fixture.json"), `${JSON.stringify(fixture, null, 1)}\n`);
  mkdirSync(dirname(out), { recursive: true });
  const tar = Bun.spawnSync(["tar", "-czf", out, "--owner=0", "--group=0", "--numeric-owner", "--mtime=2026-11-27", "-C", keep, "."]);
  if (tar.exitCode !== 0) throw new Error(`tar: ${tar.stderr.toString()}`);
  const files: string[] = [];
  const walk = (d: string) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else files.push(`${relative(keep, p)} ${statSync(p).size}`); } };
  walk(keep);
  console.log(`${out}: ${statSync(out).size} bytes (pi-durable ${durable}, ${commit})\n${files.join("\n")}`);
} finally {
  await srv.stop().catch(() => {});
  rmSync(tmp, { recursive: true, force: true });
}
