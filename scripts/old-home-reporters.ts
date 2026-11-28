// Makes tests/fixtures/old-home-reporters.tar.gz (Stage 6.1l): a small PIAYN_HOME whose reporters were waiting for a
// message in another session when its server stopped, written by this checkout's code (main 0e0a383 when it was made:
// every reporter still held its own wait, src/durable-wait.ts settleSubmission / followHeld, before D343's notify), so
// tests/old-home-reporters.test.ts can open it with later code and see each one's answer come back once. The stub
// model only, no key, no gh, no network.
//
//   bun scripts/old-home-reporters.ts [out.tar.gz]     (default tests/fixtures/old-home-reporters.tar.gz)
//
// What the home holds (fixture.json in the archive names each session and the reporters' tasks with their phases):
// - sub: a parent whose child (worker) works on a command, with the parent's second message queued behind it (two
//   piayn.subagent-reporter tasks in phase "deliver");
// - subHeld: a parent whose child (holder) a person stopped while the parent's message waited in its queue (held: its
//   reporter in phase "follow");
// - team: a lead whose member (mate) works on a person's command, with the lead's message queued behind it (its
//   piayn.team-reporter in phase "wait"; the start's own answered before);
// - pip: PiP's message queued in a session at work on a person's command (piayn.pip-follow in phase "wait");
// - wf: a parent whose one-node workflow's node works on its brief (piayn.workflow-node in phase "deliver").
// Every command is a long sleep the server's stop ends (its sandbox goes with it); the new server's runs take that call
// as interrupted and answer. Kept: data/piayn.sqlite (WAL checkpointed, VACUUMed), data/projects.json (the test points
// the project at its own folder), the workspace's .piayn files. Left out: logs, the lock, sandbox homes, run/, auth.json.
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { Database } from "bun:sqlite";
import { client, newSession, pollState, send, stateOf } from "../tests/helpers/http.ts";
import { cleanEnv, ROOT } from "../tests/helpers/env.ts";
import { startServer, TEST_PROJECT } from "../tests/helpers/server.ts";

/** The reporters' tasks this home must hold when the server stops: kind -> its phases (in id order). */
export const REPORTERS = {
  "piayn.subagent-reporter": ["deliver", "deliver", "follow"],
  "piayn.team-reporter": ["wait"],
  "piayn.pip-follow": ["wait"],
  "piayn.workflow-node": ["deliver"],
} as const;

cleanEnv();
const out = process.argv[2] ?? join(ROOT, "tests/fixtures/old-home-reporters.tar.gz");
const tmp = mkdtempSync(join(tmpdir(), "piayn-old-reporters-"));
const home = join(tmp, "home");
const ENV = { HOME: join(tmp, "fake-home"), PIAYN_STUB_TPS: "4000", PIAYN_SUBAGENT_GATHER_MS: "60", PIAYN_STALL_LOOK_MS: "3600000", PIAYN_PIP_GATHER_MS: "60" };
mkdirSync(ENV.HOME, { recursive: true });
const durable = JSON.parse(readFileSync(join(ROOT, "node_modules/@earendil-works/pi-durable/package.json"), "utf8")).version;
const commit = Bun.spawnSync(["git", "-C", ROOT, "rev-parse", "--short", "HEAD"]).stdout.toString().trim();
/** A command that works until the server stops (a marker in its argument: nothing else runs it). */
const LONG = `STUB_BASH:sleep 600.${process.pid}`;

const srv = await startServer({ home, seedProject: true, env: ENV });
const c = client(srv.base);
const until = <T>(id: string, pick: (st: any) => T, ms = 30_000) => pollState(c, id, pick, { ms });
const tools = (st: any) => (st.items ?? []).filter((x: any) => x.type === "tool");
const done = (t: any) => t && t.status !== "pending" && t.status !== "running";
/** One tool call (STUB_TOOL) in `id`, its card once done and the session idle. */
async function call(id: string, name: string, args: unknown) {
  const before = tools(await stateOf(c, id)).at(-1)?.id;
  await send(c, id, `STUB_TOOL:${name} ${JSON.stringify(args)}`);
  const t = await until(id, (st) => { const t = tools(st).at(-1); return !st.busy && t && t.id !== before && done(t) ? t : undefined; });
  if (t.status === "error") throw new Error(`${name}: ${t.output}`);
  return t;
}
const working = (id: string) => until(id, (st) => st.busy && tools(st).at(-1)?.status === "running");
const queued = (id: string, n = 1) => until(id, (st) => (st.items ?? []).filter((i: any) => i.queued).length >= n);
const ids: Record<string, string> = {};
try {
  if ((await c.post("/api/extensions", { id: "teams", on: true })).status !== 200) throw new Error("teams switch");

  // sub: a child at work, the parent's second message queued behind it
  ids.sub = await newSession(c);
  await call(ids.sub, "subagent", { action: "spawn", name: "worker", message: LONG });
  ids.worker = String((await until(ids.sub, (st) => (st.subagents ?? []).find((s: any) => s.name === "worker")?.id)));
  await working(ids.worker);
  await call(ids.sub, "subagent", { action: "message", name: "worker", message: "queued for worker", followUp: true });
  await queued(ids.worker);

  // subHeld: the parent's queued message held by a person's Stop of the child (the parent told it waits)
  ids.subHeld = await newSession(c);
  await call(ids.subHeld, "subagent", { action: "spawn", name: "holder", message: LONG });
  ids.holder = String((await until(ids.subHeld, (st) => (st.subagents ?? []).find((s: any) => s.name === "holder")?.id)));
  await working(ids.holder);
  await call(ids.subHeld, "subagent", { action: "message", name: "holder", message: "held for holder", followUp: true });
  await queued(ids.holder);
  const stop = await c.post(`/api/sessions/${ids.holder}/abort`, {});
  if (stop.j?.held !== 1) throw new Error(`Stop held ${JSON.stringify(stop.j)}`);
  await until(ids.subHeld, (st) => !st.busy && (st.items ?? []).some((x: any) => x.type === "subagent-report" && /your message waits there, held/.test(String(x.text))));

  // team: the member at work on a person's command (a lead's message reaches it as a team message, not a command), the
  // lead's message queued behind it
  ids.team = await newSession(c);
  const started = await call(ids.team, "team", { action: "start", name: "mate", message: "hi" });
  ids.mate = /\(session (\d+)\)/.exec(String(started.output))?.[1] ?? "";
  await until(ids.team, (st) => !st.busy && (st.items ?? []).some((x: any) => x.type === "team-message" && x.note === "answer"));
  await send(c, ids.mate, LONG);
  await working(ids.mate);
  await call(ids.team, "team", { action: "send", to: "mate", message: "queued for mate" });
  await queued(ids.mate);

  // pip: PiP's message queued in a session at work on a person's command
  ids.pip = String((await c.post("/api/pip/open", {})).j.id);
  ids.target = await newSession(c);
  await send(c, ids.target, LONG);
  await working(ids.target);
  await call(ids.pip, "session_read", { session: ids.target });
  await call(ids.pip, "session_send", { session: ids.target, message: "queued from pip" });
  await queued(ids.target);

  // wf: a one-node workflow whose node works on its brief (the guide first: a start before it is refused once)
  ids.wf = await newSession(c);
  await call(ids.wf, "subagent", { action: "workflow", workflow: { op: "guide" } });
  await call(ids.wf, "subagent", { action: "workflow", workflow: { op: "start", nodes: [{ id: "a", brief: LONG, writes: ["scratch/**"] }] } });
  ids.node = String((await until(ids.wf, (st) => (st.subagents ?? []).find((s: any) => s.name === "wf1-a")?.id)));
  await working(ids.node);

  for (const k of ["sub", "subHeld", "team", "pip", "wf", "holder"]) await until(ids[k]!, (st) => !st.busy);
  await srv.stop();

  // the reporters' tasks as the stopped home holds them
  const db = new Database(join(home, "data", "piayn.sqlite"));
  db.run("PRAGMA wal_checkpoint(TRUNCATE)");
  const rows = db.query("SELECT id, json_extract(record, '$.kind') AS kind, status, json_extract(record, '$.state.checkpoint.phase') AS phase FROM tasks WHERE status != 'terminal' ORDER BY id").all() as any[];
  const reporters: Record<string, string[]> = {};
  for (const r of rows) if (r.kind in REPORTERS) (reporters[r.kind] ??= []).push(String(r.phase));
  for (const [k, want] of Object.entries(REPORTERS)) {
    if (JSON.stringify(reporters[k] ?? []) !== JSON.stringify(want)) throw new Error(`${k}: ${JSON.stringify(reporters[k])}, not ${JSON.stringify(want)}`);
  }
  db.run("VACUUM");
  db.close();
  const fixture = { piDurable: durable, commit, madeAt: Date.now(), project: TEST_PROJECT, sessions: ids, reporters };

  // the archive's files, from the stopped home
  const keep = join(tmp, "keep");
  mkdirSync(join(keep, "data"), { recursive: true });
  copyFileSync(join(home, "data", "piayn.sqlite"), join(keep, "data", "piayn.sqlite"));
  for (const f of ["projects.json"]) if (existsSync(join(home, "data", f))) copyFileSync(join(home, "data", f), join(keep, "data", f));
  const ws = join(home, "workspace");
  mkdirSync(join(keep, "workspace"), { recursive: true });
  if (existsSync(join(ws, ".piayn"))) cpSync(join(ws, ".piayn"), join(keep, "workspace", ".piayn"), { recursive: true });
  writeFileSync(join(keep, "fixture.json"), `${JSON.stringify(fixture, null, 1)}\n`);
  mkdirSync(dirname(out), { recursive: true });
  const tar = Bun.spawnSync(["tar", "-czf", out, "--owner=0", "--group=0", "--numeric-owner", "--mtime=2026-11-28", "-C", keep, "."]);
  if (tar.exitCode !== 0) throw new Error(`tar: ${tar.stderr.toString()}`);
  const files: string[] = [];
  const walk = (d: string) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else files.push(`${relative(keep, p)} ${statSync(p).size}`); } };
  walk(keep);
  console.log(`${out}: ${statSync(out).size} bytes (pi-durable ${durable}, ${commit})\n${JSON.stringify(reporters)}\n${files.join("\n")}`);
} finally {
  await srv.stop().catch(() => {});
  rmSync(tmp, { recursive: true, force: true });
}
