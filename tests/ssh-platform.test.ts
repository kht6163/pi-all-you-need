// SSH on Linux and macOS alike (Stage 10.5g, D519; the wave 10.5 design stage-2-3.md §2.2): no parent-death wrapper in
// front of ssh, no procfs and no synchronous ps on its ends, socket paths bounded by sun_path, the switch on macOS.
//  1. a ControlPath of 90 bytes connects, 91 is socket_path_long on Linux (until 10.5g the limit was 100: 91-100 went
//     through to ssh's own "too long for Unix domain socket"); macOS (os given) 86 / 87; a forward's socket 107 / 108
//     (macOS 103 / 104); src/platform/sun-path.ts' numbers;
//  2. the login relay's socket past sun_path: start() throws ssh_socket_path_long (before, Bun.listen's own error);
//  3. what is spawned for a host — the -G, the master, a channel, -O — is ssh itself (argv[0] the pinned client);
//  4. a master whose ProxyCommand left a child in its group and a setsid one: the server (a stand-in) SIGKILLed, within
//     2 s neither is left — the master named itself in data/run/pgids, the lifeline ended its tree (before, the
//     parent-death signal ended the master only: both children stayed, the setsid one for good);
//  5. no ps on a call's or a master's end, a stop, a kill or the startup;
//  6. the ssh switch turns on on macOS; macOS' /usr/bin/ssh version line (OpenSSH 10.5, LibreSSL) passes;
//  7. this track's files name no parent-death wrapper, no procfs, no synchronous ps.
// Run:
//   bun test tests/ssh-platform.test.ts
import { afterAll, describe, expect, spyOn, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import * as platformProc from "../src/platform/proc.ts";
import { controlPathMax, sunPathSize, unixSocketMax } from "../src/platform/sun-path.ts";
import { ownPgid } from "../src/reap.ts";
import { forwardSockOk } from "../src/ssh/argv.ts";
import { AskpassRelay } from "../src/ssh/askpass.ts";
import { parseVersion, versionOk } from "../src/ssh/binary.ts";
import { SshHosts } from "../src/ssh/hosts.ts";
import { reapMasters, socketPathOk } from "../src/ssh/master.ts";
import { createSshTransport, type SshTransport, type SshTransportOptions } from "../src/ssh/transport.ts";
import { SSH_PATHS } from "../src/ssh/types.ts";
import { cleanEnv, ROOT, TAG, tmpHome } from "./helpers/env.ts";
import { poll } from "./helpers/poll.ts";
import { fakeSsh, sshEnv, type FakeSsh } from "./helpers/ssh.ts";

cleanEnv();
const tmp = tmpHome("pssh-");
const rigs: SshTransport[] = [];
const procs: number[] = [];
/** The live processes whose command line is exactly `want` (ps). */
function pidsOf(want: string): number[] {
  const r = spawnSync("/bin/ps", ["-A", "-ww", "-o", "pid=,args="], { encoding: "utf8" });
  return r.stdout.split("\n").map((l) => /^\s*(\d+)\s(.*)$/.exec(l)).filter((m) => m && m[2] === want).map((m) => Number(m![1]));
}
const wanted: string[] = [];
afterAll(async () => {
  for (const t of rigs) await t.close().catch(() => {});
  for (const m of wanted) for (const pid of pidsOf(m)) try { process.kill(pid, "SIGKILL"); } catch {}
  for (const pid of procs) try { process.kill(pid, "SIGKILL"); } catch {}
});

let n = 0;
const f0 = fakeSsh(tmp, { config: "Host devbox\n  HostName 192.0.2.5\n" });
/** A transport over the fake ssh in `home` (default a fresh one). */
function rig(o: Partial<SshTransportOptions> & { f?: FakeSsh } = {}) {
  const f = o.f ?? f0;
  const home = o.home ?? join(tmp, `h${++n}`);
  const hosts = new SshHosts({ file: join(home, SSH_PATHS.hosts) });
  hosts.load();
  const logs: string[] = [];
  const t = createSshTransport({ hosts, enabled: () => true, log: (l) => logs.push(l), env: sshEnv(f), readyMs: 10_000, ...o, home });
  rigs.push(t);
  const add = async (dest: string) => (await hosts.add({ dest }, { approved: (await t.resolve({ dest })).hash, addedBy: "test" })).id;
  return { t, home, logs, add, run: join(home, SSH_PATHS.run) };
}
/** A home whose host's ControlPath (<home>/data/run/ssh/<11-char id>.sock: 30 bytes more) is `bytes` long. */
const homeFor = (bytes: number, name: string) => {
  const room = bytes - 30 - tmp.length - 1;
  expect(room).toBeGreaterThan(name.length);
  return join(tmp, name + "x".repeat(room - name.length));
};

describe("1-2: socket paths within sun_path", () => {
  test("the numbers: sun_path 108 / 104 bytes; a socket 107 / 103; a ControlPath 90 / 86 (ssh binds it with a 17-byte suffix first)", () => {
    expect([sunPathSize("linux"), unixSocketMax("linux"), controlPathMax("linux")]).toEqual([108, 107, 90]);
    expect([sunPathSize("darwin"), unixSocketMax("darwin"), controlPathMax("darwin")]).toEqual([104, 103, 86]);
    const p = (len: number) => `/${"a".repeat(len - 1)}`;
    expect([socketPathOk(p(90), "linux"), socketPathOk(p(91), "linux"), socketPathOk(p(86), "darwin"), socketPathOk(p(87), "darwin"), socketPathOk(p(95))]).toEqual([true, false, true, false, false]);
    expect([forwardSockOk(p(107), "linux"), forwardSockOk(p(108), "linux"), forwardSockOk(p(103), "darwin"), forwardSockOk(p(104), "darwin")]).toEqual([true, false, true, false]);
  });

  test("a ControlPath of 90 bytes connects; 91 and 95 are socket_path_long; with macOS' sun_path 86 connects, 87 is socket_path_long", async () => {
    const at = async (bytes: number, os?: "darwin") => {
      const r = rig({ home: homeFor(bytes, `c${bytes}${os ?? ""}`), ...(os ? { os } : {}) });
      const id = await r.add("devbox");
      return (await r.t.connect(id)).reason ?? "ready";
    };
    // (Stage 10.6e) on macOS its own limit holds and Linux' 90 bytes cannot be bound at all: the host's numbers only
    if (process.platform === "darwin") expect([await at(86), await at(87), await at(95)]).toEqual(["ready", "socket_path_long", "socket_path_long"]);
    else expect([await at(90), await at(91), await at(95), await at(86, "darwin"), await at(87, "darwin")]).toEqual(["ready", "socket_path_long", "socket_path_long", "ready", "socket_path_long"]);
  });

  test("the login relay's socket past sun_path: start() throws ssh_socket_path_long, nothing listens", () => {
    const run = join(tmp, "r".repeat(Math.max(1, 120 - tmp.length)));
    mkdirSync(run, { recursive: true });
    const relay = new AskpassRelay({ run, log: () => {}, notify: () => {}, onAsk: () => {}, onAnswered: () => {}, onGiveUp: () => {} });
    expect(relay.fits()).toBe(false);
    let code = "";
    try { relay.start(); } catch (e: any) { code = e?.code ?? String(e); }
    expect([code, existsSync(relay.socket)]).toEqual(["ssh_socket_path_long", false]);
    const mac = new AskpassRelay({ run: join(tmp, "m".repeat(103 - "/askpass.sock".length - tmp.length - 1)), os: "darwin", log: () => {}, notify: () => {}, onAsk: () => {}, onAnswered: () => {}, onGiveUp: () => {} });
    expect([Buffer.byteLength(mac.socket), mac.fits()]).toEqual([103, true]);
  });
});

describe("3, 5: ssh itself, and no ps on its ends", () => {
  test("every spawn for a host runs the pinned ssh (no wrapper in front); a call's end, a master's stop and kill, the startup ask no ps", async () => {
    ownPgid(); // (this process's group: asked once, cached — not part of what is counted)
    const spawn = spyOn(Bun, "spawn");
    const ps = spyOn(platformProc, "psRun");
    try {
      const r = rig();
      const id = await r.add("devbox");
      expect((await r.t.connect(id)).state).toBe("ready");
      const ch = await r.t.channels.open(id, { command: "echo hi", kind: "short" });
      expect(await new Response(ch.stdout).text()).toBe("hi\n");
      await r.t.disconnect(id);
      expect((await r.t.connect(id)).state).toBe("ready");
      await r.t.close();
      const argv0 = spawn.mock.calls.map((c) => (Array.isArray(c[0]) ? c[0] : (c[0] as any).cmd)[0] as string).filter((a) => !a.endsWith("/bun") && a !== process.execPath);
      expect(argv0.length).toBeGreaterThan(4);
      expect([...new Set(argv0)]).toEqual([realpathSync(f0.bin)]);
      // a master killed at once from its handle, and the startup with a previous run's files (a live process named)
      const k = rig();
      const kid = await k.add("devbox");
      expect((await k.t.connect(kid)).state).toBe("ready");
      await k.t.close();
      const left = Bun.spawn(["/bin/sh", "-c", `exec sleep 300.${TAG}7`], { detached: true, stdin: "ignore", stdout: "ignore", stderr: "ignore" });
      procs.push(left.pid);
      const run = join(tmp, `reap-${TAG}`);
      mkdirSync(run, { recursive: true });
      writeFileSync(join(run, "hleftleftle.pid"), `${left.pid} ${left.pid} ${Math.floor(Date.now() / 1000)}\n`);
      expect(reapMasters(run).removed).toBe(1);
      expect(left.exitCode).toBe(null); // (an old pidfile's process is left alone)
      expect(ps).toHaveBeenCalledTimes(0);
    } finally { spawn.mockRestore(); ps.mockRestore(); }
  }, 30_000);
});

describe("4: the lifeline ends a master and its ProxyCommand's children", () => {
  test("the server SIGKILLed: within 2 s the ProxyCommand's child in the master's group and its setsid child are gone", async () => {
    const names = [`sleep 6041.${TAG}`, `sleep 6042.${TAG}`];
    wanted.push(...names);
    const home = join(tmp, `stand-in-${TAG}`);
    const p = Bun.spawn([process.execPath, join(ROOT, "tests", "fixtures", "ssh-lifeline-stand-in.ts"), home, TAG], {
      env: { PATH: "/usr/bin:/bin", HOME: tmp, ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}) }, stdout: "pipe", stderr: "pipe",
    });
    procs.push(p.pid);
    const reader = p.stdout.getReader();
    const first = await Promise.race([reader.read(), Bun.sleep(30_000).then(() => undefined)]);
    const line = first && !first.done ? new TextDecoder().decode(first.value) : "";
    if (!line.includes('"started":true')) throw new Error(`the stand-in did not start: ${line} ${await new Response(p.stderr).text()}`);
    procs.push(JSON.parse(line.trim().split("\n")[0]!).lifeline as number);
    await poll("the ProxyCommand's children", () => names.every((x) => pidsOf(x).length === 1), { ms: 10_000 });
    process.kill(p.pid, "SIGKILL");
    await poll("nothing left", () => names.every((x) => pidsOf(x).length === 0), { ms: 2000, every: 20, last: () => names.filter((x) => pidsOf(x).length) });
  }, 40_000);
});

describe("6-7: macOS, and this track's files", () => {
  test("the ssh switch turns on on macOS (no platforms); macOS' /usr/bin/ssh line passes the version check", async () => {
    await import("../src/features/ssh.ts");
    const ext = await import("../src/features/extensions.ts");
    expect(ext.extensions.get("ssh")).toEqual({ id: "ssh", order: 49, default: false });
    const mac = ext.extensionSettings({ file: join(tmp, "ext-mac.json"), os: "darwin" } as any);
    expect(mac.set("ssh", true).on).toBe(true);
    expect(mac.list().find((v) => v.id === "ssh")).toEqual({ id: "ssh", on: true, default: false, set: true });
    const v = parseVersion("OpenSSH_10.5p1, LibreSSL 3.3.6")!;
    expect([v, versionOk(v)]).toEqual([[10, 5], true]);
  });

  test("no parent-death wrapper, no procfs, no synchronous ps in src/ssh/{master,channels,run,transport,binary,types,argv,askpass}.ts, src/features/ssh.ts, src/platform/sun-path.ts", () => {
    const files = ["master", "channels", "run", "transport", "binary", "types", "argv", "askpass"].map((f) => `src/ssh/${f}.ts`).concat(["src/features/ssh.ts", "src/platform/sun-path.ts"]);
    for (const f of files) {
      const t = readFileSync(join(ROOT, f), "utf8");
      expect([f, /setpriv|pdeathsig|(?<![\w.])\/proc(?![\w.])|\bprocStat\(|\bpsRun\b|\bpsTable\(|\bgroupHasMembers\(|\bleaderIs\(|spawnSync|execFileSync|LINUX_ONLY/.exec(t)?.[0]]).toEqual([f, undefined]);
    }
  });
});
