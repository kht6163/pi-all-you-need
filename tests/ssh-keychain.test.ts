// A macOS SSH host's login keychain over HTTP (Stage 10.6r, D527; design .wt/notes/10.6/design-keychain.md §3, §4): a
// test server with the fake ssh whose host 192.0.2.91 says Darwin (FAKE_SSH_UNAME) and whose /usr/bin/security is
// tests/fixtures/fake-security (its unlock holds for one connection, as KC0 measured on a Mac):
//  1. the add's first connection (a person's) opens a question (kind keychain, in GET's questions); a wrong password:
//     409 keychain_wrong_password {left: 4}, the question stays; a newline: 400 keychain_bad_password; a password of 128
//     UTF-8 bytes: the stdin form (`unlock-keychain <path>`) -> {ok, keychain: unlocked}, the host's view unlocked with
//     its settings (300 s, on sleep), the question closed, a second channel of that connection sees it unlocked
//     (keychain-check); the card's button: keychain_not_locked;
//  2. a new connection is locked again: a warm-up (quiet) asks nothing, the first request with a person ([test]) one
//     question, the next one none; a password of 129 bytes: `security -i` (no -p in any argv);
//  3. keychainAsk false: a person's request asks nothing, the card's button does; its connection ending while the
//     unlock runs: 409 keychain_stale, the question closed;
//  4. a Linux host: no keychain field, the card's button keychain_unsupported, no security call;
//  5. no password in the server's log, the SSE stream, any answer, the fake ssh's argv and command strings, or the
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
import { startServer, type Srv } from "./helpers/server.ts";
import { fakeSsh, sshEnv, type FakeSsh } from "./helpers/ssh.ts";

cleanEnv();
afterAll(async () => { ac.abort(); await srv?.stop(); });
const tmp = tmpHome("piayn-ssh-kc-");
const home = join(tmp, "home");
let srv: Srv, c: Client, f: FakeSsh;
const ac = new AbortController();
const sse: string[] = [];
let mac = "", lin = "";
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
  f = fakeSsh(tmp, { uname: "Darwin@192.0.2.91", config: "Host mac\n  HostName 192.0.2.91\nHost lin\n  HostName 192.0.2.92\n" });
  const kc = join(f.remoteHome("192.0.2.91"), "Library", "Keychains");
  mkdirSync(kc, { recursive: true });
  writeFileSync(join(kc, "login.keychain-db"), "");
  writeFileSync(join(f.security.dir, "settings"), "lock-on-sleep timeout=300s");
  setPassword(PW128);
  srv = await startServer({ home, env: sshEnv(f), seedProject: true });
  c = client(srv.base);
  await sseEvents(`${srv.base}/api/sessions/events`, { signal: ac.signal, each: (e) => { if (e.event === "ssh" || e.event === "ssh-auth") sse.push(e.data); } });
  for (const end = Date.now() + 5000; (await c.get("/api/debug/streams")).j.streams < 1 && Date.now() < end; ) await Bun.sleep(10);
  expect((await c.post("/api/extensions", { id: "ssh", on: true })).status).toBe(200);
}, 30_000);

describe("a macOS host's login keychain", () => {
  test("1. the add's connection (a person's): one question (kind keychain); wrong: 409 {left: 4}, it stays; a newline: 400; 128 bytes: the stdin form -> unlocked, its settings; a second channel sees it; not_locked", async () => {
    mac = await addHost("mac");
    await poll("ready", async () => (await host(mac)).state === "ready", { ms: 30_000 });
    const q = await kcQuestion(mac);
    expect(q).toEqual({ id: expect.any(String), hostId: mac, kind: "keychain", prompt: "", echo: false, expires: expect.any(Number) });
    expect(sse.some((d) => d.includes(`"id":"${q.id}"`) && d.includes('"kind":"keychain"'))).toBe(true);
    expect((await host(mac)).keychain).toBe("locked");
    expect(await c.post(`/api/ssh/auth/${q.id}`, { answer: WRONG })).toEqual({ status: 409, j: { error: expect.any(String), code: "keychain_wrong_password", params: { left: 4 } } });
    expect((await questions()).map((x) => x.id)).toEqual([q.id]);
    expect(await c.post(`/api/ssh/auth/${q.id}`, { answer: NEWLINE })).toEqual({ status: 400, j: { error: expect.any(String), code: "keychain_bad_password" } });
    expect(await c.post(`/api/ssh/auth/${q.id}`, { answer: "x".repeat(1025) })).toMatchObject({ status: 413, j: { code: "too_large" } });
    expect(new TextEncoder().encode(PW128).length).toBe(128);
    const before = f.security.calls().length;
    expect(await c.post(`/api/ssh/auth/${q.id}`, { answer: PW128 })).toEqual({ status: 200, j: { ok: true, keychain: "unlocked" } });
    const calls = f.security.calls().slice(before);
    expect(calls.map((x) => x.argv)).toEqual([["unlock-keychain", join(f.remoteHome("192.0.2.91"), "Library/Keychains/login.keychain-db")], ["show-keychain-info", expect.any(String)]]);
    expect(await questions()).toEqual([]);
    expect(sse.some((d) => d === JSON.stringify({ id: q.id, done: true }))).toBe(true);
    expect(await host(mac)).toMatchObject({ keychain: "unlocked", keychainTimeout: 300, keychainSleep: true });
    await poll("event: ssh unlocked", () => sse.some((d) => d.includes(`"keychain":"unlocked"`)), { ms: 5000 });
    // another channel of the same connection: unlocked too (the fake's unlock is the connection's)
    expect(await c.post(`/api/ssh/hosts/${mac}/keychain-check`, {})).toEqual({ status: 200, j: { ok: true, keychain: "unlocked" } });
    expect(new Set(f.security.calls().slice(before).map((x) => x.conn)).size).toBe(1);
    expect(await c.post(`/api/ssh/hosts/${mac}/keychain`, {})).toMatchObject({ status: 409, j: { code: "keychain_not_locked" } });
  }, 60_000);

  test("2. a new connection is locked again: a warm-up asks nothing, the first request with a person one question, the next none; 129 bytes: security -i (no -p in any argv)", async () => {
    await reconnect(mac);
    expect((await host(mac)).keychain).toBeUndefined(); // (not connected: no field)
    expect(await c.post(`/api/ssh/hosts/${mac}/keychain`, {})).toMatchObject({ status: 409, j: { code: "keychain_not_connected" } });
    expect((await c.post("/api/ssh/warm", { hosts: [mac] })).j.started).toEqual([mac]);
    await poll("locked", async () => (await host(mac))?.keychain === "locked", { ms: 30_000 });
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
  }, 30_000);

  test("5. no password anywhere: the log, the SSE stream, the answers, the fake ssh's argv and commands, the fake security's argv", () => {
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
