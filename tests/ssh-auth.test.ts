// The auth relay and the public key (Stage 3.9c2, D169; the wiki's SSH remote projects design §5.8, Q12, T16, T17):
// the askpass program (700, the server's bun, a socket in the run folder, a one-use token per master attempt), a
// question as `event: ssh-auth` (masked text, its expiry), the state `auth`, the answer -> connected (login
// "password"), registered as a known secret when long enough; a wrong answer -> auth_failed; cancel and the time
// running out -> auth_needed; a request without a person fails at once with ssh_auth_needed while the question stays
// up; a forged token is refused. The routes (GET's questions, POST /api/ssh/auth/<id>, /cancel, one use, the caps), the
// answer nowhere (log, SSE, files). The public key next to an IdentityFile (no_public_key, the fingerprint the
// install sends back, the installer 3.9e wires). The private sshd: a passphrase-protected client key through askpass.
// Run:
//   bun test tests/ssh-auth.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { containsKnownSecret } from "../src/mask.ts";
import { SshHosts } from "../src/ssh/hosts.ts";
import { createSshTransport, type SshTransport } from "../src/ssh/transport.ts";
import { SSH_PATHS, type SshAuthEvent } from "../src/ssh/types.ts";
import { cleanEnv, TAG, tmpHome } from "./helpers/env.ts";
import { client, type Client } from "./helpers/http.ts";
import { startServer, type Srv } from "./helpers/server.ts";
import { fakeSsh, sshEnv, type SshTarget } from "./helpers/ssh.ts";
import { privateSshd, sshdAvailable } from "./helpers/sshd.ts";

cleanEnv();
const tmp = tmpHome("piayn-ssh-auth-");
const rigs: SshTransport[] = [];
afterAll(async () => { for (const t of rigs) await t.close().catch(() => {}); });
const waitFor = async <V>(f: () => V | Promise<V>, ms = 10_000, what = "condition"): Promise<NonNullable<V>> => {
  const until = Date.now() + ms;
  for (;;) {
    const v = await f();
    if (v) return v as NonNullable<V>;
    if (Date.now() > until) throw new Error(`timed out waiting for ${what}`);
    await Bun.sleep(15);
  }
};
const code = async (p: Promise<unknown>) => { try { await p; return "ok"; } catch (e: any) { return e?.code ?? String(e); } };
let n = 0;
const SECRET = `pw-${TAG}-long-enough`;

function rig(target: SshTarget, o: { authMs?: number } = {}) {
  const home = join(tmp, `home-${++n}`);
  const hosts = new SshHosts({ file: join(home, SSH_PATHS.hosts) });
  hosts.load();
  const logs: string[] = [];
  const events: SshAuthEvent[] = [];
  const t = createSshTransport({ home, appDir: join(tmp, "app"), hosts, projects: () => [], enabled: () => true, log: (l) => logs.push(l), env: sshEnv(target), ...o });
  t.onAuth((e) => events.push(e));
  rigs.push(t);
  const add = async (dest: string) => { const r = await t.resolve({ dest }); return (await hosts.add({ dest }, { approved: r.hash, addedBy: "t" })).id; };
  const question = () => waitFor(() => events.find((e): e is Extract<SshAuthEvent, { echo: boolean }> => "prompt" in e && !events.some((d) => "done" in d && d.id === e.id)), 10_000, "a question");
  return { home, hosts, t, logs, events, add, question };
}

describe("the relay (fake ssh: a password host)", () => {
  test("the askpass program and its socket; a question (state auth, masked, an expiry); the answer -> ready, login password, a known secret; done", async () => {
    const f = fakeSsh(tmp, { auth: `password:${SECRET}`, config: "Host pw\n  HostName 192.0.2.70\n  User alice\n" });
    const r = rig(f);
    const id = await r.add("pw");
    const run = join(r.home, SSH_PATHS.run);
    expect(statSync(join(run, "askpass")).mode & 0o777).toBe(0o700);
    expect(readFileSync(join(run, "askpass"), "utf8")).toBe(`#!/bin/sh\nexec '${process.execPath}' '${join(run, "askpass.js")}' "$@"\n`);
    expect(statSync(join(run, "askpass.sock")).isSocket()).toBe(true);
    const connecting = r.t.connect(id, { interactive: true });
    const q = await r.question();
    expect([q.hostId, q.prompt, q.echo, q.expires > Date.now()]).toEqual([id, "alice@192.0.2.70's password:", false, true]);
    expect(r.t.state(id)!.state).toBe("auth");
    expect(r.t.questions()).toEqual([q]);
    expect(containsKnownSecret(`x ${SECRET} y`)).toBe(false);
    expect(r.t.answer(q.id, SECRET)).toBe(true);
    expect(r.t.answer(q.id, SECRET)).toBe(false); // one use
    expect((await connecting).state).toBe("ready");
    expect(r.t.detail(id)).toEqual({ login: "password" });
    expect(r.events).toContainEqual({ id: q.id, done: true });
    expect(containsKnownSecret(`x ${SECRET} y`)).toBe(true);
    expect(JSON.stringify(r.events)).not.toContain(SECRET);
    expect(r.logs.join("\n")).not.toContain(SECRET);
    // the master's env had a token, SSH_ASKPASS and REQUIRE=force; BatchMode=no with password and keyboard-interactive
    const m = f.calls().find((c) => c.mode === "master")!;
    for (const o of ["BatchMode=no", "PasswordAuthentication=yes", "KbdInteractiveAuthentication=yes", "NumberOfPasswordPrompts=1"]) expect([o, m.argv.includes(o)]).toEqual([o, true]);
    expect(m.env).toEqual(expect.arrayContaining(["SSH_ASKPASS", "SSH_ASKPASS_REQUIRE", "PIAYN_SSH_ASKPASS_TOKEN"]));
  });

  test("a wrong answer: auth_failed (latched); a short answer is not registered as a secret", async () => {
    const f = fakeSsh(tmp, { auth: `password:${SECRET}`, config: "Host pw\n  HostName 192.0.2.71\n" });
    const r = rig(f);
    const id = await r.add("pw");
    const connecting = r.t.connect(id, { interactive: true });
    r.t.answer((await r.question()).id, "123456");
    expect(await connecting).toMatchObject({ state: "latched", reason: "auth_failed" });
    expect(containsKnownSecret("x 123456 y")).toBe(false);
  });

  test("cancel and the time running out: auth_needed; a request without a person fails at once (ssh_auth_needed) while the question stays up", async () => {
    const f = fakeSsh(tmp, { auth: `password:${SECRET}`, config: "Host pw\n  HostName 192.0.2.72\n" });
    const r = rig(f, { authMs: 400 });
    const id = await r.add("pw");
    const c1 = r.t.connect(id, { interactive: true });
    expect(r.t.cancel((await r.question()).id)).toBe(true);
    expect(await c1).toMatchObject({ state: "latched", reason: "auth_needed" });
    const c2 = r.t.connect(id, { interactive: true });
    const q2 = await r.question();
    expect(await c2).toMatchObject({ state: "latched", reason: "auth_needed" }); // 400 ms without an answer
    expect(r.events).toContainEqual({ id: q2.id, done: true });
    // a turn without a person: the question comes up, the request does not wait for it
    r.events.length = 0;
    await r.t.connect(id, { interactive: true }).catch(() => {}); // (clears the latch; asks; times out again)
    const r2 = rig(f, { authMs: 5_000 });
    const id2 = await r2.add("pw");
    const t0 = Date.now();
    expect(await code(r2.t.channels.open(id2, { command: "true", kind: "short" }))).toBe("ssh_auth_needed");
    expect(Date.now() - t0).toBeLessThan(4_000);
    const q3 = await r2.question();
    expect(r2.t.state(id2)!.state).toBe("auth");
    expect(await code(r2.t.channels.open(id2, { command: "true", kind: "short" }))).toBe("ssh_auth_needed");
    // a person answers it: the host connects, and the next request goes through
    r2.t.answer(q3.id, SECRET);
    await waitFor(() => r2.t.state(id2)!.state === "ready", 5000, "ready after the answer");
    expect((await r2.t.channels.open(id2, { command: "true", kind: "short" }).then((c) => c.exited)).code).toBe(0);
  });

  test("a question with another token, or none, is refused at once (the askpass exits 1)", async () => {
    const f = fakeSsh(tmp, { config: "Host k\n  HostName 192.0.2.73\n" });
    const r = rig(f);
    const run = join(r.home, SSH_PATHS.run);
    for (const token of ["", "f".repeat(48)]) {
      const p = Bun.spawn([join(run, "askpass"), "Password:"], { env: { PATH: "/usr/bin:/bin", PIAYN_SSH_ASKPASS_TOKEN: token }, stdout: "pipe", stderr: "pipe" });
      expect([token, await p.exited, await new Response(p.stdout as any).text()]).toEqual([token, 1, ""]);
    }
    expect(r.events).toEqual([]);
  });
});

describe("the public key (T17)", () => {
  test("the first IdentityFile with a .pub next to it (ssh-keygen's fingerprint); none: no_public_key; the install sends the shown key's line to 3.9e's installer", async () => {
    const keyDir = join(tmp, `keys-${TAG}`);
    mkdirSync(keyDir, { recursive: true });
    Bun.spawnSync(["/usr/bin/ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-C", "piayn-test", "-f", join(keyDir, "id_b")]);
    const pubLine = readFileSync(join(keyDir, "id_b.pub"), "utf8").trim().split(" ").slice(0, 2).join(" ");
    const want = Bun.spawnSync(["/usr/bin/ssh-keygen", "-lf", join(keyDir, "id_b.pub")]).stdout.toString().split(" ")[1]!;
    const f = fakeSsh(tmp, { config: `Host devbox\n  HostName 192.0.2.74\n  IdentityFile ${join(keyDir, "id_a")}\n  IdentityFile ${join(keyDir, "id_b")}\nHost bare\n  HostName 192.0.2.75\n  IdentityFile ${join(keyDir, "id_none")}\n` });
    const r = rig(f);
    const id = await r.add("devbox");
    expect(await r.t.publicKey(id)).toEqual({ type: "ssh-ed25519", sha256: want, file: join(keyDir, "id_b.pub"), line: pubLine });
    expect((await r.t.publicKey())?.sha256).toBe(want); // the config's IdentityFiles (Settings' publicKey)
    expect(await code(r.t.installKey(id, "SHA256:other"))).toBe("ssh_stale");
    expect(await code(r.t.installKey(id, want))).toBe("key_install_failed"); // no installer yet (3.9e wires 3.9d's authorize)
    const got: string[] = [];
    r.t.setKeyInstaller(async ({ hostId, line, open }) => { got.push(`${hostId} ${line}`); const c = await open({ command: "true", kind: "short" }); await c.exited; });
    expect((await r.t.installKey(id, want)).sha256).toBe(want);
    expect(got).toEqual([`${id} ${pubLine}`]);
    const bare = rig(fakeSsh(tmp, { config: `Host bare\n  HostName 192.0.2.75\n  IdentityFile ${join(keyDir, "id_none")}\n` }));
    const bid = await bare.add("bare");
    expect([await bare.t.publicKey(bid), await bare.t.publicKey(), await code(bare.t.installKey(bid, want))]).toEqual([undefined, undefined, "no_public_key"]);
  });
});

describe("the routes", () => {
  let srv: Srv, c: Client;
  const home = join(tmp, "srv-home");
  const sse: string[] = [];
  const ac = new AbortController();
  let f: ReturnType<typeof fakeSsh>;
  beforeAll(async () => {
    f = fakeSsh(tmp, { auth: `password:${SECRET}`, hostKeys: true, config: `Host pw\n  HostName 192.0.2.80\n  IdentityFile ${join(tmp, "no-such-key")}\n  UserKnownHostsFile ${join(tmp, "no-such-kh")}\n` }); // (named: -G's defaults are the account's ~/.ssh)
    srv = await startServer({ home, env: sshEnv(f), seedProject: true });
    c = client(srv.base);
    expect((await c.post("/api/extensions", { id: "ssh", on: true })).status).toBe(200);
    const r = await fetch(`${srv.base}/api/sessions/events`, { signal: ac.signal });
    void (async () => { try { for await (const ch of r.body as any) sse.push(new TextDecoder().decode(ch)); } catch {} })();
    for (const end = Date.now() + 5000; (await c.get("/api/debug/streams")).j.streams < 1 && Date.now() < end; ) await Bun.sleep(10);
  }, 30_000);
  afterAll(async () => { ac.abort(); await srv?.stop(); });

  test("GET's auth mode and public key; add -> host_key_unknown -> scan -> trust -> a question (event: ssh-auth, GET's questions) -> the answer -> ready; nowhere the answer", async () => {
    const top = (await c.get("/api/ssh")).j;
    expect([top.auth, top.publicKey, top.questions]).toEqual(["off", null, []]);
    const sum = (await c.post("/api/ssh/resolve", { dest: "pw" })).j;
    const add = await c.post("/api/ssh/hosts", { dest: "pw", expect: sum.hash });
    expect([add.status, add.j.id, add.j.host.id, add.j.summary.hash]).toEqual([201, add.j.host.id, add.j.id, sum.hash]);
    const id = add.j.id;
    await waitFor(async () => (await c.get("/api/ssh")).j.hosts[0].reason === "host_key_unknown", 10_000, "host_key_unknown");
    const scan = await c.post(`/api/ssh/hosts/${id}/scan`, {});
    expect(scan.j.keys.map((k: any) => [k.host, k.type, k.known])).toEqual([["192.0.2.80", "ssh-ed25519", "no"]]);
    expect("b64" in scan.j.keys[0]).toBe(false);
    expect(await c.post(`/api/ssh/hosts/${id}/trust`, { keys: ["SHA256:x"] })).toMatchObject({ status: 409, j: { code: "ssh_stale" } });
    expect((await c.post(`/api/ssh/hosts/${id}/scan`, {})).status).toBe(200);
    const keys = (await c.post(`/api/ssh/hosts/${id}/scan`, {})).j.keys;
    expect((await c.post(`/api/ssh/hosts/${id}/trust`, { keys: keys.map((k: any) => k.sha256) })).status).toBe(200);
    const testing = c.post(`/api/ssh/hosts/${id}/test`, {});
    const q = await waitFor(async () => (await c.get("/api/ssh")).j.questions[0], 10_000, "a question in GET");
    expect([q.hostId, q.prompt]).toEqual([id, `${process.env.USER ?? "user"}@192.0.2.80's password:`]);
    await waitFor(() => sse.join("").includes("event: ssh-auth"), 5000, "event: ssh-auth");
    expect(await c.post(`/api/ssh/auth/${q.id}`, { answer: 7 })).toMatchObject({ status: 400 });
    expect(await c.post(`/api/ssh/auth/${q.id}`, { answer: "x".repeat(1025) })).toMatchObject({ status: 413 });
    expect((await c.post(`/api/ssh/auth/${q.id}`, { answer: SECRET })).j).toEqual({ ok: true });
    expect(await c.post(`/api/ssh/auth/${q.id}`, { answer: SECRET })).toMatchObject({ status: 404, j: { code: "no_such_prompt" } });
    expect(await c.post(`/api/ssh/auth/${q.id}/cancel`, {})).toMatchObject({ status: 404, j: { code: "no_such_prompt" } });
    expect((await testing).j.status.state).toBe("ready");
    const h = (await c.get("/api/ssh")).j.hosts[0];
    expect([h.state, h.login, h.projects, h.summary.hash]).toEqual(["ready", "password", 0, sum.hash]);
    // the answer: not in the log, not on the stream, not in a file of the home
    await waitFor(() => sse.join("").includes('"done":true'), 5000, "the question's end");
    expect([srv.log().includes(SECRET), sse.join("").includes(SECRET)]).toEqual([false, false]);
    const files: string[] = [];
    const walk = (d: string) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) walk(p); else if (e.isFile()) files.push(p); } };
    walk(home);
    expect(files.filter((p) => { try { return readFileSync(p, "utf8").includes(SECRET); } catch { return false; } })).toEqual([]);
    expect(readFileSync(join(home, SSH_PATHS.knownHosts), "utf8")).toContain(`piayn:${id}`);
    // install-key with no public key: no_public_key; remove: the host's known_hosts lines go
    expect((await c.post(`/api/ssh/hosts/${id}/install-key`, { expect: "SHA256:x" })).j.code).toBe("no_public_key");
    expect((await c.post(`/api/ssh/hosts/${id}/remove`, {})).j).toEqual({ ok: true });
    expect(readFileSync(join(home, SSH_PATHS.knownHosts), "utf8")).toBe("");
  }, 30_000);
});

describe.skipIf(!sshdAvailable)("with the private sshd: a passphrase-protected client key", () => {
  test("ssh asks for the passphrase through askpass; the answer opens the key; connected", async () => {
    const pass = `pp-${TAG}-secret`;
    const s = await privateSshd(tmp, { passphrase: pass });
    try {
      const r = rig(s);
      const id = await r.add(s.alias);
      const connecting = r.t.connect(id, { interactive: true });
      const q = await r.question();
      expect(q.prompt).toStartWith("Enter passphrase for key");
      r.t.answer(q.id, pass);
      expect((await connecting).state).toBe("ready");
      const ch = await r.t.channels.open(id, { command: "echo unlocked", kind: "short" });
      expect(await new Response(ch.stdout).text()).toBe("unlocked\n");
    } finally { await s.stop(); }
  }, 30_000);
});
