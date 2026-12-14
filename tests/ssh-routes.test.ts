// The SSH routes (Stage 3.9c, D161; the wiki's SSH remote projects design §4.4, §4.6): a test server with the fake
// ssh (sshEnv) and the switch `ssh` (49, default off; on in auth off — Q11's accepted risk): GET /api/ssh, aliases,
// resolve, add (expect: the summary's hash), edit, approve after config_changed, test, disconnect, remove (host_in_use
// while a remote project uses it), the SSH_ERRORS codes with their statuses and params, `event: ssh` on an open
// stream, the peer in the log, the switch off, and the shared per-minute cap of the config-reading calls, [test]
// included since Stage 6.6u (last: it holds for a minute). Since Stage 6.6a (D355) a local project holding $PIAYN_HOME
// and the ssh folders stops nothing. A ProxyJump piayn cannot rebuild answers its why (Stage 6.6u, D359).
// (Stage 12.3t) Every test here waits on real processes: a connection is a chain of about ten (the fake ssh's master,
// probe and sync, the helper's hash, install, env, reap and bg — each a bun start), 0.5 s alone, 4.8-5.0 s on a
// quarter of one core (load 36-52 in the merge lane), up to 9.9 s on a seventh. Each wait ends on its event (poll on
// the state, the stream, the log); its cap and the test's timeout are only hang guards, sized for that chain on a
// starved core (CONNECT_MS) and the timeout above the sum of a test's caps (TEST_MS). Nothing asserts a duration. Under bun's
// default 5 s the runner cut "add" inside its own 10 s wait, and a timed-out test makes bun test SIGTERM every
// subprocess the file spawned, beforeAll's server too: that server stopped (`503 server_starting {phase: "stop"}`,
// src/early-listen.ts) and the six tests after it failed on its stop.
// Run:
//   bun test tests/ssh-routes.test.ts
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SSH_PATHS } from "../src/ssh/types.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, sseEvents, type Client } from "./helpers/http.ts";
import { poll } from "./helpers/poll.ts";
import { startServer, waitLog, type Srv } from "./helpers/server.ts";
import { fakeSsh, sshEnv, type FakeSsh } from "./helpers/ssh.ts";

/** A first connection's hang guard (see the header): its chain of about ten process starts on a starved core. */
const CONNECT_MS = 20_000;
/** Each test's hang guard (see the header): above the sum of a test's caps ("add": CONNECT_MS, 5 s, two waitLog 10 s). */
const TEST_MS = 60_000;
setDefaultTimeout(TEST_MS);

cleanEnv();
const tmp = tmpHome("piayn-ssh-routes-");
const home = join(tmp, "home");
const USED = "hinuseinuse";
let srv: Srv, c: Client, f: FakeSsh;
const events: any[] = [];
const ac = new AbortController();

beforeAll(async () => {
  f = fakeSsh(tmp, { config: "Host devbox\n  HostName 192.0.2.50\nHost other\n  HostName 192.0.2.51\nHost *.wild\n  User w\nHost far*\n  ProxyJump a,b,c,d,e\nHost uri*\n  ProxyJump ssh://jump.example\n" });
  // a host a remote project uses (seeded: the id is known), and that project
  mkdirSync(join(home, "data", "ssh"), { recursive: true, mode: 0o700 });
  writeFileSync(join(home, SSH_PATHS.hosts), JSON.stringify({ v: 1, serverId: "0123456789abcdef", hosts: [{ id: USED, name: "used", dest: "used.example", approved: "0".repeat(64), createdAt: 1, addedBy: "seed" }] }), { mode: 0o600 });
  writeFileSync(join(home, SSH_PATHS.projects), JSON.stringify({ v: 1, projects: [{ id: "premoteaaaa", host: USED, path: "/home/u/p", name: "", color: null, createdAt: 2, lastUsed: 2 }] }), { mode: 0o600 });
  srv = await startServer({ home, env: sshEnv(f), seedProject: true });
  c = client(srv.base);
  // the list's stream: every `event: ssh`
  await sseEvents(`${srv.base}/api/sessions/events`, { signal: ac.signal, each: (e) => { if (e.event === "ssh") events.push(JSON.parse(e.data)); } });
  for (const end = Date.now() + 5000; (await c.get("/api/debug/streams")).j.streams < 1 && Date.now() < end; ) await Bun.sleep(10);
}, 30_000);
afterAll(async () => { ac.abort(); await srv?.stop(); });

const hostIn = async (id: string) => (await c.get("/api/ssh")).j.hosts.find((h: any) => h.id === id);

describe("/api/ssh", () => {
  let id = "";

  test("the switch off by default: the list (state off), everything else 409 ssh_off; on in auth off", async () => {
    const ext = (await c.get("/api/extensions")).j.extensions.find((e: any) => e.id === "ssh");
    expect(ext).toEqual({ id: "ssh", on: false, default: false, set: false });
    const l = (await c.get("/api/ssh")).j;
    expect([l.enabled, l.unreadable, l.hosts.map((h: any) => [h.id, h.state, h.projects])]).toEqual([false, false, [[USED, "off", 1]]]);
    expect("addedBy" in l.hosts[0]).toBe(false);
    for (const [path, body] of [["/api/ssh/resolve", { dest: "devbox" }], ["/api/ssh/hosts", { dest: "devbox", expect: "x" }], [`/api/ssh/hosts/${USED}/test`, {}], [`/api/ssh/hosts/${USED}/approve`, { expect: "x" }]] as const) {
      expect([path, await c.post(path, body)]).toEqual([path, { status: 409, j: { error: expect.any(String), code: "ssh_off" } }]);
    }
    expect((await c.get("/api/ssh/aliases")).status).toBe(409);
    expect((await c.post("/api/extensions", { id: "ssh", on: true })).status).toBe(200);
    await poll("idle", async () => (await hostIn(USED)).state === "idle", { ms: 5000 });
  });

  test("aliases: the config's plain Host names", async () => {
    expect((await c.get("/api/ssh/aliases")).j).toEqual({ aliases: ["devbox", "other"] });
  });

  test("resolve: the summary (no connection); a bad destination, user or port: their 400 codes", async () => {
    const r = await c.post("/api/ssh/resolve", { dest: "devbox", port: 2222 });
    expect(r.status).toBe(200);
    expect(r.j).toMatchObject({ hostname: "192.0.2.50", port: 2222, proxyJump: [], proxyCommand: false, matchExec: false, identityFiles: expect.any(Array), hash: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(f.calls().filter((x) => x.mode === "master" || x.mode === "direct")).toEqual([]);
    for (const [body, code] of [[{ dest: "-oProxyCommand=x" }, "bad_dest"], [{ dest: "devbox", user: "a b" }, "bad_user"], [{ dest: "u@devbox", user: "v" }, "bad_user"], [{ dest: "devbox", port: 70000 }, "bad_port"], [{}, "bad_dest"]] as const) {
      expect([body, await c.post("/api/ssh/resolve", body)]).toEqual([body, { status: 400, j: { error: expect.any(String), code } }]);
    }
    // (Stage 6.6u, D359) a ProxyJump piayn cannot rebuild: config_error with why (until 6.6u no params: the add form said "ssh -G")
    expect(await c.post("/api/ssh/resolve", { dest: "far1" })).toEqual({ status: 503, j: { error: expect.any(String), code: "ssh_config_error", params: { jump: "hops", hops: 5, max: 4 } } });
    expect(await c.post("/api/ssh/resolve", { dest: "uri1" })).toEqual({ status: 503, j: { error: expect.any(String), code: "ssh_config_error", params: { jump: "form" } } });
  });

  test("add: 409 ssh_stale unless expect is the summary's hash; 201 with the host, a first connection in the background (event: ssh), the peer logged; the same target again: host_exists {id, name}", async () => {
    const hash = (await c.post("/api/ssh/resolve", { dest: "devbox" })).j.hash;
    expect(await c.post("/api/ssh/hosts", { dest: "devbox", expect: "f".repeat(64) })).toMatchObject({ status: 409, j: { code: "ssh_stale" } });
    expect(await c.post("/api/ssh/hosts", { dest: "devbox", channels: 99, expect: hash })).toEqual({ status: 400, j: { error: expect.any(String), code: "bad_channels", params: { min: 1, max: 64 } } });
    const before = events.length;
    const a = await c.post("/api/ssh/hosts", { dest: "devbox", name: "Dev box", channels: 6, expect: hash });
    expect(a.status).toBe(201);
    id = a.j.host.id;
    expect(a.j.host).toMatchObject({ id, name: "Dev box", dest: "devbox", channels: 6, approved: hash, projects: 0 });
    await poll("ready", async () => (await hostIn(id)).state === "ready", { ms: CONNECT_MS });
    await poll("event: ssh ready", () => events.slice(before).some((e) => e.hosts.some((h: any) => h.id === id && h.state === "ready")), { ms: 5000 });
    const ev = events.at(-1);
    expect(Object.keys(ev).sort()).toEqual(["boot", "hosts", "rev"]);
    expect(ev.hosts.map((h: any) => h.id).sort()).toEqual([USED, id].sort());
    expect(events.slice(before).flatMap((e) => e.hosts.filter((h: any) => h.id === id).map((h: any) => h.state))).toContain("connecting");
    await waitLog(srv, `ssh: host "Dev box" (${id}) added by 127.0.0.1`);
    await waitLog(srv, "[ssh Dev box] connected");
    expect(await c.post("/api/ssh/hosts", { dest: "devbox", expect: hash })).toEqual({ status: 409, j: { error: expect.any(String), code: "host_exists", params: { id, name: "Dev box" } } });
    const stored = JSON.parse(readFileSync(join(home, SSH_PATHS.hosts), "utf8"));
    expect(stored.hosts.find((h: any) => h.id === id).addedBy).toBe("127.0.0.1");
  });

  test("edit (name, channels; bad values their codes), test, disconnect; an unknown host 404 no_such_host", async () => {
    expect((await c.post(`/api/ssh/hosts/${id}`, { name: "Renamed", dest: "other" })).j.host).toMatchObject({ name: "Renamed", dest: "devbox" });
    expect(await c.post(`/api/ssh/hosts/${id}`, { idleMin: 0 })).toEqual({ status: 400, j: { error: expect.any(String), code: "bad_idle", params: { min: 1, max: 480 } } });
    expect(await c.post(`/api/ssh/hosts/${id}`, { name: "x".repeat(41) })).toEqual({ status: 400, j: { error: expect.any(String), code: "bad_host_name", params: { max: 40 } } });
    const t = await c.post(`/api/ssh/hosts/${id}/test`, {});
    expect([t.status, t.j.status.state, t.j.host.name]).toEqual([200, "ready", "Renamed"]);
    expect((await c.post(`/api/ssh/hosts/${id}/disconnect`, {})).j).toEqual({ ok: true });
    expect((await hostIn(id)).state).toBe("idle");
    for (const p of ["/api/ssh/hosts/hnosuchhost/test", "/api/ssh/hosts/hnosuchhost", "/api/ssh/hosts/hnosuchhost/remove"]) expect([p, (await c.post(p, {})).j.code]).toEqual([p, "no_such_host"]);
    expect((await c.post("/api/ssh/hosts/NOT-AN-ID/test", {})).status).toBe(404);
    expect((await c.get(`/api/ssh/hosts/${id}/test`)).status).toBe(405);
  });

  test("config_changed: the config changed since the add; approve needs the new summary's hash; then it connects", async () => {
    writeFileSync(f.config, readFileSync(f.config, "utf8").replace("HostName 192.0.2.50", "HostName 192.0.2.50\n  Port 2200"));
    const t = await c.post(`/api/ssh/hosts/${id}/test`, {});
    expect(t.j.status).toMatchObject({ state: "latched", reason: "config_changed" });
    expect(await c.post(`/api/ssh/hosts/${id}/approve`, { expect: t.j.host.approved })).toMatchObject({ status: 409, j: { code: "ssh_stale" } });
    const now = (await c.post("/api/ssh/resolve", { dest: "devbox" })).j;
    expect(now.port).toBe(2200);
    const a = await c.post(`/api/ssh/hosts/${id}/approve`, { expect: now.hash });
    expect([a.status, a.j.host.approved, a.j.host.state]).toEqual([200, now.hash, "idle"]);
    expect((await c.post(`/api/ssh/hosts/${id}/test`, {})).j.status.state).toBe("ready");
  });

  test("(Stage 6.6a, D355) a local project holding $PIAYN_HOME, the ssh client's and the config's folders stops no SSH host: resolve, a new master and its channel go on", async () => {
    // (until 6.6a every host latched ssh_unsafe_project while such a project was listed: a project at ~ stopped SSH)
    const p = await c.post("/api/projects", { path: tmp, holdsHome: true });
    expect(p.status).toBe(201);
    const evBefore = events.length;
    try {
      expect((await c.post("/api/ssh/resolve", { dest: "devbox" })).status).toBe(200);
      expect((await c.post(`/api/ssh/hosts/${id}/disconnect`, {})).j).toEqual({ ok: true });
      const before = f.calls().length;
      const t = await c.post(`/api/ssh/hosts/${id}/test`, {});
      expect([t.status, t.j.status.state, t.j.status.reason]).toEqual([200, "ready", undefined]);
      expect(f.calls().slice(before).map((x) => x.mode)).toContain("master");
      await poll("event: ssh ready", () => events.slice(evBefore).some((e) => e.hosts.some((h: any) => h.id === id && h.state === "ready")), { ms: 5000 });
      expect(events.slice(evBefore).flatMap((e) => e.hosts.filter((h: any) => h.id === id).map((h: any) => h.state))).not.toContain("latched");
    } finally {
      expect((await c.post(`/api/projects/${p.j.id}/remove`, {})).status).toBe(200);
    }
  });

  test("remove: host_in_use {count} while a remote project uses the host; a free one goes (its master stopped)", async () => {
    expect(await c.post(`/api/ssh/hosts/${USED}/remove`, {})).toEqual({ status: 409, j: { error: expect.any(String), code: "host_in_use", params: { count: 1 } } });
    const pid = Number(JSON.parse(readFileSync(join(home, SSH_PATHS.run, `${id}.sock.fake`), "utf8")).pid); // (the fake master's; no <id>.pid since Stage 10.5g)
    expect((await c.post(`/api/ssh/hosts/${id}/remove`, {})).j).toEqual({ ok: true });
    expect((await c.get("/api/ssh")).j.hosts.map((h: any) => h.id)).toEqual([USED]);
    await poll("the master's end", () => { try { process.kill(pid, 0); return false; } catch { return true; } }, { ms: 5000 });
    await waitLog(srv, `ssh: host "Renamed" (${id}) removed by 127.0.0.1`);
  });

  test("the switch off: every state off, an edit and a removal still work, the rest ssh_off", async () => {
    expect((await c.post("/api/extensions", { id: "ssh", on: false })).status).toBe(200);
    await poll("off", async () => (await hostIn(USED)).state === "off", { ms: 5000 });
    expect((await c.post(`/api/ssh/hosts/${USED}`, { name: "Used" })).j.host.name).toBe("Used");
    expect((await c.post(`/api/ssh/hosts/${USED}/disconnect`, {})).j).toEqual({ ok: true });
    expect((await c.post("/api/ssh/resolve", { dest: "devbox" })).j.code).toBe("ssh_off");
    expect((await c.post("/api/extensions", { id: "ssh", on: true })).status).toBe(200);
  });

  test("(Stage 6.6u, D359) resolve, add, approve and [test] share the per-minute cap: 429 resolve_rate {retryInSec}; a test past it starts nothing", async () => {
    // (until 6.6u [test] had no cap: each one cleared the backoff and ran -G and a master, as often as a caller liked)
    let r: { status: number; j: any } = { status: 0, j: {} };
    for (let i = 0; i < 40 && r.status !== 429; i++) r = await c.post(`/api/ssh/hosts/${USED}/test`, {});
    expect(r).toEqual({ status: 429, j: { error: expect.any(String), code: "resolve_rate", params: { retryInSec: expect.any(Number) } } });
    expect(r.j.params.retryInSec).toBeGreaterThanOrEqual(1);
    const before = f.calls().length;
    expect((await c.post(`/api/ssh/hosts/${USED}/test`, {})).j.code).toBe("resolve_rate");
    expect((await c.post("/api/ssh/resolve", { dest: "other" })).j.code).toBe("resolve_rate");
    expect((await c.post("/api/ssh/hosts", { dest: "other", expect: "0".repeat(64) })).j.code).toBe("resolve_rate");
    expect(f.calls().length).toBe(before);
  });
});
