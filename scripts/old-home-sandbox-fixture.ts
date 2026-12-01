// Makes tests/fixtures/old-home-sandbox.tar.gz (Stage 6.4f, D351): a PIAYN_HOME of the last version with the bwrap
// sandbox (made on main 02b567f, Stage 6.3i: run it on such a checkout; since Stage 6.5a, D353, a later one stops at
// "the switch": the host-projects switch and its route are gone),
// so tests/old-home-sandbox.test.ts can open it with the host-only runner and see what an upgrade keeps, drops and
// reads. The stub model only, no key, no gh, no network.
//
//   bun scripts/old-home-sandbox-fixture.ts [out.tar.gz]     (default tests/fixtures/old-home-sandbox.tar.gz)
//
// What the home holds (fixture.json in the archive names the projects, the sessions and the commit):
// - two local projects: "sandboxed" (the seeded workspace, its sandbox on) and "hostmode" (added while the host-projects
//   switch was on: projects.json sandboxOff set, D221), the switch on in data/extensions.json;
// - a session in each that ran the agent's bash: the sandboxed one wrote a dotfile into its scratch HOME
//   (homes/<project id>/.from-the-sandbox, HOME /run/piayn/home), the host-mode one into the commands' HOME;
// - the sandbox's run files the server wrote (data/run/fwd.py, entry.sh, node-proxy.cjs, entry-host.sh, sh/<id>, and
//   the proxy's folder data/run/proxy), a sandbox-allowlist.txt of the owner's.
// Kept: data/piayn.sqlite (WAL checkpointed, VACUUMed), data/projects.json, data/extensions.json, homes/, those run files,
// sandbox-allowlist.txt, the two project folders (projects/<name>). Left out: logs, the lock, pgids, fs-helper.js, auth.json.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { Database } from "bun:sqlite";
import { client, newSession, pollState, send } from "../tests/helpers/http.ts";
import { cleanEnv, ROOT } from "../tests/helpers/env.ts";
import { startServer, TEST_PROJECT } from "../tests/helpers/server.ts";

cleanEnv();
const out = process.argv[2] ?? join(ROOT, "tests/fixtures/old-home-sandbox.tar.gz");
const tmp = mkdtempSync(join(tmpdir(), "piayn-old-sb-home-"));
const home = join(tmp, "home");
const ENV = { HOME: join(tmp, "fake-home"), PIAYN_STUB_TPS: "4000" };
mkdirSync(ENV.HOME, { recursive: true });
const commit = Bun.spawnSync(["git", "-C", ROOT, "rev-parse", "--short", "HEAD"]).stdout.toString().trim();

const srv = await startServer({ home, seedProject: true, env: ENV });
const c = client(srv.base);
const bash = async (id: string, command: string) => {
  await send(c, id, `STUB_TOOL:bash ${JSON.stringify({ command })}`);
  return pollState(c, id, (st) => !st.busy && (st.items ?? []).filter((i: any) => i.type === "tool").at(-1)?.status === "done" && (st.items ?? []).filter((i: any) => i.type === "tool").at(-1), { ms: 30_000 });
};
try {
  if ((await c.post("/api/extensions", { id: "host-projects", on: true })).status !== 200) throw new Error("the switch");
  const hostDir = join(tmp, "hostproj");
  mkdirSync(hostDir, { recursive: true });
  const added = await c.post("/api/projects", { path: hostDir });
  if (added.status !== 201 || added.j.sandbox?.active !== true) throw new Error(`the host-mode project: ${JSON.stringify(added.j)}`);
  const sessions = { sandboxed: await newSession(c), hostmode: String((await c.post("/api/sessions", { projectId: added.j.id })).j.id) };
  const a = await bash(sessions.sandboxed, "echo from the sandbox > ~/.from-the-sandbox; echo \"HOME=$HOME\"; hostname");
  if (!String(a.output).includes("HOME=/run/piayn/home") || !String(a.output).includes("piayn-sandbox")) throw new Error(`not a sandbox: ${a.output}`);
  const b = await bash(sessions.hostmode, "echo \"HOME=$HOME\"; hostname");
  if (String(b.output).includes("piayn-sandbox")) throw new Error(`a sandbox: ${b.output}`);
  writeFileSync(join(home, "sandbox-allowlist.txt"), "# the owner's list\nregistry.npmjs.org\n", { mode: 0o600 });
  const fixture = { commit, madeAt: Date.now(), projects: { sandboxed: TEST_PROJECT, hostmode: String(added.j.id) }, sessions };
  await srv.stop();

  const keep = join(tmp, "keep");
  mkdirSync(join(keep, "data", "run"), { recursive: true });
  const db = new Database(join(home, "data", "piayn.sqlite"));
  db.run("PRAGMA wal_checkpoint(TRUNCATE)");
  db.run("VACUUM");
  db.close();
  for (const f of ["piayn.sqlite", "projects.json", "extensions.json"]) cpSync(join(home, "data", f), join(keep, "data", f));
  for (const f of ["fwd.py", "entry.sh", "node-proxy.cjs", "entry-host.sh", "sh", "proxy"]) {
    if (!existsSync(join(home, "data", "run", f))) throw new Error(`no data/run/${f}`);
    cpSync(join(home, "data", "run", f), join(keep, "data", "run", f), { recursive: true });
  }
  rmSync(join(keep, "data", "run", "proxy", "proxy.sock"), { force: true }); // (a socket: tar keeps no socket)
  writeFileSync(join(keep, "data", "run", "proxy", ".kept"), ""); // (so the folder is in the archive)
  cpSync(join(home, "homes"), join(keep, "homes"), { recursive: true });
  cpSync(join(home, "sandbox-allowlist.txt"), join(keep, "sandbox-allowlist.txt"));
  cpSync(join(home, "workspace"), join(keep, "projects", "sandboxed"), { recursive: true });
  cpSync(hostDir, join(keep, "projects", "hostmode"), { recursive: true });
  writeFileSync(join(keep, "fixture.json"), `${JSON.stringify(fixture, null, 1)}\n`);
  mkdirSync(dirname(out), { recursive: true });
  const tar = Bun.spawnSync(["tar", "-czf", out, "--owner=0", "--group=0", "--numeric-owner", "--mtime=2026-12-01", "-C", keep, "."]);
  if (tar.exitCode !== 0) throw new Error(`tar: ${tar.stderr.toString()}`);
  const files: string[] = [];
  const walk = (d: string) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else files.push(`${relative(keep, p)} ${statSync(p).size}`); } };
  walk(keep);
  console.log(`${out}: ${statSync(out).size} bytes (${commit})\n${files.join("\n")}`);
} finally {
  await srv.stop().catch(() => {});
  rmSync(tmp, { recursive: true, force: true });
}
