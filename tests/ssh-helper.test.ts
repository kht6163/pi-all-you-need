// The SSH remote helper and its client (Stage 3.9d, D163; the wiki's SSH remote projects design §6, §10): the bundle
// (src/ssh/remote-main.ts built for node) run directly by node (when this machine has one) and bun over test channels
// (tests/helpers/ssh-helper.ts: the command string in a fake remote home, a login shell's junk before the sync line),
// and once over the fake ssh's master and channels:
// - the frame codec and the sync line (caps refused at the header, junk dropped, at most syncBytes of it);
// - the remote command templates and the probe (the only variable parts: a hex token, a mode, a checked runtime), the
//   probe's parser, the runtime choice and its reasons, the install and its hash check;
// - fs mode: the operations, root confinement inside the helper (relative paths against the request's c), the batch
//   methods, {"ready": false} for a missing or replaced root, the idle exit and the pings that prevent it;
// - run mode: RunResult as run() gives it, the caps and keepTail, stdin and its end, timeout, a missing command, the
//   bash tool's window (the exact tail, every skipped byte counted), the exit grace killing a `cmd &`, the watchdog
//   (the client gone, the heartbeat lost), the pidfile and the reaper; a bare name never from the project folder
//   (Stage 6.9r: PATH's empty, "." and relative entries left out);
// - browse with the remote home, env (the login shell's environment after its own junk, what it drops and sets);
// - a hostile helper (junk without a sync line, unknown frame types, a frame over the cap, ignored caps, misplaced or
//   malformed frames, wrong ids / extra lines / bytes or paths where they do not belong in fs mode) is cut off.
// Run: bun test tests/ssh-helper.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, closeSync, constants, existsSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { PoolOptions } from "../src/fs-pool.ts";
import { argsOf, parentPid } from "../src/platform/proc.ts";
import { encodeFrame, FrameDecoder, FrameError, FROM_HELPER, SyncStripper, TO_HELPER } from "../src/ssh/frames.ts";
import {
  browseRemote, buildRemoteHelper, captureEnv, checkRuntime, ensureHelper, FAMILY_PROBE, frameCall, fsAnswerCheck, fsHelperSpawn, helperCommand, HelperError,
  installCommand, installedHash, newNonce, parseFamily, parseProbe, platformOf, probeCommand, readChannel, reapRemote, remoteFsPool, remoteFsSpawn,
  remoteHelperBundle, remoteRun, runParams, runRemote, runStream, type HelperBundle, type HelperHost, type HelperOpen,
} from "../src/ssh/helper-client.ts";
import { cleanEnv as dumpClean } from "../src/ssh/remote-helper.ts";
import { hostAdapter } from "../src/ssh/remote-os.ts";
import { windowCut } from "../src/ssh/remote-run.ts";
import { SSH_LIMITS, type SshChannel } from "../src/ssh/types.ts";
import { cleanEnv, ROOT, TAG, tmpHome } from "./helpers/env.ts";
import { poll } from "./helpers/poll.ts";
import { localChannels, type LocalChannels } from "./helpers/ssh-helper.ts";
import { fakeSsh, helperRuntime, sshCallEnv } from "./helpers/ssh.ts";
import { callsIn, fnNode } from "./helpers/fn-ast.ts";
import { nodesIn, shape } from "./helpers/ts-calls.ts";
import ts from "typescript";

cleanEnv();
const chans: LocalChannels[] = [];
const extra: import("bun").Subprocess[] = [];
// (Stage 10.3y) Registered before tmpHome's: bun runs a file's afterAll hooks in the order they were registered, and the
// processes this file started go (their ends awaited) before the folder they run in is removed.
afterAll(async () => {
  const procs = [...chans.flatMap((c) => c.procs), ...extra];
  for (const p of procs) try { p.kill(9); } catch {}
  for (const pid of pidsOf(`sleep 7[0-9]\\.${TAG}`)) try { process.kill(pid, "SIGKILL"); } catch {}
  await Promise.all(procs.map((p) => p.exited));
});
const tmp = tmpHome("piayn-ssh-helper-");
const BUN = "/usr/local/bin/bun";
const NODE = Bun.which("node") ?? undefined;
const RUNTIMES = [BUN, ...(NODE && /^\/[A-Za-z0-9/._+-]+$/.test(NODE) ? [NODE] : [])];
const HOSTILE = join(ROOT, "tests", "fixtures", "hostile-helper.ts");
/** (Stage 10.6f) this machine's OS adapter: what the helper it runs reads a start time and a group with (Linux or macOS) */
const HOST = hostAdapter();

/**
 * (Stage 4.7v) The bound of a test that starts `n` helpers (each run, fs or reap channel is a bun process loading the
 * bundle behind a login shell) and waits for their ends: under 3-4 full suites at once one start took over a second, so
 * bun's 5 s default timed out the watchdog (four helpers and a 0.8 s run; 4.7r: 5003 ms) and the reaper (4.7s).
 */
const helpers = (n: number) => 5_000 + n * 2_500;
/**
 * (Stage 10.3y) The processes whose cwd is `dir` or under it (a fake host's commands and helpers run in its remote home).
 * (Stage 10.6f) By lsof's cwd entries (this account's processes; Linux and macOS), `dir` as given and as its real path.
 */
const runningIn = (dir: string) => {
  const dirs = [...new Set([dir, realpathSync(dir)])];
  const pids: number[] = [];
  let pid = 0;
  for (const l of Bun.spawnSync(["lsof", "-w", "-n", "-P", "-d", "cwd", "-F", "pn"]).stdout.toString().split("\n")) {
    if (l[0] === "p") pid = Number(l.slice(1));
    else if (l[0] === "n" && dirs.some((d) => l.slice(1) === d || l.startsWith(`n${d}/`))) pids.push(pid);
  }
  return pids;
};
const pidsOf = (pattern: string) => Bun.spawnSync(["pgrep", "-xf", pattern]).stdout.toString().split("\n").filter(Boolean).map(Number);
const enc = (s: string) => new TextEncoder().encode(s);
const rejection = async (p: Promise<unknown>): Promise<any> => { try { await p; } catch (e) { return e; } throw new Error("expected a rejection"); };

/** A fake remote home with its own channels (motd: a login shell's junk before every command). */
function host(name: string, o: Parameters<typeof localChannels>[1] = {}) {
  const home = join(tmp, name);
  mkdirSync(home, { recursive: true });
  const c = localChannels(home, { motd: "Welcome to the fake host!\nLast login: never\n", ...o });
  chans.push(c);
  return { home, c };
}
const hostOf = (open: HelperOpen, runtime: string, bundle: HelperBundle): HelperHost => ({ open, family: "posix", runtime: helperRuntime(runtime), bundle, serverId: "srv-test", host: "h0123456789" });

let bundle: HelperBundle;
let main: { home: string; c: LocalChannels };
beforeAll(async () => {
  bundle = await buildRemoteHelper(true);
  main = host("remote");
  expect(await ensureHelper(hostOf(main.c.open, BUN, bundle))).toBe("installed");
});

// ---- the codec ------------------------------------------------------------------------------------------------------

describe("frames (src/ssh/frames.ts)", () => {
  test("round trip across any split; the type set of each direction; the cap refused at the header", () => {
    const bytes = new Uint8Array([...encodeFrame("p", '{"a":1}'), ...encodeFrame("i", new Uint8Array([0, 1, 2])), ...encodeFrame("I")]);
    for (let step = 1; step <= bytes.length; step++) {
      const d = new FrameDecoder(TO_HELPER);
      const got = [];
      for (let o = 0; o < bytes.length; o += step) got.push(...d.push(bytes.subarray(o, o + step)));
      expect(got.map((f) => [f.type, [...f.payload]])).toEqual([["p", [...enc('{"a":1}')]], ["i", [0, 1, 2]], ["I", []]]);
      expect(d.buffered).toBe(0);
    }
    expect(() => new FrameDecoder(FROM_HELPER).push(encodeFrame("p", "{}"))).toThrow(FrameError); // a server frame from the helper
    expect(() => new FrameDecoder(TO_HELPER).push(encodeFrame("o", "x"))).toThrow(FrameError);
    // a length over the cap fails on the 5 header bytes alone: nothing of the payload is ever buffered
    const head = new Uint8Array(5); head[0] = "o".charCodeAt(0); new DataView(head.buffer).setUint32(1, SSH_LIMITS.frameBytes + 1);
    let err: any;
    try { new FrameDecoder(FROM_HELPER).push(head); } catch (e) { err = e; }
    expect([err?.code, SSH_LIMITS.frameBytes]).toEqual(["too_large", 16 * 1024 * 1024]);
    expect(() => encodeFrame("o", new Uint8Array(11), 10)).toThrow(/over the 10 cap/);
    expect(new FrameDecoder(FROM_HELPER, 10).push(encodeFrame("o", new Uint8Array(10))).length).toBe(1);
  });

  test("the sync line: what comes before it is dropped (at most syncBytes), it must start a line", () => {
    const n = "0123456789abcdef0123456789abcdef";
    const s = new SyncStripper(n);
    expect(s.push(enc("motd line\nlast login"))).toBeUndefined();
    expect(new TextDecoder().decode(s.push(enc(`\npiayn-sync ${n}\nafter`))!)).toBe("after");
    expect(new TextDecoder().decode(s.push(enc("more"))!)).toBe("more");
    expect(new SyncStripper(n).push(enc(`xpiayn-sync ${n}\n`))).toBeUndefined(); // not at a line's start
    expect(new SyncStripper(n).push(enc(`piayn-sync ${"f".repeat(32)}\n`))).toBeUndefined(); // another nonce
    expect(() => new SyncStripper(n).push(new Uint8Array(SSH_LIMITS.syncBytes + 64).fill(120))).toThrow(/no sync line/);
    expect(() => new SyncStripper(n, 10).push(enc(`${"j".repeat(20)}\npiayn-sync ${n}\n`))).toThrow(/before the sync line/);
  });
});

// ---- templates, probe, install --------------------------------------------------------------------------------------

describe("remote command strings and the probe (§6.2)", () => {
  test("the helper's command per shell family: a checked runtime, the hex token, a mode; nothing else", () => {
    // (Stage 7.3e, D383: bun's argument that loads no .env; tests/ssh-helper-env.test.ts has the rest)
    const bun = (path: string) => ({ path, kind: "bun" as const, version: "1.4.3" }), node = (path: string) => ({ path, kind: "node" as const, version: "22.11.0" });
    expect(helperCommand("posix", bun(BUN), "0123456789ab", "fs")).toBe(`/bin/sh -c 'exec "${BUN}" --no-env-file .cache/piayn/helper/0123456789ab.mjs fs'`);
    expect(helperCommand("cmd", node("C:\\Program Files\\nodejs\\node.exe"), "0123456789ab", "run")).toBe('"C:\\Program Files\\nodejs\\node.exe" .cache/piayn/helper/0123456789ab.mjs run');
    expect(helperCommand("powershell", bun("C:\\bun\\bun.exe"), "0123456789ab", "env")).toBe("& 'C:\\bun\\bun.exe' --no-env-file .cache/piayn/helper/0123456789ab.mjs env");
    for (const rt of ["/a b/node", "/a'b/node", "/a$(x)/node", "node", "C:\\node.exe"]) expect(() => helperCommand("posix", node(rt), "0123456789ab", "fs")).toThrow();
    for (const rt of ["C:\\a&b.exe", "C:\\a%x%.exe", "C:\\a'b.exe", "/usr/bin/node"]) expect([rt, checkRuntime("cmd", rt)]).toEqual([rt, false]);
    expect(() => helperCommand("posix", bun(BUN), "0123456789aB", "fs")).toThrow();
    expect(() => helperCommand("posix", bun(BUN), "0123456789ab", "env-dump" as any)).toThrow();
    expect(() => helperCommand("posix", bun(BUN), "0123456789ab", "shell" as any)).toThrow();
    // (Stage 11.3f, D571) no umask: the helper's folder is made 700 (piayn's cache folder not writable by others) before the bundle is written
    // (Stage 11.4q, AU3 #12: then the older bundles no one uses go — tests/remote-cache-tidy.test.ts runs it)
    const install = installCommand("0123456789ab", "deadbeef");
    expect(install).toStartWith("/bin/sh -c 'mkdir -p .cache/piayn/helper && chmod go-w .cache/piayn && chmod 700 .cache/piayn/helper && cat > .cache/piayn/helper/.deadbeef.tmp && chmod 600 .cache/piayn/helper/.deadbeef.tmp && mv -f .cache/piayn/helper/.deadbeef.tmp .cache/piayn/helper/0123456789ab.mjs && { (");
    expect([install.endsWith("; }'"), install.split("'").length]).toEqual([true, 3]);
    expect(() => installCommand("0123456789ab", "../x")).toThrow();
  });

  test("the family probe's answers (sh, cmd, PowerShell, csh's error)", () => {
    expect(FAMILY_PROBE).toBe('echo piayn-probe "$SHELL" "%COMSPEC%" "$PSVersionTable"');
    expect(parseFamily("motd\npiayn-probe /bin/bash %COMSPEC% \n")).toBe("posix");
    expect(parseFamily('piayn-probe "$SHELL" "C:\\Windows\\system32\\cmd.exe" "$PSVersionTable"\r\n')).toBe("cmd");
    expect(parseFamily("piayn-probe\r\n\r\n%COMSPEC%\r\nSystem.Management.Automation.PSVersionHashTable\r\n")).toBe("powershell");
    expect(parseFamily("PSVersionTable: Undefined variable.\n")).toBe("posix");
  });

  test("the probe script: one single-quoted sh -c, the nonce and a named runtime only; refuses anything else", () => {
    const n = newNonce();
    for (const cmd of [probeCommand(n), probeCommand(n, BUN)]) {
      expect(cmd.startsWith("/bin/sh -c '") && cmd.endsWith("'")).toBe(true);
      expect(cmd.slice(12, -1).includes("'")).toBe(false);
      expect(cmd).toContain(`echo piayn-sync ${n}`);
    }
    expect(probeCommand(n, BUN)).toContain(`for c in ${BUN}; do`);
    expect(probeCommand(n, BUN)).not.toContain("command -v node");
    expect(() => probeCommand(n, "/x;rm -rf ~")).toThrow();
    expect(() => probeCommand("not hex")).toThrow();
  });

  test("the probe's parser and the platform: OS, home, the runtime by version (SSH_MIN_VERSIONS), the reasons", () => {
    const n = "00112233445566778899aabbccddeeff";
    const out = (lines: string[]) => `motd\nrt=/evil/bun 9.9.9\npiayn-sync ${n}\n${lines.join("\n")}\n`;
    const base = ["os=Linux", "arch=x86_64", "machine=abc123", "home=/home/u", "shell=/bin/zsh", "bash=/bin/bash", "git=/usr/bin/git"];
    const info = parseProbe(out([...base, "rt=/usr/bin/node v18.19.0", "rt=/home/u/.bun/bin/bun 1.4.3", "rt=/home/u/.bun/bin/bun 1.4.3", "rt=/a b/node v24.0.0", "rt=/usr/bin/python3 3.12", "rt=/opt/node junk"]), n);
    expect(info).toEqual({ os: "Linux", arch: "x86_64", home: "/home/u", loginShell: "/bin/zsh", machineId: "abc123", bash: "/bin/bash", git: "/usr/bin/git",
      runtimes: [{ kind: "node", path: "/usr/bin/node", version: "18.19.0" }, { kind: "bun", path: "/home/u/.bun/bin/bun", version: "1.4.3" }], found: [] });
    expect(platformOf(info, "posix")).toEqual({ ok: true, platform: { os: "linux", arch: "x86_64", flavor: "posix", home: "/home/u", family: "posix", shell: "bash", runtime: { kind: "bun", path: "/home/u/.bun/bin/bun", version: "1.4.3" } } });
    expect(platformOf(info, "posix", "/usr/bin/node")).toEqual({ ok: false, reason: "runtime_too_old", params: { runtime: "node 18.19.0", min: "node 20.0" } });
    expect(platformOf(info, "posix", "/opt/missing/node")).toEqual({ ok: false, reason: "runtime_missing" });
    const mac = parseProbe(out(["os=Darwin", "arch=arm64", "home=/Users/u", "rt=/opt/homebrew/bin/node v22.1.0"]), n);
    expect(platformOf(mac, "posix")).toMatchObject({ ok: true, platform: { os: "darwin", shell: "sh", runtime: { kind: "node", version: "22.1.0" } } });
    expect(platformOf(parseProbe(out(["os=FreeBSD", "home=/home/u", "rt=/usr/local/bin/node v22.0.0"]), n), "posix")).toEqual({ ok: false, reason: "os_unsupported", params: { os: "FreeBSD" } });
    expect(platformOf(parseProbe(out(["os=Linux", "home=/home/u", "rt=/usr/bin/bun 1.0.30"]), n), "posix")).toEqual({ ok: false, reason: "runtime_too_old", params: { runtime: "bun 1.0.30", min: "bun 1.2" } });
    // (Stage 7.4b, D384) bun 1.1 cannot load the helper (its node:fs/promises has no statfs: 1.1.0 to 1.1.45, the last):
    // refused by name at the probe; the first 1.2 runs it
    expect(platformOf(parseProbe(out(["os=Linux", "home=/home/u", "rt=/usr/bin/bun 1.1.45"]), n), "posix")).toEqual({ ok: false, reason: "runtime_too_old", params: { runtime: "bun 1.1.45", min: "bun 1.2" } });
    expect(platformOf(parseProbe(out(["os=Linux", "home=/home/u", "rt=/usr/bin/bun 1.1.45", "rt=/opt/bun 1.2.0"]), n), "posix")).toMatchObject({ ok: true, platform: { runtime: { kind: "bun", path: "/opt/bun", version: "1.2.0" } } });
    expect(platformOf(parseProbe(out(["os=Linux", "home=/home/u"]), n), "posix")).toEqual({ ok: false, reason: "runtime_missing" });
    expect(() => parseProbe("os=Linux\n", n)).toThrow(HelperError);
    expect(() => parseProbe(new Uint8Array(SSH_LIMITS.probeBytes + 1), n)).toThrow(/over its cap/);
  });

  test("the probe on a host (after its login junk): this machine's OS (uname) with the remote home and a runtime", async () => {
    const n = newNonce();
    const uname = Bun.spawnSync(["uname", "-s"]).stdout.toString().trim(); // (Stage 10.6f: Linux or Darwin)
    for (const named of [undefined, BUN]) {
      const ch = await main.c.open({ command: probeCommand(n, named), kind: "short" });
      const { bytes, code } = await readChannel(ch, SSH_LIMITS.probeBytes, 20_000);
      expect(code).toBe(0);
      const info = parseProbe(bytes, n);
      expect([info.os, info.home, info.loginShell, info.runtimes.some((r) => r.path === BUN)]).toEqual([uname, main.home, "/bin/sh", true]);
      const p = platformOf(info, "posix", named);
      expect(p.ok && p.platform.os === uname.toLowerCase() && p.platform.runtime.version >= "1.2").toBe(true);
    }
  });

  test("the bundle is one node ESM file named by its hash; the server's is pinned (one build per process); install, then present, then a damaged file is replaced", async () => {
    expect(bundle.sha12).toBe(bundle.sha256.slice(0, 12));
    expect(bundle.path).toBe(`.cache/piayn/helper/${bundle.sha12}.mjs`);
    expect(new Bun.CryptoHasher("sha256").update(bundle.bytes).digest("hex")).toBe(bundle.sha256);
    const [a, b] = await Promise.all([remoteHelperBundle(), remoteHelperBundle()]);
    expect(a).toBe(b);
    expect(a.sha256).not.toBe(bundle.sha256); // the test build keeps its hooks; the production one drops them
    const h = hostOf(main.c.open, BUN, bundle);
    expect(await ensureHelper(h)).toBe("present");
    const file = join(main.home, bundle.path);
    expect([statSync(file).mode & 0o777, statSync(join(main.home, ".cache/piayn/helper")).mode & 0o777]).toEqual([0o600, 0o700]);
    const other = host("install");
    const h2 = hostOf(other.c.open, BUN, bundle);
    expect(await installedHash(h2)).toBeUndefined();
    expect(await ensureHelper(h2)).toBe("installed");
    writeFileSync(join(other.home, bundle.path), "garbage");
    expect(await installedHash(h2)).toBeUndefined();
    expect(await ensureHelper(h2)).toBe("installed");
    expect(readFileSync(join(other.home, bundle.path)).equals(Buffer.from(bundle.bytes))).toBe(true);
  });

  test("the server's bundle is pinned when the server starts (Stage 3.9j, D172): whatever the switch, before the transport, never built again", () => {
    // a project at the piayn checkout (piayn developed in piayn) changes no byte a host runs before a restart
    // (moved here from tests/ssh-guard.test.ts, gone with the SSH guard in Stage 6.6c, D358)
    // (Stage 11.7b, D585: registerSshRoutes' calls in order, as the parser reads them; the pin run)
    const calls = callsIn(fnNode("src/features/ssh.ts", "registerSshRoutes"));
    const bundle = calls.indexOf("remoteHelperBundle"), transport = calls.indexOf("createSshTransport");
    expect([bundle >= 0, transport > bundle, calls[bundle - 1]]).toEqual([true, true, "remoteHelperBundle().catch"]);
    // never built again: every call answers the one promise, and nothing in helper-client.ts sets the pin but its ??=
    expect(remoteHelperBundle()).toBe(remoteHelperBundle());
    const sets = nodesIn("src/ssh/helper-client.ts", ts.isBinaryExpression).filter((b) => shape(b.left) === "pinned" && ts.isAssignmentOperator(b.operatorToken.kind));
    expect(sets.map((b) => ts.tokenToString(b.operatorToken.kind))).toEqual(["??="]);
  });
});

// ---- fs mode --------------------------------------------------------------------------------------------------------

describe("fs mode (§6.3, §6.4)", () => {
  const ws = () => join(main.home, "work", "proj");
  beforeAll(() => {
    const r = ws();
    mkdirSync(join(r, "sub", "deep"), { recursive: true });
    mkdirSync(join(main.home, "work", ".git"), { recursive: true }); // a repository ABOVE the root
    mkdirSync(join(main.home, "outside"), { recursive: true });
    writeFileSync(join(main.home, "outside", "secret.txt"), "secret");
    writeFileSync(join(r, "a.txt"), "hello");
    writeFileSync(join(r, "AGENTS.md"), "root rules");
    writeFileSync(join(r, "sub", "CLAUDE.md"), "sub rules");
    symlinkSync(join(main.home, "outside"), join(r, "link-out"));
    symlinkSync(join(r, "nowhere"), join(r, "dangling"));
    Bun.spawnSync(["mkfifo", join(r, "fifo")]);
    mkdirSync(join(r, ".pi", "prompts"), { recursive: true });
    writeFileSync(join(r, ".pi", "prompts", "hello.md"), "---\ndescription: hi\n---\nbody");
    writeFileSync(join(r, ".pi", "prompts", "bad name.md"), "x");
    mkdirSync(join(r, ".pi", "skills", "s1"), { recursive: true });
    writeFileSync(join(r, ".pi", "skills", "s1", "SKILL.md"), "---\ndescription: d\n---\n");
    mkdirSync(join(r, ".agents", "skills"), { recursive: true });
    writeFileSync(join(r, ".agents", "skills", "top.md"), "---\ndescription: t\n---\n");
    mkdirSync(join(r, "node_modules", "x"), { recursive: true });
    writeFileSync(join(r, "node_modules", "x", "i.js"), "");
    mkdirSync(join(r, ".git", "worktrees", "w1"), { recursive: true });
    writeFileSync(join(r, ".git", "HEAD"), "ref: refs/heads/main\n");
    writeFileSync(join(r, ".git", "worktrees", "w1", "HEAD"), "0123456789abcdef0123456789abcdef01234567\n");
    mkdirSync(join(r, ".piayn", "worktrees", "w1"), { recursive: true });
    writeFileSync(join(r, ".piayn", "worktrees", "w1", ".git"), "gitdir: ../../../.git/worktrees/w1\n");
    mkdirSync(join(r, ".piayn", "worktrees", "w2"), { recursive: true });
    writeFileSync(join(r, ".piayn", "worktrees", "w2", ".git"), `gitdir: ${join(main.home, "outside")}\n`);
    writeFileSync(join(main.home, "outside", "HEAD"), "ref: refs/heads/leak\n");
  });

  for (const rt of RUNTIMES) {
    test(`operations, confinement inside the helper, relative paths against c (${rt.includes("bun") ? "bun" : "node"})`, async () => {
      const r = ws();
      const h = hostOf(main.c.open, rt, bundle);
      for (const f of ["new.txt", "moved.txt"]) rmSync(join(r, "sub", f), { force: true }); // (each runtime's test starts clean)
      const fs = remoteFsPool(remoteFsSpawn(h, r), r);
      try {
        expect(await fs.call("writeFile", ["new.txt", "made"], [join(r, "sub")])).toEqual({ ok: true });
        expect(await fs.call("readTextFile", [join(r, "sub", "new.txt")])).toEqual({ ok: true, value: "made" });
        expect(await fs.call("readTextFile", ["new.txt"], [join(r, "gone"), "sub", r])).toEqual({ ok: true, value: "made" }); // the first existing folder of c
        expect(await fs.call("readBinaryFile", ["a.txt"])).toEqual({ ok: true, value: { __b64: Buffer.from("hello").toString("base64") } });
        expect(await fs.call("exists", ["a.txt"])).toEqual({ ok: true, value: true });
        expect((await fs.call("listDir", ["sub"])).value.map((e: any) => e.name).sort()).toEqual(["CLAUDE.md", "deep", "new.txt"]);
        expect(await fs.call("renameFile", ["sub/new.txt", "sub/moved.txt"])).toEqual({ ok: true });
        expect(await fs.call("createNewFile", ["sub/moved.txt", new Uint8Array([1])])).toMatchObject({ ok: false, error: { code: "already_exists" } });
        expect(await fs.call("canonicalPath", ["sub/../a.txt"])).toEqual({ ok: true, value: join(r, "a.txt") });
        // (Stage 12.6k) fileInfos: each path confined as fileInfo's (one outside the root or not there: null), the strict check passes it
        const infos = await fs.call("fileInfos", [["a.txt", join(r, "sub"), "missing", "link-out/secret.txt", "/etc/passwd"]]);
        expect([infos.ok, infos.value.map((v: any) => v && [v.path, v.kind])]).toEqual([true, [[join(r, "a.txt"), "file"], [join(r, "sub"), "directory"], null, null, null]]);
        expect((await fs.call("fileInfos", ["a.txt"])).error?.code).toBe("invalid");
        for (const p of ["../../outside/secret.txt", join(main.home, "outside", "secret.txt"), "link-out/secret.txt", "dangling", "~/x", "/etc/passwd"]) {
          const got = await fs.call("readTextFile", [p]);
          expect([p, got.ok, got.error?.code, String(got.error?.message).startsWith("path outside the project")]).toEqual([p, false, "permission_denied", true]);
        }
        expect(await fs.call("renameFile", ["a.txt", "link-out/stolen.txt"])).toMatchObject({ ok: false, error: { code: "permission_denied" } });
        expect(existsSync(join(main.home, "outside", "stolen.txt"))).toBe(false);
        expect(await fs.call("readTextFile", ["fifo"])).toMatchObject({ ok: false, error: { code: "invalid" } }); // fs-ops' guard, as locally
        const lease = await fs.openReader("a.txt", null);
        expect(lease.ok).toBe(true);
        if (lease.ok) {
          expect(await lease.lease.call("r.read", [lease.lease.handle, 1, 3])).toEqual({ ok: true, value: { __b64: Buffer.from("ell").toString("base64") } });
          await lease.lease.close();
        }
        expect(await fs.call("nope", [])).toEqual({ ok: false, error: { code: "not_supported", message: "unsupported nope" } });
        expect(await fs.call("__sleep", [1])).toMatchObject({ ok: false, error: { code: "unknown" } }); // the strict check knows no test hook
      } finally { fs.stop(); }
    });
  }

  test("the batch methods: confine, kind, repoAbove, readCapped, scanContext, scanCommands, walk, head", async () => {
    const r = ws();
    const fs = remoteFsPool(remoteFsSpawn(hostOf(main.c.open, BUN, bundle), r), r);
    try {
      expect(await fs.call("confine", [{ path: "deep" }], [join(r, "sub")])).toEqual({ ok: true, value: join(r, "sub", "deep") });
      expect(await fs.call("confine", [{ path: "link-out/x" }])).toMatchObject({ ok: false, error: { code: "permission_denied" } });
      const kinds = await Promise.all(["a.txt", "sub", "link-out", "missing"].map((p) => fs.call("kind", [{ path: join(r, p) }])));
      expect(kinds.map((k) => k.value)).toEqual(["file", "dir", "link", "missing"]);
      expect((await fs.call("kind", [{ path: join(r, "link-out"), follow: true }])).value).toBe("dir");
      expect((await fs.call("kind", [{ path: "relative" }])).value).toBe("missing");
      // (Stage 10.8a) a helper's start check of a path, inside the root or not (a marked project's look from its host's
      // own helper): the root itself and a real folder outside it ok, gone, a link and a file not the folder
      const states = await Promise.all([r, realpathSync(join(main.home, "outside")), join(r, "missing"), join(r, "link-out"), join(r, "a.txt"), "relative"].map((p) => fs.call("rootState", [{ path: p }])));
      expect(states.map((s) => s.value)).toEqual(["ok", "ok", "project_missing", "project_replaced", "project_replaced", "project_missing"]);
      expect(await fs.call("repoAbove", [{}])).toEqual({ ok: true, value: true });
      const cap = await fs.call("readCapped", [{ path: "a.txt", max: 3 }]);
      expect([cap.value.bytes, cap.value.size, cap.value.truncated]).toEqual([{ __b64: Buffer.from("hel").toString("base64") }, 5, true]);
      expect(await fs.call("readCapped", [{ path: "link-out/secret.txt", max: 10 }])).toMatchObject({ ok: false, error: { code: "permission_denied" } });
      expect(await fs.call("readCapped", [{ path: "fifo", max: 10 }])).toMatchObject({ ok: false, error: { code: "invalid" } });
      expect(await fs.call("readCapped", [{ path: "a.txt", max: 11 * 1024 * 1024 }])).toMatchObject({ ok: false, error: { code: "invalid" } });
      const ctx = await fs.call("scanContext", [{ cwd: join(r, "sub", "deep"), names: ["AGENTS.md", "CLAUDE.md", "../x"] }]);
      expect(ctx.value.map((f: any) => f.path)).toEqual([join(r, "AGENTS.md"), join(r, "sub", "CLAUDE.md")]);
      const cmds = await fs.call("scanCommands", [{ cwd: join(r, "sub") }]);
      expect([cmds.value.prompts.map((f: any) => f.path), cmds.value.skills.map((f: any) => [f.path, f.top])]).toEqual([
        [join(r, ".pi", "prompts", "hello.md")],
        [[join(r, ".pi", "skills", "s1", "SKILL.md"), false], [join(r, ".agents", "skills", "top.md"), true]],
      ]);
      expect(cmds.value.home).toBeUndefined();
      // (Stage 11.1b, D558) home: the account's ~/.agents/skills too (confined to its real path: a link out is left out),
      // read with readCapped home (a project file, a link out and a relative path refused there)
      const hs = join(main.home, ".agents", "skills");
      mkdirSync(join(hs, "mine"), { recursive: true });
      writeFileSync(join(hs, "mine", "SKILL.md"), "---\ndescription: mine\n---\nMINE");
      symlinkSync(join(main.home, "outside"), join(hs, "out"));
      writeFileSync(join(main.home, "outside", "SKILL.md"), "---\ndescription: out\n---\nOUT");
      try {
        const withHome = await fs.call("scanCommands", [{ cwd: join(r, "sub"), home: true }]);
        expect(withHome.value.skills).toEqual(cmds.value.skills);
        expect(withHome.value.home.map((f: any) => [f.path, f.real])).toEqual([[join(hs, "mine", "SKILL.md"), join(realpathSync(hs), "mine", "SKILL.md")]]);
        const got = await fs.call("readCapped", [{ path: withHome.value.home[0].real, max: 100, home: true }]);
        expect(Buffer.from(got.value.bytes.__b64, "base64").toString()).toContain("MINE");
        for (const p of [join(r, "a.txt"), join(hs, "out", "SKILL.md"), "mine/SKILL.md"]) {
          expect([p, (await fs.call("readCapped", [{ path: p, max: 100, home: true }])).error?.code]).toEqual([p, "permission_denied"]);
        }
        expect(await fs.call("readCapped", [{ path: join(hs, "mine", "SKILL.md"), max: 100 }])).toMatchObject({ ok: false, error: { code: "permission_denied" } });
      } finally { rmSync(join(main.home, ".agents"), { recursive: true, force: true }); rmSync(join(main.home, "outside", "SKILL.md"), { force: true }); }
      const walked = await fs.call("walk", [{ max: 100 }]);
      expect(walked.value.files).toEqual(expect.arrayContaining(["a.txt", "AGENTS.md", "sub/CLAUDE.md", "fifo", "link-out", "dangling"]));
      expect(walked.value.files.some((f: string) => f.startsWith("node_modules/") || f.startsWith(".pi/") || f.startsWith(".git/"))).toBe(false);
      expect((await fs.call("walk", [{ max: 2 }])).value).toMatchObject({ truncated: true });
      expect(await fs.call("head", [{}])).toEqual({ ok: true, value: { text: "ref: refs/heads/main\n" } });
      expect(await fs.call("head", [{}], [join(r, ".piayn", "worktrees", "w1")])).toEqual({ ok: true, value: { text: "0123456789abcdef0123456789abcdef01234567\n" } });
      expect(await fs.call("head", [{}], [join(r, ".piayn", "worktrees", "w2")])).toEqual({ ok: true, value: { text: null } }); // its gitdir points outside
    } finally { fs.stop(); }
  });

  test("a root that is gone or not its own real path: {ready: false} fails the start at once with its reason", async () => {
    const h = hostOf(main.c.open, BUN, bundle);
    symlinkSync(ws(), join(main.home, "work", "proj-link"));
    for (const [root, reason] of [[join(main.home, "work", "gone"), "project_missing"], [join(main.home, "work", "proj-link"), "project_replaced"], [join(ws(), "a.txt"), "project_replaced"]] as const) {
      const fs = remoteFsPool(remoteFsSpawn(h, root), root);
      const t0 = Date.now();
      expect([root, (await fs.call("exists", ["x"])).error?.code]).toEqual([root, reason]);
      expect(Date.now() - t0).toBeLessThan(SSH_LIMITS.fsHelpers.readyMs / 2);
      fs.stop();
    }
  });

  test("the idle exit without input, and the pings that prevent it", async () => {
    const spawn = fsHelperSpawn(main.c.open, helperCommand("posix", helperRuntime(BUN), bundle.sha12, "fs"), ws(), { idleMs: 300 });
    const quiet = await spawn();
    const pinged = await spawn();
    const ping = setInterval(() => pinged.stdin.write(`${JSON.stringify({ m: "ping" })}\n`), 50);
    try {
      const t0 = Date.now();
      await quiet.exited;
      expect(Date.now() - t0).toBeGreaterThanOrEqual(250);
      await Bun.sleep(400);
      let done = false;
      pinged.exited.then(() => { done = true; });
      await Bun.sleep(10);
      expect(done).toBe(false);
    } finally { clearInterval(ping); pinged.kill(); }
  });
});

// ---- run mode -------------------------------------------------------------------------------------------------------

describe("run mode (§6.5)", () => {
  const root = () => join(main.home, "work", "proj");
  const run = (argv: string[], opts: Parameters<typeof remoteRun>[3] = {}, rt = BUN) => remoteRun(hostOf(main.c.open, rt, bundle), root(), argv, opts);

  for (const rt of RUNTIMES) {
    test(`RunResult as run() gives it: code, output, cwd, stdin and its end, a missing command (${rt.includes("bun") ? "bun" : "node"})`, async () => {
      expect(await run(["sh", "-c", "pwd; echo err >&2; exit 3"], { cwd: "sub" }, rt)).toEqual({ code: 3, stdout: `${join(root(), "sub")}\n`, stderr: "err\n", truncated: false, timedOut: false });
      expect((await run(["pwd"], { cwds: [join(root(), "gone"), join(root(), "sub", "deep"), root()] }, rt)).stdout).toBe(`${join(root(), "sub", "deep")}\n`);
      expect((await run(["pwd"], {}, rt)).stdout).toBe(`${root()}\n`);
      // the I frame is the command's EOF (git check-ignore --stdin needs it, review I7)
      const wc = await run(["wc", "-c"], { stdin: "twelve bytes" }, rt);
      expect([wc.code, wc.stdout.trim()]).toEqual([0, "12"]); // (macOS' wc pads the count)
      expect((await run(["sh", "-c", 'printf "%s" "$FOO"'], { env: { FOO: "bar" } }, rt)).stdout).toBe("bar");
      expect(await run(["no-such-command-piayn"], {}, rt)).toEqual({ code: 127, stdout: "", stderr: "piayn: no-such-command-piayn: command not found\n", truncated: false, timedOut: false });
    expect(await run(["no-such-command-piayn"], { maxBytes: 5 }, rt)).toEqual({ code: 127, stdout: "", stderr: "piayn", truncated: true, timedOut: false }); // its message within the caps too
      const bad = await rejection(run(["pwd"], { cwd: "link-out" }, rt));
      expect([bad.code, bad.message]).toEqual(["bad_cwd", "not a folder in the project: link-out"]);
    }, helpers(9));
  }

  // (Stage 6.9r, D373) a program named without a folder is looked up in PATH's absolute entries only: an empty entry,
  // "." or a relative one would be the project's folder (the spawn's cwd), and a repository's own `git` would run as the
  // server's git (node takes all three, bun the last two — both did before)
  for (const rt of RUNTIMES) {
    test(`(Stage 6.9r) the project's own git never runs for a bare "git": PATH's absolute entries only (${rt.includes("bun") ? "bun" : "node"})`, async () => {
      const planted = join(main.home, "work", `planted-${rt.includes("bun") ? "bun" : "node"}`);
      mkdirSync(join(planted, "bin"), { recursive: true });
      for (const f of [join(planted, "git"), join(planted, "bin", "git"), join(planted, "only-here")]) {
        writeFileSync(f, "#!/bin/sh\necho planted\n");
        chmodSync(f, 0o755);
      }
      const gitDir = dirname(Bun.which("git")!);
      const h = hostOf(main.c.open, rt, bundle);
      for (const PATH of [`:${gitDir}`, `.:${gitDir}`, `bin:${gitDir}`, `${gitDir}:`]) {
        const r = await remoteRun(h, planted, ["git", "--version"], { env: { PATH } });
        expect([PATH, r.code, r.stdout.startsWith("git version ")]).toEqual([PATH, 0, true]);
      }
      // found nowhere but in the folder: not started, as a name PATH does not have
      expect(await remoteRun(h, planted, ["only-here"], { env: { PATH: `.:bin::${gitDir}` } })).toEqual({ code: 127, stdout: "", stderr: "piayn: only-here: command not found\n", truncated: false, timedOut: false });
      // the runtime starts the file found, not the name again (the folder's own sh would answer "planted"), and the
      // command still sees the name as its argv[0] (a shell's $0 without words after the script)
      const shDir = dirname(Bun.which("sh")!);
      writeFileSync(join(planted, "sh"), "#!/bin/sh\necho planted\n");
      chmodSync(join(planted, "sh"), 0o755);
      expect((await remoteRun(h, planted, ["sh", "-c", 'printf "%s" "$0"'], { env: { PATH: `.:${shDir}` } })).stdout).toBe("sh");
      // a file PATH has that this account may not execute: refused as before (126), not passed over for "not found"
      mkdirSync(join(planted, "noexec"), { recursive: true });
      writeFileSync(join(planted, "noexec", "nox"), "#!/bin/sh\n");
      chmodSync(join(planted, "noexec", "nox"), 0o644);
      expect((await remoteRun(h, planted, ["nox"], { env: { PATH: join(planted, "noexec") } })).code).toBe(126);
      // a name with a folder is the caller's own choice, as before
      expect((await remoteRun(h, planted, ["./only-here"], { env: { PATH: gitDir } })).stdout).toBe("planted\n");
    }, helpers(6));
  }

  test("refusals before anything runs: argv as run() checks it, stdoutTo, a project root that is gone", async () => {
    for (const argv of [[], [""], ["-c"], ["a\0b"]]) expect(String((await rejection(run(argv)))?.message)).toBe("invalid argv");
    expect(String((await rejection(run(["true"], { env: { "A-B": "x" } })))?.message)).toBe("invalid environment variable: A-B");
    expect((await rejection(run(["true"], { stdoutTo: join(tmp, "x") })))?.code).toBe("remote_unsupported");
    const gone = await rejection(remoteRun(hostOf(main.c.open, BUN, bundle), join(main.home, "work", "gone"), ["true"]));
    expect(gone.code).toBe("project_missing");
  });

  test("caps: the first maxBytes of each stream (truncated), keepTail's last maxBytes; the timeout kills with code null", async () => {
    const r = await run(["sh", "-c", "yes | head -c 300000; yes e | head -c 300000 >&2"], { maxBytes: 7 });
    expect(r).toEqual({ code: 0, stdout: "y\ny\ny\ny", stderr: "e\ne\ne\ne", truncated: true, timedOut: false });
    const t = await run(["sh", "-c", "seq 1 100000; echo tail-end"], { maxBytes: 9, keepTail: true });
    expect([t.stdout, t.truncated]).toEqual(["tail-end\n", true]);
    expect(await run(["sh", "-c", "echo small"], { maxBytes: 100, keepTail: true })).toMatchObject({ stdout: "small\n", truncated: false });
    // (killed by the timeout: code null and timedOut; the sleep's own end would be code 0. Stage 4.7v: no wall-clock bound
    // here, the helper's own start under load took most of the old 3 s)
    expect(await run(["sleep", "5"], { timeoutMs: 300 })).toEqual({ code: null, stdout: "", stderr: "", truncated: false, timedOut: true });
  }, helpers(4));

  test("the window (the bash tool's): only the tail crosses, every skipped byte and line counted, the exact tail kept", async () => {
    const h = hostOf(main.c.open, BUN, bundle);
    const lines = 2000;
    const window = { maxBytes: 200, maxLines: 5, minIntervalMs: 0 };
    let bytes = 0, newlines = 0, frames = 0, skips = 0, tail = "";
    const params = runParams(root(), ["sh", "-c", `seq 0 ${lines - 1} | sed 's/^/line-/'`], { timeoutMs: 20_000 }, { serverId: "srv-test", host: "h0123456789", window });
    const ch = await h.open({ command: helperCommand("posix", helperRuntime(BUN), bundle.sha12, "run"), kind: "long" });
    const exit = await runStream(ch, params, {
      onOutput: (_s, b, skipped) => {
        frames++;
        const text = new TextDecoder().decode(b);
        if (skipped) {
          skips++;
          bytes += skipped.bytes; newlines += skipped.newlines;
          expect(b.length > window.maxBytes || text.split("\n").length - 1 > window.maxLines).toBe(true); // more than the window follows a skip
          tail = "";
        }
        bytes += b.length; newlines += text.split("\n").length - 1; tail += text;
      },
    });
    const expected = Array.from({ length: lines }, (_, i) => `line-${i}\n`);
    expect([exit.code, bytes, newlines, tail.endsWith(expected.slice(-window.maxLines).join(""))]).toEqual([0, expected.join("").length, lines, true]);
    expect(skips).toBeGreaterThan(0);
    // windowCut: the shortest suffix still more than the window, on a character
    expect(windowCut("abcdef", 3, 100)).toBe(2);
    expect(windowCut("a\nb\nc\nd\n", 100, 2)).toBe(3);
    expect(windowCut("ab", 3, 100)).toBe(0);
    expect(windowCut("x한글", 4, 100)).toBe(1); // "한글" is 6 bytes: cut before 한, not inside it
    expect(windowCut("x😀😀", 5, 100)).toBe(1);
  }, helpers(1));

  test("the end: after the command exits, what it left in its group (`cmd &`) is killed within the exit grace", async () => {
    const r = await run(["sh", "-c", `sleep 71.${TAG} & sleep 72.${TAG} >/dev/null 2>&1 & echo started`], { timeoutMs: 20_000 });
    // not the 20 s timeout (the backgrounded sleep holding stdout would end there: code null, timedOut; Stage 4.7v: said
    // by the result, not by a wall-clock bound that the helper's start under load nearly filled)
    expect([r.code, r.stdout, r.timedOut]).toEqual([0, "started\n", false]);
    await poll("the group's end", () => pidsOf(`sleep 7[12]\\.${TAG}`).length === 0, { ms: 5000 });
  }, helpers(1));

  test("the watchdog: a client gone (its stdin ends) or a heartbeat lost kills the command; heartbeats keep it", async () => {
    const h = hostOf(main.c.open, BUN, bundle);
    const open = () => h.open({ command: helperCommand("posix", helperRuntime(BUN), bundle.sha12, "run"), kind: "long" });
    const ch = await open();
    const running = runStream(ch, runParams(root(), ["sleep", `73.${TAG}`], { timeoutMs: 60_000 }, { serverId: "srv-test", host: "h0123456789" }));
    await poll("the command", () => pidsOf(`sleep 73\\.${TAG}`).length === 1, { ms: 5000 });
    ch.kill();
    expect((await rejection(running)).code).toBe("ssh_helper_failed");
    await poll("the watchdog", () => pidsOf(`sleep 73\\.${TAG}`).length === 0, { ms: 5000 });
    // no frame for the helper's idle time (a test build shortens it): the heartbeat is lost
    const lost = await runStream(await open(), { ...runParams(root(), ["sleep", `74.${TAG}`], { timeoutMs: 60_000 }, { serverId: "srv-test", host: "h0123456789" }), __idleMs: 300 } as any);
    expect([lost.code, lost.signal, lost.timedOut]).toEqual([null, "SIGKILL", false]);
    expect(pidsOf(`sleep 74\\.${TAG}`).length).toBe(0);
    const kept = await runStream(await open(), { ...runParams(root(), ["sleep", "0.8"], { timeoutMs: 60_000 }, { serverId: "srv-test", host: "h0123456789" }), __idleMs: 300 } as any, { heartbeatMs: 100 });
    expect([kept.code, kept.signal]).toEqual([0, null]);
    // an abort sends k
    const ac = new AbortController();
    const aborted = remoteRun(h, root(), ["sleep", `75.${TAG}`], { timeoutMs: 60_000, signal: ac.signal });
    await poll("the command", () => pidsOf(`sleep 75\\.${TAG}`).length === 1, { ms: 5000 });
    ac.abort();
    expect(await aborted).toMatchObject({ code: null, timedOut: false });
    expect(pidsOf(`sleep 75\\.${TAG}`).length).toBe(0);
  }, helpers(4));

  // (Stage 10.6ag) A killed client closes both ends of the channel at once; the helper may see its output's failure
  // (EPIPE) before its input's end. Ordered by signals here: the channel's output goes first (its reader closed, its
  // input still open), then the command writes (a file it waits for).
  test("(Stage 10.6ag) the channel's output gone before its input ends: the command is killed as at the input's end", async () => {
    const dir = join(tmp, "out-gone");
    mkdirSync(dir, { recursive: true });
    const fifo = join(dir, "out"), go = join(dir, "go");
    Bun.spawnSync(["mkfifo", fifo]);
    const reader = openSync(fifo, constants.O_RDONLY | constants.O_NONBLOCK);
    const writer = openSync(fifo, constants.O_WRONLY);
    const p = Bun.spawn([BUN, "--no-env-file", `.cache/piayn/helper/${bundle.sha12}.mjs`, "run"], {
      cwd: main.home, env: { HOME: main.home, PATH: "/usr/local/bin:/usr/bin:/bin" }, stdin: "pipe", stdout: writer, stderr: "ignore",
    });
    extra.push(p);
    closeSync(writer);
    const params = runParams(realpathSync(dir), ["sh", "-c", `sleep 79.${TAG} & while [ ! -e '${go}' ]; do sleep 0.02; done; echo out; wait`], { timeoutMs: 60_000 }, { serverId: "srv-test", host: "h0123456789" });
    (p.stdin as import("bun").FileSink).write(encodeFrame("p", JSON.stringify(params)));
    await (p.stdin as import("bun").FileSink).flush();
    await poll("the command", () => pidsOf(`sleep 79\\.${TAG}`).length === 1, { ms: 5000 });
    closeSync(reader); // the channel's output is gone; its input stays open
    writeFileSync(go, "");
    const code = await p.exited;
    await poll("the command's group", () => pidsOf(`sleep 79\\.${TAG}`).length === 0, { ms: 3000, last: () => `helper exit ${code} ${p.signalCode}` });
    (p.stdin as import("bun").FileSink).end();
  }, helpers(1));

  test("the pidfile while a run lives; the reaper kills the group of a helper that died, by pid and start time only", async () => {
    const h = hostOf(main.c.open, BUN, bundle);
    const dir = join(main.home, ".cache", "piayn", "srv-test", "run", "h0123456789");
    const params = runParams(root(), ["sleep", `76.${TAG}`], { timeoutMs: 60_000 }, { serverId: "srv-test", host: "h0123456789" });
    // the earlier runs' helpers have removed their pidfiles (under load one may still be ending: its file would count)
    const jsons = () => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".json")) : []);
    await poll("the earlier runs' pidfiles gone", () => jsons().length === 0, { ms: 5000 });
    const ch = await h.open({ command: helperCommand("posix", helperRuntime(BUN), bundle.sha12, "run"), kind: "long" });
    const running = runStream(ch, params);
    const file = join(dir, `${params.nonce}.json`);
    await poll("the pidfile", () => existsSync(file), { ms: 5000 });
    const rec = JSON.parse(readFileSync(file, "utf8"));
    expect([rec.pgid, typeof rec.start, rec.start, statSync(dir).mode & 0o777, statSync(file).mode & 0o777]).toEqual([rec.pid, "string", HOST.startTime(rec.pid), 0o700, 0o600]);
    // the helper dies without its cleanup (SIGKILL): the command and its pidfile stay. The helper is the command's
    // parent (Stage 4.7i: not every process with the helper's command line — another test file's, another checkout's
    // run with the same bundle has the same one; a pgrep found two now and then and could kill the wrong one)
    const helper = parentPid(rec.pid);
    expect(argsOf(helper)).toBe([BUN, "--no-env-file", `.cache/piayn/helper/${bundle.sha12}.mjs`, "run"].join(" "));
    process.kill(helper, "SIGKILL");
    expect((await rejection(running)).code).toBe("ssh_helper_failed");
    expect([pidsOf(`sleep 76\\.${TAG}`).length, existsSync(file)]).toEqual([1, true]);
    // a live group leader recorded with another start time (a reused pid) is not touched; garbage is removed
    const other = Bun.spawn(["sleep", `77.${TAG}`], { detached: true, stdio: ["ignore", "ignore", "ignore"] }); // (its own session and group)
    extra.push(other);
    await poll("the other process", () => pidsOf(`sleep 77\\.${TAG}`).length === 1, { ms: 5000 });
    writeFileSync(join(dir, `${"a".repeat(32)}.json`), JSON.stringify({ pid: other.pid, pgid: other.pid, start: "1" }));
    writeFileSync(join(dir, `${"b".repeat(32)}.json`), "not json");
    // (Stage 11.6s, D581) another host entry's live run in the same home: its own, not this entry's to reap
    const theirs = join(dir, "..", "hother00001", `${"e".repeat(32)}.json`);
    mkdirSync(dirname(theirs), { recursive: true });
    writeFileSync(theirs, JSON.stringify({ pid: other.pid, pgid: other.pid, start: HOST.startTime(other.pid) }));
    expect(await reapRemote(h)).toEqual({ killed: 1, removed: 3 });
    await poll("the reaped group", () => pidsOf(`sleep 76\\.${TAG}`).length === 0, { ms: 5000 });
    expect([pidsOf(`sleep 77\\.${TAG}`).length, existsSync(theirs)]).toEqual([1, true]);
    expect(existsSync(file)).toBe(false);
    other.kill(9);
  }, helpers(3));
});

// ---- browse and env -------------------------------------------------------------------------------------------------

describe("browse and env (§6.7, §6.8)", () => {
  test("browse: the picker on the host, ~ the remote home; a refusal keeps the picker's code and status", async () => {
    const b = host("browse");
    mkdirSync(join(b.home, "code", "app"), { recursive: true });
    mkdirSync(join(b.home, ".hidden"));
    const h = hostOf(b.c.open, BUN, bundle);
    await ensureHelper(h);
    const list = await browseRemote(h, "list", "~");
    // (bun may make its own ~/.bun, and on macOS ~/Library for its caches)
    const own = (n: string) => n !== ".bun" && n !== "Library";
    expect([list.path, list.home, list.display, list.dirs.map((d: any) => d.name).filter(own)]).toEqual([b.home, b.home, "~", ["code"]]);
    expect((await browseRemote(h, "list", "~", true)).dirs.map((d: any) => d.name).filter(own)).toEqual([".cache", ".hidden", "code"]);
    expect(await browseRemote(h, "normalize", "~/code/app")).toEqual({ path: join(b.home, "code", "app") });
    expect((await browseRemote(h, "mkdir", "~/code/new/deeper")).path).toBe(join(b.home, "code", "new", "deeper"));
    const e = await rejection(browseRemote(h, "list", "~/missing"));
    expect([e instanceof HelperError, e.code, e.params?.status]).toEqual([true, "path_missing", 404]);
    expect((await rejection(browseRemote(h, "rm" as any, "~"))).code).toBe("invalid");
  });

  test("env: the login shell's environment after its own output, SSH_* and shell state dropped, the pager and terminal set", async () => {
    const e = host("env", { env: { SSH_AUTH_SOCK: "/tmp/agent.sock" } });
    writeFileSync(join(e.home, ".profile"), 'echo "profile junk before the marker"\nexport FOO=from-profile\nexport PAGER=less\nexport PS1="$ "\n');
    const h = hostOf(e.c.open, BUN, bundle);
    await ensureHelper(h);
    const got = await captureEnv(h);
    expect(got.source).toBe("login");
    expect([got.env.FOO, got.env.PAGER, got.env.GIT_PAGER, got.env.TERM, got.env.HOME]).toEqual(["from-profile", "cat", "cat", "dumb", e.home]);
    expect(typeof got.env.LANG).toBe("string");
    for (const k of ["SSH_CONNECTION", "SSH_AUTH_SOCK", "PWD", "OLDPWD", "SHLVL", "_", "PS1"]) expect([k, k in got.env]).toEqual([k, false]);
    // no login shell to ask: the minimal environment
    const n = host("env-none", { shell: "" });
    const h2 = hostOf(n.c.open, BUN, bundle);
    await ensureHelper(h2);
    const min = await captureEnv(h2);
    expect([min.source, Object.keys(min.env).sort()]).toEqual(["fallback", ["HOME", "LANG", "PATH"]]);
    expect(dumpClean({ A: "1", "BASH_FUNC_x%%": "() {}", SSH_TTY: "x", LANG: "ko_KR.UTF-8", N: 3 as any })).toEqual({ A: "1", LANG: "ko_KR.UTF-8", TERM: "dumb", PAGER: "cat", GIT_PAGER: "cat" });
  });
});

// ---- a hostile helper -----------------------------------------------------------------------------------------------

describe("a hostile helper is cut off, never trusted (§6.3, review S8)", () => {
  const hostile = (mode: string): HelperOpen => (req) => main.c.open({ ...req, command: `exec ${BUN} ${HOSTILE} ${mode}` });
  const params = (o: Partial<Parameters<typeof runParams>[3]> = {}, opts: Parameters<typeof runParams>[2] = {}) => runParams("/nonexistent", ["true"], { timeoutMs: 10_000, maxBytes: 64, ...opts }, { serverId: "s", host: "h0123456789", ...o });

  test("run mode: junk without a sync line, unknown types, a frame over the cap, ignored caps, misplaced or malformed frames, no exit", async () => {
    for (const mode of ["junk", "type", "huge", "caps", "skip", "exit", "early", "noexit"]) {
      const ch = await hostile(mode)({ command: "", kind: "short" });
      // cut off at once: a rejection (the run's timeout, 10 s so that a slow start never meets it, would end it as a
      // timedOut result instead, as "silent" below).
      // (Stage 4.7v: no wall-clock bound on it, and the channel's end waited for longer: under load the hostile bun's own
      // start filled the old 2 s and its exit could take over the old 1 s)
      const e = await rejection(runStream(ch, params()));
      expect([mode, e?.code]).toEqual([mode, "ssh_helper_failed"]);
      expect([mode, await Promise.race([ch.exited.then(() => "closed"), Bun.sleep(10_000).then(() => "open")])]).toEqual([mode, "closed"]);
    }
    const w = await hostile("window")({ command: "", kind: "short" });
    expect((await rejection(runStream(w, params({ window: { maxBytes: 100, maxLines: 10, minIntervalMs: 0 } })))).code).toBe("ssh_helper_failed");
    // a helper that goes silent and ignores k: cut off graceMs after its timeout, reported as a killed command
    const s = await hostile("silent")({ command: "", kind: "short" });
    expect(await runStream(s, params({}, { timeoutMs: 200 }), { graceMs: 200 })).toEqual({ code: null, signal: null, truncated: false, timedOut: true });
  }, helpers(10));

  test("frame modes (browse...): a frame that is not the answer, junk", async () => {
    for (const mode of ["early", "junk"]) {
      const ch = await hostile(mode)({ command: "", kind: "short" });
      expect([mode, (await rejection(frameCall(ch, { nonce: newNonce() }, 3000))).code]).toEqual([mode, "ssh_helper_failed"]);
    }
  });

  test("fs mode: another id, an extra line, bytes where text is due, a path outside the root, a long line, no sync line", async () => {
    const root = join(main.home, "work", "proj");
    const cases: [string, string, unknown[], Partial<PoolOptions>?][] = [
      ["fs-id", "readTextFile", ["a.txt"]], ["fs-b64", "readTextFile", ["a.txt"]], ["fs-outside", "absolutePath", ["a.txt"]],
      ["fs-long", "readTextFile", ["a.txt"], { lineMax: 1000 }], ["fs-junk", "readTextFile", ["a.txt"], { readyMs: 3000 }],
    ];
    for (const [mode, m, a, over] of cases) {
      const fs = remoteFsPool(fsHelperSpawn(hostile(mode), "unused", root), root, () => {}, over ?? {});
      const r = await fs.call(m, a);
      expect([mode, r.ok, fs.restarts > 0 || mode === "fs-junk"]).toEqual([mode, false, true]);
      fs.stop();
    }
    // an extra line after a good answer kills the helper instead of answering the next call
    const fs = remoteFsPool(fsHelperSpawn(hostile("fs-extra"), "unused", root), root, () => {});
    expect(await fs.call("readTextFile", ["a.txt"])).toEqual({ ok: true, value: "x" });
    await poll("the kill", () => fs.restarts === 1, { ms: 3000 });
    fs.stop();
    // the shape check itself
    const check = fsAnswerCheck("/r");
    expect([check("readTextFile", { ok: true, value: "t" }), check("readTextFile", { ok: true, value: { __b64: "eA==" } }), check("readBinaryFile", { ok: true, value: "t" })]).toEqual([true, false, false]);
    expect([check("absolutePath", { ok: true, value: "/r/x" }), check("absolutePath", { ok: true, value: "/rx" }), check("canonicalPath", { ok: true, value: "/etc" })]).toEqual([true, false, false]);
    expect([check("listDir", { ok: true, value: [{ name: "x", path: "/r/x", kind: "file", size: 1, mtimeMs: 1 }] }), check("listDir", { ok: true, value: [{ name: { __b64: "" }, path: "/r/x", kind: "file", size: 1, mtimeMs: 1 }] })]).toEqual([true, false]);
    expect([check("x", { ok: false, error: { code: "not_found", message: "m" } }), check("x", { ok: false, error: { code: "BAD", message: "m" } }), check("x", { ok: false, error: { code: "a", message: "m", extra: {} } })]).toEqual([true, false, false]);
    expect([check("writeFile", { ok: true }), check("writeFile", { ok: true, value: "x" }), check("unknownMethod", { ok: true, value: 1 }), check("readTextFile", "x")]).toEqual([true, false, false, false]);
    // (Stage 10.8l, SR9 S3) rootState answers one of its three words, never a path or an object
    expect(["ok", "project_missing", "project_replaced", "/etc", "/r", {}, null, 1].map((v) => check("rootState", { ok: true, value: v }))).toEqual([true, true, true, false, false, false, false, false]);
  });

  test("fs mode: closing a helper's stdin on a channel already gone rejects nothing (Stage 12.1c)", async () => {
    const gone = new ReadableStream<Uint8Array>({ start: (c) => c.close() });
    const ch: SshChannel = { stdout: gone, stderr: gone, write: async () => {}, end: () => { throw new Error("the channel is gone"); }, kill() {}, exited: Promise.resolve({ code: 0, signal: null }) };
    const proc = await fsHelperSpawn(async () => ch, "unused", "/r")();
    const unhandled: unknown[] = [];
    const note = (e: unknown) => { unhandled.push(e); };
    process.on("unhandledRejection", note);
    try {
      proc.stdin.end();
      await Bun.sleep(10);
    } finally { process.off("unhandledRejection", note); }
    expect(unhandled).toEqual([]);
  });
});

// ---- over the fake ssh ----------------------------------------------------------------------------------------------

describe("over a master and its channels (the fake ssh)", () => {
  const f = fakeSsh(tmp, { config: "Host devbox\n  HostName 10.0.0.9\n", fail: "motd" });
  const ctl = join(f.dir, "m.sock");
  const mine: import("bun").Subprocess[] = [];
  test("install, run, fs and the watchdog through mux channels with no config and a dummy destination", async () => {
    const fixed = ["-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes", "-o", "SessionType=none", "-o", `ControlPath=${ctl}`, "-M", "-o", "ControlMaster=yes", "-o", "ControlPersist=no"];
    const m = Bun.spawn([f.bin, "-F", f.config, ...fixed, "--", "devbox"], { cwd: tmp, env: sshCallEnv(f.clientHome), stdin: "ignore", stdout: "ignore", stderr: "ignore" });
    extra.push(m);
    mine.push(m);
    await poll("the master", () => existsSync(`${ctl}.fake`), { ms: 10_000 });
    const open: HelperOpen = async (req) => {
      const p = Bun.spawn([f.bin, "-F", "/dev/null", "-o", "BatchMode=yes", "-o", `ControlPath=${ctl}`, "-o", "ControlMaster=no", "-o", "ProxyCommand=/usr/bin/false",
        "-o", "RequestTTY=no", "-o", "EscapeChar=none", "-o", "LogLevel=ERROR", "-T", "--", "piayn", req.command], { cwd: tmp, env: sshCallEnv(f.clientHome), stdin: "pipe", stdout: "pipe", stderr: "pipe" });
      extra.push(p);
      mine.push(p);
      const sink = p.stdin as import("bun").FileSink;
      const ch: SshChannel = {
        stdout: p.stdout as ReadableStream<Uint8Array>, stderr: p.stderr as ReadableStream<Uint8Array>,
        write: async (b) => { sink.write(b); await sink.flush(); }, end: () => { try { sink.end(); } catch {} }, kill: () => p.kill("SIGKILL"),
        exited: p.exited.then((code) => ({ code, signal: p.signalCode ?? null })),
      };
      return ch;
    };
    const home = f.remoteHome("10.0.0.9");
    const h = hostOf(open, BUN, bundle);
    expect(await ensureHelper(h)).toBe("installed");
    expect(existsSync(join(home, bundle.path))).toBe(true);
    const root = join(home, "proj");
    mkdirSync(root);
    writeFileSync(join(root, "a.txt"), "over ssh");
    expect(await remoteRun(h, root, ["sh", "-c", "pwd; cat a.txt"])).toEqual({ code: 0, stdout: `${root}\nover ssh`, stderr: "", truncated: false, timedOut: false });
    const fs = remoteFsPool(remoteFsSpawn(h, root), root);
    expect(await fs.call("readTextFile", ["a.txt"])).toEqual({ ok: true, value: "over ssh" });
    fs.stop();
    // the client killed: the fake's channel command keeps running with its stdin closed; the helper's watchdog ends it
    const ch = await open({ command: helperCommand("posix", helperRuntime(BUN), bundle.sha12, "run"), kind: "long" });
    const running = runRemote(ch, runParams(root, ["sleep", `78.${TAG}`], { timeoutMs: 60_000 }, { serverId: "srv-test", host: "h0123456789" }));
    await poll("the remote command", () => pidsOf(`sleep 78\\.${TAG}`).length === 1, { ms: 10_000 });
    ch.kill();
    expect((await rejection(running)).code).toBe("ssh_helper_failed");
    // (Stage 10.6ad) Twice in CI (macOS run 48001548723, ubuntu 47933641233) the command outlived this wait with the
    // test's other steps done in about 0.5 s (no load): not seen here in 60 runs of this file 6 at once beside busy loops
    // nor in 160 kills of this channel (the end 0.07-0.6 s after the kill). A timeout says who is left: the command, its
    // helper (gone: the command's parent is 1) and the fake ssh's processes, with the helper's open files.
    const left = () => {
      const ps = Bun.spawnSync(["ps", "-A", "-o", "pid,ppid,pgid,stat,etime,args"]).stdout.toString().split("\n")
        .filter((l) => l.includes(`78.${TAG}`) || l.includes(bundle.sha12) || l.includes(f.dir));
      const helpers = ps.filter((l) => l.includes(`${bundle.sha12}.mjs run`)).map((l) => l.trim().split(/\s+/)[0]!);
      const fds = helpers.map((p) => Bun.spawnSync(["lsof", "-w", "-n", "-P", "-a", "-p", p, "-d", "0-9"]).stdout.toString().trim());
      return [...fds, ...ps].join("\n"); // (the message keeps the end)
    };
    await poll("the watchdog", () => pidsOf(`sleep 78\\.${TAG}`).length === 0, { ms: 5000, last: left });
    expect(f.calls().filter((c) => c.mode === "fallback")).toEqual([]);
    // the master ends by SIGTERM (its handler removes its ControlPath files), then its clients (255) and the host's commands
    m.kill("SIGTERM");
    expect(await m.exited).toBe(255);
    await Promise.all(mine.map((p) => p.exited));
    await poll("the fake host's commands", () => runningIn(f.dir).length === 0, { ms: 5000 });
  }, helpers(6));

  // (Stage 10.3y) What the test above started has ended when it ends, before the file's teardown removes the folder. A
  // master ended by SIGTERM removes its ControlPath files in its handler, and bun's rmSync({recursive, force}) stops
  // without an error at an entry another process removed under it: the folder stayed and the preload's check failed the
  // file with "temp folders written again" (wave 10.3: once in a full run; 1 in 120 copies of this file, 8 at once beside 4 busy loops).
  test("(Stage 10.3y) the master, its clients and the fake host's commands have ended when the test ends", () => {
    expect(mine.length).toBeGreaterThan(3);
    expect(mine.filter((p) => p.exitCode === null && p.signalCode === null).map((p) => p.pid)).toEqual([]);
    expect([existsSync(ctl), existsSync(`${ctl}.fake`)]).toEqual([false, false]);
    expect(runningIn(f.dir)).toEqual([]);
  });
});

