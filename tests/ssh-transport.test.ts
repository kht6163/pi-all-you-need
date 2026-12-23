// The SSH transport (Stage 3.9c, D161, D162; the wiki's SSH remote projects design §5.1-§5.5): in process, with the
// fake ssh — a master up (its argv, the made env, its own group, the pidfile), channels that run remote commands
// (no config, no fallback), the channel budget (short slots, a session's long runs, a reclaim, ssh_busy for that
// request only), a refusal lowering the limit, every failure classified and failed (backoff on a fake clock) or
// latched, config_changed on a changed config, no static check of the owner's config (Stage 6.6c, D358: a ProxyCommand
// and a Match exec with shell syntax and programs outside /usr/bin:/bin connect, ssh's own config error is that host's;
// no project compared since Stage 6.6a, D355: tests/ssh-routes.test.ts "(Stage 6.6a, D355)"), the server's PATH in the
// made env (Stage 6.6d, D359: a ProxyCommand named without its folder), socket_path_long,
// remote_is_server, the client missing or too old, the ProxyJump chain rebuilt, a dropped master, the probe hook, the
// idle exit, the switch off, the startup reap, and (Stage 6.6e, D359) no process left of a short call past its time or
// of a master's ProxyCommand (stopped, dropped, a previous run's). With the private sshd (skipped without one): a real
// master and channel through -F /dev/null, a ProxyJump chain through two sshds rebuilt by piayn, the owner's ProxyCommand and Match exec
// run by the system ssh (one found on the server's PATH), no process left of a -G past its time or of a stopped
// master's ProxyCommand, sshd's MaxSessions refusal.
// Run:
//   bun test tests/ssh-transport.test.ts
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { registerSecret } from "../src/mask.ts";
import { procStat } from "../src/reap.ts";
import { allowedSshArgs, resolveArgs, scanArgs } from "../src/ssh/argv.ts";
import { madeEnv } from "../src/ssh/binary.ts";
import { SshHosts } from "../src/ssh/hosts.ts";
import * as platformProc from "../src/platform/proc.ts";
import { endGroup, runShort } from "../src/ssh/run.ts";
import { backoffMs, HostStates } from "../src/ssh/state.ts";
import { createSshTransport, FORWARDS_PER_HOST, sshEventText, type SshTransport, type SshTransportOptions } from "../src/ssh/transport.ts";
import { SSH_ENV, SSH_PATHS, type SshChannel } from "../src/ssh/types.ts";
import { cleanEnv, ROOT, TAG, tmpHome } from "./helpers/env.ts";
import { maskingOn } from "./helpers/masking.ts";
import { poll } from "./helpers/poll.ts";
import { waitLog } from "./helpers/server.ts";
import { fakeSsh, procArgs, procRunning, SSH_CONFIG_MARK, sshEnv, type FakeSsh, type FakeSshOptions } from "./helpers/ssh.ts";
import { privateSshd, sshdAvailable, type PrivateSshd } from "./helpers/sshd.ts";

setDefaultTimeout(20_000); // (Stage 12.3x) twice its waits' longest cap (10 s): a slow wait fails with its message, not bun's kill of the file's processes

cleanEnv();
const tmp = tmpHome("piayn-ssh-transport-");
const rigs: SshTransport[] = [];
afterAll(async () => { for (const t of rigs) await t.close().catch(() => {}); });

const text = (s: ReadableStream<Uint8Array>) => new Response(s).text();
const enc = (s: string) => new TextEncoder().encode(s);
let n = 0;

type Rig = { f: FakeSsh; home: string; run: string; hosts: SshHosts; t: SshTransport; logs: string[]; clock: { now: number }; on: { v: boolean }; add: (dest: string, extra?: Record<string, unknown>) => Promise<string> };
/** A transport over a fake ssh in a fresh home (a fake clock only when asked: the backoff tests). */
function rig(fo: FakeSshOptions = {}, o: Partial<SshTransportOptions> & { clock?: boolean; env?: Record<string, string | undefined>; f?: FakeSsh } = {}): Rig {
  const f = o.f ?? fakeSsh(tmp, { config: "Host devbox\n  HostName 192.0.2.5\n", ...fo });
  // (short: a forward's socket <home>/data/run/ssh/fwd/<id>/f-<12>.sock fits macOS' 103 bytes under /private/tmp/pX/…, Stage 10.6e)
  const home = o.home ?? join(tmp, `h${++n}`);
  const hosts = new SshHosts({ file: join(home, SSH_PATHS.hosts) });
  hosts.load();
  const logs: string[] = [];
  const clock = { now: Date.now() };
  const on = { v: true };
  const t = createSshTransport({
    home, hosts, enabled: () => on.v, log: (l) => logs.push(l), env: o.env ?? sshEnv(f),
    readyMs: 10_000, ...(o.clock ? { now: () => clock.now } : {}), ...o,
  });
  rigs.push(t);
  const add = async (dest: string, extra: Record<string, unknown> = {}) => {
    const r = await t.resolve({ dest, ...(extra.user ? { user: extra.user as string } : {}), ...(extra.port ? { port: extra.port as number } : {}) });
    return (await hosts.add({ dest, ...extra }, { approved: r.hash, addedBy: "test" })).id;
  };
  return { f, home, run: join(home, SSH_PATHS.run), hosts, t, logs, clock, on, add };
}
const refusedCode = async (p: Promise<unknown>) => { try { await p; return "ok"; } catch (e: any) { return e?.code ?? String(e); } };
/** (Stage 6.6e) the pids a test's own scripts wrote, one per line; whether one still runs (not gone, not a zombie) */
const pidsIn = (file: string) => (existsSync(file) ? readFileSync(file, "utf8").split(/\s+/).filter(Boolean).map(Number) : []);
const running = procRunning;
/** Kills, by pid, those of a test's own processes that still run (their command line holds this file's TAG: the marked sleeps, the scripts under its folder): a failed run leaves nothing. */
const killLeft = (pids: number[]) => {
  for (const p of pids) { try { if (running(p) && procArgs(p)?.includes(TAG)) process.kill(p, "SIGKILL"); } catch {} }
};

describe("with the fake ssh", () => {
  let r: Rig;
  let id: string;
  beforeAll(async () => {
    r = rig();
    id = await r.add("devbox");
  });

  test("a master: the fixed argv with -F, the made env (no PIAYN_*, no FAKE_*), the run folder as cwd, its own process group, the pidfile; ready", async () => {
    const st = await r.t.connect(id);
    expect(st.state).toBe("ready");
    const m = r.f.calls().find((c) => c.mode === "master")!;
    expect([m.argv.slice(0, 2), m.argv.at(-2), m.argv.at(-1), m.argv.includes("SessionType=none"), m.argv.includes("-N"), m.argv.includes("BatchMode=no")]).toEqual([["-F", r.f.config], "--", "devbox", true, false, true]);
    expect(m.argv).toContain(`ControlPath=${join(r.run, `${id}.sock`)}`);
    expect(m.argv.find((a) => a.startsWith("UserKnownHostsFile="))).toBe(`UserKnownHostsFile=~/.ssh/known_hosts ~/.ssh/known_hosts2 ${join(r.home, SSH_PATHS.knownHosts)}`);
    for (const c of r.f.calls()) {
      // (a master also gets the auth relay's three, 3.9c2; sshEnv gives no PATH: /usr/bin:/bin, Stage 6.6d)
      const extra = c.mode === "master" ? ["PIAYN_SSH_ASKPASS_TOKEN", "SSH_ASKPASS", "SSH_ASKPASS_REQUIRE"] : [];
      expect([c.mode, c.env.filter((k) => !["HOME", "USER", "LOGNAME", "PATH", "LANG", "PWD", "SHLVL", "_"].includes(k))]).toEqual([c.mode, extra]);
      expect([c.mode, c.cwd, c.path]).toEqual([c.mode, r.run, "/usr/bin:/bin"]);
    }
    // (Stage 10.5g, D519) named in data/run/pgids ("<pid> <pid>": src/reap.ts trackPid)
    const pgids = join(r.home, "data", "run", "pgids");
    const files = readdirSync(pgids).filter((n) => /^ssh-\d+$/.test(n));
    expect(files.length).toBe(1);
    const [pid, pgid] = readFileSync(join(pgids, files[0]!), "utf8").trim().split(" ").map(Number);
    expect([files[0], pgid]).toEqual([`ssh-${pid}`, pid]);
    expect(procStat(pid!)?.pgid).toBe(pid);
    expect(r.logs).toContain("[ssh devbox] connected");
  });

  test("channels run remote commands in the remote home (stdin, stdout, exit code), read no config, never fall back to a connection of their own", async () => {
    const ch = await r.t.channels.open(id, { command: 'printf "%s|" "$HOME"; cat; exit 4', kind: "short" });
    await ch.write(enc("piped"));
    ch.end();
    expect([await text(ch.stdout), await ch.exited]).toEqual([`${r.f.remoteHome("192.0.2.5")}|piped`, { code: 4, signal: null }]);
    const c = r.f.calls().filter((x) => x.mode === "channel").at(-1)!;
    expect([c.argv.slice(0, 2), c.dest, c.argv.includes("ProxyCommand=/bin/false")]).toEqual([["-F", "/dev/null"], "piayn", true]);
    expect(r.f.calls().some((x) => x.mode === "fallback" || x.mode === "direct")).toBe(false);
  });

  test("the budget: two slots kept for short work, a session's long runs capped, a reclaim, ssh_busy for that request only (the host stays ready)", async () => {
    const b = rig({}, { channelWaitMs: 150, f: r.f });
    const hid = await b.add("devbox", { channels: 5 });
    const held: SshChannel[] = [];
    const hold = async (kind: "short" | "long", session?: string, on = b, host = hid) => { const ch = await on.t.channels.open(host, { command: "cat", kind, ...(session ? { session } : {}) }); held.push(ch); return ch; };
    // long: 5 - 2 = 3 at most; one session: 3 at most too (here the same)
    await hold("long", "s1"); await hold("long", "s1"); await hold("long", "s2");
    expect(await refusedCode(b.t.channels.open(hid, { command: "cat", kind: "long", session: "s3" }))).toBe("ssh_busy");
    expect(b.t.state(hid)!.state).toBe("ready");
    // the short slots are still there
    await hold("short"); await hold("short");
    expect(await refusedCode(b.t.channels.open(hid, { command: "true", kind: "short" }))).toBe("ssh_busy");
    for (const c of held.splice(0)) c.end();
    // a waiter gets the slot a closed channel gives back: on the file's host, with the app's own wait
    // (SSH_LIMITS.channelWaitMs) and one channel, since the slot comes back only once the closed channel's ssh client has
    // started, run and exited — no fixed time (Stage 11.8t: 150 ms was not enough with the CPU busy: ssh_busy)
    await r.hosts.edit(id, { channels: 1 });
    r.t.edited(id);
    await hold("short", undefined, r, id);
    const waiting = r.t.channels.open(id, { command: "echo late", kind: "short" });
    held.pop()!.end();
    const late = await waiting;
    expect(await text(late.stdout)).toBe("late\n");
    await late.exited;
    await hold("short", undefined, r, id); // full again
    // a reclaim (an idle fs helper, 3.9e) frees a slot instead of waiting
    let asked = 0;
    r.t.setReclaim(async (h) => { asked++; expect(h).toBe(id); const c = held.pop()!; c.end(); await c.exited; return true; });
    const got = await r.t.channels.open(id, { command: "echo reclaimed", kind: "short" });
    expect([await text(got.stdout), asked]).toEqual(["reclaimed\n", 1]);
    r.t.setReclaim(undefined);
    for (const c of held) c.end();
  });

  test("a session's long runs: at most 3 at a time; another session's go on", async () => {
    const b = rig({}, { channelWaitMs: 150, f: r.f });
    const hid = await b.add("devbox", { channels: 12 });
    const held = await Promise.all([1, 2, 3].map(() => b.t.channels.open(hid, { command: "cat", kind: "long", session: "s1" })));
    expect(await refusedCode(b.t.channels.open(hid, { command: "true", kind: "long", session: "s1" }))).toBe("ssh_busy");
    const other = await b.t.channels.open(hid, { command: "echo other", kind: "long", session: "s2" });
    expect(await text(other.stdout)).toBe("other\n");
    for (const c of held) c.end();
  });

  test("a refused session (MaxSessions) lowers the working limit by one, logged, and the open is tried once more", async () => {
    const f = fakeSsh(tmp, { config: "Host devbox\n  HostName 192.0.2.6\n", fail: "refuse_after=1" });
    const b = rig({}, { f });
    const hid = await b.add("devbox", { channels: 4 });
    const hold = await b.t.channels.open(hid, { command: "cat", kind: "short" });
    await poll("the first channel", () => f.calls().filter((c) => c.mode === "channel" && c.command === "cat").length === 1, { ms: 5000 });
    const second = await b.t.channels.open(hid, { command: "echo second", kind: "short" });
    const [out, ex] = await Promise.all([text(second.stdout), second.exited]);
    expect([out, ex.code, b.logs.filter((l) => l.includes("channel refused, limit now 3"))]).toEqual(["", 255, ["[ssh devbox] channel refused, limit now 3"]]);
    expect(await text(second.stderr)).toContain("Session open refused by peer");
    expect(f.calls().filter((c) => c.command === "echo second").length).toBe(0); // (the fake logs a channel only once it runs)
    hold.end();
    const third = await b.t.channels.open(hid, { command: "echo third", kind: "short" });
    expect(await text(third.stdout)).toBe("third\n");
  });

  test("(Stage 11.4e, AU3 #1) what is written while a refused channel waits for its retry's slot is written again to the new client", async () => {
    const f = fakeSsh(tmp, { config: "Host devbox\n  HostName 192.0.2.11\n", fail: "refuse_after=3" });
    const b = rig({}, { f });
    const hid = await b.add("devbox", { channels: 4 });
    const held = await Promise.all([1, 2, 3].map(() => b.t.channels.open(hid, { command: "cat", kind: "short" })));
    await poll("three channels", () => f.calls().filter((c) => c.mode === "channel" && c.command === "cat").length === 3, { ms: 5000 });
    const ch = await b.t.channels.open(hid, { command: "cat", kind: "short" });
    // refused: the limit goes to 3, all three taken: the retry waits for a slot
    await poll("the refusal", () => b.logs.includes("[ssh devbox] channel refused, limit now 3"), { ms: 5000 });
    await ch.write(enc("written while waiting"));
    ch.end();
    held[0]!.end();
    expect([await text(ch.stdout), (await ch.exited).code]).toEqual(["written while waiting", 0]);
    for (const c of held) c.end();
  });

  test("a dropped master: failed (unreachable) with a retryAt; the next request after it reconnects", async () => {
    const f = fakeSsh(tmp, { config: "Host devbox\n  HostName 192.0.2.7\n" });
    const b = rig({}, { f });
    const hid = await b.add("devbox");
    // (dropped once it is ready: a drop after a fixed time could land in the probe under load, helper_failed)
    expect((await b.t.connect(hid)).state).toBe("ready");
    process.kill(JSON.parse(readFileSync(join(b.run, `${hid}.sock.fake`), "utf8")).pid, "SIGUSR1");
    await poll("the drop", () => b.t.state(hid)!.state === "failed", { ms: 5000 });
    const s = b.t.state(hid)!;
    expect([s.reason, s.retryAt! - s.since]).toEqual(["unreachable", 2000]);
    expect(await refusedCode(b.t.channels.open(hid, { command: "true", kind: "short" }))).toBe("ssh_unreachable");
    expect((await b.t.connect(hid)).state).toBe("ready"); // [test] clears the backoff
  });

  test("the probe hook (3.9d / 3.9e): its reason latches or fails the host; a throw is helper_failed; without one a short channel's echo", async () => {
    const b = rig({}, { f: r.f });
    const hid = await b.add("devbox");
    b.t.setProbe(async () => ({ reason: "runtime_missing" }));
    expect(await b.t.connect(hid)).toMatchObject({ state: "latched", reason: "runtime_missing" });
    let opened = "";
    b.t.setProbe(async ({ open }) => { const c = await open({ command: "echo probed", kind: "short" }); opened = await text(c.stdout); });
    expect((await b.t.connect(hid)).state).toBe("ready");
    expect(opened).toBe("probed\n");
    await b.t.disconnect(hid);
    b.t.setProbe(async () => { throw new Error("boom"); });
    expect(await b.t.connect(hid)).toMatchObject({ state: "failed", reason: "helper_failed" });
    expect(r.f.calls().some((c) => c.command === "echo piayn-ready")).toBe(true); // (the default probe ran for the rig's own host)
  });

  test("idle: a ready master without channels for the host's idle time exits (-O exit), the state is idle; a channel keeps it up", async () => {
    const f = fakeSsh(tmp, { config: "Host devbox\n  HostName 192.0.2.8\n" });
    const b = rig({}, { f, idleMs: () => 150 });
    const hid = await b.add("devbox");
    await b.t.connect(hid);
    const ch = await b.t.channels.open(hid, { command: "cat", kind: "long" });
    await Bun.sleep(300);
    expect(b.t.state(hid)!.state).toBe("ready");
    ch.end();
    await ch.exited;
    await poll("the idle exit", () => b.t.state(hid)!.state === "idle", { ms: 5000 });
    expect(f.calls().filter((c) => c.mode === "control").map((c) => c.op)).toContain("exit");
    expect(b.logs.includes("[ssh devbox] idle: disconnected")).toBe(true);
  });

  test("(Stage 7.6e, D398) a forward: -O forward on the master's socket to an IP literal, its socket 600 in fwd/<hostId>/ (700); close() cancels it and removes the socket; an open forward keeps an idle master up; the master's end removes the ones left; a master's start and a new transport clear the folder", async () => {
    const f = fakeSsh(tmp, { config: "Host devbox\n  HostName 192.0.2.10\n" });
    const b = rig({}, { f, idleMs: () => 150 });
    const hid = await b.add("devbox");
    const http = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (req) => new Response(`via ${req.headers.get("host")}`) });
    try {
      const dir = join(b.run, "fwd", hid);
      const fw = await b.t.forward(hid, "127.0.0.1", http.port);
      expect([fw.sock.startsWith(`${dir}/f-`), /\/f-[0-9a-f]{12}\.sock$/.test(fw.sock), fw.closed]).toEqual([true, true, false]);
      expect([statSync(dir).mode & 0o777, statSync(join(b.run, "fwd")).mode & 0o777, statSync(fw.sock).mode & 0o777]).toEqual([0o700, 0o700, 0o600]);
      expect(await (await fetch(`http://mcp.test:${http.port}/`, { unix: fw.sock } as any)).text()).toBe(`via mcp.test:${http.port}`);
      const ctl = f.calls().filter((c) => c.mode === "control" && c.op === "forward");
      expect(ctl.map((c) => [allowedSshArgs("forward", c.argv), c.forward])).toEqual([[true, `${fw.sock}:127.0.0.1:${http.port}`]]);
      expect(b.t.state(hid)!.state).toBe("ready");
      // no channel, but an open forward: the master stays past its idle time
      await Bun.sleep(400);
      expect(b.t.state(hid)!.state).toBe("ready");
      await fw.close();
      expect([fw.closed, existsSync(fw.sock), f.calls().filter((c) => c.mode === "control" && c.op === "cancel").length]).toEqual([true, false, 1]);
      await fw.close(); // (twice: nothing more)
      await poll("the idle stop once the forward closed", () => b.t.state(hid)!.state === "idle", { ms: 5000 });
      // a master that drops: its forwards are closed and their sockets removed
      const fw2 = await b.t.forward(hid, "::1", 9);
      process.kill(JSON.parse(readFileSync(join(b.run, `${hid}.sock.fake`), "utf8")).pid, "SIGUSR1");
      await poll("the drop", () => b.t.state(hid)!.state === "failed", { ms: 5000 });
      await poll("the forward closed", () => fw2.closed && !existsSync(fw2.sock), { ms: 5000 });
      // a refused target shape: nothing runs
      const forwards = () => f.calls().filter((c) => c.mode === "control" && c.op === "forward").length;
      const before = forwards();
      for (const [ip, port] of [["localhost", 80], ["10.0.0.1", 0], ["fe80::1%eth0", 80]] as const) {
        const got = await b.t.forward(hid, ip, port).then(() => "made", (e: Error) => e.message);
        expect([ip, port, got]).toEqual([ip, port, "not a forward target"]);
      }
      expect(forwards()).toBe(before);
      // leftovers: a master's start clears its host's folder, a new transport the whole fwd/ folder
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "f-000000000000.sock"), "");
      expect((await b.t.connect(hid)).state).toBe("ready");
      expect(existsSync(join(dir, "f-000000000000.sock"))).toBe(false);
      await b.t.disconnect(hid);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "f-000000000001.sock"), "");
      rig({}, { f, home: b.home });
      expect(existsSync(join(b.run, "fwd"))).toBe(false);
    } finally { http.stop(true); }
  });

  test("(Stage 7.6e) a forward on a host that is off or gone: the host's refusal, no -O forward; the switch off closes the open ones", async () => {
    const f = fakeSsh(tmp, { config: "Host devbox\n  HostName 192.0.2.11\n" });
    const b = rig({}, { f });
    const hid = await b.add("devbox");
    expect(await refusedCode(b.t.forward("h0000000000", "127.0.0.1", 80))).toBe("no_such_host");
    // at most FORWARDS_PER_HOST open on a host
    const many = await Promise.all(Array.from({ length: FORWARDS_PER_HOST }, (_, i) => b.t.forward(hid, "127.0.0.1", 1000 + i)));
    expect(await refusedCode(b.t.forward(hid, "127.0.0.1", 80))).toBe("ssh_busy");
    await Promise.all(many.map((x) => x.close()));
    const fw = await b.t.forward(hid, "127.0.0.1", 80);
    b.on.v = false;
    await b.t.setEnabled(false);
    expect([fw.closed, existsSync(fw.sock)]).toEqual([true, false]);
    expect(await refusedCode(b.t.forward(hid, "127.0.0.1", 80))).toBe("ssh_off");
    expect(f.calls().filter((c) => c.mode === "control" && c.op === "forward").length).toBe(FORWARDS_PER_HOST + 1);
    b.on.v = true;
    await b.t.setEnabled(true);
  });

  test("the switch off: every master stopped, every state off, a request ssh_off; on again: idle, and it connects", async () => {
    const f = fakeSsh(tmp, { config: "Host devbox\n  HostName 192.0.2.9\n" });
    const b = rig({}, { f });
    const hid = await b.add("devbox");
    await b.t.connect(hid);
    const pgids = join(b.home, "data", "run", "pgids");
    const pid = Number(readdirSync(pgids).find((n) => /^ssh-\d+$/.test(n))!.slice(4));
    b.on.v = false;
    await b.t.setEnabled(false);
    expect(b.t.state(hid)!.state).toBe("off");
    await poll("the master's end", () => !procStat(pid), { ms: 5000 });
    expect(await refusedCode(b.t.channels.open(hid, { command: "true", kind: "short" }))).toBe("ssh_off");
    b.on.v = true;
    await b.t.setEnabled(true);
    expect(b.t.state(hid)!.state).toBe("idle");
    expect((await b.t.channels.open(hid, { command: "true", kind: "short" }).then((c) => c.exited)).code).toBe(0);
  });

  test("(Stage 10.9q) on again while the off still stops the master: the host stays idle (the off's late write does not undo the on)", async () => {
    // (FX50) the switch's listener does not await setEnabled: an off that waits for its master's -O exit, then an on
    // (synchronous: idle), then the off's end wrote "off" again — the row ssh_off with the switch on, until a request
    const f = fakeSsh(tmp, { config: "Host devbox\n  HostName 192.0.2.19\n" });
    const b = rig({}, { f });
    const hid = await b.add("devbox");
    await b.t.connect(hid);
    expect(b.t.state(hid)!.state).toBe("ready");
    b.on.v = false;
    const off = b.t.setEnabled(false);
    b.on.v = true;
    await b.t.setEnabled(true);
    expect(b.t.state(hid)!.state).toBe("idle");
    await off;
    expect(b.t.state(hid)!.state).toBe("idle");
    expect((await b.t.channels.open(hid, { command: "true", kind: "short" }).then((c) => c.exited)).code).toBe(0);
    // (Stage 12.3o) the server stopping while the off still stops the master (its -O exit held by the fake): close()
    // ends that master and waits for it — it left the master running for good (CI 49208378534: tests/mcp-ssh's switch
    // off right before its server's stop; tests/ssh-remote's off and on)
    expect(b.t.state(hid)!.state).toBe("ready");
    const pid = JSON.parse(readFileSync(join(b.run, `${hid}.sock.fake`), "utf8")).pid as number;
    f.fail("exit_hold");
    b.on.v = false;
    const off2 = b.t.setEnabled(false);
    await poll("the -O exit held", () => f.calls().some((x) => x.mode === "exit_held"), { ms: 10_000 });
    await b.t.close();
    const left = procRunning(pid);
    writeFileSync(join(f.dir, "exit-go"), "");
    await off2;
    if (left) try { process.kill(pid, "SIGKILL"); } catch {}
    expect(left).toBe(false);
  });
});

describe("failures (§5.5): classified from ssh's own words; failed ones back off, latched ones wait for the owner", () => {
  test("a failed state's retryAt is since + the backoff exactly, however the clock moves between readings (Stage 4.7f)", () => {
    let t = 1_000;
    const states = new HostStates(() => t++); // a clock that moves at every reading
    for (let n = 1; n <= 3; n++) {
      const s = states.set("h", "failed", "unreachable");
      expect([n, s.retryAt! - s.since]).toEqual([n, backoffMs(n)]);
    }
  });
  test("dns / unreachable / timeout / closed: failed with a retryAt that doubles (fake clock); no new master before it", async () => {
    const f = fakeSsh(tmp, { config: "Host devbox\n  HostName 192.0.2.10\n" });
    const b = rig({}, { f, clock: true });
    const hid = await b.add("devbox");
    for (const [kind, reason] of [["dns", "dns"], ["unreachable", "unreachable"], ["timeout", "timeout"], ["closed", "unreachable"]] as const) {
      f.fail(kind);
      const s = await b.t.connect(hid);
      expect([kind, s.state, s.reason, s.retryAt! - s.since]).toEqual([kind, "failed", reason, backoffMs(1)]);
      const masters = f.calls().filter((c) => c.mode === "master").length;
      expect(await refusedCode(b.t.channels.open(hid, { command: "true", kind: "short" }))).toBe(`ssh_${reason}`);
      expect(f.calls().filter((c) => c.mode === "master").length).toBe(masters);
      b.clock.now += backoffMs(1) + 1;
      expect(await refusedCode(b.t.channels.open(hid, { command: "true", kind: "short" }))).toBe(`ssh_${reason}`);
      expect(f.calls().filter((c) => c.mode === "master").length).toBe(masters + 1); // tried again, failed again: 4 s now
      expect(b.t.state(hid)!.retryAt! - b.t.state(hid)!.since).toBe(backoffMs(2));
    }
    expect([backoffMs(1), backoffMs(2), backoffMs(6), backoffMs(7), backoffMs(30)]).toEqual([2000, 4000, 60_000, 60_000, 60_000]);
    expect(b.logs.some((l) => l.startsWith("[ssh devbox] failed: dns (ssh: Could not resolve hostname 192.0.2.10"))).toBe(true);
  });

  test("auth / unknown key / changed key / a bad config: latched (no retry until the owner acts: [test] clears it)", async () => {
    const f = fakeSsh(tmp, { config: "Host devbox\n  HostName 192.0.2.11\n" });
    const b = rig({}, { f });
    const hid = await b.add("devbox");
    for (const [kind, reason] of [["auth", "auth_failed"], ["hostkey_unknown", "host_key_unknown"], ["hostkey_changed", "host_key_changed"], ["badconfig", "config_error"]] as const) {
      f.fail(kind);
      expect([kind, await b.t.connect(hid)]).toMatchObject([kind, { state: "latched", reason }]);
      const masters = f.calls().filter((c) => c.mode === "master").length;
      expect(await refusedCode(b.t.channels.open(hid, { command: "true", kind: "short" }))).toBe(`ssh_${reason}`);
      expect(f.calls().filter((c) => c.mode === "master").length).toBe(masters);
    }
    f.fail("");
    expect((await b.t.connect(hid)).state).toBe("ready");
  });

  test("config_changed: the config says something else than the approved summary; the new hash approved, it connects", async () => {
    const f = fakeSsh(tmp, { config: "Host devbox\n  HostName 192.0.2.12\n" });
    const b = rig({}, { f });
    const hid = await b.add("devbox");
    writeFileSync(f.config, readFileSync(f.config, "utf8") + "  User someone-else\n");
    expect(await b.t.connect(hid)).toMatchObject({ state: "latched", reason: "config_changed" });
    expect(f.calls().filter((c) => c.mode === "master").length).toBe(0);
    const r2 = await b.t.resolve({ dest: "devbox" });
    expect(r2.summary.user).toBe("someone-else");
    await b.hosts.approve(hid, r2.hash);
    b.t.edited(hid);
    expect((await b.t.connect(hid)).state).toBe("ready");
  });

  test("(Stage 6.6c, D358) no static check of the owner's config: a ProxyCommand and a Match exec with shell syntax and programs outside /usr/bin:/bin, and another Host's program that is nowhere, stop no host (ssh runs them: the scan, the master, -G); ssh's own config error stays that host's", async () => {
    const bin = join(tmp, `owner-bin-${TAG}`), me = userInfo().username;
    mkdirSync(join(bin, me), { recursive: true });
    const proxied = join(tmp, `proxied-${TAG}`), matched = join(tmp, `matched-${TAG}`);
    // the owner's proxy (the fake ssh's ProxyCommand protocol: its first line says where it forwards) and a Match exec's program
    writeFileSync(join(bin, me, "piayn-proxy"), `#!/bin/sh\nprintf '%s %s\\n' "$1" "$2" >> '${proxied}'\necho "fake-ssh-forward $1:$2"\nexec cat >/dev/null\n`, { mode: 0o755 });
    writeFileSync(join(bin, "piayn-onvpn"), `#!/bin/sh\ntouch '${matched}'\n`, { mode: 0o755 });
    const f = fakeSsh(tmp, {
      hostKeys: true,
      config: [
        "Host devbox", "  HostName 192.0.2.60", `  ProxyCommand ${bin}/$USER/piayn-proxy %h %p`, "Host other", "  HostName 192.0.2.61",
        `Match exec "[ -d ${bin} ] && PATH=${bin}:/usr/bin:/bin piayn-onvpn"`, "  User via-match", "Host elsewhere", `  ProxyCommand no-such-proxy-${TAG} %h`, "",
      ].join("\n"),
    });
    const b = rig({}, { f });
    const r1 = await b.t.resolve({ dest: "devbox" });
    // (-G ran the Match exec: its User; the summary still says a Match exec is there)
    expect([r1.summary.user, r1.summary.proxyCommand, r1.summary.matchExec, existsSync(matched)]).toEqual(["via-match", true, true, true]);
    const hid = (await b.hosts.add({ dest: "devbox" }, { approved: r1.hash, addedBy: "t" })).id;
    const oid = await b.add("other");
    // the host-key scan goes through the owner's ProxyCommand too; the keys trusted, both connect
    for (const id of [hid, oid]) await b.t.trust(id, (await b.t.scan(id)).map((k) => k.sha256), false);
    expect([(await b.t.connect(hid)).state, (await b.t.connect(oid)).state]).toEqual(["ready", "ready"]);
    expect(readFileSync(proxied, "utf8")).toBe("192.0.2.60 22\n192.0.2.60 22\n"); // the scan's connection, then the master's
    expect(await text((await b.t.channels.open(hid, { command: "echo proxied", kind: "short" })).stdout)).toBe("proxied\n");
    expect(b.logs.filter((l) => /cannot be checked|config_error/.test(l))).toEqual([]);
    // ssh's own error in the config ("Bad configuration option"): that host latched config_error, the other stays ready
    await b.t.disconnect(oid);
    f.fail("badconfig@other");
    expect(await b.t.connect(oid)).toMatchObject({ state: "latched", reason: "config_error" });
    expect(b.t.state(hid)!.state).toBe("ready");
    expect(await text((await b.t.channels.open(hid, { command: "echo still", kind: "short" })).stdout)).toBe("still\n");
    f.fail("");
    expect((await b.t.connect(oid)).state).toBe("ready");
    // the summary's Match exec reads ${VAR} of an Include from ssh's made env (USER), not the server's (sshEnv has none)
    const f2 = fakeSsh(tmp, { config: `Host x\n  HostName 192.0.2.62\nInclude ${bin}/\${USER}.conf\n` });
    writeFileSync(join(bin, `${me}.conf`), 'Match exec "true"\n');
    expect((await rig({}, { f: f2 }).t.resolve({ dest: "x" })).summary.matchExec).toBe(true);
  }, 30_000); // (Stage 11.8w, FX11: its own config's masters, scans and -G runs, 0.9 s alone, past 5 s at load 37; nothing waits on a short timer)

  test("(Stage 6.6d, D359) ssh (-V, -G, the scan, a master, -O, a channel; sftp takes the same env) and what the config runs get the server's PATH (its absolute entries, each once, then /usr/bin and /bin): a ProxyCommand named without its folder connects; the made env's other values stay", async () => {
    // (until 6.6d PATH was /usr/bin:/bin: such a ProxyCommand was "not found", the master failed unreachable)
    const bin = join(tmp, `path-bin-${TAG}`), proxied = join(tmp, `path-proxied-${TAG}`), prog = `piayn-proxy-${TAG}`;
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, prog), `#!/bin/sh\nprintf '%s %s\\n' "$1" "$2" >> '${proxied}'\necho "fake-ssh-forward $1:$2"\nexec cat >/dev/null\n`, { mode: 0o755 });
    const f = fakeSsh(tmp, { hostKeys: true, config: `Host devbox\n  HostName 192.0.2.63\n  ProxyCommand ${prog} %h %p\n` });
    // a relative entry, an empty one and a repeated one are dropped (they would name the run folder); nothing else of the server's env goes
    const b = rig({}, { f, env: { ...sshEnv(f), PATH: `rel/bin:${bin}::/usr/bin:/bin:${bin}:.`, [`PIAYN_SECRET_${TAG}`]: "never passed" } });
    const hid = await b.add("devbox");
    // (the host-key scan's connection goes through it too)
    await b.t.trust(hid, (await b.t.scan(hid)).map((k) => k.sha256), false);
    expect((await b.t.connect(hid)).state).toBe("ready");
    expect(readFileSync(proxied, "utf8")).toBe("192.0.2.63 22\n192.0.2.63 22\n");
    expect(await text((await b.t.channels.open(hid, { command: "echo through", kind: "short" })).stdout)).toBe("through\n");
    const calls = f.calls();
    expect(calls.map((c) => c.mode)).toEqual(expect.arrayContaining(["version", "resolve", "direct", "master", "control", "channel"]));
    for (const c of calls) {
      const extra = c.mode === "master" ? ["PIAYN_SSH_ASKPASS_TOKEN", "SSH_ASKPASS", "SSH_ASKPASS_REQUIRE"] : [];
      expect([c.mode, c.path, c.home, c.cwd, c.env.filter((k) => !["HOME", "USER", "LOGNAME", "PATH", "LANG", "PWD", "SHLVL", "_"].includes(k))]).toEqual([c.mode, `${bin}:/usr/bin:/bin`, userInfo().homedir, b.run, extra]);
    }
    // the env builder itself: the server's absolute entries, then /usr/bin and /bin when missing; the other values as before
    const u = userInfo();
    const base = { HOME: u.homedir, USER: u.username, LOGNAME: u.username, LANG: "C" };
    expect(madeEnv({ PATH: "/a::/b:/a:.:x:/x\ny:/bin", SSH_AUTH_SOCK: "/run/agent.sock", HOME: "/elsewhere", LANG: "ko_KR.UTF-8", SECRET: "s" })).toEqual({ ...base, PATH: "/a:/b:/bin:/usr/bin", SSH_AUTH_SOCK: "/run/agent.sock" });
    expect([madeEnv({}).PATH, madeEnv({ PATH: "" }).PATH, madeEnv({ PATH: "bin:.:" }).PATH, madeEnv({ PATH: "/usr/local/bin" }, { X: "1" })]).toEqual(["/usr/bin:/bin", "/usr/bin:/bin", "/usr/bin:/bin", { ...base, PATH: "/usr/local/bin:/usr/bin:/bin", X: "1" }]);
  });

  test("socket_path_long, remote_is_server (without the tests' self switch), client_missing, client_too_old", async () => {
    const deep = rig({}, { home: join(tmp, "d".repeat(80), `deep-${TAG}`) });
    const did = await deep.add("devbox");
    expect(await deep.t.connect(did)).toMatchObject({ state: "latched", reason: "socket_path_long" });
    const f = fakeSsh(tmp, { config: "Host self\n  HostName 127.0.0.1\nHost devbox\n  HostName 192.0.2.15\n" });
    const env = { ...sshEnv(f) } as Record<string, string | undefined>;
    delete env[SSH_ENV.self];
    const me = rig({}, { f, env });
    const sid = await me.add("self");
    expect(await me.t.connect(sid)).toMatchObject({ state: "latched", reason: "remote_is_server" });
    expect((await me.t.connect(await me.add("devbox"))).state).toBe("ready");
    // (Stage 11.8r) the self switch is a tests' knob: without PIAYN_STUB=1 its "allow" is not read
    const real = rig({}, { f, env: { ...sshEnv(f), PIAYN_STUB: undefined } });
    expect(await real.t.connect(await real.add("self"))).toMatchObject({ state: "latched", reason: "remote_is_server" });
    const missing = rig({}, { f, env: { ...sshEnv(f), [SSH_ENV.bin]: "/nonexistent/ssh" } });
    expect(await missing.t.client()).toEqual({ ok: false, reason: "client_missing" });
    expect(await refusedCode(missing.t.resolve({ dest: "devbox" }))).toBe("ssh_client_missing");
    const old = rig({ version: "8.6p1" });
    expect(await old.t.client()).toEqual({ ok: false, reason: "client_too_old", params: { version: "8.6", min: "8.7" } });
  });

  test("a ProxyJump chain rebuilt as ProxyCommands (every hop with the fixed options); a failing hop fails the master; more than 4 hops or a hop it cannot rebuild: config_error with why (Stage 6.6u)", async () => {
    maskingOn();
    const f = fakeSsh(tmp, { config: "Host target\n  HostName 192.0.2.30\n  ProxyJump j1,j2\nHost j1\n  HostName 192.0.2.31\nHost j2\n  HostName 192.0.2.32\nHost far\n  ProxyJump a,b,c,d,e\n" });
    const b = rig({}, { f });
    const r1 = await b.t.resolve({ dest: "target" });
    expect([r1.summary.proxyJump, r1.hops]).toEqual([["j1", "j2"], [{ dest: "j1" }, { dest: "j2" }]]);
    const hid = (await b.hosts.add({ dest: "target" }, { approved: r1.hash, addedBy: "t" })).id;
    expect((await b.t.connect(hid)).state).toBe("ready");
    const m = f.calls().find((c) => c.mode === "master")!;
    expect([m.argv.includes("ProxyJump=none"), m.argv.some((a) => a.startsWith("ProxyCommand=") && a.includes("-W '[%h]:%p' -- j2"))]).toEqual([true, true]);
    const hops = f.calls().filter((c) => c.mode === "hop");
    expect(hops.map((c) => [c.dest, c.forward])).toEqual([["j2", "[192.0.2.30]:22"], ["j1", "[192.0.2.32]:22"]]);
    for (const h of hops) for (const o of ["BatchMode=yes", "StrictHostKeyChecking=yes", "ForwardAgent=no", "UpdateHostKeys=no", "ControlPath=none"]) expect([h.dest, o, h.argv.includes(o)]).toEqual([h.dest, o, true]);
    expect((await b.t.channels.open(hid, { command: "echo through", kind: "short" }).then((c) => text(c.stdout)))).toBe("through\n");
    await b.t.disconnect(hid);
    f.fail("dns@192.0.2.31");
    expect(await b.t.connect(hid)).toMatchObject({ state: "failed", reason: "dns" });
    expect(await refusedCode(b.t.resolve({ dest: "far" }))).toBe("ssh_config_error");
    // (Stage 6.6u, D359) the refusal and the host's state say why: too many hops, a hop piayn cannot write again
    const why = async (p: Promise<unknown>) => { try { await p; return null; } catch (e: any) { return [e.code, e.params]; } };
    expect(await why(b.t.resolve({ dest: "far" }))).toEqual(["ssh_config_error", { jump: "hops", hops: 5, max: 4 }]);
    f.fail("");
    writeFileSync(f.config, readFileSync(f.config, "utf8").replace("ProxyJump j1,j2", "ProxyJump ssh://j1.example"));
    expect(await why(b.t.resolve({ dest: "target" }))).toEqual(["ssh_config_error", { jump: "form" }]);
    expect(await b.t.connect(hid)).toMatchObject({ state: "latched", reason: "config_error" });
    expect(b.t.detail(hid)).toEqual({ params: { jump: "form" } });
    expect(b.logs.at(-1)).toContain("a ProxyJump hop piayn cannot rebuild");
    // (Stage 6.6x, D361) `event: ssh` carries a failed or latched host's params as GET does: a card latched in the
    // background (a tool call's connect) says why at once, not "check it with ssh -G" until the list is read again
    expect(b.t.event().hosts.find((h) => h.id === hid)).toMatchObject({ state: "latched", reason: "config_error", params: { jump: "form" } });
    const SECRET = "sk-ssh-event-params-0123456789abcdef";
    registerSecret(SECRET);
    const ev = { hosts: [{ id: hid, state: "latched" as const, reason: "os_unsupported" as const, since: 1, params: { os: `x ${SECRET}` } }, { id: "h0000000000", state: "ready" as const, since: 2 }], rev: 3, boot: "b" };
    expect(JSON.parse(sshEventText(ev))).toEqual({ ...ev, hosts: [{ ...ev.hosts[0], params: { os: "x [REDACTED]" } }, ev.hosts[1]] }); // (masked as GET's answers)
    expect(sshEventText({ hosts: [ev.hosts[1]], rev: 3, boot: "b" })).toBe(JSON.stringify({ hosts: [ev.hosts[1]], rev: 3, boot: "b" })); // (no params: the same bytes)
  });

  test("(Stage 6.6u, D359) every master start takes the config-run budget the routes' take() uses, whatever made the host startable (a disconnect, an edit or the switch clearing a latch, [test]): past it the request fails resolve_rate, nothing starts and a latch stays", async () => {
    // (until 6.6u only the routes' -G and scans counted: a disconnect or an edit, then a tool call, started a master as often as asked)
    const f = fakeSsh(tmp, { config: "Host devbox\n  HostName 192.0.2.67\n" });
    const b = rig({}, { f, clock: true, runsPerMin: 3 });
    const hid = await b.add("devbox");
    const masters = () => f.calls().filter((c) => c.mode === "master").length;
    const open = async () => { const ch = await b.t.channels.open(hid, { command: "true", kind: "short" }); await ch.exited; };
    await open();
    await b.t.disconnect(hid);
    await open();
    await b.t.disconnect(hid);
    b.t.take(); // (a route's -G: the third)
    const refused = async (p: Promise<unknown>) => { try { await p; return null; } catch (e: any) { return [e.code, e.params?.retryInSec >= 1 && e.params?.retryInSec <= 60]; } };
    expect([await refused(open()), masters(), b.t.state(hid)!.state]).toEqual([["resolve_rate", true], 2, "idle"]);
    expect(() => b.t.take()).toThrow("too many runs");
    // a minute on: a latched host; [test] past the budget keeps the latch, an edit or the switch clears it but starts nothing
    b.clock.now += 60_001;
    f.fail("auth");
    expect(await b.t.connect(hid)).toMatchObject({ state: "latched", reason: "auth_failed" });
    b.t.take(); b.t.take();
    expect([await refused(b.t.connect(hid)), b.t.state(hid)]).toEqual([["resolve_rate", true], expect.objectContaining({ state: "latched", reason: "auth_failed" })]);
    b.t.edited(hid);
    expect([b.t.state(hid)!.state, await refused(open())]).toEqual(["idle", ["resolve_rate", true]]);
    await b.t.setEnabled(false);
    await b.t.setEnabled(true);
    expect([await refused(open()), masters()]).toEqual([["resolve_rate", true], 3]);
    f.fail("");
    b.clock.now += 60_001;
    expect((await b.t.connect(hid)).state).toBe("ready");
    // (a ready host's [test] starts nothing and takes nothing)
    b.t.take(); b.t.take();
    expect([(await b.t.connect(hid)).state, masters()]).toEqual(["ready", 4]);
  });

  test("startup: a previous run's files (its sockets, the <hostId>.pid files written until Stage 10.5g) are removed; its process is left alone (Stage 10.5g, D519: the start reap of data/run/pgids ends masters)", async () => {
    const f = fakeSsh(tmp, { config: "Host devbox\n  HostName 192.0.2.40\n" });
    const home = join(tmp, `reap-${TAG}`);
    const run = join(home, SSH_PATHS.run);
    mkdirSync(run, { recursive: true });
    const sock = join(run, "hreapreapre.sock");
    const p = Bun.spawn([f.bin, "-F", f.config, "-o", "SessionType=none", "-o", `ControlPath=${sock}`, "-M", "-o", "ControlMaster=yes", "--", "devbox"], { cwd: tmp, detached: true, stdin: "ignore", stdout: "ignore", stderr: "ignore" });
    await poll("the leftover master", () => existsSync(sock), { ms: 5000 });
    writeFileSync(join(run, "hreapreapre.pid"), `${p.pid} ${p.pid} ${procStat(p.pid)!.start}\n`);
    writeFileSync(join(run, "hzzzzzzzzzz.pid"), `999999 999999 123\n`); // a pid not there: only its file goes
    try {
      const b = rig({}, { f, home });
      expect([existsSync(join(run, "hreapreapre.pid")), existsSync(join(run, "hzzzzzzzzzz.pid")), existsSync(sock)]).toEqual([false, false, false]);
      expect(b.logs.some((l) => /startup removed \d+ file\(s\)/.test(l))).toBe(true);
      expect(p.exitCode).toBe(null);
    } finally { p.kill("SIGKILL"); await p.exited; }
  });

  test("(Stage 6.6e, D359) a short ssh call ends with its whole process group: past its time (a Match exec -G waits on, a ProxyCommand the scan waits on) and when ssh ends by itself (what they started in the background)", async () => {
    // (until 6.6e only ssh was killed, past its time; nothing at its own end: the shells and sleeps below stayed)
    // (Stage 7.9e: the four calls run at once, each with its own pid file; was one after another, two of them 1.5 s)
    const mark = `300.${TAG}1`, pidFile = (name: string) => join(tmp, `short-pids-${name}-${TAG}`);
    const proxy = (name: string, answer: boolean, pids: string) => {
      const file = join(tmp, `short-${name}-${TAG}`);
      writeFileSync(file, `#!/bin/sh\necho $$ >> '${pids}'\nsleep ${mark} &\necho $! >> '${pids}'\n${answer ? 'echo "fake-ssh-forward $1:$2"\n' : ""}exec cat >/dev/null\n`, { mode: 0o755 });
      return file;
    };
    const pm = pidFile("matchWaits"), pl = pidFile("matchLeaves"), pw = pidFile("proxyWaits"), pa = pidFile("proxyLeaves");
    const fakes = {
      matchWaits: fakeSsh(tmp, { config: `Match exec "echo $$ >> ${pm}; sleep ${mark} & echo $! >> ${pm}; wait"\n  User late\n` }),
      matchLeaves: fakeSsh(tmp, { config: `Match exec "echo $$ >> ${pl}; sleep ${mark} & echo $! >> ${pl}"\n  User early\n` }),
      proxyWaits: fakeSsh(tmp, { config: `Host slow\n  HostName 192.0.2.64\n  ProxyCommand ${proxy("never", false, pw)} %h %p\n` }),
      proxyLeaves: fakeSsh(tmp, { config: `Host slow\n  HostName 192.0.2.66\n  ProxyCommand ${proxy("answers", true, pa)} %h %p\n` }),
    };
    const all = () => [pm, pl, pw, pa].flatMap((p) => pidsIn(p));
    try {
      await Promise.all(([["matchWaits", "resolve", true], ["proxyWaits", "scan", true], ["matchLeaves", "resolve", false], ["proxyLeaves", "scan", false]] as const).map(async ([name, kind, timesOut]) => {
        const f = fakes[name], pids = pidFile(name);
        const b = rig({}, { f });
        const ctx = (await b.t.context())!;
        const argv = kind === "resolve" ? resolveArgs({ config: f.config, dest: "anyhost" }) : scanArgs({ config: f.config, dest: "slow", tmpKnownHosts: join(b.run, `scan-${name}-${TAG}`) });
        const mine = () => pidsIn(pids);
        const call = runShort(ctx, kind, argv, { timeoutMs: timesOut ? 1_000 : 10_000 }); // (Stage 11.4f: 1 s; 7.8e: 1.5 s, was 3 s)
        // (both were there: the shell and its sleep, while ssh still waited or until it ended)
        if (timesOut) await poll(`${name}: its processes up`, () => mine().length === 2 && mine().every(running), { ms: 1500 });
        const r = await call;
        expect([name, r.timedOut, r.code === null, mine().length]).toEqual([name, timesOut, timesOut, 2]);
        await poll(`${name}: the group's end`, () => mine().every((p) => !running(p)), { ms: 5000 });
      }));
    } finally { killLeft(all()); }
  }, 30_000);

  test("(Stage 6.6e, D359) a master's ProxyCommand children end with it: stopped (disconnect), dropped on its own, and at the next start when the master is gone but they are not (the pidfile's group)", async () => {
    // (until 6.6e the group was signalled only while the master itself was there: a ProxyCommand's sleep stayed)
    const mark = `300.${TAG}2`, pids = join(tmp, `master-pids-${TAG}`), proxy = join(tmp, `master-proxy-${TAG}`);
    const spawned: number[] = [];
    writeFileSync(proxy, `#!/bin/sh\necho $$ >> '${pids}'\nsleep ${mark} &\necho $! >> '${pids}'\necho "fake-ssh-forward $1:$2"\nexec cat >/dev/null\n`, { mode: 0o755 });
    const f = fakeSsh(tmp, { config: `Host devbox\n  HostName 192.0.2.65\n  ProxyCommand ${proxy} %h %p\n` });
    try {
      const b = rig({}, { f });
      const hid = await b.add("devbox");
      // stopped: -O exit, the master ends (the fake kills the proxy it started, not that one's child)
      expect((await b.t.connect(hid)).state).toBe("ready");
      const first = pidsIn(pids);
      expect(first.length).toBe(2);
      await b.t.disconnect(hid);
      expect(f.calls().filter((c) => c.mode === "control").map((c) => c.op)).toContain("exit");
      await poll("the stopped master's group", () => first.every((p) => !running(p)), { ms: 5000 });
      // dropped: the master ends on its own
      expect((await b.t.connect(hid)).state).toBe("ready");
      const second = pidsIn(pids).slice(2);
      expect(second.length).toBe(2);
      process.kill(JSON.parse(readFileSync(join(b.run, `${hid}.sock.fake`), "utf8")).pid, "SIGUSR1");
      await poll("the drop", () => b.t.state(hid)!.state === "failed", { ms: 5000 });
      await poll("the dropped master's group", () => second.every((p) => !running(p)), { ms: 5000 });
      // (Stage 10.5g, D519) a master names itself in data/run/pgids while it runs (the lifeline's and the start reap's), not after
      expect((await b.t.connect(hid)).state).toBe("ready");
      const third = pidsIn(pids).slice(4);
      const pgids = join(b.home, "data", "run", "pgids");
      const named = () => (existsSync(pgids) ? readdirSync(pgids).filter((n) => /^ssh-\d+$/.test(n)) : []);
      expect(named().length).toBe(1);
      await b.t.disconnect(hid);
      await poll("the third group", () => third.every((p) => !running(p)), { ms: 5000 });
      await poll("its pgids file gone", () => named().length === 0, { ms: 5000 });
    } finally { killLeft([...spawned, ...pidsIn(pids)]); }
  }, 20_000);

  test("(Stage 6.6e, D359; 10.5g) endGroup signals no group that may not be the one ssh led — from the spawn's handle, no ps: a pid this server reaped and held again (someone else's now), an empty group, this process's own; a reaped leader's group with a member left is ended", async () => {
    const mark = `300.${TAG}4`, left = join(tmp, `neg-left-${TAG}`);
    const spawned: number[] = [];
    const spy = spyOn(platformProc, "psRun");
    try {
      const a = Bun.spawn(["/bin/sh", "-c", `exec sleep ${mark}`], { cwd: tmp, detached: true, stdin: "ignore", stdout: "ignore", stderr: "ignore" });
      spawned.push(a.pid);
      // (a reaped handle naming a pid that is held: another process's now)
      expect([endGroup({ pid: a.pid, exitCode: 0, signalCode: null }), running(a.pid)]).toEqual([false, true]);
      const own = (pid: number) => ({ pid, exitCode: null, signalCode: null });
      expect([endGroup(own(process.pid)), endGroup(own(1)), endGroup(own(0)), endGroup(own(Number.NaN))]).toEqual([false, false, false, false]);
      // a group left empty (its leader reaped, no member): nothing to signal
      const e = Bun.spawn(["/usr/bin/true"], { cwd: tmp, detached: true, stdin: "ignore", stdout: "ignore", stderr: "ignore" });
      await e.exited;
      expect(endGroup(e)).toBe(false);
      // a leader reaped, a member left in its group: ended
      const g = Bun.spawn(["/bin/sh", "-c", `sleep ${mark} & echo $! > '${left}'`], { cwd: tmp, detached: true, stdin: "ignore", stdout: "ignore", stderr: "ignore" });
      await g.exited;
      await poll("the member", () => pidsIn(left).length === 1, { ms: 5000 });
      const [member] = pidsIn(left) as [number];
      spawned.push(member);
      expect([running(member), endGroup(g)]).toEqual([true, true]);
      await poll("the member gone", () => !running(member), { ms: 5000 });
      expect(spy).toHaveBeenCalledTimes(0);
    } finally { spy.mockRestore(); killLeft([...spawned, ...pidsIn(left)]); }
  }, 20_000);
});

describe.skipIf(!sshdAvailable)("with the private sshd (the system ssh)", () => {
  let hop: PrivateSshd, target: PrivateSshd, small: PrivateSshd;
  beforeAll(async () => {
    hop = await privateSshd(tmp);
    target = await privateSshd(tmp, { via: hop });
    small = await privateSshd(tmp, { maxSessions: 2 });
  }, 30_000);
  afterAll(async () => { for (const s of [hop, target, small]) await s?.stop(); });

  test("a real master and channel (-F /dev/null, the dummy destination), through a ProxyJump chain rebuilt by piayn", async () => {
    const b = rig({}, { env: sshEnv(target) });
    const hid = await b.add(target.alias);
    expect(b.t.state(hid)!.state).toBe("idle");
    expect((await b.t.connect(hid)).state).toBe("ready");
    expect(b.logs).toContain(`[ssh ${target.alias}] connected (through 1 hop)`);
    const ch = await b.t.channels.open(hid, { command: 'cat; echo " $HOME"', kind: "short" });
    await ch.write(enc("over the chain"));
    ch.end();
    expect([await text(ch.stdout), (await ch.exited).code]).toEqual([`over the chain ${target.home}\n`, 0]);
    await waitLog(hop, "Accepted publickey");
    await b.t.disconnect(hid);
    expect(b.t.state(hid)!.state).toBe("idle");
  }, 30_000);

  test("(Stage 7.6e, D398) a real forward on a master with the fixed options (ClearAllForwardings=yes takes no mux -O forward away): HTTP and HTTPS through the socket (TLS checked against the URL's name), the socket 600, IPv6, cancel", async () => {
    const b = rig({}, { env: sshEnv(small) });
    const hid = await b.add(small.alias);
    const dir = join(ROOT, "tests", "fixtures", "mcp-tls");
    const cert = readFileSync(join(dir, "cert.pem"), "utf8");
    const http = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (req) => new Response(`plain ${req.headers.get("host")}`) });
    const https = Bun.serve({ hostname: "127.0.0.1", port: 0, tls: { cert, key: readFileSync(join(dir, "key.pem"), "utf8") }, fetch: (req) => new Response(`tls ${req.headers.get("host")}`) });
    try {
      const fw = await b.t.forward(hid, "127.0.0.1", http.port);
      expect(statSync(fw.sock).mode & 0o777).toBe(0o600);
      expect(await (await fetch(`http://mcp.test:${http.port}/`, { unix: fw.sock } as any)).text()).toBe(`plain mcp.test:${http.port}`);
      const fs = await b.t.forward(hid, "127.0.0.1", https.port);
      expect(await (await fetch(`https://mcp.test:${https.port}/`, { unix: fs.sock, tls: { ca: cert } } as any)).text()).toBe(`tls mcp.test:${https.port}`);
      expect(await fetch(`https://other.test:${https.port}/`, { unix: fs.sock, tls: { ca: cert } } as any).then(() => "ok", (e) => e.code)).toBe("ERR_TLS_CERT_ALTNAME_INVALID");
      expect(await fetch(`https://mcp.test:${https.port}/`, { unix: fs.sock } as any).then(() => "ok", (e) => e.code)).toBe("DEPTH_ZERO_SELF_SIGNED_CERT");
      let v6: ReturnType<typeof Bun.serve> | undefined;
      try { v6 = Bun.serve({ hostname: "::1", port: 0, fetch: () => new Response("six") }); } catch {}
      if (v6) {
        const f6 = await b.t.forward(hid, "::1", v6.port);
        expect(await (await fetch(`http://mcp.test:${v6.port}/`, { unix: f6.sock } as any)).text()).toBe("six");
        await f6.close();
        v6.stop(true);
      }
      await fw.close();
      expect([existsSync(fw.sock), await fetch(`http://mcp.test:${http.port}/`, { unix: fw.sock, keepalive: false } as any).then(() => "ok", (e) => e.code)]).toEqual([false, "ENOENT"]);
      await fs.close();
      await b.t.disconnect(hid);
    } finally { http.stop(true); https.stop(true); }
  }, 30_000);

  test("(Stage 7.6e) an sshd that refuses forwardings (AllowTcpForwarding no): -O forward still succeeds and a connection is reset at once, as a closed port on the host is (what the host's helper tells apart, src/mcp/ssh-http.ts)", async () => {
    const no = await privateSshd(tmp, { extra: ["AllowTcpForwarding no"] });
    const http = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("never") });
    try {
      const b = rig({}, { env: sshEnv(no) });
      const hid = await b.add(no.alias);
      const fw = await b.t.forward(hid, "127.0.0.1", http.port);
      expect(await fetch(`http://mcp.test:${http.port}/`, { unix: fw.sock } as any).then(() => "ok", (e) => e.code)).toBe("ECONNRESET");
      await waitLog(no, "refused local port forward");
      await fw.close();
      // (an sshd that allows them, the file's own hop: a closed port on the host looks the same)
      const b2 = rig({}, { env: sshEnv(hop) });
      const h2 = await b2.add(hop.alias);
      const closed = await b2.t.forward(h2, "127.0.0.1", 9);
      expect(await fetch("http://mcp.test:9/", { unix: closed.sock } as any).then(() => "ok", (e) => e.code)).toBe("ECONNRESET");
      await b2.t.disconnect(h2);
      await b.t.disconnect(hid);
    } finally { http.stop(true); await no.stop(); }
  }, 30_000);

  test("(Stage 6.6c, D358) the system ssh runs the owner's ProxyCommand and Match exec with shell syntax and programs outside /usr/bin:/bin (nothing checks them first): a real master and channel through them", async () => {
    const bin = join(tmp, `relay-bin-${TAG}`), me = userInfo().username;
    mkdirSync(join(bin, me), { recursive: true });
    const relayed = join(tmp, `relayed-${TAG}`), matched = join(tmp, `sshd-matched-${TAG}`);
    // a plain TCP relay with bash's /dev/tcp (ssh runs a ProxyCommand as `exec <it>` with /bin/sh, the made env's PATH);
    // its reading half ends with it (ssh signals the proxy's pid only: a `cat` left behind would hold the connection)
    writeFileSync(join(bin, me, "piayn-relay"), [
      "#!/bin/bash", `printf '%s %s\\n' "$1" "$2" >> '${relayed}'`, 'exec 3<>"/dev/tcp/$1/$2" || exit 1', "cat <&3 & r=$!", `echo "$$ $r" > '${relayed}.pids'`,
      "trap 'kill $r 2>/dev/null' EXIT HUP TERM", "cat >&3", "",
    ].join("\n"), { mode: 0o755 });
    writeFileSync(join(bin, "piayn-onvpn"), `#!/bin/sh\ntouch '${matched}'\n`, { mode: 0o755 });
    const config = join(hop.dir, `owner-config-${TAG}`);
    writeFileSync(config, [SSH_CONFIG_MARK, hop.hostBlock.trimEnd(), `  ProxyCommand ${bin}/$USER/piayn-relay %h %p`, `Match exec "[ -d ${bin} ] && PATH=${bin}:/usr/bin:/bin piayn-onvpn"`, "  ConnectionAttempts 1", ""].join("\n"), { mode: 0o600 });
    const b = rig({}, { env: sshEnv({ kind: "sshd", bin: hop.bin, config }) });
    const r = await b.t.resolve({ dest: hop.alias });
    expect([r.summary.proxyCommand, r.summary.matchExec, existsSync(matched)]).toEqual([true, true, true]);
    const hid = (await b.hosts.add({ dest: hop.alias }, { approved: r.hash, addedBy: "t" })).id;
    expect((await b.t.connect(hid)).state).toBe("ready");
    expect(readFileSync(relayed, "utf8")).toBe(`127.0.0.1 ${hop.port}\n`);
    const ch = await b.t.channels.open(hid, { command: 'cat; echo " $HOME"', kind: "short" });
    await ch.write(enc("relayed"));
    ch.end();
    expect([await text(ch.stdout), (await ch.exited).code]).toEqual([`relayed ${hop.home}\n`, 0]);
    await b.t.disconnect(hid);
    // (nothing of the relay is left: its connection ended with the master, so did sshd's session)
    const pids = readFileSync(`${relayed}.pids`, "utf8").trim().split(" ");
    expect(pids.length).toBe(2);
    await poll("the relay gone", () => pids.every((p) => procArgs(Number(p)) === undefined), { ms: 5000 });
  }, 30_000);

  test("(Stage 6.6d, D359) the system ssh finds the owner's ProxyCommand named without its folder on the server's PATH: a real master and channel through it", async () => {
    // (until 6.6d the made env's PATH was /usr/bin:/bin: "exec piayn-relay-...: not found", the master failed)
    const bin = join(tmp, `sshd-path-bin-${TAG}`), relayed = join(tmp, `sshd-path-relayed-${TAG}`), prog = `piayn-relay-${TAG}`;
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, prog), [
      "#!/bin/bash", `printf '%s %s\\n' "$1" "$2" >> '${relayed}'`, 'exec 3<>"/dev/tcp/$1/$2" || exit 1', "cat <&3 & r=$!",
      "trap 'kill $r 2>/dev/null' EXIT HUP TERM", "cat >&3", "",
    ].join("\n"), { mode: 0o755 });
    const config = join(hop.dir, `path-config-${TAG}`);
    writeFileSync(config, [SSH_CONFIG_MARK, hop.hostBlock.trimEnd(), `  ProxyCommand ${prog} %h %p`, "  ConnectionAttempts 1", ""].join("\n"), { mode: 0o600 });
    const b = rig({}, { env: { ...sshEnv({ kind: "sshd", bin: hop.bin, config }), PATH: `/usr/bin:/bin:${bin}` } });
    const hid = await b.add(hop.alias);
    expect((await b.t.connect(hid)).state).toBe("ready");
    expect(readFileSync(relayed, "utf8")).toBe(`127.0.0.1 ${hop.port}\n`);
    expect(await text((await b.t.channels.open(hid, { command: "echo relayed", kind: "short" })).stdout)).toBe("relayed\n");
    await b.t.disconnect(hid);
  }, 30_000);

  test("(Stage 6.6e, D359) the system ssh: a -G past its time ends with the Match exec it waits on and that one's child; a stopped master's ProxyCommand leaves no child", async () => {
    // (until 6.6e both stayed: only ssh was killed, and the master's group only while the master itself was there)
    // (Stage 7.9e: the -G and the master run at once, a pid file each; was one after the other)
    const mark = `300.${TAG}3`, pids = join(tmp, `sshd-group-pids-${TAG}`), relayPids = join(tmp, `sshd-group-relay-pids-${TAG}`), relay = join(tmp, `sshd-group-relay-${TAG}`);
    writeFileSync(relay, [
      "#!/bin/bash", `echo $$ >> '${relayPids}'`, `sleep ${mark} &`, `echo $! >> '${relayPids}'`, 'exec 3<>"/dev/tcp/$1/$2" || exit 1', "cat <&3 &", "cat >&3", "",
    ].join("\n"), { mode: 0o755 });
    const matchConfig = join(hop.dir, `group-match-${TAG}`), proxyConfig = join(hop.dir, `group-proxy-${TAG}`);
    writeFileSync(matchConfig, [SSH_CONFIG_MARK, `Match exec "echo $$ >> ${pids}; sleep ${mark} & echo $! >> ${pids}; wait"`, "  User late", hop.hostBlock.trimEnd(), ""].join("\n"), { mode: 0o600 });
    writeFileSync(proxyConfig, [SSH_CONFIG_MARK, hop.hostBlock.trimEnd(), `  ProxyCommand ${relay} %h %p`, "  ConnectionAttempts 1", ""].join("\n"), { mode: 0o600 });
    const master = async () => {
      const b = rig({}, { env: sshEnv({ kind: "sshd", bin: hop.bin, config: proxyConfig }) });
      const hid = await b.add(hop.alias);
      expect((await b.t.connect(hid)).state).toBe("ready");
      const masterOnes = pidsIn(relayPids);
      expect(masterOnes.length).toBe(2);
      await b.t.disconnect(hid);
      await poll("the stopped master's group", () => masterOnes.every((p) => !running(p)), { ms: 5000 });
    };
    try {
      const m = master();
      m.catch(() => {}); // (awaited below)
      const g = rig({}, { env: sshEnv({ kind: "sshd", bin: hop.bin, config: matchConfig }) });
      const call = runShort((await g.t.context())!, "resolve", resolveArgs({ config: matchConfig, dest: hop.alias }), { timeoutMs: 1_000 }); // (Stage 11.4f: 1 s; 7.8e: 1.5 s, was 3 s)
      await poll("the Match exec up", () => pidsIn(pids).length === 2 && pidsIn(pids).every(running), { ms: 1500 });
      const r = await call;
      const shortOnes = pidsIn(pids);
      expect([r.timedOut, r.code, shortOnes.length]).toEqual([true, null, 2]);
      await poll("the -G's group", () => shortOnes.every((p) => !running(p)), { ms: 5000 });
      await m;
    } finally { killLeft([...pidsIn(pids), ...pidsIn(relayPids)]); }
  }, 30_000);

  test("sftp over the master (3.9d's install: sftpArgs, the batch on stdin, a short slot); no master: null", async () => {
    const b = rig({}, { env: { ...sshEnv(target), PATH: "/usr/bin:/bin" } });
    const hid = await b.add(target.alias);
    expect(await b.t.sftp(hid, "pwd\n")).toBeNull(); // no master yet
    await b.t.connect(hid);
    const local = join(b.t.runDir, `put-${TAG}`);
    writeFileSync(local, "through sftp");
    expect(await b.t.sftp(hid, `put ${local} .sftp-landed-${TAG}\n`)).toBe(0);
    expect(readFileSync(join(target.home, `.sftp-landed-${TAG}`), "utf8")).toBe("through sftp");
    expect(await b.t.sftp(hid, "get /no/such/file-anywhere\n")).not.toBe(0);
  }, 30_000);

  test("sshd's MaxSessions: a refused session lowers the limit (logged) and is tried once more", async () => {
    const b = rig({}, { env: sshEnv(small) });
    const hid = await b.add(small.alias);
    await b.t.connect(hid);
    const held = [await b.t.channels.open(hid, { command: "echo up; cat", kind: "short" }), await b.t.channels.open(hid, { command: "echo up; cat", kind: "short" })];
    // (Stage 9.3h) both sessions are open on sshd once their commands spoke, not 200 ms after the clients started
    for (const h of held) {
      const r = h.stdout.getReader();
      expect(new TextDecoder().decode((await r.read()).value)).toBe("up\n");
      r.releaseLock();
    }
    const third = await b.t.channels.open(hid, { command: "echo third", kind: "short" });
    const [out, ex] = await Promise.all([text(third.stdout), third.exited]);
    expect([out, ex.code, b.logs.filter((l) => l.includes("channel refused, limit now 7"))]).toEqual(["", 255, [`[ssh ${small.alias}] channel refused, limit now 7`]]);
    expect(await text(third.stderr)).toMatch(/open failed|refused/);
    for (const h of held) h.end();
    expect(await text((await b.t.channels.open(hid, { command: "echo again", kind: "short" })).stdout)).toBe("again\n");
  }, 30_000);
});
