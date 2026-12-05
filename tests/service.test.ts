// `piayn service install|uninstall|print` (Stage 6.4n, D350): the systemd user unit that runs `serve --supervise`
// (src/service.ts). Every run here has a fake HOME (the unit goes to <fake HOME>/.config/systemd/user, or
// $XDG_CONFIG_HOME/systemd/user), the fake systemctl / journalctl (tests/helpers/systemctl.ts: PIAYN_SYSTEMCTL /
// PIAYN_JOURNALCTL) and, first on PATH, a trap whose systemctl / journalctl / loginctl / systemd-run record any call
// (piayn never looks them up there). Nothing here touches the real ~/.config/systemd/user or the user's systemd
// manager. (Stage 6.7b, D362) install goes to the end: the fake's start runs a pretend server that holds the service's
// home lock (server-lock), and this file's own 127.0.0.1 listener answers its address. Run:
//   bun test tests/service.test.ts
import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { chmodSync, closeSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { COMMANDS, earlyRequest, helpText } from "../src/cli-help.ts";
import { SERVE_PORT, SERVICE_ENV, SERVICE_FLAGS, SERVICE_LOOK_MS, SERVICE_VALUE_OPTIONS, serviceLookMs, unitServe, unitText, unitWords } from "../src/service.ts";
import { acquireLock, lockHolder } from "../src/lock.ts";
import { FATAL_CODES } from "../src/supervise.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { piaynCli } from "./helpers/server.ts";
import { fakeSystemd, type FakeSystemd } from "./helpers/systemctl.ts";

cleanEnv();

const ROOT = join(import.meta.dir, "..");
const BUN = process.execPath;
// (before tmpHome's: the pretend servers' pids are in the folder it removes)
const worldsMade: World[] = [];
afterAll(() => { for (const w of worldsMade) w.sd.end(); });
/** The address every live install waits for (any answer counts, with the service's home lock held). */
const web = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => Response.json({ version: "fake" }) });
afterAll(() => web.stop(true));
const tmp = tmpHome("piayn-service-");

type Ran = { args: string[]; code: number; out: string; err: string; ms: number };
type World = { dir: string; home: string; sd: FakeSystemd; unit: string; path: string; serverHome: string; runs: Ran[] };
let worlds = 0;
/** A fake HOME, a fake user manager reading its unit folder, and its PATH trap first on PATH. */
function world(): World {
  const dir = join(tmp, `w${++worlds}`), home = join(dir, "home");
  mkdirSync(home, { recursive: true });
  const units = join(home, ".config", "systemd", "user");
  const sd = fakeSystemd(join(dir, "systemd"), units);
  const w = { dir, home, sd, unit: join(units, "piayn.service"), path: `${sd.trap}:/usr/bin:/bin`, serverHome: join(dir, "piayn-home"), runs: [] as Ran[] };
  worldsMade.push(w);
  return w;
}
/**
 * The serve options of an install that comes up: the world's own home (whose lock the fake's pretend server holds once
 * started) and this file's listener.
 */
function live(w: World, ...more: string[]): string[] {
  mkdirSync(join(w.serverHome, "data"), { recursive: true });
  w.sd.set("server-lock", join(w.serverHome, "data", "piayn.lock"));
  return ["--home", w.serverHome, "--host", "127.0.0.1", "--port", String(web.port), ...more];
}
const liveExec = (w: World, extra = "") => `ExecStart=${BUN} ${ROOT}/bin/piayn.ts serve --supervise --home ${w.serverHome} --host 127.0.0.1 --port ${web.port}${extra}`;
/** systemctl's calls without the wait's looks (how many there are depends on timing) and (Stage 6.9k) the cat of what it runs. */
const steps = (w: World) => w.sd.verbs().filter((v) => !v.includes("-p ActiveState -p SubState") && !v.startsWith("cat piayn.service "));
/** The wait's looks every 50 ms, not 250 (Stage 7.8d, D409: read under PIAYN_STUB=1 only). */
const FAST_LOOKS = { PIAYN_STUB: "1", PIAYN_SERVICE_LOOK_MS: "50" };
/** cli, but not blocking this process (the listener must answer meanwhile); `cmd` a wrapper's argv before bun's. */
async function run(w: World, args: string[], env: Record<string, string> = {}, cmd: string[] = []) {
  const t0 = Date.now();
  const p = Bun.spawn([...cmd, BUN, join(ROOT, "bin/piayn.ts"), ...args], { env: { PATH: w.path, HOME: w.home, ...w.sd.env, ...FAST_LOOKS, ...env }, cwd: w.home, stdout: "pipe", stderr: "pipe" });
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  const r = { code: await p.exited, out, err };
  w.runs.push({ args, ...r, ms: Date.now() - t0 });
  return r;
}
/**
 * (Stage 9.1d) What a failed install or uninstall test had, on stderr: "install, to the end" failed once (wave 7.8, 765 ms,
 * no message kept) and not in the 38 tries of wave 7.9 nor the ones of 9.1d. Each run (its options, code, time, output's end), the fake systemd's
 * calls, the unit's state and the pretend server (its pid, the lock file, /proc/locks' lines of the lock's inode).
 * (Stage 9.2c: the cause was lockHolder's /proc/locks read, a page per read(), skipping the server's line — the "same"
 * install then had no MainPID look; see the lockHolder test above.)
 */
function dump(w: World): string {
  const lock = join(w.serverHome, "data", "piayn.lock");
  let ino = "";
  try { ino = String(statSync(lock).ino); } catch {}
  const read = (f: string) => { try { return readFileSync(f, "utf8").trim(); } catch (e: any) { return `<${e?.code ?? "unreadable"}>`; } };
  const end = (s: string) => (s.length > 1500 ? `…${s.slice(-1500)}` : s);
  return [
    `---- service test state (${w.dir})`,
    ...w.runs.map((r) => `run ${r.args.join(" ")}: code ${r.code}, ${r.ms} ms\n  out: ${end(r.out)}\n  err: ${end(r.err)}`),
    `systemctl calls: ${JSON.stringify(w.sd.verbs())}`,
    `trapped: ${JSON.stringify(w.sd.trapped())}`,
    `unit: ${JSON.stringify(w.sd.unit("piayn.service"))}, mainpid ${read(join(w.dir, "systemd", "units", "piayn.service.mainpid"))}`,
    `lock ${lock}: ${read(lock)} (inode ${ino || "none"}); /proc/locks: ${ino ? JSON.stringify(read("/proc/locks").split("\n").filter((l) => l.endsWith(`:${ino} 0 EOF`))) : "-"}`,
  ].join("\n");
}
/** The world of the test running now, while it runs: dumped when the test ends without clearing it (it failed). */
let watched: World | undefined;
afterEach(() => { if (watched) console.error(dump(watched)); watched = undefined; });
/** The unit `service print` shows, put where install writes it (without running install: an uninstall test's). */
function place(w: World) {
  mkdirSync(join(w.unit, ".."), { recursive: true });
  writeFileSync(w.unit, cli(w, ["service", "print", ...SERVE]).out);
}
/** No program was run: neither the fake systemctl / journalctl nor any on PATH. */
const untouched = (w: World) => w.sd.calls().length === 0 && w.sd.trapped().length === 0;
/** bin/piayn.ts with only PATH, HOME and the fake systemd (plus `env`), in the fake HOME: { code, out, err }. */
function cli(w: World, args: string[], env: Record<string, string> = {}) {
  const r = Bun.spawnSync([BUN, join(ROOT, "bin/piayn.ts"), ...args], { env: { PATH: w.path, HOME: w.home, ...w.sd.env, ...env }, cwd: w.home, stdout: "pipe", stderr: "pipe", timeout: 30_000 });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
}
const SERVE = ["--host", "100.64.0.7", "--port", "18790"];
const exec = (extra = "") => `ExecStart=${BUN} ${ROOT}/bin/piayn.ts serve --supervise --host 100.64.0.7 --port 18790${extra}`;

test("(Stage 7.8d, D409) the wait's look interval: PIAYN_SERVICE_LOOK_MS only under PIAYN_STUB=1, a whole positive number", () => {
  expect(SERVICE_LOOK_MS).toBe(250);
  expect(serviceLookMs({ PIAYN_SERVICE_LOOK_MS: "50" })).toBe(250); // a real install never reads it
  expect(serviceLookMs({ PIAYN_SERVICE_LOOK_MS: "50", PIAYN_STUB: "true" })).toBe(250);
  expect(serviceLookMs({ PIAYN_SERVICE_LOOK_MS: "50", PIAYN_STUB: "1" })).toBe(50);
  for (const v of ["0", "-5", "1.5", "x", ""]) expect(serviceLookMs({ PIAYN_SERVICE_LOOK_MS: v, PIAYN_STUB: "1" })).toBe(250);
  expect(SERVICE_ENV as readonly string[]).not.toContain("PIAYN_SERVICE_LOOK_MS"); // (never copied into the unit)
});

describe("lockHolder (Stage 6.7h): who holds a home's lock, from /proc/locks, never trying the lock", () => {
  test("free, held by this process, gone; a file it may not even open (it is never locked: a try of the lock could make a starting server exit 3)", () => {
    const dir = join(tmp, "locks");
    mkdirSync(dir);
    const f = join(dir, "piayn.lock");
    expect(lockHolder(f)).toBeUndefined(); // (not there)
    writeFileSync(f, "");
    expect(lockHolder(f)).toBeUndefined(); // (free)
    const held = acquireLock(f);
    try {
      expect(lockHolder(f)).toEqual({ pid: process.pid });
      chmodSync(f, 0o000);
      expect(lockHolder(f)).toEqual({ pid: process.pid });
      // another file of the same name elsewhere, not held
      writeFileSync(join(dir, "other.lock"), "");
      expect(lockHolder(join(dir, "other.lock"))).toBeUndefined();
    } finally { chmodSync(f, 0o600); held.release(); }
    expect(lockHolder(f)).toBeUndefined();
    // /proc/locks' lines: a holder's FLOCK line of the file's inode; a waiter's ("->") and another inode's are not
    const ino = statSync(f).ino;
    // (the device decides too: tests below, Stage 9.3b)
    expect(lockHolder(f, `1: -> FLOCK  ADVISORY  WRITE 1 00:2a:${ino} 0 EOF\n2: FLOCK  ADVISORY  WRITE 1 00:2a:${ino + 1} 0 EOF\n3: POSIX  ADVISORY  WRITE 1 00:2a:${ino} 0 EOF\n`)).toBeUndefined();
  });

  // (Stage 9.2c) /proc/locks comes a page per read(), the next going on by position: a lock dropped in between skips a
  // line, and "install, to the end" once saw the unit's server's home free (the same install without its MainPID look)
  test("a held lock whose /proc/locks line a read skipped is still found, from the fdinfo of who has the file open; a child's inherited fd names the parent that took it", async () => {
    const dir = join(tmp, "skipped");
    mkdirSync(dir);
    const f = join(dir, "piayn.lock");
    writeFileSync(f, "");
    const ino = statSync(f).ino;
    const without = () => readFileSync("/proc/locks", "utf8").split("\n").filter((l) => !l.includes(`:${ino} `)).join("\n");
    const held = acquireLock(f);
    try {
      expect([lockHolder(f, ""), lockHolder(f, without())]).toEqual([{ pid: process.pid }, { pid: process.pid }]);
    } finally { held.release(); }
    expect(lockHolder(f, "")).toBeUndefined();
    // flock(1) takes it and its child (as the fake systemctl's pretend server) has the fd too; (setsid: not a group
    // leader, so no fork: p.pid is flock's and its session's, which the end kills whole)
    const p = Bun.spawn(["setsid", "flock", "-n", f, "sleep", "30"], { stdout: "ignore", stderr: "ignore" });
    try {
      for (let i = 0; i < 300 && !lockHolder(f); i++) await Bun.sleep(10);
      expect([lockHolder(f), lockHolder(f, ""), lockHolder(f, without())]).toEqual([{ pid: p.pid }, { pid: p.pid }, { pid: p.pid }]);
    } finally {
      try { process.kill(-p.pid, "SIGKILL"); } catch {}
      await p.exited;
    }
    for (let i = 0; i < 300 && lockHolder(f, ""); i++) await Bun.sleep(10); // (the child's end)
    expect(lockHolder(f, "")).toBeUndefined();
  });

  /** The device of f as /proc/locks writes it ("00:25": the superblock's, not stat's on btrfs or overlayfs), from the lock
   *  line of this process's own fd on it while acquireLock holds it (an fdinfo: one read). */
  function lockDev(f: string): string {
    const held = acquireLock(f), real = realpathSync(f);
    try {
      for (const fd of readdirSync("/proc/self/fd")) {
        try { if (readlinkSync(`/proc/self/fd/${fd}`) !== real) continue; } catch { continue; }
        const m = /^lock:\s+\d+:\s+FLOCK\s+\S+\s+\S+\s+\d+\s+([0-9a-f]+:[0-9a-f]+):\d+\s/m.exec(readFileSync(`/proc/self/fdinfo/${fd}`, "utf8"));
        if (m) return m[1]!;
      }
      throw new Error(`no lock line for ${f}`);
    } finally { held.release(); }
  }
  const flockLine = (pid: number, dev: string, ino: number) => `1: FLOCK  ADVISORY  WRITE ${pid} ${dev}:${ino} 0 EOF\n`;

  // (Stage 9.3b) /proc/locks' line has the device the kernel keeps (the superblock's), which is not stat's on btrfs or
  // overlayfs: 6.7h matched the inode number only, with "that pid has the file open" — true too when its fds cannot be
  // read (another user's, root's), and when it has the file open but its lock is on another file of that number
  test("a line of the file's inode number on another device is not the file's: not of a process whose files cannot be read, nor of one that has the file open", () => {
    const dir = join(tmp, "devices");
    mkdirSync(dir);
    const f = join(dir, "piayn.lock");
    writeFileSync(f, "");
    const dev = lockDev(f), ino = statSync(f).ino, other = dev === "fe:fe" ? "fd:fd" : "fe:fe";
    const fd = openSync(f, "r"); // (this process has the file open, holding nothing)
    try {
      // pid 1: its open files cannot be read
      expect([lockHolder(f, flockLine(1, other, ino)), lockHolder(f, flockLine(process.pid, other, ino))]).toEqual([undefined, undefined]);
      expect([lockHolder(f, flockLine(1, dev, ino)), lockHolder(f, flockLine(process.pid, dev, ino))]).toEqual([{ pid: 1 }, { pid: process.pid }]);
    } finally { closeSync(fd); }
  });

  // (Stage 9.3b) 9.2c's fdinfo look cannot read a process whose files are not ours to read (another user's, root's, or one
  // that is not dumpable — as here): when its /proc/locks line is skipped too, the server's OFD lock (acquireLock) still
  // says the file is held, by a pid not known (0)
  test("a lock held by a process whose open files cannot be read, its /proc/locks line skipped: held, its pid not known", async () => {
    const dir = join(tmp, "unreadable");
    mkdirSync(dir);
    const f = join(dir, "piayn.lock");
    writeFileSync(f, "");
    const dev = lockDev(join(dir, "same-device.lock")), ino = statSync(f).ino;
    const script = join(dir, "hold.ts");
    writeFileSync(script, [
      `import { dlopen, FFIType } from "bun:ffi";`,
      `import { acquireLock } from ${JSON.stringify(join(ROOT, "src", "lock.ts"))};`,
      `acquireLock(process.argv[2]!);`,
      `const prctl = dlopen("libc.so.6", { prctl: { args: [FFIType.i32, FFIType.u64, FFIType.u64, FFIType.u64, FFIType.u64], returns: FFIType.i32 } }).symbols.prctl;`,
      `console.log(prctl(4, 0n, 0n, 0n, 0n) === 0 ? "held" : "no prctl"); // (PR_SET_DUMPABLE 0)`,
      `await Bun.sleep(60_000);`,
    ].join("\n"));
    const p = Bun.spawn([BUN, script, f], { stdout: "pipe", stderr: "inherit" });
    try {
      let said = "";
      for (const reader = p.stdout.getReader(); !said.includes("\n");) {
        const { value, done } = await reader.read();
        if (done) break;
        said += new TextDecoder().decode(value);
      }
      expect(said).toBe("held\n");
      expect(() => readdirSync(`/proc/${p.pid}/fd`)).toThrow(); // (its open files cannot be read)
      const without = readFileSync("/proc/locks", "utf8").split("\n").filter((l) => !l.includes(`:${ino} `)).join("\n");
      expect([lockHolder(f, ""), lockHolder(f, without)]).toEqual([{ pid: 0 }, { pid: 0 }]);
      expect(lockHolder(f, flockLine(p.pid, dev, ino))).toEqual({ pid: p.pid }); // (its line, when read, names it)
    } finally {
      p.kill("SIGKILL");
      await p.exited;
    }
    expect(lockHolder(f, "")).toBeUndefined();
  });
});

describe("the unit", () => {
  test("unitText: serve --supervise from this checkout, KillMode=mixed (Stage 6.5l), restarts on a failure, PATH and the given settings only", () => {
    const text = unitText({ exec: "/usr/local/bin/bun", repo: "/srv/piayn", serve: ["--host", "100.64.0.7", "--port", "18790"], env: { PATH: "/usr/bin:/bin", PIAYN_HOME: "/var/piayn" } });
    expect(text).toBe(`# piayn's systemd user service, written by \`piayn service install\` (src/service.ts; Stage 6.4n, D350).
# Change it with \`piayn service install ...\` again: it writes this file, reloads systemd and restarts the service.
[Unit]
Description=piayn (Pi All You Need) server
# A user manager has no network-online.target: this orders nothing there. A bind address that is not up yet
# (Tailscale after boot) fails the start (exit 1) and Restart= below starts it again.
After=network-online.target
# A restart from the app restarts the whole unit (src/supervise.ts): no start limit, which a few of them in a row would
# reach (5 starts in 10 s) and leave it failed with nothing to start it again; starts after a failure are 5 s apart.
StartLimitIntervalSec=0

[Service]
Type=simple
WorkingDirectory=/srv/piayn
Environment="PATH=/usr/bin:/bin"
Environment="PIAYN_HOME=/var/piayn"
ExecStart=/usr/local/bin/bun /srv/piayn/bin/piayn.ts serve --supervise --host 100.64.0.7 --port 18790
SyslogIdentifier=piayn
# Every process the server starts is in this unit's cgroup: all of them end with the unit. A stop's SIGTERM goes to
# serve --supervise only: it stops the server (whose shutdown ends its commands) and then what is left in the
# cgroup, as it does before it starts the server again (src/service-cgroup.ts); systemd SIGKILLs anything still there.
KillMode=mixed
Restart=on-failure
RestartSec=5
# 2: a bad option, 3: the home is in use by another piayn; starting again changes neither.
RestartPreventExitStatus=2 3

[Install]
WantedBy=default.target
`);
  });

  test("an argument or a value stays one word: spaces, quotes, backslashes, % and $ escaped; control characters refused; the paths plain", () => {
    const text = unitText({ exec: "/opt/my bun/bun", repo: "/srv/a%b c", serve: ["--model", `a b"c%d$e\\f`, "--allowed-host", "x.ts.net:1,y", "--x", ";", "--y", "${HOME}%h"], env: { PATH: "/usr/bin", PIAYN_MODELS_JSON: `/m "q"%$\\.json` } });
    expect(text).toContain(`\nWorkingDirectory=/srv/a%%b c\n`);
    expect(text).toContain(`\nEnvironment="PIAYN_MODELS_JSON=/m \\"q\\"%%$\\\\.json"\n`);
    expect(text).toContain(`\nExecStart="/opt/my bun/bun" "/srv/a%%b c/bin/piayn.ts" serve --supervise --model "a b\\"c%%d$$e\\\\f" --allowed-host x.ts.net:1,y --x ";" --y "$\${HOME}%%h"\n`);
    for (const bad of ["a\nb", "a\rb", "a\tb", "a\0b", "a\x7fb"]) {
      expect(() => unitText({ exec: "/b", repo: "/r", serve: ["--model", bad], env: {} })).toThrow("control character");
      expect(() => unitText({ exec: "/b", repo: "/r", serve: [], env: { PIAYN_MODEL: bad } })).toThrow("control character");
    }
    // the program and the checkout: absolute; no \ (WorkingDirectory= would go on to the next line), quote or $ (systemd
    // refuses them in a program path), no white space at an end (it trims WorkingDirectory=)
    for (const [exec, repo] of [["/b", "/r\nX=1"], ["/b", "relative"], ["b", "/r"], ["/b", "/r\\"], ["/b", "/r "], ["/b", " /r"], ["/b$x", "/r"], ['/b"', "/r"], ["/b'", "/r"], ["/b\\", "/r"], ["/b ", "/r"]]) {
      expect(() => unitText({ exec, repo, serve: [], env: {} })).toThrow();
    }
    // PATH: only absolute entries, each once (an empty entry or "." would be the repository, the unit's working directory)
    expect(unitText({ exec: "/b", repo: "/r", serve: [], env: { PATH: "/a::.:bin:/b:/a:/c\nd" } })).toContain(`\nEnvironment="PATH=/a:/b"\n`);
  });

  test("the copied variables: PATH and piayn's settings when set; never a key or a test switch", () => {
    expect(SERVICE_ENV).toEqual(["PATH", "PIAYN_HOME", "PIAYN_HOST", "PIAYN_PORT", "PIAYN_AUTH", "PIAYN_ALLOW_HOST", "PIAYN_ALLOWED_HOSTS", "PIAYN_ALLOWED_ORIGINS", "PIAYN_SECURE_COOKIE", "PIAYN_MODEL", "PIAYN_THINKING", "PIAYN_CODE_MODE", "PIAYN_MODELS_JSON", "PIAYN_SESSION_CACHE"]);
    const text = unitText({ exec: "/b", repo: "/r", serve: [], env: { PIAYN_AUTH: "token", PIAYN_STUB: "1", PIAYN_HDR_X_KEY: "hdr-secret", CLIPROXYAPI_API_KEY: "sk-secret", PIAYN_SUPERVISED: "1", PIAYN_THINKING: "" } });
    expect(text.match(/^Environment=.*$/gm)).toEqual([`Environment="PIAYN_AUTH=token"`]);
  });

  // After=network-online.target orders nothing in a user manager (it has no such unit): a Tailscale address that is not
  // up yet when the service starts must end the start with a code Restart=on-failure starts again
  const LATE = "100.64.0.1";
  const local = Object.values(networkInterfaces()).flat().some((a) => a?.address === LATE);
  test.skipIf(local)("a bind address that is not up yet: serve --supervise exits 1, which the unit starts again (not a code it stops on)", () => {
    const r = piaynCli(["serve", "--supervise", "--home", join(tmp, "late-home"), "--host", LATE, "--port", "18792"], { HOME: join(tmp, "late-fake-home"), PIAYN_STUB: "1" });
    expect(r.out).toContain(`could not listen on ${LATE}:18792: EADDRNOTAVAIL`);
    expect(r.out).toContain("the server could not start (code 1); exiting");
    expect(r.code).toBe(1);
    const unit = unitText({ exec: "/b", repo: "/r", serve: [], env: {} });
    expect(unit).toContain("\nRestart=on-failure\n");
    const prevent = unit.match(/^RestartPreventExitStatus=(.*)$/m)![1].split(" ").map(Number);
    expect([prevent.includes(1), prevent.every((c) => FATAL_CODES.includes(c))]).toEqual([false, true]);
  }, 30_000);
});

describe("piayn service", () => {
  test("print: the unit on stdout, nothing written, no systemctl, the home not made", () => {
    const w = world();
    const r = cli(w, ["service", "print", ...SERVE, "--home", "piayn-home"]);
    expect([r.code, r.err]).toEqual([0, ""]);
    expect(r.out).toBe(unitText({ exec: BUN, repo: ROOT, serve: [...SERVE, "--home", join(w.home, "piayn-home")], env: { PATH: w.path } }));
    expect(r.out).toContain(`\n${exec(` --home ${join(w.home, "piayn-home")}`)}\n`);
    expect(r.out).toContain(`\nWorkingDirectory=${ROOT}\n`);
    expect(r.out).toContain(`\nEnvironment="PATH=${w.path}"\n`);
    expect([existsSync(join(w.home, ".config")), existsSync(join(w.home, "piayn-home")), untouched(w)]).toEqual([false, false, true]);
  }, 30_000);

  test("install, to the end (Stage 6.7b, D362): writes it (644), daemon-reload, enable --now, waits for the address; the same again starts nothing; other options replace piayn's unit (the changed lines shown) and restart it", async () => {
    const w = (watched = world());
    const args = live(w);
    const first = await run(w, ["service", "install", ...args], { USER: "piayn-test-nolinger" });
    expect([first.code, first.err]).toEqual([0, ""]);
    const text = readFileSync(w.unit, "utf8");
    expect(text).toBe(cli(w, ["service", "print", ...args]).out);
    expect(text).toContain(`\n${liveExec(w)}\n`);
    expect(statSync(w.unit).mode & 0o777).toBe(0o644);
    expect(steps(w)).toEqual(["daemon-reload", "show piayn.service -p FragmentPath", "is-active piayn.service", "enable --now piayn.service"]);
    expect(w.sd.unit("piayn.service")).toEqual({ fragment: w.unit, active: "active", enabled: true, starts: 1 });
    const self = `${BUN} ${ROOT}/bin/piayn.ts`;
    for (const line of [`wrote ${w.unit}`, "systemctl --user daemon-reload", "systemctl --user enable --now piayn.service", `waiting for piayn at http://127.0.0.1:${web.port}/ ...`,
      `piayn runs as the systemd user service piayn.service at http://127.0.0.1:${web.port}/`, `its log:     ${self} service logs -f\n`, `its state:   ${self} service status\n`, `restart it:  ${self} service restart      (or in the app: Settings > General > Restart server)\n`, `undo:        ${self} service uninstall\n`, `${self} service install <the serve options you want>`,
      "run `loginctl enable-linger` once", "a key your models.json names as $VAR is not copied"]) expect([line, first.out.includes(line)]).toEqual([line, true]);
    expect(first.out).not.toContain("piayn does not run systemctl");

    // the same again: the home's lock is the running unit's own (its MainPID), nothing is written, reloaded or restarted
    const same = await run(w, ["service", "install", ...args]);
    expect([same.code, same.err, same.out.includes(`${w.unit} is already this unit`), readFileSync(w.unit, "utf8")]).toEqual([0, "", true, text]);
    expect(steps(w).slice(4)).toEqual(["show piayn.service -p MainPID", "show piayn.service -p FragmentPath -p NeedDaemonReload", "is-active piayn.service", "enable piayn.service"]);
    expect(w.sd.unit("piayn.service").starts).toBe(1);
    expect(same.out).not.toContain("loginctl"); // (no USER: unknown counts as lingering)

    // other options: piayn's own unit is replaced without --force, what changed is shown, and the running service restarted
    const other = await run(w, ["service", "install", ...live(w, "--thinking", "high")]);
    expect([other.code, other.err]).toEqual([0, ""]);
    expect(other.out).toContain(`replaced ${w.unit}; what changed:\n  - ${liveExec(w)}\n  + ${liveExec(w, " --thinking high")}\n`);
    expect(other.out).not.toContain("- WorkingDirectory"); // only the lines that differ
    expect(steps(w).slice(8)).toEqual(["show piayn.service -p MainPID", "daemon-reload", "show piayn.service -p FragmentPath", "is-active piayn.service", "enable piayn.service", "restart piayn.service"]);
    expect(w.sd.unit("piayn.service").starts).toBe(2);

    // (Stage 6.7h) the same file again, but systemd has not read it since it changed (a reload that failed): read now, and
    // the running service restarted; a value added by hand to an Environment= line is not shown in what changed
    w.sd.set("units/piayn.service.needreload", "");
    const stale = await run(w, ["service", "install", ...live(w, "--thinking", "high")]);
    expect([stale.code, stale.out.includes("is already this unit")]).toEqual([0, true]);
    expect(steps(w).slice(14)).toEqual(["show piayn.service -p MainPID", "show piayn.service -p FragmentPath -p NeedDaemonReload", "daemon-reload", "show piayn.service -p FragmentPath", "is-active piayn.service", "enable piayn.service", "restart piayn.service"]);
    writeFileSync(w.unit, readFileSync(w.unit, "utf8").replace("\nExecStart=", '\nEnvironment="MY_KEY=sk-hand-added-secret" "PIAYN_THINKING=low"\nExecStart='));
    const hand = await run(w, ["service", "install", ...live(w, "--thinking", "high")]);
    expect([hand.code, hand.out.includes("sk-hand-added-secret"), hand.out.includes("  - Environment=MY_KEY=… PIAYN_THINKING=low   (a value piayn does not write: not shown)\n")]).toEqual([0, false, true]);

    // (a umask that leaves others nothing still gives the usual 644)
    const masked = await run(w, ["service", "install", ...args], {}, ["sh", "-c", 'umask 077; exec "$@"', "sh"]);
    expect(masked.code).toBe(0);
    expect([readFileSync(w.unit, "utf8"), statSync(w.unit).mode & 0o777]).toEqual([text, 0o644]);
    expect(w.sd.trapped()).toEqual([]);
    watched = undefined;
  }, 60_000);

  test("install: a file piayn did not write, or a link there (systemctl link), is replaced only with --force; what a link pointed to is left as it was", async () => {
    const w = world();
    const args = live(w);
    mkdirSync(join(w.unit, ".."), { recursive: true });
    writeFileSync(w.unit, "[Service]\nExecStart=/bin/true\n");
    const foreign = await run(w, ["service", "install", ...args]);
    expect([foreign.code, foreign.err.includes("--force"), foreign.err.includes("piayn did not write it"), readFileSync(w.unit, "utf8"), w.sd.calls()]).toEqual([1, true, true, "[Service]\nExecStart=/bin/true\n", []]);
    const target = join(w.dir, "linked.service");
    writeFileSync(target, "[Service]\nExecStart=/bin/true\n");
    rmSync(w.unit);
    symlinkSync(target, w.unit);
    const linked = await run(w, ["service", "install", ...args]);
    expect([linked.code, linked.err.includes("a link"), lstatSync(w.unit).isSymbolicLink(), w.sd.calls()]).toEqual([1, true, true, []]);
    const forced = await run(w, ["service", "install", "--force", ...args]);
    expect([forced.code, forced.err]).toEqual([0, ""]);
    expect([lstatSync(w.unit).isFile(), readFileSync(w.unit, "utf8") === cli(w, ["service", "print", ...args]).out, readFileSync(target, "utf8")]).toEqual([true, true, "[Service]\nExecStart=/bin/true\n"]);
    expect(steps(w)).toEqual(["daemon-reload", "show piayn.service -p FragmentPath", "is-active piayn.service", "enable --now piayn.service"]);
  }, 60_000);

  test("install: refused before anything is written or started while another piayn holds the home the service would use (a tmux server's: the service would exit 3)", async () => {
    const w = world();
    const args = live(w);
    const lock = acquireLock(join(w.serverHome, "data", "piayn.lock"));
    try {
      const r = await run(w, ["service", "install", ...args]);
      expect(r.code).toBe(1);
      expect(r.err).toContain(`the home ${w.serverHome} is in use by another piayn (pid ${process.pid}): stop it first`);
      expect(r.err).toContain("nothing was written");
      expect([existsSync(w.unit), steps(w)]).toEqual([false, ["show piayn.service -p MainPID"]]); // (only: whose is it?)
    } finally { lock.release(); }
    // the default home is ~/.piayn of this HOME, else $PIAYN_HOME's
    mkdirSync(join(w.home, ".piayn", "data"), { recursive: true });
    const lock2 = acquireLock(join(w.home, ".piayn", "data", "piayn.lock"));
    try {
      const r = await run(w, ["service", "install", "--host", "127.0.0.1", "--port", String(web.port)]);
      expect([r.code, r.err.includes(`the home ${join(w.home, ".piayn")} is in use`), existsSync(w.unit)]).toEqual([1, true, false]);
      const env = await run(w, ["service", "install", "--host", "127.0.0.1", "--port", String(web.port)], { PIAYN_HOME: "~/.piayn" });
      expect([env.code, env.err.includes(`the home ${join(w.home, ".piayn")} is in use`)]).toEqual([1, true]);
    } finally { lock2.release(); }
  }, 60_000);

  test("install: systemd's manager reads other unit folders (its XDG_CONFIG_HOME differs): said, and nothing enabled or started", async () => {
    const w = world();
    w.sd.set("unitdir", `${join(w.dir, "elsewhere")}\n`);
    const r = await run(w, ["service", "install", ...live(w)], { XDG_CONFIG_HOME: join(w.home, ".config") });
    expect(r.code).toBe(1);
    expect(r.err).toContain(`systemd's user manager does not see ${w.unit}: it reads its own unit folders, and its XDG_CONFIG_HOME differs from this shell's (here: ${join(w.home, ".config")})`);
    expect([existsSync(w.unit), steps(w)]).toEqual([true, ["daemon-reload", "show piayn.service -p FragmentPath"]]);
    // another file of that name that comes first for it
    mkdirSync(join(w.dir, "elsewhere"));
    writeFileSync(join(w.dir, "elsewhere", "piayn.service"), "[Service]\n");
    const first = await run(w, ["service", "install", ...live(w)]);
    expect([first.code, first.err.includes(`systemd loads piayn.service from ${join(w.dir, "elsewhere", "piayn.service")}, not from ${w.unit}`)]).toEqual([1, true]);
    expect(w.sd.unit("piayn.service").enabled).toBe(false);
  }, 60_000);

  test("install: a start that fails (systemd: failed) or does not answer in time: systemd's status and the journal's last 30 lines, exit 1; a systemctl step that fails stops there", async () => {
    const w = world();
    const args = live(w);
    w.sd.set("start-state", "failed");
    w.sd.set("journal", Array.from({ length: 40 }, (_, i) => `journal line ${i + 1}`).join("\n") + "\n");
    const failed = await run(w, ["service", "install", ...args]);
    expect(failed.code).toBe(1);
    expect(failed.err).toContain(`piayn did not come up at http://127.0.0.1:${web.port}/: systemd says it is failed (failed)`);
    expect(failed.out).toContain("\nsystemd: failed (failed), result exit-code, the main process's last exit status 3\n"); // (not systemctl status: its process tree has every command line)
    expect([failed.out.includes("journal line 11\n"), failed.out.includes("journal line 40\n"), failed.out.includes("journal line 10\n")]).toEqual([true, true, false]);
    expect(failed.out).toContain(`The service stays installed and enabled (systemd starts it again after a failure). Fix what its log says, then \`${BUN} ${ROOT}/bin/piayn.ts service restart\`.`);
    expect(w.sd.verbs().slice(-2)).toEqual(["show piayn.service -p ActiveState -p SubState -p Result -p ExecMainStatus", "journalctl -u piayn.service --no-pager -n 30"]);
    // it runs, and its address answers, but nothing holds its home's lock (another program has the port): the limit
    w.sd.set("start-state", undefined);
    w.sd.set("server-lock", undefined);
    const other = await run(w, ["service", "install", ...args, "--thinking", "low"], { PIAYN_SERVICE_WAIT_MS: "1000" });
    expect([other.code, other.err.includes("something answers there, but no piayn holds the home's lock (is the port another program's?)")]).toEqual([1, true]);
    // nothing answers (127.0.0.2: this file's listener is on 127.0.0.1 only)
    const silent = await run(w, ["service", "install", "--home", w.serverHome, "--host", "127.0.0.2", "--port", String(web.port)], { PIAYN_SERVICE_WAIT_MS: "1000" });
    expect([silent.code, silent.err.includes("piayn did not come up at http://127.0.0.2:"), silent.err.includes("it did not answer within 1 s")]).toEqual([1, true, true]);
    // a step that fails: what systemctl said, and nothing after it (it runs: enable, then it would restart)
    w.sd.set("fail/enable", "Failed to enable unit: Access denied\n");
    const fails = await run(w, ["service", "install", ...live(w, "--thinking", "minimal")]);
    expect(fails.code).toBe(1);
    expect(fails.err).toContain("systemctl --user enable piayn.service failed (exit 1: Failed to enable unit: Access denied). The unit is at");
    expect(w.sd.verbs().at(-1)).toBe("enable piayn.service");
  }, 60_000);

  test("install: PIAYN_SERVICE_UNIT (a check's transient unit) is refused: install and uninstall only ever act on piayn.service", async () => {
    const w = world();
    for (const sub of ["install", "uninstall"]) {
      const r = await run(w, ["service", sub], { PIAYN_SERVICE_UNIT: "piayn-test-x.service" });
      expect([sub, r.code, r.err.includes(`PIAYN_SERVICE_UNIT is set: service ${sub} only ever acts on piayn.service`)]).toEqual([sub, 2, true]);
    }
    expect([existsSync(w.unit), untouched(w)]).toEqual([false, true]);
  }, 30_000);

  test("uninstall, to the end (Stage 6.7c, D362): disable --now, the file removed, daemon-reload; reset-failed for a unit that had failed; nothing to remove is fine", async () => {
    const w = (watched = world());
    expect((await run(w, ["service", "install", ...live(w)])).code).toBe(0);
    const before = w.sd.verbs().length;
    const gone = await run(w, ["service", "uninstall"]);
    expect([gone.code, gone.err, existsSync(w.unit)]).toEqual([0, "", false]);
    expect(w.sd.verbs().slice(before)).toEqual(["show piayn.service -p LoadState", "disable --now piayn.service", "daemon-reload", "show piayn.service -p ActiveState"]);
    expect(w.sd.unit("piayn.service")).toEqual({ fragment: undefined, active: "inactive", enabled: false, starts: 1 });
    for (const line of ["systemctl --user disable --now piayn.service", `removed ${w.unit}`, "systemctl --user daemon-reload", "piayn's systemd service is gone", `${BUN} ${ROOT}/bin/piayn.ts service install ...`]) expect([line, gone.out.includes(line)]).toEqual([line, true]);
    const none = await run(w, ["service", "uninstall"]);
    expect([none.code, none.out, w.sd.verbs().length]).toEqual([0, `no unit at ${w.unit}: nothing to remove\n`, before + 4]);

    // one that had failed (systemd keeps it, failed, until reset-failed)
    expect((await run(w, ["service", "install", ...live(w)])).code).toBe(0);
    w.sd.set("units/piayn.service.active", "failed\n");
    const n = w.sd.verbs().length;
    expect((await run(w, ["service", "uninstall"])).code).toBe(0);
    expect(w.sd.verbs().slice(n)).toEqual(["show piayn.service -p LoadState", "disable --now piayn.service", "daemon-reload", "show piayn.service -p ActiveState", "reset-failed piayn.service"]);
    expect(w.sd.trapped()).toEqual([]);
    watched = undefined;
  }, 60_000);

  test("uninstall: a file piayn did not write, or a link, only with --force (what a link pointed to stays); a folder never; one systemd does not know is only removed; a disable that fails removes nothing", async () => {
    const w = world();
    place(w);
    writeFileSync(w.unit, "[Service]\nExecStart=/bin/true\n");
    const foreign = await run(w, ["service", "uninstall"]);
    expect([foreign.code, foreign.err.includes("piayn did not write it): not removed (--force removes it)"), existsSync(w.unit), w.sd.calls()]).toEqual([1, true, true, []]);
    // (systemd has never loaded it: this fake's daemon-reload did not run, so no disable)
    const forced = await run(w, ["service", "uninstall", "--force"]);
    expect([forced.code, existsSync(w.unit)]).toEqual([0, false]);
    expect(w.sd.verbs()).toEqual(["show piayn.service -p LoadState", "daemon-reload", "show piayn.service -p ActiveState"]);

    const target = join(w.dir, "linked.service");
    writeFileSync(target, cli(w, ["service", "print", ...SERVE]).out);
    symlinkSync(target, w.unit);
    const linked = await run(w, ["service", "uninstall"]);
    expect([linked.code, linked.err.includes("a link"), lstatSync(w.unit).isSymbolicLink()]).toEqual([1, true, true]);
    expect((await run(w, ["service", "uninstall", "--force"])).code).toBe(0);
    expect([existsSync(w.unit), existsSync(target)]).toEqual([false, true]);

    mkdirSync(w.unit);
    const n = w.sd.calls().length;
    for (const args of [["service", "uninstall", "--force"], ["service", "install", "--force", ...SERVE]]) {
      const folder = await run(w, args);
      expect([args[1], folder.code, folder.err.includes("is a folder: not touched"), lstatSync(w.unit).isDirectory()]).toEqual([args[1], 1, true, true]);
    }
    expect(w.sd.calls().length).toBe(n);
    rmSync(w.unit, { recursive: true });

    // (Stage 6.7h) systemd that does not answer: nothing removed (else it could keep running, enabled, without its file)
    expect((await run(w, ["service", "install", ...live(w)])).code).toBe(0);
    w.sd.set("fail/show", "Failed to connect to bus: No such file or directory\n");
    const noBus = await run(w, ["service", "uninstall"]);
    expect([noBus.code, noBus.err.includes("systemctl --user show piayn.service -p LoadState failed (exit 1: Failed to connect to bus"), existsSync(w.unit)]).toEqual([1, true, true]);
    w.sd.set("fail/show", undefined);
    expect((await run(w, ["service", "uninstall"])).code).toBe(0);

    // a disable that fails: what systemctl said, the file kept, nothing after it
    expect((await run(w, ["service", "install", ...live(w)])).code).toBe(0);
    w.sd.set("fail/disable", "Failed to disable unit: Access denied\n");
    const m = w.sd.verbs().length;
    const denied = await run(w, ["service", "uninstall"]);
    expect([denied.code, denied.err.includes("systemctl --user disable --now piayn.service failed (exit 1: Failed to disable unit: Access denied)"), existsSync(w.unit)]).toEqual([1, true, true]);
    expect(w.sd.verbs().slice(m)).toEqual(["show piayn.service -p LoadState", "disable --now piayn.service"]);
    expect(w.sd.trapped()).toEqual([]);
  }, 60_000);

  test("the environment: piayn's settings copied when set (a relative home resolved), keys and test switches never; $XDG_CONFIG_HOME when absolute", async () => {
    const w = world();
    const r = cli(w, ["service", "print", "--home", "~/ph"], { PIAYN_HOME: "rel/home", PIAYN_MODELS_JSON: "~/m.json", PIAYN_THINKING: "high", CLIPROXYAPI_API_KEY: "sk-unit-secret", PIAYN_HDR_X_KEY: "hdr-unit-secret", PIAYN_STUB: "1", PIAYN_GH: "/x/gh", PIAYN_SANDBOX_NET: "off" }); // (Stage 7.0d, D377: a variable that means nothing now, copied never, no note)
    expect(r.code).toBe(0);
    // (serve would resolve a relative path from the unit's working directory, the checkout: made absolute from here)
    expect(r.out.match(/^Environment=.*$/gm)).toEqual([`Environment="PATH=${w.path}"`, `Environment="PIAYN_HOME=${join(w.home, "rel/home")}"`, `Environment="PIAYN_THINKING=high"`, `Environment="PIAYN_MODELS_JSON=${join(w.home, "m.json")}"`]);
    expect(r.out).toContain(` --home ${join(w.home, "ph")}\n`);
    for (const s of ["sk-unit-secret", "hdr-unit-secret", "PIAYN_STUB", "PIAYN_GH", "SANDBOX"]) expect(r.out).not.toContain(s);
    expect(r.err).not.toContain("SANDBOX");

    const xdg = join(w.dir, "xdg");
    w.sd.set("unitdir", `${join(xdg, "systemd", "user")}\n`); // (a manager with the same XDG_CONFIG_HOME)
    const inXdg = await run(w, ["service", "install", ...live(w)], { XDG_CONFIG_HOME: xdg });
    expect([inXdg.code, inXdg.err]).toEqual([0, ""]);
    expect([existsSync(join(xdg, "systemd", "user", "piayn.service")), existsSync(w.unit)]).toEqual([true, false]);
    w.sd.set("unitdir", `${join(w.home, ".config", "systemd", "user")}\n`);
    const relative = await run(w, ["service", "install", ...live(w)], { XDG_CONFIG_HOME: "relative" });
    expect([relative.code, relative.err]).toEqual([0, ""]);
    expect(existsSync(w.unit)).toBe(true);
  }, 60_000);

  test("(Stage 6.7d) start, stop, restart, status, logs: systemctl's and journalctl's own output and code; start and restart wait as install does; not installed: exit 1", async () => {
    const w = world();
    const self = `${BUN} ${ROOT}/bin/piayn.ts`;
    for (const sub of ["start", "stop", "restart", "status", "logs"]) {
      const r = await run(w, ["service", sub]);
      expect([sub, r.code, r.err]).toEqual([sub, 1, `piayn: piayn.service is not installed: \`${self} service install <serve options>\` first\n`]);
    }
    const LOOK = "show piayn.service -p LoadState -p FragmentPath -p NeedDaemonReload", CAT = "cat piayn.service --no-pager";
    expect(new Set(w.sd.verbs())).toEqual(new Set([LOOK]));
    expect((await run(w, ["service", "install", ...live(w)])).code).toBe(0);
    const at = `http://127.0.0.1:${web.port}/`;
    let n = w.sd.verbs().length;
    const since = () => { const all = w.sd.verbs(), v = all.slice(n).filter((x) => !x.includes("-p ActiveState -p SubState")); n = all.length; return v; };

    const status = await run(w, ["service", "status"]);
    expect([status.code, status.out]).toEqual([0, `● piayn.service - piayn (Pi All You Need) server\n     Loaded: loaded (${w.unit}; enabled)\n     Active: active (running)\naddress ${at}: answers\n`]);
    expect(since()).toEqual([LOOK, CAT, "status piayn.service --no-pager"]);

    const stop = await run(w, ["service", "stop"]);
    expect([stop.code, stop.out]).toEqual([0, `systemctl --user stop piayn.service\npiayn.service is stopped; it starts again at login (or boot) while it is enabled: \`${self} service uninstall\` removes it\n`]);
    expect([since(), w.sd.unit("piayn.service").active]).toEqual([[LOOK, "stop piayn.service"], "inactive"]);
    expect((await run(w, ["service", "status"])).code).toBe(3); // (systemctl status of a stopped unit)
    since();

    const start = await run(w, ["service", "start"]);
    expect([start.code, start.err]).toEqual([0, ""]);
    expect(start.out).toBe(`systemctl --user start piayn.service\nwaiting for piayn at ${at} ...\npiayn runs at ${at} (piayn.service)\n`);
    expect(since()).toEqual([LOOK, CAT, "start piayn.service"]);
    const restart = await run(w, ["service", "restart"]);
    expect([restart.code, restart.out.startsWith("systemctl --user restart piayn.service\nwaiting for piayn"), since()]).toEqual([0, true, [LOOK, CAT, "restart piayn.service"]]);
    expect(w.sd.unit("piayn.service").starts).toBe(3);

    w.sd.set("journal", Array.from({ length: 250 }, (_, i) => `journal line ${i + 1}`).join("\n") + "\n");
    const logs = await run(w, ["service", "logs"]);
    expect([logs.code, logs.out.split("\n").length - 1, logs.out.startsWith("journal line 51\n")]).toEqual([0, 200, true]);
    expect((await run(w, ["service", "logs", "-n", "2"])).out).toBe("journal line 249\njournal line 250\n");
    expect((await run(w, ["service", "logs", "-f"])).code).toBe(0);
    expect(since().filter((v) => v.startsWith("journalctl ") || v === CAT)).toEqual(["journalctl -u piayn.service --no-pager -n 200", "journalctl -u piayn.service --no-pager -n 2", "journalctl -u piayn.service --no-pager -n 200 -f"]);

    // a start that fails: as install's (status, the journal's last 30 lines); a systemctl that fails: its code and words
    w.sd.set("start-state", "failed");
    const failed = await run(w, ["service", "restart"]);
    expect([failed.code, failed.err.includes(`piayn did not come up at ${at}: systemd says it is failed (failed)`), failed.out.includes("journal line 221\n"), failed.out.includes("journal line 220\n")]).toEqual([1, true, true, false]);
    w.sd.set("fail/stop", "Failed to stop piayn.service: Access denied\n");
    w.sd.set("fail/stop.code", "5");
    const denied = await run(w, ["service", "stop"]);
    expect([denied.code, denied.err]).toEqual([5, "Failed to stop piayn.service: Access denied\n"]);
    expect(w.sd.trapped()).toEqual([]);
  }, 60_000);

  test("(Stage 6.7d) PIAYN_SERVICE_UNIT: a check's transient piayn-test-<name>.service, its address from the file systemd-run wrote; any other name: exit 2", async () => {
    const w = world();
    const transient = join(w.dir, "piayn-test-x.service");
    // (systemd-run's transient file: every word quoted)
    writeFileSync(transient, `[Service]\nExecStart=\nExecStart="${BUN}" "${ROOT}/bin/piayn.ts" "serve" "--supervise" "--home" "${w.serverHome}" "--host" "127.0.0.1" "--port" "${web.port}"\n`);
    w.sd.set("units/piayn-test-x.service.fragment", `${transient}\n`);
    w.sd.set("units/piayn-test-x.service.active", "active\n");
    const status = await run(w, ["service", "status"], { PIAYN_SERVICE_UNIT: "piayn-test-x.service" });
    expect([status.code, status.out.includes("● piayn-test-x.service"), status.out.endsWith(`address http://127.0.0.1:${web.port}/: answers\n`)]).toEqual([0, true, true]);
    for (const unit of ["piayn.service", "piayn-other.service", "tmux.service"]) {
      const r = await run(w, ["service", "status"], { PIAYN_SERVICE_UNIT: unit });
      expect([unit, r.code, r.err.includes("PIAYN_SERVICE_UNIT takes a check's transient unit")]).toEqual([unit, 2, true]);
    }
    expect(w.sd.verbs()).toEqual(["show piayn-test-x.service -p LoadState -p FragmentPath -p NeedDaemonReload", "cat piayn-test-x.service --no-pager", "status piayn-test-x.service --no-pager"]);
  }, 30_000);

  test("(Stage 6.7d) unitServe: the address and home from a unit's file (unitText's quoting, systemd-run's, Environment=), else serve's defaults", () => {
    const text = unitText({ exec: "/opt/my bun/bun", repo: "/srv/a%b", serve: ["--host", "100.64.0.7", "--port", "18790", "--home", "/h o%m$e", "--model", 'a "b"'], env: { PATH: "/usr/bin" } });
    expect(unitServe(text, "/home/u")).toEqual({ host: "100.64.0.7", port: 18790, home: "/h o%m$e" });
    const env = unitText({ exec: "/b", repo: "/r", serve: [], env: { PIAYN_HOST: "::1", PIAYN_PORT: "18791", PIAYN_HOME: "/var/p h" } });
    expect(unitServe(env, "/home/u")).toEqual({ host: "::1", port: 18791, home: "/var/p h" });
    expect(unitServe(unitText({ exec: "/b", repo: "/r", serve: [], env: {} }), "/home/u")).toEqual({ host: "127.0.0.1", port: SERVE_PORT, home: "/home/u/.piayn" });
    expect(unitServe('[Service]\nExecStart=\nExecStart="/b" "/r/bin/piayn.ts" "serve" "--port" "1" "--home" "/x"\n', "/h")).toEqual({ host: "127.0.0.1", port: 1, home: "/x" });
    expect([unitServe("[Service]\n", "/h"), unitServe("ExecStart=/bin/true\n", "/h")]).toEqual([undefined, undefined]);
    expect(unitWords(`a "b c" 'd e' f\\ g "h\\"i" $$x %%y`)).toEqual(["a", "b c", "d e", "f g", 'h"i', "$x", "%y"]);
  });

  test("(Stage 6.9k, D371) unitServe of a file and its drop-ins (systemctl cat): merged as systemd merges them", () => {
    const base = unitText({ exec: "/b", repo: "/r", serve: ["--host", "127.0.0.1"], env: { PIAYN_PORT: "18790", PIAYN_HOME: "/h1" } });
    const cat = (...dropins: string[]) => [`# /u/piayn.service\n${base}`, ...dropins.map((d, i) => `# /u/piayn.service.d/${i}.conf\n${d}`)].join("\n");
    expect(unitServe(cat(), "/home/u")).toEqual({ host: "127.0.0.1", port: 18790, home: "/h1" });
    // systemctl --user edit's file: its comments, then [Service] with a later value: that one wins
    const edit = "### Editing /u/piayn.service.d/override.conf\n### Anything between here and the comment below will become the contents of the drop-in file\n\n[Service]\nEnvironment=PIAYN_PORT=18795\n\n### Edits below this comment will be discarded\n#Environment=PIAYN_PORT=1\n";
    expect(unitServe(cat(edit), "/home/u")).toEqual({ host: "127.0.0.1", port: 18795, home: "/h1" });
    // an empty Environment= drops what came before; UnsetEnvironment= a name, or a name=value that matches
    expect(unitServe(cat("[Service]\nEnvironment=\nEnvironment=PIAYN_PORT=18796\n"), "/home/u")).toEqual({ host: "127.0.0.1", port: 18796, home: "/home/u/.piayn" });
    expect(unitServe(cat("[Service]\nUnsetEnvironment=PIAYN_PORT PIAYN_HOME=/other\n"), "/home/u")).toEqual({ host: "127.0.0.1", port: SERVE_PORT, home: "/h1" });
    expect(unitServe(cat("[Service]\nUnsetEnvironment=PIAYN_PORT\n", "[Service]\nUnsetEnvironment=\n"), "/home/u")).toEqual({ host: "127.0.0.1", port: 18790, home: "/h1" });
    // a new command (an empty ExecStart= first, as systemd wants for Type=simple); a line continued with \; another section's lines are not the service's
    expect(unitServe(cat('[Service]\nExecStart=\nExecStart=/b /r/bin/piayn.ts serve --supervise \\\n  --host ::1 --port 18797\n'), "/home/u")).toEqual({ host: "::1", port: 18797, home: "/h1" });
    expect(unitServe(cat("[Unit]\nEnvironment=PIAYN_PORT=1\n[Install]\nEnvironment=PIAYN_PORT=2\n"), "/home/u")?.port).toBe(18790);
    // an EnvironmentFile= is not read: said (an empty one drops it)
    expect(unitServe(cat("[Service]\nEnvironmentFile=-/etc/piayn.env\n"), "/home/u")).toEqual({ host: "127.0.0.1", port: 18790, home: "/h1", envFiles: true });
    expect(unitServe(cat("[Service]\nEnvironmentFile=/a\n", "[Service]\nEnvironmentFile=\n"), "/home/u")?.envFiles).toBeUndefined();
    // each file's sections are its own (cat's "# <path>" line of a file that is there starts one): an assignment before a
    // file's first section is not one, as systemd ignores it; a comment between continued lines is skipped
    const real = join(tmp, "cat-dropin.conf");
    writeFileSync(real, "");
    const files = `# /u/piayn.service\n${base}\n# ${real}\nEnvironment=PIAYN_PORT=1\n[Service]\nEnvironment=PIAYN_HOME=/h2 \\\n# a note\n  PIAYN_PORT=18798\n`;
    expect(unitServe(files, "/home/u")).toEqual({ host: "127.0.0.1", port: 18798, home: "/h2" });
    expect(unitServe("Environment=PIAYN_PORT=1\nExecStart=/b serve\n", "/home/u")).toBeUndefined();
    // %h is the home; $ is plain in Environment= ($$ too); what piayn cannot expand, or a port that is not one: not known
    expect(unitServe(cat("[Service]\nEnvironment=PIAYN_HOME=%h/p$$x\n"), "/home/u")).toEqual({ host: "127.0.0.1", port: 18790, home: "/home/u/p$$x" });
    expect(unitServe(cat("[Service]\nEnvironment=PIAYN_HOME=/%%h\n"), "/home/u")?.home).toBe("/%h");
    for (const d of ["Environment=PIAYN_HOME=%t/p", "Environment=PIAYN_PORT=8x", "Environment=PIAYN_PORT=70000", "ExecStart=\nExecStart=/b /r/bin/piayn.ts serve --port ${P}", "ExecStart=\nExecStart=/b /r/bin/piayn.ts serve --host $H"]) {
      expect([d, unitServe(cat(`[Service]\n${d}\n`), "/home/u")]).toEqual([d, undefined]);
    }
    expect(unitServe(cat('[Service]\nExecStart=\nExecStart=/b /r/bin/piayn.ts serve --home "%h/a$$b" --port 1\n'), "/home/u")).toEqual({ host: "127.0.0.1", port: 1, home: "/home/u/a$b" });
  });

  test("(Stage 6.9k, D371) start, restart, status and install wait at the address systemd runs it with: a drop-in's Environment= (systemctl --user edit) counts", async () => {
    const w = world();
    const moved = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => Response.json({ version: "moved" }) });
    try {
      mkdirSync(join(w.serverHome, "data"), { recursive: true });
      w.sd.set("server-lock", join(w.serverHome, "data", "piayn.lock"));
      const opts = ["--home", w.serverHome, "--host", "127.0.0.1"];
      expect((await run(w, ["service", "install", ...opts], { PIAYN_PORT: String(web.port) })).code).toBe(0);
      // the user's own drop-in, read by systemd at its next reload (systemctl --user edit reloads)
      const dropin = join(`${w.unit}.d`, "override.conf");
      mkdirSync(join(dropin, ".."), { recursive: true });
      writeFileSync(dropin, `[Service]\nEnvironment=PIAYN_PORT=${moved.port}\n`);
      w.sd.set("units/piayn.service.dropins", `${dropin}\n`);
      const at = `http://127.0.0.1:${moved.port}/`;
      const restart = await run(w, ["service", "restart"]);
      expect([restart.code, restart.err]).toEqual([0, ""]);
      expect(restart.out).toBe(`systemctl --user restart piayn.service\nwaiting for piayn at ${at} ...\npiayn runs at ${at} (piayn.service)\n`);
      const start = await run(w, ["service", "start"]);
      expect(start.out.endsWith(`piayn runs at ${at} (piayn.service)\n`)).toBe(true);
      const status = await run(w, ["service", "status"]);
      expect(status.out.endsWith(`address ${at}: answers\n`)).toBe(true);
      // install again (another option: it restarts) waits there too
      const again = await run(w, ["service", "install", ...opts, "--thinking", "high"], { PIAYN_PORT: String(web.port) });
      expect([again.code, again.out.includes(`waiting for piayn at ${at} ...`), again.out.includes(`runs as the systemd user service piayn.service at ${at}`)]).toEqual([0, true, true]);
      // systemd has not read a change (no reload since): said
      w.sd.set("units/piayn.service.needreload", "");
      expect((await run(w, ["service", "status"])).out).toContain("note: systemd has not read piayn.service's files since they changed (`systemctl --user daemon-reload` reads them)");
      // an EnvironmentFile=: said; cat that fails: the unit's file alone (the address in it); one not known: said, not waited for
      writeFileSync(dropin, `[Service]\nEnvironment=PIAYN_PORT=${moved.port}\nEnvironmentFile=-${join(w.dir, "none.env")}\n`);
      expect((await run(w, ["service", "status"])).out).toContain("note: piayn.service has an EnvironmentFile=, which piayn does not read: the address below is from its ExecStart= and Environment= only\n");
      w.sd.set("fail/cat", "Failed to cat\n");
      expect((await run(w, ["service", "restart"])).out.endsWith(`piayn runs at http://127.0.0.1:${web.port}/ (piayn.service)\n`)).toBe(true);
      w.sd.set("fail/cat", undefined);
      writeFileSync(dropin, "[Service]\nEnvironment=PIAYN_PORT=%t\n");
      const unknown = await run(w, ["service", "restart"]);
      expect([unknown.code, unknown.out.endsWith("piayn.service is started (its address is not known here: see `" + `${BUN} ${ROOT}/bin/piayn.ts service status\`)\n`)]).toEqual([0, true]);
      expect(w.sd.trapped()).toEqual([]);
    } finally { moved.stop(true); }
  }, 60_000);

  test("(Stage 6.9k) a unit an older piayn wrote (before Stage 6.7h: no StartLimitIntervalSec=0): status, start and restart say to install again, with its options", async () => {
    const w = world();
    const self = `${BUN} ${ROOT}/bin/piayn.ts`;
    mkdirSync(join(w.unit, ".."), { recursive: true });
    const opts = ["--host", "127.0.0.2", "--port", String(web.port)]; // (nothing answers there: this file's listener is on 127.0.0.1)
    const now = cli(w, ["service", "print", ...opts, "--model", "a b"], { PIAYN_HOME: "/srv/piayn home" }).out;
    expect(now).toContain("\nStartLimitIntervalSec=0\n");
    const old = now.replace(/\n# A restart from the app[^\n]*\n#[^\n]*\nStartLimitIntervalSec=0\n/, "\n");
    expect(old).not.toContain("StartLimit");
    writeFileSync(w.unit, old);
    w.sd.set("units/piayn.service.fragment", `${w.unit}\n`);
    const say = `note: ${w.unit} was written by an older piayn (it lacks StartLimitIntervalSec=0): \`${self} service install --host 127.0.0.2 --port ${web.port} --model 'a b'\` writes this one's and restarts it (in a shell with the same PIAYN_HOME: the unit has them from the one that installed it)\n`;
    for (const sub of ["status", "start", "restart"]) expect([sub, (await run(w, ["service", sub], { PIAYN_SERVICE_WAIT_MS: "300" })).out.includes(say)]).toEqual([sub, true]);
    for (const sub of ["stop", "logs"]) expect([sub, (await run(w, ["service", sub])).out.includes("older piayn")]).toEqual([sub, false]);
    // Stage 6.4n's (KillMode=control-group too): both said; a drop-in that adds the line counts; the current unit, or one piayn did not write: nothing
    writeFileSync(w.unit, old.replace("KillMode=mixed", "KillMode=control-group"));
    expect((await run(w, ["service", "status"])).out).toContain("(it lacks StartLimitIntervalSec=0, KillMode=mixed)");
    const dropin = join(`${w.unit}.d`, "limit.conf");
    mkdirSync(join(dropin, ".."));
    writeFileSync(dropin, "[Unit]\nStartLimitIntervalSec=0\n");
    w.sd.set("units/piayn.service.dropins", `${dropin}\n`);
    expect((await run(w, ["service", "status"])).out).toContain("(it lacks KillMode=mixed)");
    w.sd.set("units/piayn.service.dropins", undefined);
    for (const text of [now, old.replace(/^# piayn's[^\n]*\n/, "")]) {
      writeFileSync(w.unit, text);
      expect((await run(w, ["service", "status"])).out).not.toContain("older piayn");
    }
    expect(w.sd.trapped()).toEqual([]);
  }, 60_000);

  test("usage: no or an unknown subcommand, an option serve does not take, a bad value: exit 2, nothing written", () => {
    const w = world();
    for (const [args, msg] of [
      [["service"], "service needs install, uninstall, print, start, stop, restart, status or logs"],
      [["service", "begin"], "service needs install, uninstall"],
      [["service", "start", "--now"], "service start does not take \"--now\" (it takes nothing)"],
      [["service", "status", "piayn"], "service status does not take"],
      [["service", "logs", "-n"], "-n needs a number of lines"],
      [["service", "logs", "--lines", "x"], "--lines needs a number of lines"],
      [["service", "logs", "-n", "100001"], "-n needs a number of lines from 0 to 100000"],
      [["service", "logs", "--since", "1h"], "(only -f and -n N)"],
      [["service", "install", "--sandbox-net", "off"], "service install does not take --sandbox-net (serve's options"], // (Stage 7.0d, D377: as any option serve does not take)
      [["service", "install", "--bogus"], "--bogus"],
      [["service", "install", "stray"], "stray"],
      [["service", "install", "--port", "99999"], "--port must be a number"],
      [["service", "install", "--port"], "--port needs a value"],
      [["service", "install", "--port", "--host"], "--port needs a value"],
      [["service", "install", "--thinking", "bogus"], "--thinking must be one of"],
      [["service", "install", "--code-mode", "bogus"], "--code-mode must be one of"],
      [["service", "install", "--auth", "bogus"], "--auth must be"],
      [["service", "install", "--model", "a\nb"], "control character"],
      [["service", "install", "--port", "99999", "--port", "80"], "--port is given twice"],
      [["service", "install", "--home", ""], "--home needs a non-empty directory"],
      [["service", "install", "--home", " "], "--home needs a non-empty directory"],
      [["service", "install", "--host", "0.0.0.0"], "refusing to bind 0.0.0.0"],
      [["service", "install", "--host", "192.168.1.5"], "refusing to bind 192.168.1.5 without login"],
      [["service", "print", "--force"], "--force"],
      [["service", "uninstall", "--port", "1"], "--port"],
    ] as const) {
      const r = cli(w, [...args]);
      expect([args.join(" "), r.code, r.err.includes(msg)]).toEqual([args.join(" "), 2, true]);
    }
    // the settings the unit copies, checked as serve checks them when no option stands in for them
    for (const [env, msg] of [
      [{ PIAYN_MODEL: "a\nb" }, "PIAYN_MODEL has a control character"],
      [{ PIAYN_PORT: "abc" }, "--port must be a number from 0 to 65535 (got abc) (from PIAYN_PORT)"],
      [{ PIAYN_THINKING: "bogus" }, "(from PIAYN_THINKING)"],
      [{ PIAYN_AUTH: "bogus" }, "(from PIAYN_AUTH)"],
      [{ PIAYN_CODE_MODE: "x" }, "(from PIAYN_CODE_MODE)"],
      [{ PIAYN_HOST: "" }, "refusing to bind (empty)"],
      [{ PIAYN_HOST: "10.0.0.1" }, "from PIAYN_HOST"],
    ] as const) {
      const bad = cli(w, ["service", "install"], env);
      expect([JSON.stringify(env), bad.code, bad.err.includes(msg)]).toEqual([JSON.stringify(env), 2, true]);
    }
    expect(cli(w, ["service", "print", "--port", "18790", "--host", "127.0.0.1"], { PIAYN_PORT: "abc", PIAYN_HOST: "10.0.0.1" }).code).toBe(0); // (the options win)
    expect(cli(w, ["service", "print", "--host", "10.0.0.1", "--auth", "token"], { PIAYN_ALLOW_HOST: "10.0.0.1" }).code).toBe(0);
    // --supervise is always there, once
    expect(cli(w, ["service", "print", "--supervise", ...SERVE]).out).toContain(`\n${exec()}\n`);
    expect([existsSync(join(w.home, ".config")), untouched(w)]).toEqual([false, true]);
  }, 60_000);

  // (Stage 6.4p) scripts/service-check.sh runs against the real user manager, but only when asked, and only on units of
  // its own: transient piayn-test-<id>* units it stops; never the production unit, a unit file or a reload
  test("scripts/service-check.sh: does nothing without PIAYN_SERVICE_CHECK=1; only ever its own piayn-test-* units", () => {
    const script = join(ROOT, "scripts", "service-check.sh");
    expect(statSync(script).mode & 0o111).not.toBe(0);
    const w = world();
    const r = Bun.spawnSync([script], { env: { PATH: w.path, HOME: w.home }, stdout: "pipe", stderr: "pipe", timeout: 30_000 });
    expect([r.exitCode, r.stdout.toString().startsWith("skip: PIAYN_SERVICE_CHECK=1"), r.stderr.toString(), untouched(w)]).toEqual([0, true, "", true]);
    const text = readFileSync(script, "utf8");
    const code = text.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");
    // every unit it names is piayn-test-$ID…: the names it starts (systemd-run --unit=) and the ones it stops (UNITS)
    expect([...code.matchAll(/--unit="\$(\w+)"/g)].map((m) => m[1]).sort()).toEqual(["S", "unit"]);
    expect([...code.matchAll(/^\s*(\w+)=piayn-test-\$\{?ID\}?\w*;?/gm)].map((m) => m[1]).sort()).toEqual(["L", "S", "U"]);
    expect([...code.matchAll(/\brun "\$(\w+)"/g)].map((m) => m[1]).sort()).toEqual(["L", "U"]);
    // systemctl only to look, stop and forget its own units; no unit file, reload, enable or start
    expect([...new Set([...code.matchAll(/\bsc (\S+)/g)].map((m) => m[1]))].sort()).toEqual(["reset-failed", "show", "stop"]);
    expect(code.split("\n").filter((l) => !/^\s*echo /.test(l)).join("\n").match(/systemctl --user (\S+)/g)).toEqual(["systemctl --user \"$@\";", "systemctl --user list-units"]);
    for (const bad of ["daemon-reload", "enable", ".config/systemd", "service install", "service uninstall", "service start", "service stop", "--unit=piayn ", "--unit=piayn.", "~/.piayn", "$HOME/.piayn", "tmux"]) expect([bad, code.includes(bad)]).toEqual([bad, false]);
    // (Stage 6.7f) piayn's own service commands only on its unit U (PIAYN_SERVICE_UNIT: a piayn-test-* name, else exit 2),
    // and only status, logs and restart
    expect([...code.matchAll(/PIAYN_SERVICE_UNIT=(\S+)/g)].map((m) => m[1])).toEqual(['"$U.service"']);
    expect([...code.matchAll(/^\s*svc (\w+)/gm)].map((m) => m[1])).toEqual(["status", "logs", "restart"]);
    expect(code).toContain('svc(){ PIAYN_SERVICE_UNIT="$U.service" timeout 120 "$BUN" "$REPO/bin/piayn.ts" service "$@"; }');
    expect(code).toContain('[ "${PIAYN_SERVICE_CHECK:-}" != 1 ]');
    expect(code).toContain("trap cleanup EXIT");
    expect(code).toContain("--host 127.0.0.1");
  });

  test("(Stage 6.7g) the guide and the four READMEs: one command (piayn service install, after bun link), no systemctl steps of the user's own, the restart after an update", () => {
    const guide = readFileSync(join(ROOT, "GUIDE.md"), "utf8");
    const section = guide.slice(guide.indexOf("### Running as a systemd user service"), guide.indexOf("## Providers and models"));
    const install = `piayn service install --host <your Tailscale IP> --port ${SERVE_PORT}`;
    for (const s of ["bun link", install, "piayn service status", "piayn service logs -f", "piayn service restart", "piayn service uninstall", "git pull && bun install --frozen-lockfile", "/usr/local/bin/bun bin/piayn.ts service install", "loginctl enable-linger", "systemctl --user edit piayn"]) expect([s, section.includes(s)]).toEqual([s, true]);
    for (const s of ["**piayn never runs", "systemctl --user daemon-reload &&", "service install --force …`, then"]) expect([s, section.includes(s)]).toEqual([s, false]);
    for (const f of ["README.md", "README.ko.md", "README.ja.md", "README.zh-CN.md"]) {
      const r = readFileSync(join(ROOT, f), "utf8");
      expect([f, r.includes(install), r.includes("piayn service restart"), r.includes("systemctl --user daemon-reload")]).toEqual([f, true, true, false]);
    }
  });

  test("help: `piayn help service` and `piayn service --help` list the subcommands and every option it passes on", () => {
    expect(COMMANDS).toContain("service");
    expect(earlyRequest(["service", "--help"])).toEqual({ help: "service" });
    expect(earlyRequest(["service", "install", "-h"])).toEqual({ help: "service" });
    const h = helpText("service");
    for (const s of ["piayn service install", "piayn service uninstall", "piayn service print", "piayn service start | stop | restart | status", "piayn service logs [-f] [-n N]", "--force", "systemctl --user", "KillMode=mixed", ...SERVICE_VALUE_OPTIONS.map((o) => `--${o}`), ...SERVICE_FLAGS.map((o) => `--${o}`)]) expect([s, h.includes(s)]).toEqual([s, true]);
    expect(helpText()).toContain("  service ");
    const w = world();
    const r = cli(w, ["help", "service"]);
    expect([r.code, r.out]).toEqual([0, `${h}`]);
  }, 30_000);
});
