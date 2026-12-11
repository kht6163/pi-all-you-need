// (Stage 11.6s, D581, RV2 #6) Two host entries that reach one account's home (two names of one machine; a shared NFS
// home): each keeps its runs' records in a folder of its own (~/.cache/piayn/<serverId>/run/<hostId>), so one entry's
// new connection reaps what that entry's earlier connections left, never what the other entry runs now. Before, the
// folder was the server's: the second entry's probe reaped the first one's live bash command (the same machine: its
// group killed; another machine: its record removed). A record an older piayn left in the server's folder itself (the
// upgrade's first connection) is reaped as before: that server is gone.
// Run:
//   bun run t tests/ssh-host-runs.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanEnv, TAG, tmpHome } from "./helpers/env.ts";
import { client, type Client } from "./helpers/http.ts";
import { poll } from "./helpers/poll.ts";
import { startServer, type Srv } from "./helpers/server.ts";
import { fakeSsh, sshEnv } from "./helpers/ssh.ts";
import { hostAdapter } from "../src/ssh/remote-os.ts";
import { SSH_PATHS } from "../src/ssh/types.ts";

cleanEnv();
const others: import("bun").Subprocess[] = [];
afterAll(async () => {
  await srv?.stop();
  for (const p of others) try { p.kill(9); } catch {}
  for (const pid of pidsOf(`sleep 7[12]\\.${TAG}`)) try { process.kill(pid, "SIGKILL"); } catch {}
});
const tmp = tmpHome("piayn-ssh-host-runs-");
const home = join(tmp, "home");
const rhome = join(tmp, "remote-home");
const SERVER = "0123456789abcdef";
const RUNS = join(rhome, ".cache", "piayn", SERVER, "run");
let srv: Srv, c: Client;
const pidsOf = (pattern: string) => Bun.spawnSync(["pgrep", "-xf", pattern]).stdout.toString().split("\n").filter(Boolean).map(Number);
/** every run record under the server's folder: [path relative to it, its pid] */
const records = (dir = RUNS, rel = ""): [string, number][] => {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((n): [string, number][] => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return records(p, `${rel}${n}/`);
    if (!n.endsWith(".json")) return [];
    try { return [[`${rel}${n}`, Number(JSON.parse(readFileSync(p, "utf8")).pid)]]; } catch { return []; }
  });
};
const addHost = async (dest: string) => {
  const r = await c.post("/api/ssh/resolve", { dest });
  expect(r.status).toBe(200);
  const add = await c.post("/api/ssh/hosts", { dest, expect: r.j.hash });
  expect(add.status).toBe(201);
  const id = String(add.j.id);
  await poll(`${dest} ready`, async () => (await c.get("/api/ssh")).j.hosts.find((h: any) => h.id === id)?.state === "ready", { ms: 30_000 });
  return id;
};

beforeAll(async () => {
  // two names of one machine: one remote home
  const f = fakeSsh(tmp, { home: rhome, config: "Host lan\n  HostName 192.0.2.91\nHost tail\n  HostName 192.0.2.92\n" });
  mkdirSync(join(rhome, "proj"), { recursive: true });
  // the server's id known before its first host (the hosts file as an earlier piayn left it)
  mkdirSync(join(home, "data", "ssh"), { recursive: true, mode: 0o700 });
  writeFileSync(join(home, SSH_PATHS.hosts), JSON.stringify({ v: 1, serverId: SERVER, hosts: [] }), { mode: 0o600 });
  srv = await startServer({ home, env: sshEnv(f), seedProject: true });
  c = client(srv.base);
  expect((await c.post("/api/extensions", { id: "ssh", on: true })).status).toBe(200);
}, 60_000);

describe("two host entries, one home", () => {
  test("the second entry's connection leaves the first one's live command and its record; an older piayn's record is reaped", async () => {
    // a command an older piayn's helper left (its record in the server's folder itself: no host entry)
    const old = Bun.spawn(["sleep", `71.${TAG}`], { detached: true, stdio: ["ignore", "ignore", "ignore"] });
    others.push(old);
    await poll("the older run", () => pidsOf(`sleep 71\\.${TAG}`).length === 1, { ms: 5000 });
    mkdirSync(RUNS, { recursive: true, mode: 0o700 });
    writeFileSync(join(RUNS, `${"c".repeat(32)}.json`), JSON.stringify({ pid: old.pid, pgid: old.pid, start: hostAdapter().startTime(old.pid) }), { mode: 0o600 });

    const a = await addHost("lan");
    await poll("the older run reaped", () => pidsOf(`sleep 71\\.${TAG}`).length === 0, { ms: 5000 });
    expect(records()).toEqual([]);

    const p = await c.post("/api/projects", { host: a, path: "~/proj" });
    expect(p.status).toBe(201);
    const sid = String((await c.post("/api/sessions", { projectId: p.j.id })).j.id);
    expect((await c.post(`/api/sessions/${sid}/messages`, { text: `STUB_BASH:sleep 72.${TAG}` })).status).toBe(202);
    let pid = 0;
    await poll("the command on the first entry", () => (pid = pidsOf(`sleep 72\\.${TAG}`)[0] ?? 0) > 0 && records().some(([, x]) => x === pid), { ms: 20_000 });
    const mine = records().filter(([, x]) => x === pid);

    await addHost("tail");
    expect([pidsOf(`sleep 72\\.${TAG}`), records().filter(([, x]) => x === pid)]).toEqual([[pid], mine]);
    // (in the first entry's folder)
    expect(mine).toEqual([[expect.stringMatching(new RegExp(`^${a}/[0-9a-f]{32}\\.json$`)), pid]]);

    expect((await c.post(`/api/sessions/${sid}/abort`, {})).status).toBeLessThan(300);
    await poll("the command stopped", () => pidsOf(`sleep 72\\.${TAG}`).length === 0, { ms: 10_000 });
    expect((await c.post(`/api/projects/${p.j.id}/remove`, { sessions: "delete" })).status).toBe(200);
    ids = { a, b: (await c.get("/api/ssh")).j.hosts.find((h: any) => h.id !== a).id };
  }, 90_000);

  // (Stage 11.8d, D581's limit) a removed entry's folder: reaped once and removed while its host is connected (as D406's
  // MCP folder); a host not connected keeps it (it is never connected for this)
  test("removing a connected entry ends what its folder records and removes it; the other entry's stays; a host not connected keeps its own", async () => {
    const orphan = async (n: string, host: string) => {
      const p = Bun.spawn(["sleep", `${n}.${TAG}`], { detached: true, stdio: ["ignore", "ignore", "ignore"] });
      others.push(p);
      await poll(`sleep ${n}`, () => pidsOf(`sleep ${n}\\.${TAG}`).length === 1, { ms: 5000 });
      mkdirSync(join(RUNS, host), { recursive: true, mode: 0o700 });
      writeFileSync(join(RUNS, host, `${n.repeat(16)}.json`), JSON.stringify({ pid: p.pid, pgid: p.pid, start: hostAdapter().startTime(p.pid) }), { mode: 0o600 });
    };
    await orphan("73", ids.a);
    await orphan("74", ids.b);
    expect((await c.post(`/api/ssh/hosts/${ids.b}/remove`, {})).status).toBe(200);
    await poll("the removed entry's orphan ended", () => pidsOf(`sleep 74\\.${TAG}`).length === 0, { ms: 5000 });
    expect([existsSync(join(RUNS, ids.b)), pidsOf(`sleep 73\\.${TAG}`).length, records().map(([r]) => r)]).toEqual([false, 1, [`${ids.a}/${"73".repeat(16)}.json`]]);

    // the first entry, not connected: its folder stays
    expect((await c.post(`/api/ssh/hosts/${ids.a}/disconnect`, {})).status).toBe(200);
    expect((await c.post(`/api/ssh/hosts/${ids.a}/remove`, {})).status).toBe(200);
    expect([pidsOf(`sleep 73\\.${TAG}`).length, records().map(([r]) => r)]).toEqual([1, [`${ids.a}/${"73".repeat(16)}.json`]]);
  }, 60_000);
});
let ids: { a: string; b: string };
