// Makes tests/fixtures/old-home-ask.tar.gz (Stage 6.1c): a small PIAYN_HOME in which Ask cards wait, written by this
// checkout, so tests/old-home-ask.test.ts can open it with a later checkout and see that the waiting cards go on. Made
// at 0e0a383 (wave 6.0's main, pi-durable 1.6.1), whose ask tool waited in the server's memory (src/ask.ts AskBoard): its
// tool calls were in their `execute` phase (replay safe) when the server stopped, so the upgrade's first start runs them
// again. The stub model only, no key, no gh, no network.
//
//   bun scripts/old-home-ask-fixture.ts [out.tar.gz]     (default tests/fixtures/old-home-ask.tar.gz)
//
// What the home holds (fixture.json in the archive names each session and its card as the old server showed it): three
// sessions whose run waits on an Ask card of two questions (QUESTIONS): `answer`, `chat` and `stop` (what the test does
// with each). The server is stopped (SIGTERM) while the three wait. Kept: data/piayn.sqlite (WAL checkpointed, VACUUMed),
// data/projects.json (the test points the project at its own folder). Left out: logs, the lock, sandbox homes, run/ and
// auth.json (the test server makes its own).
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { Database } from "bun:sqlite";
import { client, newSession, pollState, send } from "../tests/helpers/http.ts";
import { cleanEnv, ROOT } from "../tests/helpers/env.ts";
import { startServer, TEST_PROJECT } from "../tests/helpers/server.ts";

/** The card's questions (the same in every session). */
export const QUESTIONS = [
  { header: "Database", question: "Which database?", options: [{ label: "Postgres", description: "One server" }, { label: "SQLite", description: "A file" }] },
  { header: "Parts", question: "Which parts?", options: [{ label: "API" }, { label: "UI" }, { label: "CLI" }], multiSelect: true },
];

cleanEnv();
const out = process.argv[2] ?? join(ROOT, "tests/fixtures/old-home-ask.tar.gz");
const tmp = mkdtempSync(join(tmpdir(), "piayn-old-home-ask-"));
const home = join(tmp, "home");
const ENV = { HOME: join(tmp, "fake-home"), PIAYN_STUB_TPS: "4000", PIAYN_STALL_LOOK_MS: "3600000" };
mkdirSync(ENV.HOME, { recursive: true });
const durable = JSON.parse(readFileSync(join(ROOT, "node_modules/@earendil-works/pi-durable/package.json"), "utf8")).version;
const commit = Bun.spawnSync(["git", "-C", ROOT, "rev-parse", "--short", "HEAD"]).stdout.toString().trim();

const srv = await startServer({ home, seedProject: true, env: ENV });
const c = client(srv.base);
const ids: Record<string, string> = {};
const cards: Record<string, unknown> = {};
try {
  for (const k of ["answer", "chat", "stop"]) {
    ids[k] = await newSession(c);
    // the message box's route: a person's message (D332), so the call may ask
    await send(c, ids[k]!, `STUB_TOOL:ask ${JSON.stringify({ questions: QUESTIONS })}`);
    cards[k] = await pollState(c, ids[k]!, (st) => st.busy && st.asks?.[0], { ms: 30_000, what: `${k}: the card` });
  }
  const rows = (await c.get(`/api/sessions?projectId=${TEST_PROJECT}`)).j;
  const asking = (Array.isArray(rows) ? rows : rows.sessions ?? []).filter((r: any) => r.asking).map((r: any) => String(r.id)).sort();
  if (asking.join() !== Object.values(ids).sort().join()) throw new Error(`asking rows: ${asking.join()}`);
  const fixture = { piDurable: durable, commit, madeAt: Date.now(), project: TEST_PROJECT, sessions: ids, cards, questions: QUESTIONS };
  await srv.stop();

  // the archive's files, from the stopped home
  const keep = join(tmp, "keep");
  mkdirSync(join(keep, "data"), { recursive: true });
  const db = new Database(join(home, "data", "piayn.sqlite"));
  db.run("PRAGMA wal_checkpoint(TRUNCATE)");
  db.run("VACUUM");
  db.close();
  copyFileSync(join(home, "data", "piayn.sqlite"), join(keep, "data", "piayn.sqlite"));
  copyFileSync(join(home, "data", "projects.json"), join(keep, "data", "projects.json"));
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
