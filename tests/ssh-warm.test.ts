// Warming an SSH host up (Stage 6.8l, D366): src/ssh/transport.ts warm starts an idle host's master in the background
// when a person is about to use it, quietly — a login question goes to nobody (the askpass tells ssh no) and leaves the
// host idle for the next request, which asks as it would; any other failure is left for the next request too (idle, no
// backoff), which tries and shows it; nothing for a host that is starting, ready, failed, latched or off, that asked for
// a login lately or logged in with a password, nor once half the minute's budget (Stage 6.6u) is spent. The route POST
// /api/ssh/warm {hosts} answers at once, behind the front checks (Origin), and does nothing with the switch off. The
// page (Stage 6.8m, public/app.d/ssh-warm.js) asks when the project menu opens and when a session opens (source here;
// in Chrome: tests/e2e.d/ssh-warm.ts).
// The fake ssh only (tests/fixtures/fake-ssh): no network, no ~/.ssh.
// Run:
//   bun test tests/ssh-warm.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { SshHosts } from "../src/ssh/hosts.ts";
import { createSshTransport, type SshTransport, type SshTransportOptions } from "../src/ssh/transport.ts";
import { SSH_PATHS, type SshAuthEvent } from "../src/ssh/types.ts";
import { cleanEnv, TAG, tmpHome } from "./helpers/env.ts";
import { client, type Client } from "./helpers/http.ts";
import { poll } from "./helpers/poll.ts";
import { startServer, waitLog, type Srv } from "./helpers/server.ts";
import { fakeSsh, sshEnv, type FakeSsh } from "./helpers/ssh.ts";
import { appSource, fnBody, hookFns } from "./helpers/source.ts";

cleanEnv();
const tmp = tmpHome("piayn-ssh-warm-");
const rigs: SshTransport[] = [];
afterAll(async () => { for (const t of rigs) await t.close().catch(() => {}); });
const code = async (p: Promise<unknown>) => { try { await p; return "ok"; } catch (e: any) { return e?.code ?? String(e); } };
let n = 0;

function rig(f: FakeSsh, o: Partial<SshTransportOptions> & { on?: () => boolean } = {}) {
  const home = join(tmp, `home-${++n}`);
  const hosts = new SshHosts({ file: join(home, SSH_PATHS.hosts) });
  hosts.load();
  const logs: string[] = [];
  const events: SshAuthEvent[] = [];
  const t = createSshTransport({ home, hosts, enabled: o.on ?? (() => true), log: (l) => logs.push(l), env: sshEnv(f), ...o });
  t.onAuth((e) => events.push(e));
  rigs.push(t);
  const add = async (dest: string) => { const r = await t.resolve({ dest }); return (await hosts.add({ dest }, { approved: r.hash, addedBy: "t" })).id; };
  const masters = () => f.calls().filter((c) => c.mode === "master").length;
  return { t, logs, events, add, masters };
}

describe("the transport's warm-up (fake ssh)", () => {
  test("a key host: started in the background, ready; then nothing more (ready, starting); an unknown host, the switch off: nothing", async () => {
    const f = fakeSsh(tmp, { config: "Host k\n  HostName 192.0.2.80\n", fail: "delay=600" });
    let on = true;
    const r = rig(f, { on: () => on });
    const id = await r.add("k");
    expect(r.t.state(id)!.state).toBe("idle");
    expect(r.t.warm(id)).toBe(true);
    expect(r.t.state(id)!.state).toBe("connecting"); // (it does not wait: the connect takes 600 ms)
    expect(r.t.warm(id)).toBe(false); // (starting)
    await poll("the host ready", () => r.t.state(id)!.state === "ready", { ms: 10_000 });
    expect([r.t.warm(id), r.masters(), r.t.detail(id), r.events]).toEqual([false, 1, { login: "key" }, []]);
    expect(r.t.warm("hnosuchhost1")).toBe(false);
    await r.t.disconnect(id);
    on = false;
    expect([r.t.warm(id), r.masters()]).toEqual([false, 1]);
  });

  test("a host that asks for a password: no question for anyone, the host idle again; no second warm-up; the next request asks as it would", async () => {
    const SECRET = `pw-${TAG}-warm-long-enough`;
    const f = fakeSsh(tmp, { auth: `password:${SECRET}`, config: "Host pw\n  HostName 192.0.2.81\n" });
    const r = rig(f);
    const id = await r.add("pw");
    expect(r.t.warm(id)).toBe(true);
    await poll("the warm-up given up", () => r.logs.some((l) => l.includes("warm-up: auth_needed; left for a request")), { ms: 10_000 });
    expect([r.t.state(id)!.state, r.t.questions(), r.events, r.masters()]).toEqual(["idle", [], [], 1]);
    expect(r.t.warm(id)).toBe(false); // (it asked lately: WARM_QUIET_MS)
    // a request with a person: the question comes up as before, the answer connects
    const connecting = r.t.connect(id, { interactive: true });
    const q = await poll("a question", () => r.events.find((e): e is Extract<SshAuthEvent, { echo: boolean }> => "prompt" in e), { ms: 10_000 });
    expect(r.t.answer(q.id, SECRET)).toBe(true);
    expect((await connecting).state).toBe("ready");
    await r.t.disconnect(id);
    expect([r.t.state(id)!.state, r.t.warm(id)]).toEqual(["idle", false]); // (it logs in with a password: never warmed)
  });

  test("a failure is left for the next request: the host idle, no backoff; the request tries itself and shows it", async () => {
    const f = fakeSsh(tmp, { config: "Host down\n  HostName 192.0.2.82\n", fail: "unreachable" });
    const r = rig(f);
    const id = await r.add("down");
    expect(r.t.warm(id)).toBe(true);
    await poll("the warm-up given up", () => r.logs.some((l) => l.includes("warm-up: unreachable; left for a request")), { ms: 10_000 });
    expect([r.t.state(id)!.state, r.t.state(id)!.retryAt, r.masters()]).toEqual(["idle", undefined, 1]);
    expect(r.t.warm(id)).toBe(false); // (its warm-up failed lately: not at every menu)
    expect(await code(r.t.channels.open(id, { command: "true", kind: "short" }))).toBe("ssh_unreachable");
    expect([r.t.state(id)!.state, r.masters()]).toEqual(["failed", 2]);
    expect(r.t.warm(id)).toBe(false); // (failed: its backoff is the request's; and the warm-up failed lately)
  });

  test("the budget (Stage 6.6u): a warm-up takes a run, none once half the minute's runs are spent", async () => {
    const f = fakeSsh(tmp, { config: "Host b1\n  HostName 192.0.2.83\nHost b2\n  HostName 192.0.2.84\n" });
    const r = rig(f, { runsPerMin: 6 });
    const [a, b] = [await r.add("b1"), await r.add("b2")];
    r.t.take(); // (one run: 1 of 6)
    expect(r.t.warm(a)).toBe(true); // (2 of 6)
    r.t.take(); // (3 of 6: half)
    expect(r.t.warm(b)).toBe(false);
    await poll("the first one ready", () => r.t.state(a)!.state === "ready", { ms: 10_000 });
    expect([r.t.state(b)!.state, r.masters()]).toEqual(["idle", 1]);
  });
});

describe("POST /api/ssh/warm", () => {
  let srv: Srv, c: Client, f: FakeSsh, id = "";
  beforeAll(async () => {
    f = fakeSsh(tmp, { config: "Host devbox\n  HostName 192.0.2.85\n" });
    srv = await startServer({ home: join(tmp, "home-srv"), env: sshEnv(f) });
    c = client(srv.base);
    expect((await c.post("/api/extensions", { id: "ssh", on: true })).status).toBe(200);
    const r = await c.post("/api/ssh/resolve", { dest: "devbox" });
    id = String((await c.post("/api/ssh/hosts", { dest: "devbox", expect: r.j.hash })).j.id);
    const state = async () => (await c.get("/api/ssh")).j.hosts.find((h: any) => h.id === id)?.state;
    await poll("the added host ready", async () => (await state()) === "ready", { ms: 20_000 });
    expect((await c.post(`/api/ssh/hosts/${id}/disconnect`, {})).status).toBe(200);
  }, 40_000);
  afterAll(async () => { await srv?.stop(); });
  const state = async () => (await c.get("/api/ssh")).j.hosts.find((h: any) => h.id === id)?.state;

  test("an idle host starts (answered at once), then nothing for it; an unknown one nothing; a malformed body 400; no Origin 403; the switch off nothing", async () => {
    expect(await state()).toBe("idle");
    const masters = () => f.calls().filter((x) => x.mode === "master").length;
    const before = masters();
    const w = await c.post("/api/ssh/warm", { hosts: [id, "hnosuchhst9"] });
    expect([w.status, w.j]).toEqual([200, { ok: true, started: [id] }]);
    await poll("the host ready", async () => (await state()) === "ready", { ms: 20_000 });
    expect(masters()).toBe(before + 1);
    expect((await c.post("/api/ssh/warm", { hosts: [id] })).j).toEqual({ ok: true, started: [] });
    for (const bad of [{}, { hosts: [] }, { hosts: "x" }, { hosts: ["../x"] }, { hosts: Array.from({ length: 17 }, (_, i) => `h${String(i).padStart(10, "0")}`) }]) expect((await c.post("/api/ssh/warm", bad)).status).toBe(400);
    // behind the front checks: a state-changing request needs this server's Origin
    expect((await c.post("/api/ssh/warm", { hosts: [id] }, { "content-type": "application/json" })).status).toBe(403);
    expect((await c.post("/api/ssh/warm", { hosts: [id] }, { origin: "http://evil.example", "content-type": "application/json" })).status).toBe(403);
    await c.post(`/api/ssh/hosts/${id}/disconnect`, {});
    expect((await c.post("/api/extensions", { id: "ssh", on: false })).status).toBe(200);
    expect((await c.post("/api/ssh/warm", { hosts: [id] })).j).toEqual({ ok: true, started: [] });
    expect(masters()).toBe(before + 1);
    await waitLog(srv, `ssh: warming up "devbox" for `);
  }, 40_000);
});

describe("the page (Stage 6.8m, source)", () => {
  test("the project menu's opening and a session's opening ask for their SSH hosts; once a minute per host; nothing shown", () => {
    const app = appSource();
    expect(hookFns(app, "sessionOpen")).toContain("sshWarmSession");
    expect(app).toContain('$("new-pick").addEventListener("click", () => { if (!$("project-menu").hidden) sshWarm(projects.filter((p) => p.available !== false).map(sshHostOf).filter(Boolean)); });');
    const warm = fnBody(app, "sshWarm");
    for (const x of ["now - (sshWarmedAt.get(id) || 0) < SSH_WARM_EVERY_MS", ".slice(0, 16)", 'api("/api/ssh/warm", { method: "POST", body: JSON.stringify({ hosts: want }) }).catch(() => {});']) expect(warm).toContain(x);
  });
});
