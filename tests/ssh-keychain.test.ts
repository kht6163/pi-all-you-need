// A macOS SSH host's login keychain over HTTP (Stage 10.6r, D527; design .wt/notes/10.6/design-keychain.md §3, §4): a
// test server with the fake ssh whose host 192.0.2.91 says Darwin (FAKE_SSH_UNAME; the others say Linux by name, as
// this machine's own uname says Darwin on the Mac — and here on every system, Stage 10.6x) and whose /usr/bin/security is
// tests/fixtures/fake-security (its unlock holds for one connection, as KC0 measured on a Mac):
//  1. (Stage 10.6v, D529) the add's first connection (a person's) asks nothing: the owner has not said yet that they
//     trust the host's account; the card's button opens a question (kind keychain, in GET's questions); an answer
//     without trust: 400 keychain_trust_needed, nothing sent; a wrong password with trust: 409 keychain_wrong_password
//     {left: 4}, the question stays, the trust not saved; a newline: 400 keychain_bad_password; a password of 128 UTF-8
//     bytes with trust: the stdin form (`unlock-keychain <path>`) -> {ok, keychain: unlocked}, the trust saved
//     (keychainTrustedAt), the host's view unlocked with its settings (300 s, on sleep) and since when, the question
//     closed, a second channel of that connection sees it unlocked (keychain-check); the card's button: keychain_not_locked;
//  2. a new connection is locked again: a warm-up (quiet) asks nothing, the first request with a person ([test]) one
//     question (trusted now), the next one none; a password of 129 bytes without the trust field: `security -i` (no -p in
//     any argv); [Lock again] (keychain-lock): lock-keychain, locked, not asked again on that connection;
//  3. keychainAsk false: a person's request asks nothing, the card's button does; its connection ending while the
//     unlock runs: 409 keychain_stale, the question closed; the trust turned off in the edit (on is refused): nobody asked;
//  4. a Linux host: no keychain field, the card's button keychain_unsupported, no security call;
//  5. (F1) a host first seen as Linux that says Darwin on its second connection: no keychain field, no question, the
//     button, check and lock 409 keychain_unsupported, no security call; the edit's acceptOs moves the pin: probed then;
//  6. no password in the server's log, the SSE stream, any answer, the fake ssh's argv and command strings, or the
//     fake security's argv.
// The question's limits (5 wrong, 3 a minute), a connection that changed, the zeroed bytes: tests/unit-ssh-keychain.test.ts.
// Run:
//   bun test tests/ssh-keychain.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanEnv, TAG, tmpHome } from "./helpers/env.ts";
import { client, sseEvents, type Client } from "./helpers/http.ts";
import { poll } from "./helpers/poll.ts";
import { startServer, waitLog, type Srv } from "./helpers/server.ts";
import { fakeSsh, sshEnv, type FakeSsh } from "./helpers/ssh.ts";

cleanEnv();
afterAll(async () => { ac.abort(); await srv?.stop(); });
const tmp = tmpHome("piayn-ssh-kc-");
const home = join(tmp, "home");
let srv: Srv, c: Client, f: FakeSsh;
const ac = new AbortController();
const sse: string[] = [];
let mac = "", lin = "", flip = "";
// the passwords (synthetic; each one in the leak check at the end)
const WRONG = `wrong-${TAG}-pw`;
const PW128 = `kc-${TAG}-`.padEnd(128 - 6, "q") + "가나"; // 122 ASCII + 6 bytes
const PW129 = `${PW128}z`;
const NEWLINE = `nl-${TAG}\nsecond`;
const STALE = `stale-${TAG}-pw`;

const host = async (id: string) => (await c.get("/api/ssh")).j.hosts.find((h: any) => h.id === id);
const questions = async () => (await c.get("/api/ssh")).j.questions as any[];
const kcQuestion = (id: string) => poll("a keychain question", async () => (await questions()).find((q) => q.hostId === id && q.kind === "keychain"), { ms: 10_000 });
const setPassword = (pw: string) => writeFileSync(join(f.security.dir, "password"), pw);
const addHost = async (dest: string) => {
  const r = await c.post("/api/ssh/resolve", { dest });
  const add = await c.post("/api/ssh/hosts", { dest, expect: r.j.hash });
  expect(add.status).toBe(201);
  return add.j.id as string;
};
const reconnect = async (id: string) => {
  expect((await c.post(`/api/ssh/hosts/${id}/disconnect`, {})).status).toBe(200);
  await poll("idle", async () => (await host(id)).state === "idle", { ms: 10_000 });
};

beforeAll(async () => {
  // (Stage 10.6x) a host the uname spec does not name runs this machine's own uname (Darwin on the Mac): here it says
  // Darwin on every system (first on the remote PATH), so a host left out fails on Linux as it did on the Mac
  const machine = join(tmp, "machine-bin");
  mkdirSync(machine, { recursive: true });
  writeFileSync(join(machine, "uname"), `#!/bin/sh\nif [ "$1" = "-s" ]; then echo Darwin; exit 0; fi\nexec /usr/bin/uname "$@"\n`, { mode: 0o755 });
  f = fakeSsh(tmp, { uname: "Darwin@192.0.2.91 Linux@192.0.2.92 Linux@192.0.2.93", path: `${machine}:/usr/local/bin:/usr/bin:/bin`, config: "Host mac\n  HostName 192.0.2.91\nHost lin\n  HostName 192.0.2.92\nHost flip\n  HostName 192.0.2.93\n" });
  for (const ip of ["192.0.2.91", "192.0.2.93"]) {
    const kc = join(f.remoteHome(ip), "Library", "Keychains");
    mkdirSync(kc, { recursive: true });
    writeFileSync(join(kc, "login.keychain-db"), "");
  }
  writeFileSync(join(f.security.dir, "settings"), "lock-on-sleep timeout=300s");
  setPassword(PW128);
  srv = await startServer({ home, env: sshEnv(f), seedProject: true });
  c = client(srv.base);
  await sseEvents(`${srv.base}/api/sessions/events`, { signal: ac.signal, each: (e) => { if (e.event === "ssh" || e.event === "ssh-auth") sse.push(e.data); } });
  for (const end = Date.now() + 5000; (await c.get("/api/debug/streams")).j.streams < 1 && Date.now() < end; ) await Bun.sleep(10);
  expect((await c.post("/api/extensions", { id: "ssh", on: true })).status).toBe(200);
}, 30_000);

describe("a macOS host's login keychain", () => {
  test("1. the add's connection asks nothing (not trusted yet); the button: a question; no trust: 400, nothing sent; wrong with trust: 409 {left: 4}, not saved; a newline: 400; 128 bytes with trust: the stdin form -> unlocked, trusted, its settings; a second channel sees it; not_locked", async () => {
    mac = await addHost("mac");
    await poll("ready", async () => (await host(mac)).state === "ready", { ms: 30_000 });
    await poll("locked", async () => (await host(mac)).keychain === "locked", { ms: 10_000 });
    await Bun.sleep(300);
    expect(await questions()).toEqual([]);
    expect([(await host(mac)).osPin, (await host(mac)).keychainTrustedAt, "keychainTrust" in (await host(mac))]).toEqual(["darwin", undefined, false]);
    const b = await c.post(`/api/ssh/hosts/${mac}/keychain`, {});
    expect(b).toEqual({ status: 200, j: { ok: true, id: expect.any(String) } });
    const q = await kcQuestion(mac);
    expect(q).toEqual({ id: b.j.id, hostId: mac, kind: "keychain", prompt: "", echo: false, expires: expect.any(Number) });
    // (Stage 11.9q) the SSE event travels apart from the GET's answer: waited for, not read at once (under load it came after)
    await poll("the question on the SSE stream", () => sse.some((d) => d.includes(`"id":"${q.id}"`) && d.includes('"kind":"keychain"')), { ms: 5000 });
    const first = f.security.calls().length;
    expect(await c.post(`/api/ssh/auth/${q.id}`, { answer: WRONG })).toEqual({ status: 400, j: { error: expect.any(String), code: "keychain_trust_needed" } });
    expect(await c.post(`/api/ssh/auth/${q.id}`, { answer: WRONG, trust: "yes" })).toEqual({ status: 400, j: { error: expect.any(String), code: "keychain_trust_needed" } });
    expect(f.security.calls().length).toBe(first);
    expect(await c.post(`/api/ssh/auth/${q.id}`, { answer: WRONG, trust: true })).toEqual({ status: 409, j: { error: expect.any(String), code: "keychain_wrong_password", params: { left: 4 } } });
    expect((await host(mac)).keychainTrustedAt).toBeUndefined();
    expect((await questions()).map((x) => x.id)).toEqual([q.id]);
    expect(await c.post(`/api/ssh/auth/${q.id}`, { answer: NEWLINE, trust: true })).toEqual({ status: 400, j: { error: expect.any(String), code: "keychain_bad_password" } });
    expect(await c.post(`/api/ssh/auth/${q.id}`, { answer: "x".repeat(1025), trust: true })).toMatchObject({ status: 413, j: { code: "too_large" } });
    expect(await c.post(`/api/ssh/auth/${q.id}`, { answer: "é".repeat(513), trust: true })).toMatchObject({ status: 413, j: { code: "too_large" } }); // (1026 bytes in 513 characters)
    expect(new TextEncoder().encode(PW128).length).toBe(128);
    const before = f.security.calls().length;
    const t0 = Date.now();
    expect(await c.post(`/api/ssh/auth/${q.id}`, { answer: PW128, trust: true })).toEqual({ status: 200, j: { ok: true, keychain: "unlocked" } });
    expect((await host(mac)).keychainTrustedAt).toBeGreaterThanOrEqual(t0);
    await waitLog(srv, "keychain: the owner trusts this account (saved)");
    const calls = f.security.calls().slice(before);
    expect(calls.map((x) => x.argv)).toEqual([["unlock-keychain", join(f.remoteHome("192.0.2.91"), "Library/Keychains/login.keychain-db")], ["show-keychain-info", expect.any(String)]]);
    expect(await questions()).toEqual([]);
    await poll("the question's done on the SSE stream", () => sse.some((d) => d === JSON.stringify({ id: q.id, done: true })), { ms: 5000 });
    expect(await host(mac)).toMatchObject({ keychain: "unlocked", keychainTimeout: 300, keychainSleep: true, keychainSince: expect.any(Number), keychainChecked: expect.any(Number) });
    await poll("event: ssh unlocked", () => sse.some((d) => d.includes(`"keychain":"unlocked"`)), { ms: 5000 });
    // another channel of the same connection: unlocked too (the fake's unlock is the connection's)
    // (Stage 10.7c, SR7 O4: the card's "unlocked at the last look" reads these) [Check again] moves the last look, not since when
    const seen = await host(mac);
    await Bun.sleep(5);
    expect(await c.post(`/api/ssh/hosts/${mac}/keychain-check`, {})).toEqual({ status: 200, j: { ok: true, keychain: "unlocked" } });
    const again = await host(mac);
    expect([again.keychainSince, again.keychainChecked > seen.keychainChecked, again.keychainTimeout]).toEqual([seen.keychainSince, true, 300]);
    expect(new Set(f.security.calls().slice(before).map((x) => x.conn)).size).toBe(1);
    expect(await c.post(`/api/ssh/hosts/${mac}/keychain`, {})).toMatchObject({ status: 409, j: { code: "keychain_not_locked" } });
  }, 60_000);

  test("2. a new connection is locked again: a warm-up asks nothing, the first request with a person one question (trusted now), the next none; 129 bytes: security -i (no -p in any argv); [Lock again]: locked, not asked again", async () => {
    await reconnect(mac);
    expect((await host(mac)).keychain).toBeUndefined(); // (not connected: no field)
    expect(await c.post(`/api/ssh/hosts/${mac}/keychain`, {})).toMatchObject({ status: 409, j: { code: "keychain_not_connected" } });
    expect((await c.post("/api/ssh/warm", { hosts: [mac] })).j.started).toEqual([mac]);
    await poll("locked", async () => (await host(mac))?.keychain === "locked", { ms: 30_000 });
    // (Stage 10.7h, SF9's O2) the first connection ended unlocked: what was started on it may still read it — the view says when it was last seen so
    const lastSeen = (await host(mac)).keychainEarlier;
    expect([typeof lastSeen, lastSeen <= Date.now()]).toEqual(["number", true]);
    await Bun.sleep(300);
    expect(await questions()).toEqual([]);
    expect((await c.post(`/api/ssh/hosts/${mac}/test`, {})).status).toBe(200);
    const q = await kcQuestion(mac);
    expect((await c.post(`/api/ssh/hosts/${mac}/test`, {})).status).toBe(200);
    await Bun.sleep(200);
    expect((await questions()).map((x) => x.id)).toEqual([q.id]);
    setPassword(PW129);
    const before = f.security.calls().length;
    expect(await c.post(`/api/ssh/auth/${q.id}`, { answer: PW129 })).toEqual({ status: 200, j: { ok: true, keychain: "unlocked" } });
    expect(f.security.calls().slice(before).map((x) => x.argv)).toEqual([["-i"], ["show-keychain-info", expect.any(String)]]);
    expect(f.security.calls().filter((x) => x.argv.includes("-p"))).toEqual([]);
    // [Lock again]: the fixed lock-keychain on that connection, then looked at again; nobody asked again on it
    const lockAt = f.security.calls().length;
    expect(await c.post(`/api/ssh/hosts/${mac}/keychain-lock`, {})).toEqual({ status: 200, j: { ok: true, keychain: "locked" } });
    expect(f.security.calls().slice(lockAt).map((x) => x.argv)).toEqual([["lock-keychain", join(f.remoteHome("192.0.2.91"), "Library/Keychains/login.keychain-db")], ["show-keychain-info", expect.any(String)]]);
    expect(await host(mac)).toMatchObject({ keychain: "locked", keychainEarlier: lastSeen }); // (this lock does not reach the first connection)
    expect("keychainSince" in (await host(mac))).toBe(false);
    expect((await c.post(`/api/ssh/hosts/${mac}/test`, {})).status).toBe(200);
    await Bun.sleep(200);
    expect(await questions()).toEqual([]);
    await waitLog(srv, "keychain: locked again by a person");
  }, 60_000);

  test("3. keychainAsk false: nobody asked, the card's button asks (the open one again); the connection ending during the unlock: keychain_stale, the question closed", async () => {
    expect((await c.post(`/api/ssh/hosts/${mac}`, { keychainAsk: "no" })).j.code).toBe("bad_keychain_ask");
    expect((await c.post(`/api/ssh/hosts/${mac}`, { keychainAsk: false })).j.host.keychainAsk).toBe(false);
    await reconnect(mac);
    expect((await c.post(`/api/ssh/hosts/${mac}/test`, {})).status).toBe(200);
    await poll("locked again", async () => (await host(mac)).keychain === "locked", { ms: 5000 });
    await Bun.sleep(300);
    expect(await questions()).toEqual([]);
    const b = await c.post(`/api/ssh/hosts/${mac}/keychain`, {});
    expect(b).toEqual({ status: 200, j: { ok: true, id: expect.any(String) } });
    expect((await c.post(`/api/ssh/hosts/${mac}/keychain`, {})).j.id).toBe(b.j.id); // (the open one)
    // the unlock hangs; the connection goes: stale, the question closed
    writeFileSync(join(f.security.dir, "hang"), "");
    try {
      const answering = c.post(`/api/ssh/auth/${b.j.id}`, { answer: STALE });
      await poll("the unlock running", () => f.security.calls().at(-1)?.argv[0] === "unlock-keychain", { ms: 5000 });
      await c.post(`/api/ssh/hosts/${mac}/disconnect`, {});
      expect(await answering).toEqual({ status: 409, j: { error: expect.any(String), code: "keychain_stale" } });
    } finally { rmSync(join(f.security.dir, "hang"), { force: true }); }
    expect(await questions()).toEqual([]);
    expect(await c.post(`/api/ssh/auth/${b.j.id}`, { answer: STALE })).toMatchObject({ status: 404, j: { code: "no_such_prompt" } });
    expect((await c.post(`/api/ssh/hosts/${mac}`, { keychainAsk: true })).j.host.keychainAsk).toBeUndefined();
    // the trust: the edit turns it off (never on); then a person's request asks nothing again
    expect(await c.post(`/api/ssh/hosts/${mac}`, { keychainTrust: true })).toMatchObject({ status: 400, j: { code: "bad_keychain_trust" } });
    expect((await host(mac)).keychainTrustedAt).toEqual(expect.any(Number));
    const off = await c.post(`/api/ssh/hosts/${mac}`, { keychainTrust: false });
    expect([off.status, "keychainTrustedAt" in off.j.host, "keychainTrust" in off.j.host]).toEqual([200, false, false]);
    await reconnect(mac);
    expect((await c.post(`/api/ssh/hosts/${mac}/test`, {})).status).toBe(200);
    await poll("locked again", async () => (await host(mac)).keychain === "locked", { ms: 5000 });
    await Bun.sleep(300);
    expect(await questions()).toEqual([]);
  }, 30_000);

  test("4. a Linux host: no keychain field, the button keychain_unsupported, no security call", async () => {
    const before = f.security.calls().length;
    lin = await addHost("lin");
    await poll("ready", async () => (await host(lin)).state === "ready", { ms: 30_000 });
    const h = await host(lin);
    expect(["keychain" in h, "keychainTimeout" in h, h.platform?.os]).toEqual([false, false, "linux"]);
    expect(await c.post(`/api/ssh/hosts/${lin}/keychain`, {})).toMatchObject({ status: 409, j: { code: "keychain_unsupported" } });
    expect(await c.post(`/api/ssh/hosts/${lin}/keychain-check`, {})).toMatchObject({ status: 409, j: { code: "keychain_unsupported" } });
    expect(f.security.calls().length).toBe(before);
    expect((await questions()).filter((q) => q.hostId === lin)).toEqual([]);
  }, 60_000); // (Stage 12.3x: above its 30 s wait for ready, as test 5)

  test("5. (F1) a host first seen as Linux that says Darwin on its second connection: no keychain, no question, 409 keychain_unsupported, no security call; acceptOs moves the pin", async () => {
    flip = await addHost("flip");
    await poll("ready", async () => (await host(flip)).state === "ready", { ms: 30_000 });
    expect([(await host(flip)).platform?.os, (await host(flip)).osPin]).toEqual(["linux", "linux"]);
    f.uname("Darwin@192.0.2.91 Linux@192.0.2.92 Darwin@192.0.2.93");
    const before = f.security.calls().length;
    await reconnect(flip);
    expect((await c.post(`/api/ssh/hosts/${flip}/test`, {})).status).toBe(200);
    await poll("darwin now", async () => (await host(flip)).platform?.os === "darwin", { ms: 10_000 });
    await Bun.sleep(300);
    const h = await host(flip);
    expect([h.state, h.osPin, "keychain" in h, "keychainTrustedAt" in h]).toEqual(["ready", "linux", false, false]);
    expect((await questions()).filter((q) => q.hostId === flip)).toEqual([]);
    for (const v of ["keychain", "keychain-check", "keychain-lock"]) expect([v, await c.post(`/api/ssh/hosts/${flip}/${v}`, {})]).toMatchObject([v, { status: 409, j: { code: "keychain_unsupported" } }]);
    expect(f.security.calls().length).toBe(before);
    await waitLog(srv, "its keychain is not used until the owner confirms the change");
    // the owner confirms the change in [Edit]: pinned darwin, probed from the next connection (still not trusted: nobody asked)
    expect(await c.post(`/api/ssh/hosts/${flip}`, { acceptOs: "yes" })).toMatchObject({ status: 400, j: { code: "bad_accept_os" } });
    expect((await c.post(`/api/ssh/hosts/${flip}`, { acceptOs: true })).j.host.osPin).toBe("darwin");
    await reconnect(flip);
    expect((await c.post(`/api/ssh/hosts/${flip}/test`, {})).status).toBe(200);
    await poll("locked", async () => (await host(flip)).keychain === "locked", { ms: 10_000 });
    await Bun.sleep(300);
    expect((await questions()).filter((q) => q.hostId === flip)).toEqual([]);
  }, 60_000);

  test("6. no password anywhere: the log, the SSE stream, the answers, the fake ssh's argv and commands, the fake security's argv", () => {
    const log = srv.log();
    expect(log).toContain("keychain: wrong password");
    expect(log).toContain("keychain: unlocked");
    const places: [string, string][] = [
      ["log", log], ["sse", sse.join("\n")], ["answers", c.bodies.join("\n")],
      ["ssh", JSON.stringify(f.calls())], ["security", JSON.stringify(f.security.calls())],
    ];
    for (const pw of [WRONG, PW128, PW129, STALE, NEWLINE, "nl-" + TAG, PW128.slice(0, 20)]) {
      for (const [where, text] of places) expect([where, pw.slice(0, 12), text.includes(pw)]).toEqual([where, pw.slice(0, 12), false]);
    }
  });
});
