// The sandboxes a dead server of this home left are killed at the next start, and only those (Stage 5.8h, D314,
// src/sandbox-orphans.ts): a bwrap with PPID 1, of this user, whose program is bwrap and whose argv binds a file of this
// home's data/run at /run/piayn/... A server that dies while a sandbox's pid 1 sets up leaves it (no launch prefix can
// cover it: tests/sandbox-pdeath.test.ts), running its command (with the proxy, fwd.py for good) until something kills
// it. The rows of the predicate (another user, another home, a live parent, not bwrap, the run folder's path anywhere
// but as a bind source at /run/piayn, "..") are checked on made-up rows; the real ones on real processes: the argv the
// server gives bwrap (read off its own spawns) started with pid 1 for its parent from the start — an outer bwrap (with
// the proxy: its fwd.py) and a sandbox's pid 1 whose outer is gone — of this home, killed by a server's start (its log
// line counts them); of another home, and this home's live run (its parent this process), left. With the code before
// there is no such kill (the server's line is not there, the orphans live on). And the test helpers (Stage 5.8i): a test
// server's home is never started again, so tests/helpers/server.ts does the same once the server has exited, stopped or
// killed (an orphan of its home started while it ran is gone after; with the code before it lives on). Skipped where
// bwrap cannot run or where an orphan does not get pid 1 for a parent (a subreaper above this process). Run:
//   bun test tests/sandbox-orphans.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, readlinkSync } from "node:fs";
import { join } from "node:path";
import { bwrapAvailable, bwrapPath, commandBwrapArgs } from "../src/sandbox.ts";
import { buildFsHelper } from "../src/fs-pool.ts";
import { killSandbox, ProjectSandboxes, run, spawnLong } from "../src/project-sandbox.ts";
import { bwrapBinds, isOrphanSandbox, type ProcRow } from "../src/sandbox-orphans.ts";
import { cleanEnv, TAG, tmpHome } from "./helpers/env.ts";
import { poll } from "./helpers/poll.ts";
import { spawnServe, startServer, waitLog } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-orphans-");

describe("which process is an orphaned sandbox of this home", () => {
  const RUN = "/home/u/.piayn/data/run", BW = "/usr/bin/bwrap", o = { runDir: RUN, uid: 1000, bwrap: BW };
  const ENTRY = ["--ro-bind", `${RUN}/entry.sh`, "/run/piayn/entry.sh"];
  const HEAD = ["--ro-bind", "/usr", "/usr", "--symlink", "usr/bin", "/bin", "--ro-bind-try", "/etc/hosts", "/etc/hosts", "--proc", "/proc", "--dev", "/dev",
    "--tmpfs", "/tmp", "--tmpfs", "/run", "--bind", "/p", "/p", "--bind", "/home/u/.piayn/homes/p1", "/run/piayn/home"];
  const TAIL = ["--chdir", "/p", "--unshare-all", "--die-with-parent", "--new-session", "--hostname", "piayn-sandbox", "--clearenv", "--setenv", "HOME", "/run/piayn/home"];
  const CMD = ["/bin/bash", "/run/piayn/entry.sh", "-c", 'exec "$@"', "piayn-run", "sleep", "9"];
  const row = (opts: string[], over: Partial<ProcRow> = {}): ProcRow => ({ pid: 9, ppid: 1, start: "7", uids: [1000, 1000, 1000, 1000], exe: BW, argv: [BW, ...opts, ...CMD], ...over });

  test("a command sandbox or a file helper of this home, orphaned: yes; anything else: no", () => {
    const yes: Record<string, ProcRow> = {
      "a command sandbox": row([...HEAD, ...ENTRY, ...TAIL]),
      "a file helper": row([...HEAD, "--ro-bind", `${RUN}/fs-helper.js`, "/run/piayn/fs-helper.js", ...TAIL]),
      "bwrap upgraded since (its file replaced)": row([...HEAD, ...ENTRY, ...TAIL], { exe: `${BW} (deleted)` }),
    };
    const no: Record<string, ProcRow> = {
      "its parent alive": row([...HEAD, ...ENTRY, ...TAIL], { ppid: 4242 }),
      ...Object.fromEntries([0, 1, 2, 3].map((i) => [`another user (uid ${i})`, row([...HEAD, ...ENTRY, ...TAIL], { uids: [1000, 1000, 1000, 1000].map((u, j) => (j === i ? 1001 : u)) })])),
      "another program called bwrap": row([...HEAD, ...ENTRY, ...TAIL], { exe: "/usr/bin/sleep" }),
      "another home": row([...HEAD, "--ro-bind", "/home/u/.piayn2/data/run/entry.sh", "/run/piayn/entry.sh", ...TAIL]),
      "another home's run2": row([...HEAD, "--ro-bind", `${RUN}2/entry.sh`, "/run/piayn/entry.sh", ...TAIL]),
      "this home's path under another": row([...HEAD, "--ro-bind", `/x${RUN}/entry.sh`, "/run/piayn/entry.sh", ...TAIL]),
      "the run folder itself": row([...HEAD, "--ro-bind", RUN, "/run/piayn/x", ...TAIL]),
      "a file further down": row([...HEAD, "--ro-bind", `${RUN}/x/entry.sh`, "/run/piayn/entry.sh", ...TAIL]),
      "a home inside this one's run folder": row([...HEAD, "--ro-bind", `${RUN}/h2/data/run/entry.sh`, "/run/piayn/entry.sh", ...TAIL]),
      "a relative path": row([...HEAD, "--ro-bind", "data/run/entry.sh", "/run/piayn/entry.sh", ...TAIL]),
      "out of it with ..": row([...HEAD, "--ro-bind", `${RUN}/../../../../etc/passwd`, "/run/piayn/entry.sh", ...TAIL]),
      "a doubled slash": row([...HEAD, "--ro-bind", `${RUN}//entry.sh`, "/run/piayn/entry.sh", ...TAIL]),
      "a project there (its own path)": row([...HEAD, "--bind", `${RUN}/x`, `${RUN}/x`, ...TAIL]),
      "in a variable": row([...HEAD, "--setenv", "X", `${RUN}/entry.sh`, ...TAIL]),
      "a variable named like the option": row([...HEAD, "--setenv", "--ro-bind", `${RUN}/entry.sh`, "/run/piayn/entry.sh", ...TAIL]),
      "the working folder": row([...HEAD, "--chdir", `${RUN}/entry.sh`, "--symlink", `${RUN}/entry.sh`, "/run/piayn/entry.sh", ...TAIL]),
      "after an option the server never gives": row(["--unshare-user", ...HEAD, ...ENTRY, ...TAIL]),
      "in the command's arguments": { ...row([...HEAD, ...TAIL]), argv: [BW, ...HEAD, ...TAIL, ...CMD, ...ENTRY] },
      "an option cut short": { ...row([]), argv: [BW, ...HEAD, "--ro-bind", `${RUN}/entry.sh`] },
    };
    const got = (rows: Record<string, ProcRow>) => Object.fromEntries(Object.entries(rows).map(([k, r]) => [k, isOrphanSandbox(r, o)]));
    expect(got(yes)).toEqual(Object.fromEntries(Object.keys(yes).map((k) => [k, true])));
    expect(got(no)).toEqual(Object.fromEntries(Object.keys(no).map((k) => [k, false])));
    // the run folder given with a trailing slash means the same
    expect(isOrphanSandbox(yes["a command sandbox"]!, { ...o, runDir: `${RUN}/` })).toBe(true);
  });

  test("a word an object has (constructor, __proto__, toString) is no option: the reading stops there (Stage 5.8j)", () => {
    for (const w of ["constructor", "__proto__", "toString", "hasOwnProperty"]) {
      expect([w, bwrapBinds([BW, w, ...ENTRY, ...CMD])]).toEqual([w, { binds: [], end: 1 }]);
      expect([w, bwrapBinds([BW, ...ENTRY, w, ...ENTRY])]).toEqual([w, { binds: [[`${RUN}/entry.sh`, "/run/piayn/entry.sh"]], end: 4 }]);
      expect([w, isOrphanSandbox(row([w, ...ENTRY, ...TAIL]), o)]).toEqual([w, false]);
    }
  });

  test("the server's own sandbox argv reads to its command", () => {
    const runDir = join(tmp, "parse", "run");
    for (const l of [{ workspace: "/p", net: "off" as const, runDir }, { workspace: "/p", net: "proxy" as const, proxySocket: join(runDir, "proxy", "proxy.sock"), runDir, home: { src: join(tmp, "parse", "homes", "p1"), dst: "/run/piayn/home" }, readOnly: ["/q"] }]) {
      const argv = ["/usr/bin/bwrap", ...commandBwrapArgs(runDir, l), ...CMD];
      const { binds, end } = bwrapBinds(argv);
      expect(argv.slice(end)).toEqual(CMD);
      expect(binds).toContainEqual([join(runDir, "entry.sh"), "/run/piayn/entry.sh"]);
    }
  });
});

type Proc = { pid: number; ppid: number; levels: number; exe: string; argv: string[] };
/** Every live process whose argv has `part` (or, with `mounts`, whose mounts do), as /proc says. */
function procs(part: string, mounts = false): Proc[] {
  const out: Proc[] = [];
  for (const n of readdirSync("/proc")) {
    if (!/^\d+$/.test(n) || Number(n) === process.pid) continue;
    try {
      const cmd = readFileSync(`/proc/${n}/cmdline`, "utf8");
      if (!(mounts ? readFileSync(`/proc/${n}/mountinfo`, "utf8").includes(part) && cmd.includes("fwd.py") : cmd.includes(part))) continue;
      const st = readFileSync(`/proc/${n}/stat`, "utf8");
      const nspid = /^NSpid:\s*(.*)$/m.exec(readFileSync(`/proc/${n}/status`, "utf8"))?.[1]?.trim().split(/\s+/) ?? [];
      out.push({ pid: Number(n), ppid: Number(st.slice(st.lastIndexOf(")") + 2).split(" ")[1]), levels: nspid.length, exe: readlinkSync(`/proc/${n}/exe`), argv: cmd.split("\0").slice(0, -1) });
    } catch {} // gone meanwhile, or not ours to read
  }
  return out;
}
/** The children of pid (every thread's). */
function kids(pid: number): number[] {
  const out: number[] = [];
  try {
    for (const t of readdirSync(`/proc/${pid}/task`)) {
      try { for (const c of readFileSync(`/proc/${pid}/task/${t}/children`, "utf8").split(" ")) if (/^\d+$/.test(c)) out.push(Number(c)); } catch {}
    }
  } catch {}
  return out;
}
/** Whether an orphan gets pid 1 for a parent here (no subreaper above this process): the reaper looks only for those. */
function orphansGoToInit(): boolean {
  const r = Bun.spawnSync(["/bin/bash", "-c", "(exec sleep 5) </dev/null >/dev/null 2>&1 & echo $!"]);
  const pid = Number(r.stdout.toString().trim());
  try { const st = readFileSync(`/proc/${pid}/stat`, "utf8"); return st.slice(st.lastIndexOf(")") + 2).split(" ")[1] === "1"; } catch { return false; } finally { try { process.kill(pid, "SIGKILL"); } catch {} }
}
/** Starts argv with pid 1 for its parent from the start: its first parent (bash) exits before it runs. */
async function launchOrphan(argv: string[]): Promise<void> {
  await Bun.spawn(["/bin/bash", "-c", '( sleep 0.1; exec "$@" ) </dev/null >/dev/null 2>&1 & exit 0', "orphan", ...argv]).exited;
}

describe.skipIf(!bwrapAvailable() || !orphansGoToInit())("a server's start kills this home's orphaned sandboxes, and only those", () => {
  const sock = join(tmp, "proxy.sock");
  let listener: ReturnType<typeof Bun.listen> | undefined;
  const homes = ["h1", "h2", "h3", "h4"].map((h) => join(tmp, h));
  const sbs = homes.map((h) => new ProjectSandboxes({ runDir: join(h, "data", "run"), pgids: join(h, "data", "run", "pgids"), helperJs: join(h, "data", "run", "fs-helper.js"), net: "proxy", proxySocket: sock, homesDir: join(h, "homes") }));
  const folder = (i: number) => join(homes[i]!, "workspace");
  const sb = (i: number) => sbs[i]!.get({ id: "porphanaaaa", path: folder(i) });
  const mark = (n: number) => `600.${TAG}${n}`;
  const live = new AbortController();
  let liveRun: Promise<unknown> | undefined;
  const argvs: Record<string, string[]> = {};
  /**
   * The argv the server gives bwrap, read off one of its own spawns (in this process, `m` in its argv) once that sandbox
   * is up (its pid 1 has a child: killed then, nothing of it can be missed); then killed, and gone before this answers.
   */
  const argvOf = async (p: import("bun").Subprocess | { pid?: number; kill(): void }, m: string) => {
    const bw = bwrapPath();
    const a = await poll(`${m}: the sandbox up`, () => { try { const x = readFileSync(`/proc/${p.pid}/cmdline`, "utf8").split("\0"); return x[0] === bw && kids(p.pid!).some((c) => kids(c).length) ? x.slice(0, -1) : undefined; } catch { return undefined; } });
    if ("exitCode" in p) killSandbox(p); else p.kill();
    await poll(`${m}: the sandbox gone`, () => !procs(m).length, { ms: 5000, last: () => procs(m) });
    return a;
  };
  /**
   * An orphan running `m` with its command up: its root (PPID 1, bwrap; `levels` 1: an outer bwrap, 2: a sandbox's pid
   * 1 with its outer gone) with that sandbox's sleep below it.
   */
  const orphaned = (m: string, levels = 1) => poll(`the orphan ${m}`, () => {
    const ps = procs(m);
    const root = ps.find((p) => p.ppid === 1 && p.exe === bwrapPath() && p.levels === levels);
    const below = (pid: number, depth: number): boolean => ps.some((p) => p.ppid === pid && (p.argv[0] === "sleep" || (depth > 0 && below(p.pid, depth - 1))));
    return root && below(root.pid, levels === 1 ? 1 : 0) ? root : undefined;
  }, { ms: 10_000, last: () => procs(m) });

  // five spawns read, three orphans started and set up, one live run: well past bun's 5 s under load
  beforeAll(async () => {
    for (const h of homes) mkdirSync(join(h, "workspace"), { recursive: true });
    await buildFsHelper(join(homes[0]!, "data", "run", "fs-helper.js"), true); // (a helper that waits for its input: read before it ends)
    listener = Bun.listen({ unix: sock, socket: { data() {} } });
    // this home's outer bwrap with the proxy (fwd.py) and a sandbox's pid 1 whose outer is gone; another home's outer
    argvs.net = await argvOf(await spawnLong(sb(0), ["sleep", mark(1)], { net: true }), mark(1));
    argvs.pid1 = await argvOf(await spawnLong(sb(0), ["sleep", mark(2)]), mark(2));
    argvs.other = await argvOf(await spawnLong(sb(1), ["sleep", mark(3)]), mark(3));
    argvs.helper = await argvOf((sb(0).fs as any).spawnBwrap(), join(homes[0]!, "data", "run", "fs-helper.js"));
    await launchOrphan(argvs.net!);
    // (without --die-with-parent its pid 1 never arms the signal: the outer killed, that one stays, PPID 1)
    await launchOrphan(argvs.pid1!.filter((a) => a !== "--die-with-parent"));
    await launchOrphan(argvs.other!);
    const outer = await orphaned(mark(2));
    process.kill(outer.pid, "SIGKILL");
    await orphaned(mark(2), 2);
    await orphaned(mark(1));
    await orphaned(mark(3));
    liveRun = run(sb(0), ["sleep", mark(4)], { signal: live.signal, timeoutMs: 120_000 });
    await poll("the live run", () => procs(mark(4)).some((p) => p.argv[0] === "sleep"));
  }, 60_000);
  afterAll(async () => {
    live.abort();
    await liveRun?.catch(() => {});
    for (const s of sbs) s.stop();
    listener?.stop(true);
    // whatever a failing test left of these (by their marks, read again now)
    for (const n of [1, 2, 3, 4, 5, 6]) for (const p of procs(mark(n))) try { process.kill(p.pid, "SIGKILL"); } catch {}
    for (const p of procs(tmp, true)) try { process.kill(p.pid, "SIGKILL"); } catch {}
  });

  test("the server's argv of a command sandbox and a file helper is one an orphan check matches", () => {
    const o = { runDir: join(homes[0]!, "data", "run"), uid: process.getuid!(), bwrap: bwrapPath() };
    for (const [k, argv] of Object.entries(argvs)) {
      const { binds, end } = bwrapBinds(argv);
      expect([k, argv[end]]).toEqual([k, k === "helper" ? process.execPath : "/bin/bash"]);
      expect([k, isOrphanSandbox({ pid: 9, ppid: 1, start: "7", uids: [o.uid, o.uid, o.uid, o.uid], exe: o.bwrap, argv }, o)]).toEqual([k, k !== "other"]);
      expect(binds.length).toBeGreaterThan(3);
    }
  });

  test("started on this home, it kills the outer bwrap (and its fwd.py) and the pid 1 left; another home's and the live run stay", async () => {
    expect(procs(folder(0), true).length).toBeGreaterThan(0); // the orphan's fwd.py, before
    const s = await startServer({ home: homes[0]!, seedProject: true });
    try {
      await waitLog(s, "startup: killed 2 orphaned sandbox(es) of this home");
      await poll("this home's orphans gone", () => !procs(mark(1)).length && !procs(mark(2)).length && !procs(folder(0), true).length, { ms: 5000, last: () => [procs(mark(1)), procs(mark(2))] });
      expect(procs(mark(3)).some((p) => p.ppid === 1 && p.exe === bwrapPath())).toBe(true);
      expect(procs(mark(3)).some((p) => p.argv[0] === "sleep")).toBe(true);
      expect(procs(mark(4)).some((p) => p.ppid === process.pid)).toBe(true);
      expect(procs(mark(4)).some((p) => p.argv[0] === "sleep")).toBe(true);
    } finally { await s.stop(); }
  }, 30_000);

  test("the test helpers: a test server's exit, stopped or killed, takes its home's orphans with it", async () => {
    // an orphan of its home started while the server runs: its start did not see it, and its next start never comes
    const plant = async (i: number, m: string) => {
      await launchOrphan(await argvOf(await spawnLong(sb(i), ["sleep", m]), m));
      await orphaned(m);
    };
    const s = await startServer({ home: homes[2]!, seedProject: true });
    try { await plant(2, mark(5)); } finally { await s.stop(); }
    await poll("stop(): the orphan gone", () => !procs(mark(5)).length, { ms: 5000, last: () => procs(mark(5)) });
    const k = await spawnServe({ home: homes[3]! });
    try { await plant(3, mark(6)); } finally { k.p.kill("SIGKILL"); await k.p.exited; }
    await poll("killed: the orphan gone", () => !procs(mark(6)).length, { ms: 5000, last: () => procs(mark(6)) });
  }, 40_000);
});
