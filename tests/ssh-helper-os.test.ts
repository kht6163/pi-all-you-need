// The SSH remote helper on macOS and Windows, and the helper methods other stages need (Stage 3.9d2, D168; the wiki's
// SSH remote projects design §6.2, §6.9, §6.10, §7.7, §7.8). This machine is Linux, so the other OSes are tested
// through their seams:
// - the win32 path flavor of the helper's confinement (path.win32 over a fake case-folding file system: case-insensitive
//   containment, UNC / device paths, alternate data streams, reserved names and trailing dots refused);
// - the OS adapters (macOS ps, Windows taskkill / Win32_Process / whoami) with fake runners; Windows never kills by the
//   PID of a process that ended (Stage 6.9s, D374: no tree kill after the exit, a descendant only with the start time
//   it was seen with, no walk below a PID another process holds), and runCommand telling the adapter which kill is which;
// - the program a run starts (Stage 6.9r, D373): a bare name from PATH's absolute entries only, in the order libuv
//   (Windows) or execvp (posix) looks, over a fake file system, and runCommand taking the host OS's rules;
// - the cmd and PowerShell probes and their parser (Windows paths with blanks, cmd's \r\n), the platform and the bash
//   tool's shell choice (Git bash, never WSL's; pwsh; Windows PowerShell), PowerShell's -EncodedCommand;
// - the family probe through the fake ssh's sh / bash / cmd / PowerShell accounts;
// - the sftp install (the fixed batch, run by the real sftp against the private sshd when this machine has one, and by
//   a fake runner), the cat fallback, a Windows host without sftp;
// - authorize (posix modes, the same key once, refusals, a Windows administrator);
// - copyNew / appendExclude / countNew, which replace the server's bash scripts for a remote project.
// Run: bun test tests/ssh-helper-os.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, win32 } from "node:path";
import { confineWith, folderOf, POSIX, win32Bad, WIN32, type ConfineIo } from "../src/ssh/confine.ts";
import { createRemoteFs, rootState } from "../src/ssh/remote-fs.ts";
import {
  authorizeRemote, buildRemoteHelper, encodePowerShell, ensureHelper, FAMILY_PROBE, flavorOf, parseFamily, parseProbe, platformOf,
  probeCommandWindows, remoteFsPool, remoteFsSpawn, sftpInstallBatch, windowsShell, windowsShellArgv, HelperError,
  type HelperBundle, type HelperHost,
} from "../src/ssh/helper-client.ts";
import { authorizeKey, checkKeyLine, KeyError } from "../src/ssh/remote-keys.ts";
import { darwinAdapter, hostAdapter, ticksOf, windowsAdapter, type OsAdapter, type OsRun, type Tracking } from "../src/ssh/remote-os.ts";
import { checkRunParams, programFile, runCommand, type RunIo } from "../src/ssh/remote-run.ts";
import { SSH_FRAME } from "../src/ssh/types.ts";
import { absoluteWin32PathEntries } from "../src/search-path.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { poll } from "./helpers/poll.ts";
import { localChannels, type LocalChannels } from "./helpers/ssh-helper.ts";
import { fakeSsh, helperRuntime, sshCallEnv } from "./helpers/ssh.ts";
import { privateSshd, sshdAvailable, type PrivateSshd } from "./helpers/sshd.ts";

cleanEnv();
// (Stage 10.6f) this machine's OS adapter (Linux or macOS): the helper run here reads start times and groups with it
const HOST = hostAdapter();
const tmp = tmpHome("piayn-ssh-helper-os-");
const BUN = "/usr/local/bin/bun";
const chans: LocalChannels[] = [];
const procs: { kill: (s?: number) => void }[] = [];
afterAll(() => {
  for (const c of chans) for (const p of c.procs) try { p.kill(9); } catch {}
  for (const p of procs) try { p.kill(9); } catch {}
});
const rejection = async (p: Promise<unknown>): Promise<any> => { try { await p; } catch (e) { return e; } throw new Error("expected a rejection"); };
function host(name: string) {
  const home = join(tmp, name);
  mkdirSync(home, { recursive: true });
  const c = localChannels(home, { motd: "motd junk\n" });
  chans.push(c);
  return { home, c };
}
let bundle: HelperBundle;
beforeAll(async () => { bundle = await buildRemoteHelper(true); });
const hostOf = (c: LocalChannels, o: Partial<HelperHost> = {}): HelperHost => ({ open: c.open, family: "posix", runtime: helperRuntime(BUN), bundle, serverId: "srv-os", host: "h0123456789", ...o });

// ---- win32 confinement ------------------------------------------------------------------------------------------------

/** A fake Windows file system: stored names keep their case, lookups fold it; links resolve to their target. */
function fakeWinFs(dirs: string[], files: string[], links: Record<string, string>): ConfineIo & { stat(p: string): Promise<{ isDirectory(): boolean }> } {
  const P = win32;
  const kinds = new Map<string, { path: string; kind: "dir" | "file" | "link"; target?: string }>();
  for (const d of dirs) kinds.set(d.toLowerCase(), { path: d, kind: "dir" });
  for (const f of files) kinds.set(f.toLowerCase(), { path: f, kind: "file" });
  for (const [l, t] of Object.entries(links)) kinds.set(l.toLowerCase(), { path: l, kind: "link", target: t });
  const enoent = (p: string) => Object.assign(new Error(`ENOENT: ${p}`), { code: "ENOENT" });
  const realpath = async (p: string, depth = 0): Promise<string> => {
    if (depth > 20) throw Object.assign(new Error("ELOOP"), { code: "ELOOP" });
    const parts = P.resolve(p).split("\\");
    let cur = parts[0]!.toUpperCase();
    for (const part of parts.slice(1).filter(Boolean)) {
      const e = kinds.get(`${cur}\\${part}`.toLowerCase());
      if (!e) throw enoent(p);
      if (e.kind === "link") cur = await realpath(e.target!, depth + 1);
      else cur = e.path;
    }
    return cur;
  };
  return {
    realpath: (p) => realpath(p),
    lstat: async (p) => { const e = kinds.get(P.resolve(p).toLowerCase()); if (!e) throw enoent(p); return { isSymbolicLink: () => e.kind === "link" }; },
    stat: async (p) => { const r = await realpath(p); return { isDirectory: () => kinds.get(r.toLowerCase())?.kind === "dir" || /^[A-Z]:$/.test(r) }; },
  };
}

describe("the win32 flavor of the helper's confinement (§6.9, §7.8)", () => {
  const R = "C:\\Users\\u\\Proj";
  const io = fakeWinFs(["C:\\Users", "C:\\Users\\u", R, `${R}\\Sub`, "C:\\Users\\u\\Outside", `${R}-evil`, "D:\\Other"], [`${R}\\a.txt`, `${R}\\Sub\\b.txt`, "C:\\Users\\u\\Outside\\s.txt"],
    { [`${R}\\In`]: `${R}\\Sub`, [`${R}\\Out`]: "C:\\Users\\u\\Outside", [`${R}\\Dangling`]: `${R}\\Nowhere`, [`${R}\\Junction`]: "D:\\Other" });
  const confine = (p: string, cwd = R, tilde: string | null = null) => confineWith(io, WIN32, R, cwd, p, tilde).then((path) => ({ path }), (e) => ({ error: e?.code ?? e?.message }));
  const OUT = (p: string, why = "") => ({ error: `path outside the project: ${p}${why}` });

  test("one table: case-insensitive containment, the stored case answered, links, refusals", async () => {
    const table: [string, string, unknown][] = [
      ["a.txt", R, { path: `${R}\\a.txt` }],
      ["A.TXT", R, { path: `${R}\\a.txt` }], // NTFS folds case; realpath answers the stored name
      ["sub\\B.txt", R, { path: `${R}\\Sub\\b.txt` }],
      ["sub/b.txt", R, { path: `${R}\\Sub\\b.txt` }],
      ["c:\\users\\U\\PROJ\\sub", R, { path: `${R}\\Sub` }],
      ["new\\file.txt", R, { path: `${R}\\new\\file.txt` }],
      ["b.txt", `${R}\\Sub`, { path: `${R}\\Sub\\b.txt` }],
      ["..\\Outside\\s.txt", R, OUT("..\\Outside\\s.txt")],
      [`${R}-evil\\x`, R, OUT(`${R}-evil\\x`)],
      ["D:\\x", R, OUT("D:\\x")],
      ["in\\b.txt", R, { path: `${R}\\Sub\\b.txt` }],
      ["out\\s.txt", R, OUT("out\\s.txt")],
      ["junction\\x", R, OUT("junction\\x")],
      ["dangling", R, OUT("dangling", " (dangling symlink)")],
      ["\\\\server\\share\\x", R, OUT("\\\\server\\share\\x", " (a UNC or device path)")],
      ["//server/share/x", R, OUT("//server/share/x", " (a UNC or device path)")],
      ["\\\\?\\C:\\Users\\u\\Proj\\a.txt", R, OUT("\\\\?\\C:\\Users\\u\\Proj\\a.txt", " (a UNC or device path)")],
      ["\\\\.\\pipe\\x", R, OUT("\\\\.\\pipe\\x", " (a UNC or device path)")],
      ["a.txt:secret", R, OUT("a.txt:secret", " (an alternate data stream)")],
      ["C:\\Users\\u\\Proj\\a.txt::$DATA", R, OUT("C:\\Users\\u\\Proj\\a.txt::$DATA", " (an alternate data stream)")],
      ["con", R, OUT("con", " (a reserved device name)")],
      ["Sub\\NUL.txt", R, OUT("Sub\\NUL.txt", " (a reserved device name)")],
      ["com1", R, OUT("com1", " (a reserved device name)")],
      ["LPT9.log", R, OUT("LPT9.log", " (a reserved device name)")],
      ["console.txt", R, { path: `${R}\\console.txt` }],
      ["a.txt.", R, OUT("a.txt.", " (a name ending in a dot or a blank)")],
      ["a.txt ", R, OUT("a.txt ", " (a name ending in a dot or a blank)")],
      ["a<b", R, OUT("a<b", " (a character Windows does not allow)")],
      ["~\\a.txt", R, OUT("~\\a.txt", " (use a path relative to the project)")],
    ];
    for (const [p, cwd, want] of table) expect([p, await confine(p, cwd)]).toEqual([p, want]);
    expect(await confine("~\\a.txt", R, R)).toEqual({ path: `${R}\\a.txt` });
    expect([WIN32.inside("C:\\A\\b", "c:\\a"), WIN32.inside("C:\\ab", "C:\\a"), WIN32.inside("c:\\a", "C:\\A")]).toEqual([true, false, true]);
    expect([win32Bad("C:\\ok\\name.txt"), win32Bad("relative\\x")]).toEqual([undefined, undefined]);
  });

  test("folderOf: the first candidate inside the root, compared without case", async () => {
    expect(await folderOf(io, WIN32, R, ["c:\\users\\u\\proj\\SUB"])).toBe(`${R}\\Sub`);
    expect(await folderOf(io, WIN32, R, ["C:\\Users\\u\\Outside", "In"])).toBe(`${R}\\Sub`);
    expect(await folderOf(io, WIN32, R, ["Out", "D:\\x"])).toBe(R);
  });
});

// ---- OS adapters --------------------------------------------------------------------------------------------------------

describe("(Stage 10.8l, SR9 O4) the helper's kind and rootState: one rule for a Windows host's UNC and device paths", () => {
  test("kind (lstat or stat) answers missing for them without looking, as rootState does; a posix host's // is a path", async () => {
    const d = join(tmp, "o4-dir");
    mkdirSync(d, { recursive: true });
    // (this machine is posix: `//<dir>` is that folder here, so only the rule can make it missing)
    const paths = [`/${d}`, `//?/${d}`, `\\\\srv\\share\\x`, `\\\\?\\C:\\x`];
    const win = createRemoteFs(tmp, WIN32), posix = createRemoteFs(tmp, POSIX);
    const kinds = async (fs: typeof win, follow: boolean) => Promise.all(paths.map(async (path) => ((await fs.call("kind", [{ path, follow }], undefined)) as any).value));
    expect([await kinds(win, false), await kinds(win, true)]).toEqual([paths.map(() => "missing"), paths.map(() => "missing")]);
    expect(paths.map((p) => rootState(p, WIN32))).toEqual(paths.map(() => "project_missing"));
    expect([(await kinds(posix, false))[0], rootState(`/${d}`, POSIX)]).toEqual(["dir", "project_replaced"]);
  });
});

describe("the OS adapters (§6.9): macOS ps, Windows taskkill / Win32_Process / whoami, with fake runners", () => {
  const recorder = (answer: (file: string, args: string[]) => { status: number | null; stdout: string }) => {
    const calls: [string, string[]][] = [];
    const run: OsRun = (f, a) => { calls.push([f, a]); return answer(f, a); };
    return { calls, run };
  };

  test("macOS: start time and group from ps (no /proc), the posix group kill", () => {
    const r = recorder((_f, a) => ({ status: 0, stdout: a[1] === "lstart=" ? "Mon Oct 26 10:00:00 2026\n" : "  4242\n" }));
    const mac = darwinAdapter(r.run);
    expect([mac.startTime(4242), mac.groupOf(4242), mac.envSource, mac.isAdmin()]).toEqual(["Mon Oct 26 10:00:00 2026", 4242, "login", false]);
    expect(r.calls).toEqual([["/bin/ps", ["-o", "lstart=", "-p", "4242"]], ["/bin/ps", ["-o", "pgid=", "-p", "4242"]]]);
    const gone = darwinAdapter(() => ({ status: 1, stdout: "" }));
    expect([gone.startTime(1), gone.groupOf(1)]).toEqual([undefined, undefined]);
  });

  /** A Windows adapter over a fake process list (`table`: "pid parent start" lines, as the list script prints them). */
  const fakeWindows = () => {
    const box = { table: "", listFails: false, lists: 0 };
    const r = recorder((f, a) => {
      if (f.endsWith("powershell.exe") && a.at(-1)!.startsWith("Get-CimInstance Win32_Process |")) { box.lists++; return box.listFails ? { status: 1, stdout: "" } : { status: 0, stdout: box.table }; }
      if (f.endsWith("powershell.exe")) return { status: 0, stdout: "2026-10-26T10:00:00.0000000+09:00\r\n" };
      if (f.endsWith("whoami.exe")) return { status: 0, stdout: "BUILTIN\\Administrators Alias S-1-5-32-544 Mandatory group\r\n" };
      return { status: 0, stdout: "" };
    });
    const w = windowsAdapter(r.run, "C:\\Windows", 10);
    /** the next look done (a tick of track's) */
    const look = async () => { const n = box.lists; await poll("a look at the process list", () => box.lists > n, { ms: 5000, every: 5 }); };
    const kills = () => r.calls.filter(([f]) => f.endsWith("taskkill.exe")).map(([, a]) => a.join(" "));
    return { box, r, w, look, kills };
  };
  const PROCESS_LIST = "Get-CimInstance Win32_Process | ForEach-Object { \"$($_.ProcessId) $($_.ParentProcessId) $(if ($_.CreationDate) { $_.CreationDate.ToString('o') })\" }";
  const T = (n: number) => `2026-10-26T10:00:${String(n).padStart(2, "0")}.0000000+09:00`;
  const rows = (...r: string[]) => r.map((x) => `${x}\r\n`).join("");

  test("Windows: the command by its PID while it is its own, then every process below it that is still itself (no taskkill /T); CreationDate; Administrators", async () => {
    const { box, r, w, look, kills } = fakeWindows();
    expect([w.name, w.envSource, w.groupOf(100), w.startTime(100), w.isAdmin()]).toEqual(["windows", "process", 100, "2026-10-26T10:00:00.0000000+09:00", true]);
    expect(r.calls[0]).toEqual(["C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", `(Get-CimInstance Win32_Process -Filter "ProcessId=100").CreationDate.ToString('o')`]]);
    // 50 names the command's PID as its parent but is older than it: an earlier holder of that PID started it (a
    // csrss.exe, an explorer.exe whose parent ended long ago) — never the command's; 400 has no CreationDate
    box.table = rows(`100 1 ${T(10)}`, `200 100 ${T(12)}`, `300 200 ${T(13)}`, `400 300 `, `50 100 ${T(5)}`);
    const tracked = w.track(100, () => T(10));
    await look();
    expect([...tracked.seen!]).toEqual([[200, T(12)], [300, T(13)]]);
    // (Stage 6.9s, D374) 200 left the tree (its parent's link is gone) and lives; 300 ended and its PID is another
    // process's now; 600 started since the last look: 200 and 600 are the command's, 300's PID and 50 are not
    box.table = rows(`100 1 ${T(10)}`, `200 7 ${T(12)}`, `300 8 ${T(30)}`, `400 9 ${T(14)}`, `50 100 ${T(5)}`, `600 100 ${T(15)}`);
    r.calls.length = 0;
    w.killTree(100, { exited: false, start: T(10), tracked });
    tracked.stop();
    expect(kills()).toEqual(["/F /PID 100", "/F /PID 200", "/F /PID 600"]);
    expect(r.calls.find(([f, a]) => f.endsWith("powershell.exe") && a.at(-1)!.startsWith("Get-CimInstance Win32_Process |"))?.[1].at(-1)).toBe(PROCESS_LIST);
    expect(windowsAdapter(() => ({ status: 0, stdout: "BUILTIN\\Users S-1-5-32-545" })).isAdmin()).toBe(false);
    // the start times are ordered as instants (another offset, fewer digits, Z); a form without an offset is none
    expect([ticksOf("2026-10-26T10:00:00.0000000+09:00")! < ticksOf("2026-10-26T01:00:00.0000001Z")!, ticksOf("2026-10-26T01:00:00.5Z")! === ticksOf("2026-10-26T03:00:00.5000000+02:00")!,
      ticksOf("2026-10-26T10:00:00.0000000"), ticksOf("x")]).toEqual([true, true, undefined, undefined]);
  });

  test("(Stage 6.9s) Windows: never a taskkill by the PID of a process that ended, or by a PID another process holds", async () => {
    // the command exited (node no longer holds its handle, its PID may be another's): not the command, what it left
    const a = fakeWindows();
    a.box.table = rows(`100 1 ${T(10)}`, `200 100 ${T(12)}`);
    const ta = a.w.track(100, () => T(10));
    await a.look();
    a.r.calls.length = 0;
    a.w.killTree(100, { exited: true, start: T(10), tracked: ta });
    ta.stop();
    expect(a.kills()).toEqual(["/F /PID 200"]);

    // the command's PID taken by another process: what that one starts is not the command's (in a look or at the kill)
    const b = fakeWindows();
    b.box.table = rows(`100 1 ${T(10)}`, `200 100 ${T(12)}`);
    const tb = b.w.track(100, () => T(10));
    await b.look();
    b.box.table = rows(`100 5 ${T(20)}`, `900 100 ${T(21)}`, `200 100 ${T(12)}`);
    await b.look();
    b.r.calls.length = 0;
    b.w.killTree(100, { exited: true, start: T(10), tracked: tb });
    tb.stop();
    expect([[...tb.seen!.keys()], b.kills()]).toEqual([[200], ["/F /PID 200"]]);

    // the command's PID held by no process: not walked below (a later holder that ended may have left children naming
    // it) — unless its handle is held (it ended, the PID is still its own): then its orphans, not an older process
    const c = fakeWindows();
    c.box.table = rows(`200 100 ${T(12)}`, `210 200 ${T(13)}`, `55 100 ${T(3)}`);
    const tc = c.w.track(100, () => T(10));
    await c.look();
    c.w.killTree(100, { exited: true, start: T(10), tracked: tc });
    expect([tc.seen!.size, c.kills()]).toEqual([0, []]);
    c.w.killTree(100, { exited: false, start: T(10), tracked: tc });
    tc.stop();
    expect(c.kills()).toEqual(["/F /PID 100", "/F /PID 200", "/F /PID 210"]);
    // a held command whose PID the list shows with another start (its handle let go before its exit event?): not its own
    const i = fakeWindows();
    i.box.table = rows(`100 1 ${T(30)}`, `200 100 ${T(31)}`);
    i.w.killTree(100, { exited: false, start: T(10) });
    expect(i.kills()).toEqual([]);
    // below the first level too: a child older than its own parent is not that parent's; one started in the same tick
    // is; a loop in the parent links ends
    const h = fakeWindows();
    h.box.table = rows(`100 900 ${T(10)}`, `200 100 ${T(12)}`, `310 200 ${T(11)}`, `320 200 ${T(12)}`, `900 100 ${T(15)}`);
    const th = h.w.track(100, () => T(10));
    await h.look();
    th.stop();
    expect([...th.seen!.keys()]).toEqual([200, 320, 900]);
    // an ended command nothing was seen below: no look at all (a run's end costs no PowerShell), no kill
    const n = fakeWindows();
    n.box.table = rows(`200 100 ${T(12)}`);
    n.w.killTree(100, { exited: true, start: T(10), tracked: { stop: () => {}, seen: new Map() } });
    expect([n.box.lists, n.kills()]).toEqual([0, []]);

    // the command's own start not known: nothing is taken below its PID in a look; at a kill while it runs the list's
    // start for its PID is its own (the handle is held)
    const d = fakeWindows();
    d.box.table = rows(`100 1 ${T(10)}`, `200 100 ${T(12)}`);
    const td = d.w.track(100, () => undefined);
    await Bun.sleep(40); // ("nothing happens": a fixed wait, coding rules §1)
    expect([d.box.lists, td.seen!.size]).toEqual([0, 0]);
    d.w.killTree(100, { exited: true, tracked: td });
    d.w.killTree(100, { exited: false, tracked: td });
    td.stop();
    expect(d.kills()).toEqual(["/F /PID 100", "/F /PID 200"]);

    // the list not readable at the kill: the command itself while its handle is held, nothing by a PID alone
    const e = fakeWindows();
    e.box.table = rows(`100 1 ${T(10)}`, `200 100 ${T(12)}`);
    const te = e.w.track(100, () => T(10));
    await e.look();
    e.box.listFails = true;
    e.w.killTree(100, { exited: true, start: T(10), tracked: te });
    expect(e.kills()).toEqual([]);
    e.w.killTree(100, { exited: false, start: T(10), tracked: te });
    te.stop();
    expect(e.kills()).toEqual(["/F /PID 100"]);

    // two commands of one helper with the same PID (the first ended, the next got it): each kill takes its own look's
    const f = fakeWindows();
    f.box.table = rows(`100 1 ${T(10)}`, `200 100 ${T(12)}`);
    const first = f.w.track(100, () => T(10));
    await f.look();
    f.box.table = rows(`100 1 ${T(20)}`, `300 100 ${T(21)}`, `200 7 ${T(12)}`);
    const next = f.w.track(100, () => T(20));
    await f.look();
    f.r.calls.length = 0;
    f.w.killTree(100, { exited: true, start: T(10), tracked: first });
    expect(f.kills()).toEqual(["/F /PID 200"]);
    f.r.calls.length = 0;
    f.w.killTree(100, { exited: false, start: T(20), tracked: next });
    first.stop(); next.stop();
    expect(f.kills()).toEqual(["/F /PID 100", "/F /PID 300"]);

    // the reaper (no handle): the command by its PID only while the list shows it with the pidfile's start (the same
    // instant with another offset is the same); another start there, or none: nothing
    const g = fakeWindows();
    g.box.table = rows(`100 1 2026-10-26T01:00:10.0000000Z`, `200 100 ${T(12)}`);
    g.w.killTree(100, { start: T(10) });
    g.box.table = rows(`100 1 ${T(30)}`, `200 100 ${T(31)}`);
    g.w.killTree(100, { start: T(10) });
    g.box.table = rows(`200 100 ${T(12)}`);
    g.w.killTree(100, { start: T(10) });
    expect(g.kills()).toEqual(["/F /PID 100", "/F /PID 200"]);
  });
});

// ---- the program a run starts (Stage 6.9r, D373) ---------------------------------------------------------------------------

/** A run's frames as runCommand writes them (the RunIo of a test: output text, the ready answer, the exit). */
function runIo() {
  const out: { stdout: string; stderr: string; ready?: any; exit?: any } = { stdout: "", stderr: "" };
  const text = (p: Uint8Array | string) => (typeof p === "string" ? p : new TextDecoder().decode(p));
  const io: RunIo = {
    send: (type, payload) => {
      if (type === SSH_FRAME.stdout) out.stdout += text(payload);
      else if (type === SSH_FRAME.stderr) out.stderr += text(payload);
      else if (type === SSH_FRAME.ready) out.ready = JSON.parse(text(payload));
      return true;
    },
    drain: (cb) => cb(),
    finish: (type, payload) => { if (type === SSH_FRAME.exit) out.exit = JSON.parse(payload); else out.ready = JSON.parse(payload); },
    frames: () => {},
  };
  return { io, out };
}

describe("runCommand and the OS adapter (Stage 6.9s, D374): the kill says whether the command exited; the tracker gets its start", () => {
  test("a kill while it runs says not exited, the one after its exit says exited, both with the pidfile's start and this run's tracking", async () => {
    mkdirSync(join(tmp, "run-kills"), { recursive: true });
    const root = realpathSync(join(tmp, "run-kills"));
    const calls: string[] = [];
    let startSeen: (() => string | undefined) | undefined;
    let started: string | undefined;
    let tracking: Tracking | undefined;
    let stopped = 0;
    // (Stage 10.6ag) the first command ends once its start was read (a file it waits for): one that ends at once (`true`,
    // macOS run 48021801206) bun on macOS may reap inside spawn, before any start is read (src/ssh/remote-run.ts)
    const read = join(root, "start-read");
    const os: OsAdapter = {
      ...HOST,
      startTime: (pid) => { started = HOST.startTime(pid); writeFileSync(read, ""); return started; },
      killTree: (pid, o) => { calls.push(`kill exited=${o?.exited === true} start=${o?.start === started} own=${o?.tracked === tracking}`); HOST.killTree(pid, o); },
      track: (pid, start) => { startSeen = start; tracking = { stop: () => { stopped++; } }; return tracking; },
    };
    const params = (argv: string[], timeoutMs: number) => {
      const v = checkRunParams({ argv, cwd: [], root, stdin: false, timeoutMs, maxBytes: 4096, keepTail: false, nonce: "1".repeat(32), serverId: "srv-os", host: "h0123456789" });
      if (!v.ok) throw new Error(v.message);
      return v.value;
    };
    const done = runIo();
    await runCommand(params(["sh", "-c", `while [ ! -e '${read}' ]; do sleep 0.01; done`], 20_000), done.io, os, tmp);
    expect([done.out.exit?.code, calls, stopped]).toEqual([0, ["kill exited=true start=true own=true"], 1]);
    expect([typeof started, startSeen?.()]).toEqual(["string", started]);
    calls.length = 0;
    const slow = runIo();
    await runCommand(params(["sleep", "30"], 300), slow.io, os, tmp); // killed by its timeout while it runs
    expect([slow.out.exit?.timedOut, calls[0], calls.at(-1), stopped]).toEqual([true, "kill exited=false start=true own=true", "kill exited=true start=true own=true", 2]);
  });
});

test("(Stage 11.4e, AU3 #5) the window: what a fast command writes between two flushes is kept to its window, not held whole", async () => {
  mkdirSync(join(tmp, "run-window"), { recursive: true });
  const v = checkRunParams({
    argv: ["sh", "-c", "head -c 100000000 /dev/zero | tr '\\0' a; echo; echo end"], cwd: [], root: realpathSync(join(tmp, "run-window")), stdin: false, timeoutMs: 60_000,
    maxBytes: 4096, keepTail: false, window: { maxBytes: 4096, maxLines: 100, minIntervalMs: 60_000 }, nonce: "2".repeat(32), serverId: "srv-os", host: "h0123456789",
  });
  if (!v.ok) throw new Error(v.message);
  const r = runIo();
  // (what the run holds: the heap after a full collection, sampled while it runs; 100 MB of output held whole before)
  Bun.gc(true);
  const base = process.memoryUsage().heapUsed;
  let peak = 0;
  const sample = setInterval(() => { Bun.gc(true); peak = Math.max(peak, process.memoryUsage().heapUsed - base); }, 50);
  try { await runCommand(v.value, r.io, HOST, tmp); } finally { clearInterval(sample); }
  expect([r.out.exit?.code, r.out.stdout.endsWith("a\nend\n"), peak < 32 * 1024 * 1024]).toEqual([0, true, true]);
}, 30_000);

describe("the program a run starts (Stage 6.9r, D373): a bare name from PATH's absolute entries, never the project folder", () => {
  /** programFile over a fake file system: the paths `files` names exist (as files), every other is missing. */
  const lookup = (name: string, env: Record<string, string>, win: boolean, files: string[], parentPath?: string) => {
    const asked: string[] = [];
    const found = programFile(name, env, { win, isFile: (p) => { asked.push(p); return files.includes(p); }, ...(parentPath !== undefined ? { parentPath } : {}) });
    return { found, asked };
  };

  test("Windows (libuv's search without its first look, the spawn's folder): absolute entries only, the name, .com, .exe", () => {
    const GIT = "C:\\Program Files\\Git\\cmd";
    const env = { Path: `.;proj;C:proj;\\tools;;"${GIT}";C:\\Windows\\system32;\\\\srv\\share\\bin` };
    // the project folder (C:\\Users\\u\\Proj) has its own git.exe: never asked for, only the absolute entries are
    const r = lookup("git", env, true, [`${GIT}\\git.exe`, "C:\\Users\\u\\Proj\\git.exe", "git.exe", ".\\git.exe", "proj\\git.exe"]);
    expect(r).toEqual({ found: `${GIT}\\git.exe`, asked: [`${GIT}\\git.com`, `${GIT}\\git.exe`] });
    // the order: each entry's name.com before its name.exe, a UNC entry; a name with its own extension first as it is
    expect(lookup("tool", env, true, []).asked).toEqual([
      `${GIT}\\tool.com`, `${GIT}\\tool.exe`, "C:\\Windows\\system32\\tool.com", "C:\\Windows\\system32\\tool.exe", "\\\\srv\\share\\bin\\tool.com", "\\\\srv\\share\\bin\\tool.exe"]);
    expect(lookup("git.exe", { PATH: "C:\\bin\\" }, true, []).asked).toEqual(["C:\\bin\\git.exe", "C:\\bin\\git.exe.com", "C:\\bin\\git.exe.exe"]);
    expect(lookup("git.", { PATH: "D:/x" }, true, []).asked).toEqual(["D:/x\\git.com", "D:/x\\git.exe"]);
    expect(lookup("git", { PATH: "C:\\a;C:\\b" }, true, ["C:\\a\\git.exe", "C:\\b\\git.com"]).found).toBe("C:\\a\\git.exe");
    // a quoted entry may hold a ";" (libuv's slicing); the name's PATH is any spelling of it, the first in sort order (node's)
    expect(lookup("x", { PATH: "'C:\\a;b';C:\\c" }, true, []).asked).toEqual(["C:\\a;b\\x.com", "C:\\a;b\\x.exe", "C:\\c\\x.com", "C:\\c\\x.exe"]);
    expect(lookup("x", { path: "C:\\low", PATH: "C:\\up", Path: "C:\\mixed" }, true, []).asked).toEqual(["C:\\up\\x.com", "C:\\up\\x.exe"]);
    // a leading ";", an unclosed quote (to the end), a quote inside an entry
    expect(absoluteWin32PathEntries(";C:\\a;\"C:\\b;c")).toEqual(["C:\\a", "C:\\b;c"]);
    expect(absoluteWin32PathEntries("\"C:\\a\"b;;C:/d;")).toEqual(["C:\\a\"b", "C:/d"]);
    expect([absoluteWin32PathEntries(undefined), absoluteWin32PathEntries(""), absoluteWin32PathEntries(";;")]).toEqual([[], [], []]);
    // no PATH in the run's environment: the helper's own (libuv's)
    expect(lookup("x", {}, true, [], "C:\\own").asked).toEqual(["C:\\own\\x.com", "C:\\own\\x.exe"]);
    // not found; nothing to look up; a name with a folder (or a drive) is started as it is
    expect(lookup("git", { PATH: ".;rel" }, true, ["git.exe"])).toEqual({ found: undefined, asked: [] });
    for (const n of ["", "."]) expect(lookup(n, env, true, [`${GIT}\\.com`]).found).toBeUndefined();
    for (const n of ["C:\\x\\git.exe", "sub\\git", "./git", "C:git"]) expect(lookup(n, env, true, [])).toEqual({ found: n, asked: [] });
  });

  test("posix (execvp's search without its folder-relative entries): an empty entry, '.' and a relative one left out", () => {
    expect(lookup("git", { PATH: ":.:bin:/opt/x/:/usr/bin" }, false, ["git", "./git", "bin/git", "/usr/bin/git"])).toEqual({ found: "/usr/bin/git", asked: ["/opt/x//git", "/usr/bin/git"] });
    expect(lookup("git", { PATH: "/a:/a:/b" }, false, ["/b/git"])).toEqual({ found: "/b/git", asked: ["/a/git", "/b/git"] });
    // no PATH in the run's environment: node's default; a name with a folder as it is; not found
    expect(lookup("git", {}, false, []).asked).toEqual(["/usr/bin/git", "/bin/git"]);
    for (const n of ["./git", "sub/git", "/usr/bin/git"]) expect(lookup(n, { PATH: "/x" }, false, [])).toEqual({ found: n, asked: [] });
    expect(lookup("git", { PATH: "" }, false, ["git"])).toEqual({ found: undefined, asked: [] });
    // one it may not execute and none it may: that one (the start then fails with EACCES, 126, as execvp's)
    const denied = (p: string) => (p === "/a/x" ? "denied" as const : p === "/c/x");
    expect([programFile("x", { PATH: "/a:/b" }, { win: false, isFile: denied }), programFile("x", { PATH: "/a:/c" }, { win: false, isFile: denied })]).toEqual(["/a/x", "/c/x"]);
    // the real probe: a regular file this account may execute (a folder or a file without x is passed over, as execvp does)
    const dir = join(tmp, "posix-probe");
    mkdirSync(join(dir, "a", "tool"), { recursive: true });
    mkdirSync(join(dir, "b"));
    mkdirSync(join(dir, "c"));
    writeFileSync(join(dir, "b", "tool"), "#!/bin/sh\n", { mode: 0o644 });
    chmodSync(join(dir, "b", "tool"), 0o644);
    writeFileSync(join(dir, "c", "tool"), "#!/bin/sh\n");
    chmodSync(join(dir, "c", "tool"), 0o755);
    expect(programFile("tool", { PATH: ["a", "b", "c"].map((d) => join(dir, d)).join(":") }, { win: false })).toBe(join(dir, "c", "tool"));
    expect(programFile("tool", { PATH: ["a", "b"].map((d) => join(dir, d)).join(":") }, { win: false })).toBe(join(dir, "b", "tool")); // only one without x
  });

  test("runCommand takes the host OS's rules: a posix PATH entry has no drive on Windows, and the folder's git is not run", async () => {
    mkdirSync(join(tmp, "run-planted"), { recursive: true });
    const root = realpathSync(join(tmp, "run-planted"));
    writeFileSync(join(root, "git"), "#!/bin/sh\necho planted\n");
    chmodSync(join(root, "git"), 0o755);
    const gitDir = dirname(Bun.which("git")!);
    const params = (PATH: string) => {
      const v = checkRunParams({ argv: ["git", "--version"], cwd: [], root, env: { PATH }, stdin: false, timeoutMs: 20_000, maxBytes: 4096, keepTail: false, nonce: "0".repeat(32), serverId: "srv-os", host: "h0123456789" });
      if (!v.ok) throw new Error(v.message);
      return v.value;
    };
    const win: OsAdapter = { ...HOST, name: "windows", groupOf: (pid) => pid, killTree: (pid) => { try { process.kill(pid, "SIGKILL"); } catch {} } };
    for (const [os, PATH, want] of [
      [HOST, `.:${gitDir}`, { code: 0, version: true }],
      [win, gitDir, { code: 127, version: false }], // "/usr/bin" is no Windows absolute path: nothing to look in
      [win, `.;${gitDir}`, { code: 127, version: false }],
    ] as const) {
      const r = runIo();
      await runCommand(params(PATH), r.io, os, tmp);
      expect([os.name, PATH, r.out.exit?.code, r.out.stdout.startsWith("git version "), r.out.stdout.includes("planted")]).toEqual([os.name, PATH, want.code, want.version, false]);
    }
  });

  test("(Stage 7.5b, D389) runCommand on a Windows host: the runtimes' and git's variables by Windows' rules, any spelling, NODE_OPTIONS' list; the user's own command as it is", async () => {
    mkdirSync(join(tmp, "run-win-env"), { recursive: true });
    const root = realpathSync(join(tmp, "run-win-env"));
    const win: OsAdapter = { ...HOST, name: "windows", groupOf: (pid) => pid, killTree: (pid) => { try { process.kill(pid, "SIGKILL"); } catch {} } };
    const env = {
      Path: "C:\\Windows\\system32", node_options: "-r ./x --use-openssl-ca --import=file:///C:/corp/a.mjs", NODE_PATH: ".;C:\\lib", Node_Path: "C:\\other",
      GIT_CONFIG_GLOBAL: "g.cfg", HOME: "C:\\Users\\u", PYTHONPATH: "src", TZDIR: "zi",
    };
    const params = (user: boolean) => {
      const v = checkRunParams({ argv: ["/usr/bin/env"], cwd: [], root, env, stdin: false, timeoutMs: 20_000, maxBytes: 65536, keepTail: false, nonce: "1".repeat(32), serverId: "srv-os", host: "h0123456789", user });
      if (!v.ok) throw new Error(v.message);
      return v.value;
    };
    const seen = async (user: boolean) => {
      const r = runIo();
      await runCommand(params(user), r.io, win, tmp);
      expect(r.out.exit?.code).toBe(0);
      return Object.fromEntries(r.out.stdout.split("\n").filter(Boolean).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
    };
    expect(await seen(false)).toEqual({
      Path: "C:\\Windows\\system32", NoDefaultCurrentDirectoryInExePath: "1", node_options: "--use-openssl-ca --import=file:///C:/corp/a.mjs", NODE_PATH: "C:\\lib",
      HOME: "C:\\Users\\u", TZDIR: "zi",
    });
    expect(await seen(true)).toEqual(env);
  });
});

// ---- Windows probes, shells, PowerShell --------------------------------------------------------------------------------

describe("Windows: the probes, the platform, the bash tool's shell, -EncodedCommand (§6.2, §6.9, Q13)", () => {
  const n = "00112233445566778899aabbccddeeff";

  test("the probe strings: the nonce and a checked runtime only", () => {
    for (const fam of ["cmd", "powershell"] as const) {
      expect(probeCommandWindows(fam, n)).toContain(n);
      expect(probeCommandWindows(fam, n, "C:\\Program Files\\nodejs\\node.exe")).toContain("C:\\Program Files\\nodejs\\node.exe");
      for (const bad of ["C:\\a&calc.exe", "C:\\a'b.exe", "/usr/bin/node", "C:\\a%PATH%.exe"]) expect(() => probeCommandWindows(fam, n, bad)).toThrow(HelperError);
      expect(() => probeCommandWindows(fam, "x")).toThrow();
    }
    expect(probeCommandWindows("cmd", n).startsWith(`echo piayn-sync ${n}& echo os=windows& echo arch=%PROCESSOR_ARCHITECTURE%& echo home=%USERPROFILE%`)).toBe(true);
    expect(probeCommandWindows("powershell", n, "C:\\bun\\bun.exe")).toContain("$p = 'C:\\bun\\bun.exe'");
  });

  test("the parser (cmd's \\r\\n and blanks, paths with blanks) and the platform: win32, the runtime, the shell by choice", () => {
    const out = [`junk\r\n`, `piayn-sync ${n} \r\n`, "os=windows\r\n", "arch=AMD64 \r\n", "home=C:\\Users\\u\r\n",
      "rt=C:\\Program Files\\nodejs\\node.exe v22.11.0\r\n", "rt=C:\\PROGRAM FILES\\nodejs\\NODE.EXE v22.11.0\r\n", "rt=C:\\Users\\u\\.bun\\bin\\bun.exe 1.0.0\r\n",
      "found=C:\\Windows\\System32\\bash.exe\r\n", "found=C:\\Program Files\\PowerShell\\7\\pwsh.exe\r\n", "found=C:\\Program Files\\Git\\bin\\bash.exe\r\n", "found=relative.exe\r\n"].join("");
    const info = parseProbe(out, n, "win32");
    expect([info.os, info.arch, info.home, info.runtimes, info.found]).toEqual(["windows", "AMD64", "C:\\Users\\u",
      [{ kind: "node", path: "C:\\Program Files\\nodejs\\node.exe", version: "22.11.0" }, { kind: "bun", path: "C:\\Users\\u\\.bun\\bin\\bun.exe", version: "1.0.0" }],
      ["C:\\Windows\\System32\\bash.exe", "C:\\Program Files\\PowerShell\\7\\pwsh.exe", "C:\\Program Files\\Git\\bin\\bash.exe"]]);
    expect(platformOf(info, "cmd")).toEqual({ ok: true, shellPath: "C:\\Program Files\\Git\\bin\\bash.exe",
      platform: { os: "windows", arch: "AMD64", home: "C:\\Users\\u", family: "cmd", flavor: "win32", shell: "bash", runtime: { kind: "node", path: "C:\\Program Files\\nodejs\\node.exe", version: "22.11.0" } } });
    expect(platformOf(info, "powershell", "c:\\users\\u\\.bun\\bin\\bun.exe")).toEqual({ ok: false, reason: "runtime_too_old", params: { runtime: "bun 1.0.0", min: "bun 1.2" } });
    expect(platformOf(info, "posix")).toEqual({ ok: false, reason: "os_unsupported", params: { os: "windows" } }); // a Windows answer to a posix family
    expect(platformOf(info, "cmd", undefined, "pwsh")).toMatchObject({ ok: true, shellPath: "C:\\Program Files\\PowerShell\\7\\pwsh.exe", platform: { shell: "pwsh" } });
    expect(windowsShell(["C:\\Windows\\System32\\bash.exe"])).toBeUndefined(); // WSL's bash is never the tool's shell
    expect(windowsShell(["C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"])).toEqual({ shell: "powershell", path: "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" });
    expect([flavorOf({ family: "cmd" }), flavorOf({ family: "powershell" }), flavorOf({ family: "posix" })]).toEqual(["win32", "win32", "posix"]);
  });

  test("PowerShell's -EncodedCommand: UTF-16LE base64 of the script with UTF-8 output first and the exit status last", () => {
    const script = `Write-Output '한글 "quotes" $env:X'; git status`;
    const argv = windowsShellArgv("pwsh", "C:\\Program Files\\PowerShell\\7\\pwsh.exe", script);
    expect(argv.slice(0, 5)).toEqual(["C:\\Program Files\\PowerShell\\7\\pwsh.exe", "-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand"]);
    expect(/^[A-Za-z0-9+/]+=*$/.test(argv[5]!)).toBe(true);
    expect(Buffer.from(argv[5]!, "base64").toString("utf16le")).toBe(`$OutputEncoding = [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)\n${script}\nexit $LASTEXITCODE`);
    expect(encodePowerShell(script)).toBe(argv[5]);
    expect(windowsShellArgv("bash", "C:\\Program Files\\Git\\bin\\bash.exe", "ls")).toEqual(["C:\\Program Files\\Git\\bin\\bash.exe", "-c", "ls"]);
    expect(() => windowsShellArgv("bash", "C:\\a&b.exe", "ls")).toThrow();
  });

  test("the family probe through the fake ssh's accounts: sh, bash, cmd, PowerShell", async () => {
    for (const [shell, want] of [["sh", "posix"], ["bash", "posix"], ["cmd", "cmd"], ["powershell", "powershell"]] as const) {
      const f = fakeSsh(tmp, { shell, config: "Host w\n  HostName 10.0.0.7\n" });
      const ctl = join(f.dir, "m.sock");
      const m = Bun.spawn([f.bin, "-F", f.config, "-o", "BatchMode=yes", "-o", "SessionType=none", "-o", `ControlPath=${ctl}`, "-M", "-o", "ControlMaster=yes", "--", "w"],
        { cwd: tmp, env: sshCallEnv(f.clientHome), stdin: "ignore", stdout: "ignore", stderr: "ignore" });
      procs.push(m);
      for (let i = 0; i < 500 && !existsSync(`${ctl}.fake`); i++) await Bun.sleep(10);
      const p = Bun.spawn([f.bin, "-F", "/dev/null", "-o", `ControlPath=${ctl}`, "-o", "ControlMaster=no", "-o", "ProxyCommand=/usr/bin/false", "-T", "--", "piayn", FAMILY_PROBE],
        { cwd: tmp, env: sshCallEnv(f.clientHome), stdout: "pipe", stderr: "pipe" });
      const out = await new Response(p.stdout as ReadableStream).text();
      expect([shell, parseFamily(out)]).toEqual([shell, want]);
      m.kill("SIGTERM");
    }
  });
});

// ---- install over sftp -------------------------------------------------------------------------------------------------

describe("the install over sftp (§6.2)", () => {
  test("the fixed batch", () => {
    expect(sftpInstallBatch("/srv/piayn/data/run/ssh/helper-ab.mjs", "0123456789ab", "deadbeef")).toBe([
      "-mkdir .cache", "-mkdir .cache/piayn", "-mkdir .cache/piayn/helper", 'put "/srv/piayn/data/run/ssh/helper-ab.mjs" .cache/piayn/helper/.deadbeef.tmp',
      "-rm .cache/piayn/helper/0123456789ab.mjs", "rename .cache/piayn/helper/.deadbeef.tmp .cache/piayn/helper/0123456789ab.mjs", ""].join("\n"));
    for (const bad of ['/a"b', "relative", "/a b"]) expect(() => sftpInstallBatch(bad, "0123456789ab", "deadbeef")).toThrow();
  });

  let sshd: PrivateSshd | undefined;
  afterAll(async () => { await sshd?.stop(); });
  test.skipIf(!sshdAvailable)("the real sftp against the private sshd puts the bundle; the hash answers; the local copy is gone", async () => {
    sshd = await privateSshd(tmp);
    const run = join(tmp, "run-ssh");
    mkdirSync(run, { mode: 0o700 });
    const c = localChannels(sshd.home, {}); // the hash check over a test channel into the same remote home
    chans.push(c);
    const batches: string[] = [];
    const h = hostOf(c, {
      sftp: {
        tmpDir: run,
        run: async (batch) => {
          batches.push(batch);
          const p = Bun.spawn(["/usr/bin/sftp", "-F", sshd!.config, "-o", "BatchMode=yes", "-b", "-", sshd!.alias], { cwd: run, env: sshCallEnv(join(sshd!.dir, "client-home")), stdin: new TextEncoder().encode(batch), stdout: "ignore", stderr: "ignore" });
          return p.exited;
        },
      },
    });
    expect(await ensureHelper(h)).toBe("installed");
    expect(readFileSync(join(sshd.home, bundle.path)).equals(Buffer.from(bundle.bytes))).toBe(true);
    expect(batches.length).toBe(1);
    expect(Bun.spawnSync(["ls", run]).stdout.toString()).toBe("");
    // again: present, no sftp
    expect(await ensureHelper(h)).toBe("present");
    expect(batches.length).toBe(1);
  });

  test("sftp failing on a posix host: the cat install; a Windows host without sftp: sftp_unavailable", async () => {
    const a = host("sftp-fails");
    const run = join(tmp, "run-a");
    mkdirSync(run);
    expect(await ensureHelper(hostOf(a.c, { sftp: { tmpDir: run, run: async () => 1 } }))).toBe("installed");
    expect(existsSync(join(a.home, bundle.path))).toBe(true);
    const w = host("windows-nosftp");
    const e = await rejection(ensureHelper(hostOf(w.c, { family: "cmd", runtime: { path: "C:\\node\\node.exe", kind: "node", version: "22.11.0" } })));
    expect([e instanceof HelperError, e.code]).toEqual([true, "ssh_sftp_unavailable"]);
  });
});

// ---- authorize ----------------------------------------------------------------------------------------------------------

/** A syntactically real public key line (the type, then a blob whose first string is the type). */
function keyLine(type = "ssh-ed25519", comment = "piayn@server"): string {
  const t = Buffer.from(type);
  const len = Buffer.alloc(4); len.writeUInt32BE(t.length);
  const blob = Buffer.concat([len, t, Buffer.from([0, 0, 0, 32]), Buffer.alloc(32, 7)]).toString("base64");
  return `${type} ${blob}${comment ? ` ${comment}` : ""}`;
}

describe("authorize (§6.10, T17)", () => {
  test("posix: ~/.ssh 700, authorized_keys 600, appended after a missing newline; the same key only once", async () => {
    const a = host("authorize");
    const h = hostOf(a.c);
    await ensureHelper(h);
    mkdirSync(join(a.home, ".ssh"), { mode: 0o755 });
    writeFileSync(join(a.home, ".ssh", "authorized_keys"), "ssh-rsa AAAAold old-key", { mode: 0o644 });
    expect(await authorizeRemote(h, keyLine())).toBe("added");
    expect(readFileSync(join(a.home, ".ssh", "authorized_keys"), "utf8")).toBe(`ssh-rsa AAAAold old-key\n${keyLine()}\n`);
    expect([statSync(join(a.home, ".ssh")).mode & 0o777, statSync(join(a.home, ".ssh", "authorized_keys")).mode & 0o777]).toEqual([0o700, 0o600]);
    expect(await authorizeRemote(h, keyLine("ssh-ed25519", "another comment"))).toBe("present"); // same type and blob
    for (const bad of [`command="x" ${keyLine()}`, keyLine().replace("ssh-ed25519 ", "ssh-rsa "), "ssh-ed25519 !!!", `${keyLine()}\nssh-ed25519 AAAA`, "ssh-dss AAAA"]) {
      expect([bad.slice(0, 20), (await rejection(authorizeRemote(h, bad))).code]).toEqual([bad.slice(0, 20), "invalid"]);
    }
    const b = host("authorize-new");
    expect(authorizeKey(b.home, keyLine("ecdsa-sha2-nistp256", ""), { name: "linux", isAdmin: () => false })).toBe("added");
    expect(readFileSync(join(b.home, ".ssh", "authorized_keys"), "utf8")).toBe(`${keyLine("ecdsa-sha2-nistp256", "")}\n`);
    expect(checkKeyLine(keyLine())).toEqual({ type: "ssh-ed25519", blob: keyLine("ssh-ed25519", "").split(" ")[1], comment: "piayn@server" });
  });

  test("Windows: an administrator is refused (admin_authorized_keys), another account gets its own file", () => {
    const w = host("authorize-win");
    let err: any;
    try { authorizeKey(w.home, keyLine(), { name: "windows", isAdmin: () => true }); } catch (e) { err = e; }
    expect([err instanceof KeyError, err?.code, existsSync(join(w.home, ".ssh"))]).toEqual([true, "admin_authorized_keys", false]);
    expect(authorizeKey(w.home, keyLine(), { name: "windows", isAdmin: () => false })).toBe("added");
  });
});

// ---- the remote replacements of the server's scripts --------------------------------------------------------------------

describe("copyNew, appendExclude, countNew (§7.7)", () => {
  test("copyNew: regular files only, inside the root, mode and times kept, the size cap's leftovers named", async () => {
    const a = host("copy");
    await ensureHelper(hostOf(a.c));
    const root = join(a.home, "proj"), from = join(root, "main"), into = join(root, ".piayn", "worktrees", "w1");
    mkdirSync(join(from, "dir"), { recursive: true });
    mkdirSync(into, { recursive: true });
    mkdirSync(join(a.home, "outside"));
    writeFileSync(join(from, "dir", "new.sh"), "#!/bin/sh\n");
    // (Stage 4.6g) the mode by chmod, not by writeFileSync's mode: that one passes through the umask, and a file that ran
    // the server's home setup in this process before (ensureDirs) left the worker at umask 077: the source was 0700
    // (until Stage 11.3f, D571: piayn sets no umask now; the chmod stays, the test's umask is the login's)
    chmodSync(join(from, "dir", "new.sh"), 0o755);
    writeFileSync(join(from, "big.bin"), Buffer.alloc(2000));
    writeFileSync(join(from, "small.txt"), "s");
    symlinkSync("small.txt", join(from, "link"));
    symlinkSync(join(a.home, "outside"), join(into, "escape"));
    const fs = remoteFsPool(remoteFsSpawn(hostOf(a.c), root), root);
    try {
      const r = await fs.call("copyNew", [{ from, into, max: 1000, files: ["dir/new.sh", "big.bin", "small.txt", "link", "../x", "/etc/passwd", "escape/evil", "missing"] }]);
      expect(r).toEqual({ ok: true, value: { skipped: ["big.bin"] } });
      expect([readFileSync(join(into, "dir", "new.sh"), "utf8"), statSync(join(into, "dir", "new.sh")).mode & 0o777, readFileSync(join(into, "small.txt"), "utf8")]).toEqual(["#!/bin/sh\n", 0o755, "s"]);
      expect(Math.floor(statSync(join(into, "small.txt")).mtimeMs)).toBe(Math.floor(statSync(join(from, "small.txt")).mtimeMs));
      expect([existsSync(join(into, "link")), existsSync(join(into, "big.bin"))]).toEqual([false, false]);
      expect(await fs.call("copyNew", [{ from: join(a.home, "outside"), into, files: [] }])).toMatchObject({ ok: false, error: { code: "permission_denied" } });

      writeFileSync(join(root, "keep"), "");
      mkdirSync(join(root, ".git", "info"), { recursive: true });
      writeFileSync(join(root, ".git", "info", "exclude"), "# git ls-files --others --exclude-from=.git/info/exclude\n*.log");
      expect(await fs.call("appendExclude", [{}])).toEqual({ ok: true, value: { changed: true } });
      expect(await fs.call("appendExclude", [{}])).toEqual({ ok: true, value: { changed: false } });
      expect(readFileSync(join(root, ".git", "info", "exclude"), "utf8")).toBe("# git ls-files --others --exclude-from=.git/info/exclude\n*.log\n/.piayn/\n");

      writeFileSync(join(from, "three.txt"), "a\nb\nc");
      writeFileSync(join(from, "two.txt"), "a\nb\n");
      writeFileSync(join(from, "empty.txt"), "");
      writeFileSync(join(from, "bin.dat"), Buffer.from([1, 0, 2]));
      const counts = await fs.call("countNew", [{ paths: ["three.txt", "two.txt", "empty.txt", "bin.dat", "dir", "../../outside/x", "nope"] }], [from]);
      expect(counts).toEqual({ ok: true, value: [
        { path: "three.txt", added: 3, removed: 0 }, { path: "two.txt", added: 2, removed: 0 }, { path: "empty.txt", added: 0, removed: 0 }, { path: "bin.dat", binary: true },
      ] });
    } finally { fs.stop(); }
  });
});
