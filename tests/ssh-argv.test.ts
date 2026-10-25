// The host ssh argv (Stage 3.9c, D161; the wiki's SSH remote projects design §5.2-§5.4, §5.9): every shape the
// builders of src/ssh/argv.ts make, rebuilt here from a table and compared byte for byte (the src/git-host.ts
// allowedGitHostArgs way); allowedSshArgs (the spawn's recheck) takes exactly those and refuses any change; the
// ProxyJump chain's quoting and token escaping; and the fake ssh (which refuses every flag and -o option piayn does not
// use) takes every shape.
// Run:
//   bun test tests/ssh-argv.test.ts
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import {
  allowedSshArgs, channelArgs, controlArgs, fixedOptions, hopProxyCommand, knownHostsValue, masterArgs, resolveArgs, scanArgs,
  sftpArgs, type ArgvKind,
} from "../src/ssh/argv.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { fakeSsh, sshCallEnv } from "./helpers/ssh.ts";

cleanEnv();
const tmp = tmpHome("piayn-ssh-argv-");

/** §5.2 as the design lists it (the auth relay's four: §5.8). */
const FIXED = (session: "none" | "default", relay = false) => [
  "BatchMode=" + (relay ? "no" : "yes"), "StrictHostKeyChecking=yes", "UpdateHostKeys=no", "ForwardAgent=no", "ForwardX11=no",
  "ClearAllForwardings=yes", "PermitLocalCommand=no", "RequestTTY=no", "Tunnel=no", "EscapeChar=none", "LogLevel=ERROR",
  "PasswordAuthentication=" + (relay ? "yes" : "no"), "KbdInteractiveAuthentication=" + (relay ? "yes" : "no"), "ConnectTimeout=10",
  "ServerAliveInterval=15", "ServerAliveCountMax=3", "ForkAfterAuthentication=no", "RemoteCommand=none", "StdinNull=no",
  `SessionType=${session}`, "VerifyHostKeyDNS=no", ...(relay ? ["NumberOfPasswordPrompts=1"] : []),
].flatMap((o) => ["-o", o]);
const SOCK = "/home/u/.piayn/data/run/ssh/h0123456789.sock";
const KH = ["/home/u/.ssh/known_hosts", "/home/u/.piayn/data/ssh/known_hosts"];

describe("the builders (one shape each, rebuilt from the design's table)", () => {
  test("the fixed options: §5.2's list in its order; a master's SessionType=none; the relay's four", () => {
    expect(fixedOptions("default").flatMap(([k, v]) => ["-o", `${k}=${v}`])).toEqual(FIXED("default"));
    expect(fixedOptions("none").flatMap(([k, v]) => ["-o", `${k}=${v}`])).toEqual(FIXED("none"));
    expect(fixedOptions("none", true).flatMap(([k, v]) => ["-o", `${k}=${v}`])).toEqual(FIXED("none", true));
  });

  const rows: [string, ArgvKind, string[], string[]][] = [
    ["-G", "resolve", resolveArgs({ dest: "devbox" }), [...FIXED("default"), "-G", "--", "devbox"]],
    ["-G with a config, -l and -p", "resolve", resolveArgs({ config: "/etc/piayn/ssh_config", dest: "10.0.0.5", user: "u", port: 2222 }),
      ["-F", "/etc/piayn/ssh_config", ...FIXED("default"), "-l", "u", "-p", "2222", "-G", "--", "10.0.0.5"]],
    ["a master", "master", masterArgs({ dest: "u@devbox", knownHosts: KH, controlPath: SOCK }),
      [...FIXED("none"), "-o", `UserKnownHostsFile=${KH.join(" ")}`, "-o", `ControlPath=${SOCK}`, "-M", "-o", "ControlMaster=yes", "-o", "ControlPersist=no", "--", "u@devbox"]],
    ["a master with a config, a chain, -l, -p and the relay", "master",
      masterArgs({ config: "/c", dest: "devbox", user: "u", port: 22, knownHosts: ["~/.ssh/known_hosts"], controlPath: SOCK, proxy: "/usr/bin/ssh -W '[%h]:%p' -- hop", relay: true }),
      ["-F", "/c", ...FIXED("none", true), "-o", "UserKnownHostsFile=~/.ssh/known_hosts", "-o", `ControlPath=${SOCK}`, "-o", "ProxyJump=none",
        "-o", "ProxyCommand=/usr/bin/ssh -W '[%h]:%p' -- hop", "-l", "u", "-p", "22", "-M", "-o", "ControlMaster=yes", "-o", "ControlPersist=no", "--", "devbox"]],
    ["a channel", "channel", channelArgs(SOCK, "exec /bin/sh -c 'x'"),
      ["-F", "/dev/null", "-o", "BatchMode=yes", "-o", `ControlPath=${SOCK}`, "-o", "ControlMaster=no", "-o", "ProxyCommand=/bin/false", "-o", "RequestTTY=no", "-o", "EscapeChar=none", "-o", "LogLevel=ERROR", "-T", "--", "piayn", "exec /bin/sh -c 'x'"]],
    ["-O check", "control", controlArgs(SOCK, "check"), ["-F", "/dev/null", "-o", "BatchMode=yes", "-o", `ControlPath=${SOCK}`, "-O", "check", "--", "piayn"]],
    ["-O exit", "control", controlArgs(SOCK, "exit"), ["-F", "/dev/null", "-o", "BatchMode=yes", "-o", `ControlPath=${SOCK}`, "-O", "exit", "--", "piayn"]],
    ["the scan", "scan", scanArgs({ dest: "devbox", port: 2201, tmpKnownHosts: "/h/data/run/ssh/scan-1" }),
      [...FIXED("default").map((x) => (x === "StrictHostKeyChecking=yes" ? "StrictHostKeyChecking=accept-new" : x)), "-o", "UserKnownHostsFile=/h/data/run/ssh/scan-1", "-o", "GlobalKnownHostsFile=/dev/null",
        "-o", "HashKnownHosts=no", "-o", "PubkeyAuthentication=no", "-o", "PasswordAuthentication=no", "-o", "KbdInteractiveAuthentication=no", "-o", "GSSAPIAuthentication=no",
        "-o", "HostbasedAuthentication=no", "-o", "ControlMaster=no", "-o", "ControlPath=none", "-o", "ProxyJump=none", "-p", "2201", "--", "devbox", "true"]],
    ["sftp", "sftp", sftpArgs(SOCK), ["-F", "/dev/null", "-o", "BatchMode=yes", "-o", `ControlPath=${SOCK}`, "-o", "ControlMaster=no", "-o", "ProxyCommand=/bin/false", "-b", "-", "piayn"]],
  ];
  for (const [name, kind, got, want] of rows) {
    test(`${name}: the builder's argv; allowedSshArgs takes it (and only for its kind)`, () => {
      expect(got).toEqual(want);
      expect(allowedSshArgs(kind, got)).toBe(true);
      for (const other of ["resolve", "master", "channel", "control", "scan", "sftp"] as ArgvKind[]) if (other !== kind) expect([other, allowedSshArgs(other, got)]).toEqual([other, false]);
    });
  }

  test("allowedSshArgs refuses any change: an option added, a fixed value changed, the order, -- dropped, another destination shape", () => {
    const m = masterArgs({ dest: "devbox", knownHosts: KH, controlPath: SOCK });
    const bad: string[][] = [
      [...m.slice(0, -2), "-o", "ForwardAgent=yes", ...m.slice(-2)],
      m.map((x) => (x === "BatchMode=yes" ? "BatchMode=no" : x)), // the relay changes four, not one
      m.map((x) => (x === "StrictHostKeyChecking=yes" ? "StrictHostKeyChecking=accept-new" : x)),
      [...m.slice(2), ...m.slice(0, 2)],
      m.filter((x) => x !== "--"),
      [...m.slice(0, -1), "-oProxyCommand=sh"],
      [...m.slice(0, -1), "devbox", "extra"],
      ["-A", ...m],
    ];
    for (const b of bad) expect([b.join(" "), allowedSshArgs("master", b)]).toEqual([b.join(" "), false]);
    const c = channelArgs(SOCK, "true");
    expect(allowedSshArgs("channel", c.map((x) => (x === "piayn" ? "devbox" : x)))).toBe(false);
    expect(allowedSshArgs("channel", c.map((x) => (x === "ProxyCommand=/bin/false" ? "ProxyCommand=none" : x)))).toBe(false);
    expect(allowedSshArgs("channel", c.filter((x) => x !== "-F" && x !== "/dev/null"))).toBe(false);
    expect(allowedSshArgs("resolve", [...resolveArgs({ dest: "devbox" }).slice(0, -2), "-G", "--", "-oProxyCommand=x"])).toBe(false);
  });

  test("the builders refuse what they cannot take: a destination ssh would read as an option or expand, a relative or quoted path, an empty command", () => {
    for (const dest of ["-oProxyCommand=x", "h%h", "a b", "u@v@h", "a'b", "a$b", "", "x".repeat(256)]) expect(() => resolveArgs({ dest })).toThrow("not a destination");
    expect(() => resolveArgs({ dest: "h", user: "-x" })).toThrow("not a user");
    expect(() => resolveArgs({ dest: "h", port: 0 })).toThrow("not a port");
    expect(() => masterArgs({ dest: "h", knownHosts: KH, controlPath: "rel.sock" })).toThrow("not a path");
    expect(() => masterArgs({ dest: "h", knownHosts: ['/a"b'], controlPath: SOCK })).toThrow("not a known_hosts file");
    expect(() => masterArgs({ dest: "h", knownHosts: [], controlPath: SOCK })).toThrow("no known_hosts file");
    expect(() => channelArgs(SOCK, "")).toThrow("not a remote command");
    expect(() => resolveArgs({ config: "relative", dest: "h" })).toThrow("not a path");
    expect(knownHostsValue(["/a b/known_hosts", "/c"])).toBe('"/a b/known_hosts" /c');
  });
});

describe("the ProxyJump chain (§5.3, review S3)", () => {
  test("one hop: the fixed options for the hop too, no ControlMaster of the owner's, -W '[%h]:%p' after --", () => {
    const pc = hopProxyCommand({ ssh: "/usr/bin/ssh", knownHosts: KH, hops: [{ dest: "jump", user: "j", port: 2200 }] });
    expect(pc).toBe(["/usr/bin/ssh", ...FIXED("default"), "-o", `'UserKnownHostsFile=${KH.join(" ")}'`, "-o", "ControlMaster=no", "-o", "ControlPath=none", "-o", "ProxyJump=none", "-l", "j", "-p", "2200", "-W", "'[%h]:%p'", "--", "jump"].join(" "));
  });

  test("two hops: the nearer hop's command quoted for /bin/sh inside the next, its tokens doubled (the outer ssh expands one level)", () => {
    const pc = hopProxyCommand({ ssh: "/usr/bin/ssh", config: "/c", knownHosts: ["/k"], hops: [{ dest: "a" }, { dest: "b" }] });
    const inner = ["/usr/bin/ssh", "-F", "/c", ...FIXED("default"), "-o", "UserKnownHostsFile=/k", "-o", "ControlMaster=no", "-o", "ControlPath=none", "-o", "ProxyJump=none", "-W", "'[%h]:%p'", "--", "a"].join(" ");
    const doubled = inner.replace(/%/g, "%%");
    expect(pc).toBe(["/usr/bin/ssh", "-F", "/c", ...FIXED("default"), "-o", "UserKnownHostsFile=/k", "-o", "ControlMaster=no", "-o", "ControlPath=none", "-o", "ProxyJump=none",
      "-o", `'ProxyCommand=${doubled.replace(/'/g, `'\\''`)}'`, "-W", "'[%h]:%p'", "--", "b"].join(" "));
    // /bin/sh gives the second hop's ssh one argument: the first hop's command, tokens still doubled
    const words = Bun.spawnSync(["/bin/sh", "-c", `for w in ${pc.slice(pc.indexOf(" -o 'ProxyCommand="))}; do printf '%s\\n' "$w"; done`]).stdout.toString().split("\n");
    expect(words).toContain(`ProxyCommand=${doubled}`);
    expect(() => hopProxyCommand({ ssh: "/usr/bin/ssh", knownHosts: KH, hops: [] })).toThrow("no hop");
    expect(() => hopProxyCommand({ ssh: "/usr/bin/ssh", knownHosts: KH, hops: [{ dest: "-x" }] })).toThrow("not a destination");
  });
});

describe("the fake ssh takes every shape (it refuses any flag or -o option piayn does not use)", () => {
  test("-G, a master (and -O check / exit on it), a channel, the scan, a two-hop chain", async () => {
    const f = fakeSsh(tmp, { config: "Host target\n  HostName 192.0.2.20\nHost a\n  HostName 192.0.2.10\nHost b\n  HostName 192.0.2.11\n" });
    const run = async (argv: string[], stdin?: string) => {
      const p = Bun.spawn([f.bin, ...argv], { cwd: tmp, env: sshCallEnv(f.clientHome), stdin: stdin === undefined ? "ignore" : new TextEncoder().encode(stdin), stdout: "pipe", stderr: "pipe" });
      const [out, err, code] = await Promise.all([new Response(p.stdout as any).text(), new Response(p.stderr as any).text(), p.exited]);
      return { out, err, code };
    };
    const g = await run(resolveArgs({ config: f.config, dest: "target", port: 2222 }));
    expect([g.code, g.out.split("\n").slice(0, 4)]).toEqual([0, ["host target", "user " + (process.env.USER ?? "user"), "hostname 192.0.2.20", "port 2222"]]);
    const sock = join(f.dir, "m.sock");
    const proxy = hopProxyCommand({ ssh: f.bin, config: f.config, knownHosts: ["/dev/null"], hops: [{ dest: "a" }, { dest: "b" }] });
    const m = Bun.spawn([f.bin, ...masterArgs({ config: f.config, dest: "target", knownHosts: ["/dev/null"], controlPath: sock, proxy })], { cwd: tmp, env: sshCallEnv(f.clientHome), stdin: "ignore", stdout: "ignore", stderr: "pipe" });
    try {
      for (let i = 0; i < 200 && (await run(controlArgs(sock, "check"))).code !== 0; i++) await Bun.sleep(20);
      expect((await run(controlArgs(sock, "check"))).code).toBe(0);
      const hops = f.calls().filter((c) => c.mode === "hop");
      expect(hops.map((c) => [c.dest, c.forward])).toEqual([["b", "[192.0.2.20]:22"], ["a", "[192.0.2.11]:22"]]);
      expect(hops.every((c) => c.argv.includes("BatchMode=yes") && c.argv.includes("ProxyJump=none"))).toBe(true);
      const c = await run(channelArgs(sock, "cat; echo done"), "in ");
      expect([c.code, c.out]).toEqual([0, "in done\n"]);
      expect((await run(controlArgs(sock, "exit"))).code).toBe(0);
    } finally { m.kill("SIGKILL"); }
    const scan = await run(scanArgs({ config: f.config, dest: "target", tmpKnownHosts: join(f.dir, "scan") }));
    // (every login method off: the key exchange happened, the login could not)
    expect([scan.code, scan.err.includes("Permission denied (publickey)")]).toEqual([255, true]);
    expect(f.calls().some((c) => c.argv.join(" ").includes("not one piayn uses"))).toBe(false);
  }, 20_000);
});
