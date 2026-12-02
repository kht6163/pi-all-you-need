// Warming an SSH host up (Stage 6.8l, D366): src/ssh/transport.ts warm starts an idle host's master in the background
// when a person is about to use it, quietly — a login question goes to nobody (the askpass tells ssh no) and leaves the
// host idle for the next request, which asks as it would; any other failure is left for the next request too (idle, no
// backoff), which tries and shows it; nothing for a host that is starting, ready, failed, latched or off, that asked for
// a login lately or logged in with a password, nor once half the minute's budget (Stage 6.6u) is spent. The route POST
// /api/ssh/warm {hosts} answers at once, behind the front checks (Origin), and does nothing with the switch off. The
// page (Stage 6.8m, public/app.d/ssh-warm.js) asks when the project menu opens and when a session opens (source here;
// in Chrome: tests/e2e.d/ssh-warm.ts). (Stage 6.9f, D370) A warm-up stopped at a login question stops its master there
// (ssh sends the host no empty password); one that does not end ready goes back to idle in one change (it showed failed
// / latched first); one stopped at the login (a question, or refused) marks the host as one whose login needs a person,
// as one that logged in with a password: no warm-up under that approved config; a request that comes meanwhile is
// answered as if no warm-up ran (a question for it): it takes the warm-up's connection over (Stage 6.9g), or, once that
// one's login was stopped, waits for its end and asks on a connection of its own.
// The fake ssh only (tests/fixtures/fake-ssh): no network, no ~/.ssh.
// Run:
//   bun test tests/ssh-warm.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { SshHosts } from "../src/ssh/hosts.ts";
import { createSshTransport, WARM_QUIET_MS, type SshTransport, type SshTransportOptions } from "../src/ssh/transport.ts";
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
  // (the clock: the real one, moved on by skew() — a quiet time runs out without waiting)
  let skewMs = 0;
  const t = createSshTransport({ home, hosts, enabled: o.on ?? (() => true), log: (l) => logs.push(l), env: sshEnv(f), now: () => Date.now() + skewMs, ...o });
  t.onAuth((e) => events.push(e));
  // every state a host went through, in order (the `event: ssh` the streams send for each)
  const seen = new Map<string, string[]>();
  t.onState((s) => { seen.set(s.id, [...(seen.get(s.id) ?? []), s.state]); });
  rigs.push(t);
  const add = async (dest: string) => { const r = await t.resolve({ dest }); return (await hosts.add({ dest }, { approved: r.hash, addedBy: "t" })).id; };
  const masters = () => f.calls().filter((c) => c.mode === "master").length;
  const states = (id: string) => { const s = seen.get(id) ?? []; seen.delete(id); return s; };
  // (the fake's askpass lines: whether each question got an answer; none means ssh sent the host an empty password)
  const askpass = () => f.calls().filter((c) => c.mode === "askpass").map((c) => c.answered);
  return { t, hosts, logs, events, add, masters, states, askpass, skew: (ms: number) => { skewMs += ms; } };
}
const isQuestion = (e: SshAuthEvent): e is Extract<SshAuthEvent, { echo: boolean }> => "prompt" in e;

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
  }, 30_000);

  test("a host that asks for a password: no question for anyone, the host idle again in one change; never warmed again; the next request asks as it would", async () => {
    const SECRET = `pw-${TAG}-warm-long-enough`;
    const f = fakeSsh(tmp, { auth: `password:${SECRET}`, config: "Host pw\n  HostName 192.0.2.81\n" });
    const r = rig(f);
    const id = await r.add("pw");
    expect(r.t.warm(id)).toBe(true);
    await poll("the warm-up given up", () => r.logs.some((l) => l.includes("warm-up: auth_needed; left for a request")), { ms: 10_000 });
    expect([r.t.state(id)!.state, r.t.questions(), r.events, r.masters()]).toEqual(["idle", [], [], 1]);
    // (Stage 6.9f) the master stopped at the question: the fake ssh never heard back from its askpass (told no, it sent
    // an empty password: a failed login on the host); straight back to idle, no latched auth_needed in between
    expect([r.askpass(), r.states(id)]).toEqual([[], ["idle", "connecting", "idle"]]);
    expect(r.t.warm(id)).toBe(false);
    // (Stage 6.9f) its login needs a person: not warmed again when the quiet time is over either
    r.skew(WARM_QUIET_MS + 1_000);
    expect([r.t.warm(id), r.masters()]).toEqual([false, 1]);
    // a request with a person: the question comes up as before, the answer connects
    const connecting = r.t.connect(id, { interactive: true });
    const q = await poll("a question", () => r.events.find(isQuestion), { ms: 10_000 });
    expect(r.t.answer(q.id, SECRET)).toBe(true);
    expect((await connecting).state).toBe("ready");
    await r.t.disconnect(id);
    expect([r.t.state(id)!.state, r.t.warm(id)]).toEqual(["idle", false]); // (it logs in with a password: never warmed)
  }, 30_000);

  test("a failure is left for the next request: the host idle, no backoff; the request tries itself and shows it", async () => {
    const f = fakeSsh(tmp, { config: "Host down\n  HostName 192.0.2.82\n", fail: "unreachable" });
    const r = rig(f);
    const id = await r.add("down");
    expect(r.t.warm(id)).toBe(true);
    await poll("the warm-up given up", () => r.logs.some((l) => l.includes("warm-up: unreachable; left for a request")), { ms: 10_000 });
    expect([r.t.state(id)!.state, r.t.state(id)!.retryAt, r.masters()]).toEqual(["idle", undefined, 1]);
    expect(r.states(id)).toEqual(["idle", "connecting", "idle"]); // (Stage 6.9f: no failed in between)
    expect(r.t.warm(id)).toBe(false); // (its warm-up failed lately: not at every menu)
    r.skew(WARM_QUIET_MS + 1_000);
    expect(r.t.warm(id)).toBe(true); // (not a login: tried again once the quiet time is over)
    await poll("the second warm-up given up", () => r.logs.filter((l) => l.includes("warm-up: unreachable; left for a request")).length === 2, { ms: 10_000 });
    expect(await code(r.t.channels.open(id, { command: "true", kind: "short" }))).toBe("ssh_unreachable");
    expect([r.t.state(id)!.state, r.masters()]).toEqual(["failed", 3]);
    expect(r.t.warm(id)).toBe(false); // (failed: its backoff is the request's; and the warm-up failed lately)
  }, 30_000);

  test("(Stage 6.9f) requests that come while a password host's first warm-up runs: asked as if no warm-up ran — one without a person fails auth_needed with the question up, one with a person gets the answer's connection", async () => {
    const SECRET = `pw-${TAG}-join-long-enough`;
    // (the connect takes 400 ms: the requests come while the warm-up runs, before its login)
    const f = fakeSsh(tmp, { auth: `password:${SECRET}`, config: "Host pwj\n  HostName 192.0.2.86\n", fail: "delay=400" });
    const r = rig(f);
    const id = await r.add("pwj");
    expect(r.t.warm(id)).toBe(true);
    expect(r.t.state(id)!.state).toBe("connecting");
    // without a person (a tool call's channel): as on an idle host, the question goes up and the request fails at once
    expect(await code(r.t.channels.open(id, { command: "true", kind: "short" }))).toBe("ssh_auth_needed");
    const q = r.events.find(isQuestion);
    expect([r.t.state(id)!.state, r.t.questions().map((x) => x.id)]).toEqual(["auth", [q?.id]]);
    // with a person: it waits for the answer to that question, and the host is ready
    const ready = r.t.ready(id, { interactive: true });
    expect(r.t.answer(q!.id, SECRET)).toBe(true);
    await ready;
    expect([r.t.state(id)!.state, r.t.detail(id)]).toEqual(["ready", { login: "password" }]);
    expect(r.logs.filter((l) => l.includes("failed: auth_needed"))).toEqual([]);
    // (Stage 6.9g) the requests took the warm-up's connection over: one master, its question asked and answered (6.9f:
    // the warm-up's question stopped its master, the request asked on a second one)
    expect([r.masters(), r.askpass(), r.events.filter(isQuestion).length]).toEqual([1, [true], 1]);
    expect(r.logs.filter((l) => l.includes("warm-up:"))).toEqual([]);
    await r.t.disconnect(id);
    expect(r.t.warm(id)).toBe(false);
  }, 30_000);

  test("(Stage 6.9g) a request that comes once the warm-up's login was stopped (its master being killed): it waits for that end and asks on a connection of its own", async () => {
    const SECRET = `pw-${TAG}-late-long-enough`;
    const f = fakeSsh(tmp, { auth: `password:${SECRET}`, config: "Host pwl\n  HostName 192.0.2.87\n" });
    const r = rig(f);
    const id = await r.add("pwl");
    // the request comes at the moment the warm-up's quiet question stops its master (the kill of its group): its attempt
    // told no already, its start not ended yet
    let ready: Promise<string> | undefined;
    const kill = process.kill;
    process.kill = ((pid: number, sig?: string | number) => {
      // (a group: killMaster -> killGroup's process.kill(-pgid), the only SIGKILL of a group meanwhile; the hook goes at
      // its first use; one that came too early would take the warm-up over: one master, which the end below refuses)
      if (!ready && sig === "SIGKILL" && pid < 0) {
        process.kill = kill;
        ready = r.t.ready(id, { interactive: true }).then(() => "ok", (e) => e?.code ?? String(e));
      }
      return kill.call(process, pid, sig);
    }) as typeof process.kill;
    try {
      expect(r.t.warm(id)).toBe(true);
      await poll("the warm-up's master stopped", () => ready !== undefined, { ms: 10_000 });
    } finally { process.kill = kill; }
    const q = await poll("a question", () => r.events.find(isQuestion), { ms: 10_000 });
    expect(r.t.answer(q.id, SECRET)).toBe(true);
    expect(await ready).toBe("ok");
    expect([r.t.state(id)!.state, r.masters(), r.askpass(), r.logs.filter((l) => l.includes("warm-up: auth_needed; left for a request")).length]).toEqual(["ready", 2, [true], 1]);
    expect(r.states(id)).toEqual(["idle", "connecting", "idle", "connecting", "auth", "connecting", "ready"]);
  });

  test("(Stage 6.9f) a warm-up refused at the login (no question: auth_failed) is not repeated either; a new approved config lets one try again", async () => {
    const f = fakeSsh(tmp, { config: "Host ref\n  HostName 192.0.2.88\n", fail: "auth" });
    const r = rig(f);
    const id = await r.add("ref");
    expect(r.t.warm(id)).toBe(true);
    await poll("the warm-up given up", () => r.logs.some((l) => l.includes("warm-up: auth_failed; left for a request (")), { ms: 10_000 });
    expect(r.states(id)).toEqual(["idle", "connecting", "idle"]);
    r.skew(WARM_QUIET_MS + 1_000);
    expect([r.t.warm(id), r.masters()]).toEqual([false, 1]);
    // the owner approves another config summary (a user, a key): the login may differ, a warm-up may find out
    await r.hosts.approve(id, "0".repeat(64));
    expect(r.t.warm(id)).toBe(true);
    await poll("the second warm-up given up", () => r.logs.some((l) => l.includes("warm-up: config_changed; left for a request")), { ms: 10_000 });
    expect([r.t.state(id)!.state, r.masters()]).toEqual(["idle", 1]); // (config_changed: before any master)
  }, 30_000);

  test("(Stage 6.9f) a key's passphrase question is only told no, its master not stopped (ssh tries its other keys; the host hears nothing of it); none working, the host is not warmed again", async () => {
    const f = fakeSsh(tmp, { auth: "passphrase:x", config: "Host pp\n  HostName 192.0.2.89\n" });
    const r = rig(f);
    const id = await r.add("pp");
    expect(r.t.warm(id)).toBe(true);
    await poll("the warm-up given up", () => r.logs.some((l) => l.includes("warm-up: auth_failed; left for a request (")), { ms: 10_000 });
    expect([r.askpass(), r.events, r.states(id)]).toEqual([[false], [], ["idle", "connecting", "idle"]]);
    r.skew(WARM_QUIET_MS + 1_000);
    expect(r.t.warm(id)).toBe(false);
  }, 30_000);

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
  }, 30_000);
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
